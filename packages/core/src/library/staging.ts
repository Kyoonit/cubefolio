// The staging area of a collection (docs/ASSET_FORMAT.md, A.1): NEW/<version>/ and UPDATED/<version>/,
// same tree as LIBRARY/, with the one plan UPDATED/<version>/update-plan.json and the difference
// images UPDATED/<version>/DIFF/. With transaction.ts, the only module that writes into a library
// (wave 06, section 7). It never touches LIBRARY/ nor ARCHIVE/: an update preview leaves them as
// they were, and discarding a preview empties only its staging folders.
import { createHash } from 'node:crypto'
import type { Dirent } from 'node:fs'
import { lstat, mkdir, readdir, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import {
  DIFF_DIR,
  diffImagePath,
  MinecraftVersionSchema,
  NEW_DIR,
  parseLibraryFile,
  type PlanStatus,
  STAGING_AREAS,
  type StagingArea,
  stagedAssetPath,
  stagingDirPath,
  TEMP_DIR,
  UPDATE_PLAN_FILE,
  type UpdateMode,
  type UpdatePlan,
  UpdatePlanSchema,
  updatePlanPath,
  UPDATED_DIR,
} from '@mas/contracts'
import { errorCode } from '../platform/atomicWrite.ts'
import { safeJoin } from '../platform/safePath.ts'
import {
  assertDiskReady,
  assertNoLink,
  assertNotFrozen,
  type CollectionWriteTarget,
  type DiskEnvironment,
  explainWriteError,
  hasOpenJournal,
  LibraryError,
  readCollectionManifestFile,
  renameWithRetry,
  requireWriteLock,
  scratchName,
  writeFlushedFile,
} from './transaction.ts'

export interface StagingOptions {
  readonly disk?: DiskEnvironment
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function isPng(data: Uint8Array): boolean {
  return data.length > PNG_SIGNATURE.length && PNG_SIGNATURE.every((byte, index) => data[index] === byte)
}

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')

/** The collection folder, once checked: locked by us, not frozen, no transaction open. */
async function writableStaging(target: CollectionWriteTarget, attempted: string): Promise<string> {
  requireWriteLock(target)
  const dir = path.resolve(target.dir)
  const current = await readCollectionManifestFile(dir)
  if (current === null) throw new LibraryError('not-found', `${dir} has no collection.json`, dir)
  assertNotFrozen(current.manifest, attempted)
  if (await hasOpenJournal(dir)) {
    throw new LibraryError(
      'journal-open',
      `a transaction is open in ${dir}: recover the collection before touching its staging area`,
      dir,
    )
  }
  return dir
}

/** Writes `data` under TEMP/, flushes it, then renames it to `relative` (atomic replacement). */
async function placeFile(
  dir: string,
  relative: string,
  data: string | Uint8Array,
  options: StagingOptions,
): Promise<void> {
  const bytes = typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength
  await assertDiskReady(dir, bytes, options.disk)
  await assertNoLink(dir, relative)
  const target = safeJoin(dir, ...relative.split('/'))
  const tempDir = path.join(dir, TEMP_DIR)
  const temp = path.join(tempDir, scratchName('stage'))
  try {
    await mkdir(tempDir, { recursive: true })
    await writeFlushedFile(temp, data)
    await mkdir(path.dirname(target), { recursive: true })
    await renameWithRetry(temp, target)
  } catch (error) {
    await rm(temp, { force: true })
    throw explainWriteError(error, dir)
  }
}

export interface StagedFile {
  /** Relative to the collection folder. */
  readonly file: string
  readonly sha256: string
  readonly bytes: number
}

export interface StageImageInput {
  readonly area: StagingArea
  /** The version of the update: the name of the staging folder. */
  readonly minecraftVersion: string
  /** Path of the image in LIBRARY/ (the index's `path`). */
  readonly path: string
  readonly data: Uint8Array
}

/** Deposits a rendered image in NEW|UPDATED/<version>/<path> (atomic; a new render replaces the old one). */
export async function stageImage(
  target: CollectionWriteTarget,
  image: StageImageInput,
  options: StagingOptions = {},
): Promise<StagedFile> {
  const file = stagedAssetPath(image.area, image.minecraftVersion, image.path)
  if (!isPng(image.data)) throw new LibraryError('invalid-step', `${file}: a staged image is a PNG file`)
  const dir = await writableStaging(target, `stage ${file}`)
  await placeFile(dir, file, image.data, options)
  return { file, sha256: sha256(image.data), bytes: image.data.byteLength }
}

/** Writes the difference image of an element: UPDATED/<version>/DIFF/<path>. */
export async function stageDiffImage(
  target: CollectionWriteTarget,
  image: Omit<StageImageInput, 'area'>,
  options: StagingOptions = {},
): Promise<StagedFile> {
  const file = diffImagePath(image.minecraftVersion, image.path)
  if (!isPng(image.data)) throw new LibraryError('invalid-step', `${file}: a difference image is a PNG file`)
  const dir = await writableStaging(target, `write ${file}`)
  await placeFile(dir, file, image.data, options)
  return { file, sha256: sha256(image.data), bytes: image.data.byteLength }
}

/** Writes UPDATED/<toVersion>/update-plan.json, validated (atomic). Returns its relative path. */
export async function writeUpdatePlan(
  target: CollectionWriteTarget,
  plan: UpdatePlan,
  options: StagingOptions = {},
): Promise<string> {
  const valid = UpdatePlanSchema.parse(plan)
  const dir = await writableStaging(target, `write the update plan of ${valid.toVersion}`)
  const current = await readCollectionManifestFile(dir)
  if (current !== null && current.manifest.id !== valid.collection.id) {
    throw new LibraryError(
      'invalid-step',
      `the plan is the one of ${valid.collection.id}, not of ${current.manifest.id}`,
    )
  }
  const file = updatePlanPath(valid.toVersion)
  await placeFile(dir, file, `${JSON.stringify(valid, null, 2)}\n`, options)
  return file
}

/** The update plan of a pending version, or null when there is none. Throws on an invalid plan. */
export async function readUpdatePlan(collectionDir: string, minecraftVersion: string): Promise<UpdatePlan | null> {
  const file = safeJoin(path.resolve(collectionDir), ...updatePlanPath(minecraftVersion).split('/'))
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  }
  return parseLibraryFile(UpdatePlanSchema, JSON.parse(text), 'updatePlan')
}

/**
 * Files under `dir` (relative paths, sorted by name at each level), refusing links: a collection
 * never holds any. Wave U7 (D-241): the kind of each entry comes from the folder listing itself
 * (one lstat only when the system does not give it) and the sub-folders are read at the same time;
 * the result and the error thrown (the first one in name order) are those of the one-by-one walk.
 */
async function walkFiles(dir: string, relative = ''): Promise<string[]> {
  let entries: Dirent[]
  try {
    entries = await readdir(path.join(dir, relative), { withFileTypes: true })
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return []
    throw error
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const children = entries.map(async (entry): Promise<string[]> => {
    const child = relative === '' ? entry.name : `${relative}/${entry.name}`
    const known = entry.isFile() || entry.isDirectory() || entry.isSymbolicLink()
    const info = known ? entry : await lstat(path.join(dir, child))
    if (info.isSymbolicLink())
      throw new LibraryError('invalid-step', `${path.join(dir, child)} is a link: a collection holds none`)
    return info.isDirectory() ? walkFiles(dir, child) : [child]
  })
  const files: string[] = []
  for (const result of await Promise.allSettled(children)) {
    if (result.status === 'rejected') throw result.reason
    files.push(...result.value)
  }
  return files
}

/** Names of the versions that have a staging folder (NEW/ or UPDATED/), sorted. */
export async function listStagedVersionNames(collectionDir: string): Promise<string[]> {
  const dir = path.resolve(collectionDir)
  const versions = new Set<string>()
  for (const area of STAGING_AREAS) {
    let names: string[]
    try {
      names = await readdir(path.join(dir, area))
    } catch (error) {
      if (errorCode(error) === 'ENOENT') continue
      throw error
    }
    for (const name of names) if (MinecraftVersionSchema.safeParse(name).success) versions.add(name)
  }
  return [...versions].sort()
}

export interface StagedVersion {
  readonly minecraftVersion: string
  /** Staging folders present for this version. */
  readonly areas: readonly StagingArea[]
  readonly newImages: number
  readonly updatedImages: number
  readonly diffImages: number
  readonly plan: {
    readonly status: PlanStatus
    readonly mode: UpdateMode
    readonly fromVersion: string | null
    readonly createdAt: string
    readonly updatedAt: string
  } | null
  /** Why the plan could not be read, when it exists but is not valid. */
  readonly planProblem: string | null
}

type StagedCounts = Pick<StagedVersion, 'areas' | 'newImages' | 'updatedImages' | 'diffImages'>

/** The folders and the images of one staged version (throws on a link or an unreadable folder). */
async function stagedCounts(dir: string, version: string): Promise<StagedCounts> {
  const areas: StagingArea[] = []
  for (const area of STAGING_AREAS) {
    try {
      if ((await lstat(safeJoin(dir, area, version))).isDirectory()) areas.push(area)
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') throw error
    }
  }
  const newImages = (await walkFiles(safeJoin(dir, NEW_DIR, version))).filter((f) => f.endsWith('.png')).length
  const updatedFiles = await walkFiles(safeJoin(dir, UPDATED_DIR, version))
  const diffImages = updatedFiles.filter((f) => f.startsWith(`${DIFF_DIR}/`) && f.endsWith('.png')).length
  const updatedImages = updatedFiles.filter(
    (f) => f.endsWith('.png') && !f.startsWith(`${DIFF_DIR}/`) && f !== UPDATE_PLAN_FILE,
  ).length
  return { areas, newImages, updatedImages, diffImages }
}

/** What waits in the staging area, version by version. */
export async function listStagedVersions(collectionDir: string): Promise<StagedVersion[]> {
  const dir = path.resolve(collectionDir)
  const result: StagedVersion[] = []
  for (const version of await listStagedVersionNames(dir)) {
    const { areas, newImages, updatedImages, diffImages } = await stagedCounts(dir, version)
    let plan: StagedVersion['plan'] = null
    let planProblem: string | null = null
    try {
      const read = await readUpdatePlan(dir, version)
      if (read !== null) {
        plan = {
          status: read.status,
          mode: read.mode,
          fromVersion: read.fromVersion,
          createdAt: read.createdAt,
          updatedAt: read.updatedAt,
        }
      }
    } catch (error) {
      planProblem = error instanceof Error ? error.message : String(error)
    }
    result.push({ minecraftVersion: version, areas, newImages, updatedImages, diffImages, plan, planProblem })
  }
  return result
}

/**
 * The plan of a staged version as the listings need it (wave U7, D-241): `missing` (no plan),
 * `closed` (a valid plan, integrated or discarded) or `open` (any other plan, readable or not).
 * Only a plan that says it is closed is validated in full: a plan of another status is open
 * whether it is valid (planned, rendering, staged) or not (unreadable), as listStagedVersions
 * would say, without validating thousands of entries.
 */
async function planState(dir: string, version: string): Promise<'missing' | 'open' | 'closed'> {
  let text: string
  try {
    text = await readFile(safeJoin(dir, ...updatePlanPath(version).split('/')), 'utf8')
  } catch (error) {
    return errorCode(error) === 'ENOENT' ? 'missing' : 'open'
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return 'open'
  }
  const status = typeof raw === 'object' && raw !== null ? (raw as { status?: unknown }).status : undefined
  if (status !== 'integrated' && status !== 'discarded') return 'open'
  try {
    parseLibraryFile(UpdatePlanSchema, raw, 'updatePlan')
    return 'closed'
  } catch {
    return 'open'
  }
}

/**
 * Versions of the staging area that still wait for something: a plan that is neither integrated
 * nor discarded (or unreadable), or images left there. Exactly the versions of listStagedVersions
 * whose plan is not closed or that still hold images, read faster (wave U7, D-241).
 */
export async function listWaitingVersions(collectionDir: string): Promise<string[]> {
  const dir = path.resolve(collectionDir)
  const waiting: string[] = []
  for (const version of await listStagedVersionNames(dir)) {
    const counts = await stagedCounts(dir, version)
    const state = await planState(dir, version)
    if (state !== 'closed' || counts.newImages + counts.updatedImages > 0) waiting.push(version)
  }
  return waiting
}

/**
 * Whether a preview is not over (`listStagedVersions(dir).some(isPendingStaging)` of
 * workflows/context.ts): a plan planned, rendering or staged, an unreadable plan, or images
 * without a plan. Same answer and same errors, read faster (wave U7, D-241).
 */
export async function hasPendingStaging(collectionDir: string): Promise<boolean> {
  const dir = path.resolve(collectionDir)
  let pending = false
  for (const version of await listStagedVersionNames(dir)) {
    const counts = await stagedCounts(dir, version)
    const state = await planState(dir, version)
    if (state === 'open' || (state === 'missing' && counts.newImages + counts.updatedImages > 0)) pending = true
  }
  return pending
}

/**
 * Previews made stale by a newer target (wave 06, section 8): every pending version other than
 * `targetVersion`. They must be discarded or integrated before a new preview.
 */
export function stalePreviews(staged: readonly StagedVersion[], targetVersion: string): StagedVersion[] {
  return staged.filter((version) => version.minecraftVersion !== targetVersion)
}

export interface DiscardResult {
  readonly minecraftVersion: string
  /** Folders emptied, UPDATED first (it holds the plan). */
  readonly areas: readonly StagingArea[]
  /** Files removed from the staging area. */
  readonly files: number
}

/**
 * Empties the staging area of one version (NEW/<version>/ and UPDATED/<version>/, the plan and the
 * difference images with them), after an explicit confirmation. LIBRARY/ and ARCHIVE/ are never
 * touched. The folders are first moved under TEMP/ in one rename each, then removed from there.
 */
export async function discardStaging(
  target: CollectionWriteTarget,
  minecraftVersion: string,
  options: { readonly confirmed: boolean },
): Promise<DiscardResult> {
  const areas = [UPDATED_DIR, NEW_DIR] as const
  const relatives = areas.map((area) => stagingDirPath(area, minecraftVersion))
  if (options.confirmed !== true) {
    throw new LibraryError(
      'not-confirmed',
      `discarding the staging area of ${minecraftVersion} removes its images, its plan and its difference images: confirm it explicitly`,
    )
  }
  const dir = await writableStaging(target, `discard the staging area of ${minecraftVersion}`)
  const found: { area: StagingArea; folder: string; files: number }[] = []
  for (const [index, area] of areas.entries()) {
    const relative = relatives[index] ?? ''
    await assertNoLink(dir, relative) // the lexical path itself, never what a link points to
    const folder = safeJoin(dir, ...relative.split('/'))
    let isDir = false
    try {
      isDir = (await lstat(folder)).isDirectory()
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') throw error
    }
    if (isDir) found.push({ area, folder, files: (await walkFiles(folder)).length })
  }
  if (found.length > 0) {
    const bin = path.join(dir, TEMP_DIR, scratchName('discard').replace(/\.tmp$/, ''))
    try {
      await mkdir(bin, { recursive: true })
      for (const { area, folder } of found) await renameWithRetry(folder, path.join(bin, area))
    } catch (error) {
      throw explainWriteError(error, dir)
    }
    await rm(bin, { recursive: true, force: true })
  }
  return {
    minecraftVersion,
    areas: found.map((entry) => entry.area),
    files: found.reduce((sum, entry) => sum + entry.files, 0),
  }
}
