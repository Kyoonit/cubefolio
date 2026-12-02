// Paths read from a file are untrusted: the SDK never reaches outside the folder it was given
// (docs/ASSET_FORMAT.md). A path is relative, with `/` separators, without `..`, `.`, empty
// segments, drive, backslash, character Windows refuses or device name. Then, since a link or a
// junction planted in the folder could still lead out, the real path of every file the SDK reads or
// gives must be inside the real path of the folder (docs/ASSET_FORMAT.md, D.4).
import { realpathSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import path from 'node:path'
import { SdkPathError } from './errors.ts'

const MAX_PATH_LENGTH = 1024
const FORBIDDEN_CHARACTERS = /[<>:"\\|?*]/
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i

function hasControlCharacter(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) < 0x20 || text.charCodeAt(i) === 0x7f) return true
  return false
}

function isSafeSegment(segment: string): boolean {
  return (
    segment.length > 0 &&
    segment !== '.' &&
    segment !== '..' &&
    !FORBIDDEN_CHARACTERS.test(segment) &&
    !hasControlCharacter(segment) &&
    !segment.endsWith('.') &&
    !segment.endsWith(' ') &&
    !WINDOWS_RESERVED.test(segment.split('.')[0] ?? '')
  )
}

/** True for a relative path with `/` separators that stays inside its folder on every system. */
export function isSafeRelativePath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_PATH_LENGTH) return false
  return value.split('/').every(isSafeSegment)
}

/**
 * The absolute path of `relative` inside `root` (absolute). Throws an SdkPathError when `relative`
 * is not a safe relative path, or when the result would not be strictly inside `root`.
 */
export function resolveInside(root: string, relative: unknown, file: string, where: string): string {
  if (!isSafeRelativePath(relative)) throw new SdkPathError(file, where, String(relative))
  const absolute = path.resolve(root, ...relative.split('/'))
  const back = path.relative(root, absolute)
  if (back === '' || back === '..' || back.startsWith(`..${path.sep}`) || path.isAbsolute(back)) {
    throw new SdkPathError(file, where, relative)
  }
  return absolute
}

/** True for an error of a path that does not exist (or of which a parent is a file). */
export function isMissing(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  return code === 'ENOENT' || code === 'ENOTDIR'
}

function isWithin(realRoot: string, real: string): boolean {
  const back = path.relative(realRoot, real)
  return back === '' || !(back === '..' || back.startsWith(`..${path.sep}`) || path.isAbsolute(back))
}

function leaves(file: string, where: string, relative: string, problem: string): SdkPathError {
  return new SdkPathError(file, where, relative, `${JSON.stringify(relative)} ${problem}`)
}

function check(realRoot: string, real: string, file: string, where: string, relative: string): void {
  if (!isWithin(realRoot, real)) {
    throw leaves(
      file,
      where,
      relative,
      `leads out of the folder through a link or a junction: its real path is ${real}`,
    )
  }
}

function unfollowable(error: unknown, file: string, where: string, relative: string): SdkPathError {
  const reason = error instanceof Error ? error.message : String(error)
  return leaves(file, where, relative, `cannot be followed to check that it stays in the folder: ${reason}`)
}

/**
 * The real path of the folder given to openLibrary (links and junctions followed, as the system
 * names it), or null when it does not exist.
 */
export async function realFolder(root: string): Promise<string | null> {
  try {
    return await realpath(root)
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
}

/**
 * Throws an SdkPathError unless the real path of `absolute` (a path inside `root` given by
 * resolveInside), or of its nearest existing parent when it does not exist yet, is inside
 * `realRoot`, the real path of `root`. A link or a junction that stays inside is accepted.
 */
export async function assertReallyInside(
  realRoot: string,
  absolute: string,
  file: string,
  where: string,
  relative: string,
): Promise<void> {
  for (let candidate = absolute; ;) {
    try {
      check(realRoot, await realpath(candidate), file, where, relative)
      return
    } catch (error) {
      if (error instanceof SdkPathError) throw error
      const parent = path.dirname(candidate)
      if (!isMissing(error) || parent === candidate) throw unfollowable(error, file, where, relative)
      candidate = parent
    }
  }
}

/** assertReallyInside, synchronous, for Library.resolve. */
export function assertReallyInsideSync(
  realRoot: string,
  absolute: string,
  file: string,
  where: string,
  relative: string,
): void {
  for (let candidate = absolute; ;) {
    try {
      check(realRoot, realpathSync.native(candidate), file, where, relative)
      return
    } catch (error) {
      if (error instanceof SdkPathError) throw error
      const parent = path.dirname(candidate)
      if (!isMissing(error) || parent === candidate) throw unfollowable(error, file, where, relative)
      candidate = parent
    }
  }
}
