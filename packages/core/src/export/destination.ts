// Where an export goes (D-93, D-94): a folder, or one .zip file. The export is written next to it
// under a temporary name, then renamed. Only a missing destination, an empty folder or a previous
// export can be written; a previous export is replaced only on request, and it is moved aside,
// never deleted. Nothing is ever written to the user's Minecraft folder (I-3).
import { randomBytes } from 'node:crypto'
import { access, constants, lstat, readdir, readFile, rename, stat, statfs } from 'node:fs/promises'
import path from 'node:path'
import { EXPORT_FILES, type ExportDestinationState, FILE_FORMATS, isWindowsDeviceName } from '@mas/contracts'
import { listArchiveEntries } from '../platform/archive.ts'
import { errorCode } from '../platform/atomicWrite.ts'
import { type MinecraftFolderContext, minecraftFolderOverlap, realPathOf } from '../platform/minecraftFolder.ts'
import { ZIP_LIMITS } from '../platform/zipWriter.ts'

const ZIP_EXTENSION = '.zip'
/** export.json is a few kilobytes: a larger file at that place is not ours. */
const MAX_MANIFEST_BYTES = 1024 * 1024
/** Entries a previous ZIP export may hold (D-94: no ZIP64, at most 65 534, as the writer allows). */
const MAX_ZIP_ENTRIES = ZIP_LIMITS.maxEntries

/** `out` made absolute, and `.zip` added for a ZIP export when it does not end with it. */
export function exportDestination(out: string, zip: boolean): string {
  const absolute = path.resolve(out)
  return zip && !absolute.toLowerCase().endsWith(ZIP_EXTENSION) ? `${absolute}${ZIP_EXTENSION}` : absolute
}

/** True when `child` is `parent` or lies inside it (case-insensitive on Windows). */
export function isInside(child: string, parent: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(child))
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

/**
 * Why `target` cannot be an export destination because of the library, or null: it lies inside the
 * library or holds it, compared by the names given and by the real paths, so that a junction, a
 * link, a short name or a `subst` drive cannot lead into the library (I-5).
 */
async function libraryOverlap(target: string, libraryRoot: string): Promise<string | null> {
  const root = path.resolve(libraryRoot)
  if (isInside(target, root)) return `${target} is inside the library ${root}`
  if (isInside(root, target)) return `${target} holds the library ${root}`
  const [realTarget, realRoot] = await Promise.all([realPathOf(target), realPathOf(root)])
  if (isInside(realTarget, realRoot)) {
    return `${target} is inside the library ${root} (its real path is ${realTarget})`
  }
  if (isInside(realRoot, realTarget)) return `${target} holds the library ${root} (its real path is ${realTarget})`
  return null
}

/**
 * Why `target` cannot be an export destination because of the user's Minecraft folder, or null: it
 * is that folder, lies inside it or holds it, by the names given or by the real paths (I-3).
 */
export async function minecraftDestinationReason(
  target: string,
  context: MinecraftFolderContext,
): Promise<string | null> {
  const overlap = await minecraftFolderOverlap(target, context)
  if (overlap === null) return null
  const where =
    overlap.relation === 'inside'
      ? `${target} is in the Minecraft folder ${overlap.folder}`
      : `${target} holds the Minecraft folder ${overlap.folder}`
  const real = overlap.realPath === null ? '' : ` (its real path is ${overlap.realPath})`
  return `${where}${real}, which the studio never writes to: choose a folder outside it`
}

export interface DestinationCheck {
  readonly path: string
  readonly state: ExportDestinationState
  /** Why the destination cannot be written, for `not-empty` and `unwritable`; null otherwise. */
  readonly reason: string | null
  /** True when it is refused because of the user's Minecraft folder (state `unwritable`). */
  readonly inMinecraft: boolean
}

async function isPreviousFolderExport(folder: string): Promise<boolean> {
  const manifest = path.join(folder, EXPORT_FILES.manifest)
  try {
    const info = await stat(manifest)
    if (!info.isFile() || info.size > MAX_MANIFEST_BYTES) return false
    const value: unknown = JSON.parse(await readFile(manifest, 'utf8'))
    return (
      typeof value === 'object' &&
      value !== null &&
      'format' in value &&
      value.format === FILE_FORMATS.exportManifest.format
    )
  } catch {
    return false
  }
}

async function isPreviousZipExport(file: string): Promise<boolean> {
  try {
    const entries = await listArchiveEntries(file, { maxEntries: MAX_ZIP_ENTRIES })
    return entries.some((entry) => !entry.directory && entry.name === EXPORT_FILES.manifest)
  } catch {
    return false
  }
}

async function writableFolder(folder: string): Promise<string | null> {
  try {
    const info = await stat(folder)
    if (!info.isDirectory()) return `${folder} is not a folder`
  } catch (error) {
    return `the folder ${folder} does not exist (${errorCode(error) ?? 'unknown error'})`
  }
  try {
    await access(folder, constants.W_OK)
    return null
  } catch (error) {
    return `the folder ${folder} cannot be written (${errorCode(error) ?? 'unknown error'})`
  }
}

/**
 * What the destination holds (D-93): `missing` (its folder exists and can be written), `empty` (an
 * empty folder), `previous-export` (a folder whose export.json is of format mas.export, or a .zip
 * file holding an export.json entry), `not-empty` (anything else), `unwritable` (its folder is
 * missing or read-only, a file where a folder is expected or the reverse, or a place inside the
 * library or holding it, by name or by real path: an export never writes into the library; nor in
 * the user's Minecraft folder, whose usual places come from `pathContext`, then `inMinecraft`).
 */
export async function checkDestination(
  destination: string,
  zip: boolean,
  libraryRoot: string,
  pathContext: MinecraftFolderContext,
): Promise<DestinationCheck> {
  const target = path.resolve(destination)
  const result = (state: ExportDestinationState, reason: string | null = null): DestinationCheck => ({
    path: target,
    state,
    reason,
    inMinecraft: false,
  })
  // The final name is a path segment too: a device name (CONIN$, aux .txt, com¹) is no destination.
  if (isWindowsDeviceName(path.basename(target))) {
    return result('unwritable', `${path.basename(target)} is a Windows device name, not a name for an export`)
  }
  // First, before anything else is looked at in the destination (I-3).
  const minecraft = await minecraftDestinationReason(target, pathContext)
  if (minecraft !== null) return { ...result('unwritable', minecraft), inMinecraft: true }
  const overlap = await libraryOverlap(target, libraryRoot)
  if (overlap !== null) return result('unwritable', overlap)
  const parentProblem = await writableFolder(path.dirname(target))
  let info
  try {
    info = await lstat(target)
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') {
      return result('unwritable', `${target} cannot be read (${errorCode(error) ?? 'unknown error'})`)
    }
    return parentProblem === null ? result('missing') : result('unwritable', parentProblem)
  }
  if (zip) {
    if (!info.isFile()) return result('unwritable', `${target} is not a file: a ZIP export writes one .zip file`)
    if (await isPreviousZipExport(target)) {
      return parentProblem === null ? result('previous-export') : result('unwritable', parentProblem)
    }
    return result('not-empty', `${target} already exists and is not a previous export`)
  }
  if (!info.isDirectory()) return result('unwritable', `${target} is not a folder`)
  let names: string[]
  try {
    names = await readdir(target)
  } catch (error) {
    return result('unwritable', `${target} cannot be read (${errorCode(error) ?? 'unknown error'})`)
  }
  if (names.length === 0) return parentProblem === null ? result('empty') : result('unwritable', parentProblem)
  if (await isPreviousFolderExport(target)) {
    return parentProblem === null ? result('previous-export') : result('unwritable', parentProblem)
  }
  return result('not-empty', `${target} is not empty and holds no previous export`)
}

/** `.<name>.mas-export-<random>` next to the destination: where the export is written first. */
export function temporaryPath(destination: string): string {
  return path.join(
    path.dirname(destination),
    `.${path.basename(destination)}.mas-export-${randomBytes(6).toString('hex')}`,
  )
}

/** True for a name made by temporaryPath. */
export function isTemporaryName(name: string): boolean {
  return /^\..+\.mas-export-[0-9a-f]{12}$/.test(name)
}

function stamp(at: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${String(at.getUTCFullYear())}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}-${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}${pad(at.getUTCSeconds())}`
}

async function exists(file: string): Promise<boolean> {
  try {
    await lstat(file)
    return true
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false
    throw error
  }
}

/**
 * Where a replaced export is moved (D-93), next to it: `<name>.replaced-<YYYYMMDD-HHMMSS>` in UTC
 * (`<name>.replaced-<…>.zip` for a ZIP file), with `-2`, `-3`… when that name is taken.
 */
export async function replacedPath(destination: string, zip: boolean, at: Date): Promise<string> {
  const dir = path.dirname(destination)
  const name = path.basename(destination)
  const extension = zip && name.toLowerCase().endsWith(ZIP_EXTENSION) ? name.slice(-ZIP_EXTENSION.length) : ''
  const stem = extension === '' ? name : name.slice(0, -extension.length)
  const base = `${stem}.replaced-${stamp(at)}`
  for (let attempt = 1; ; attempt++) {
    const candidate = path.join(dir, `${base}${attempt === 1 ? '' : `-${String(attempt)}`}${extension}`)
    if (!(await exists(candidate))) return candidate
  }
}

/** Bytes free for this user on the disk of `folder`; null when the system cannot tell. */
export async function freeBytes(folder: string): Promise<number | null> {
  try {
    const info = await statfs(folder)
    return Number(info.bavail) * Number(info.bsize)
  } catch {
    return null
  }
}

/** Errors Windows returns while another process (an indexer, an antivirus) holds the path open. */
const LOCKED_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])

/** fs.rename, tried again for a while when the path is locked by another process. */
export async function renameWithRetry(from: string, to: string, attempts = 10, delayMs = 50): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      if (!LOCKED_CODES.has(errorCode(error) ?? '') || attempt >= attempts) throw error
      await new Promise((resolve) => setTimeout(resolve, delayMs * attempt))
    }
  }
}
