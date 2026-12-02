// Safe joining of a path that comes from outside (index, archive, user input) to a root folder.
// Every such path goes through these functions (CLAUDE.md, section 4).
import { realpath } from 'node:fs/promises'
import path from 'node:path'
import { isWindowsDeviceName } from '@mas/contracts'
import { errorCode } from './atomicWrite.ts'

export type SafePathProblem = 'absolute' | 'traversal' | 'invalid' | 'outside'

export class SafePathError extends Error {
  readonly problem: SafePathProblem
  readonly input: string

  constructor(problem: SafePathProblem, input: string, message: string) {
    super(message)
    this.name = 'SafePathError'
    this.problem = problem
    this.input = input
  }
}

function isInside(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/**
 * Joins relative segments to `root` and refuses anything that could leave it, whatever the
 * platform: absolute paths (`/x`, `\x`, `C:\x`, `\\server\share`), drive-relative paths (`D:x`),
 * `..`, colons (alternate data streams), NUL characters and Windows device names (`CON`, `nul.txt`,
 * `COM1`...). Purely lexical: see safeJoinReal for links.
 */
export function safeJoin(root: string, ...segments: readonly string[]): string {
  const parts: string[] = []
  for (const segment of segments) {
    if (segment.includes('\0')) throw new SafePathError('invalid', segment, 'path contains a NUL character')
    if (/^[\\/]/.test(segment) || /^[A-Za-z]:/.test(segment)) {
      throw new SafePathError('absolute', segment, `absolute path or other drive refused: ${segment}`)
    }
    if (segment.includes(':')) throw new SafePathError('invalid', segment, `colon refused in path: ${segment}`)
    for (const part of segment.split(/[\\/]+/)) {
      if (part === '..') throw new SafePathError('traversal', segment, `".." refused in path: ${segment}`)
      if (isWindowsDeviceName(part)) {
        throw new SafePathError('invalid', segment, `Windows device name refused in path: ${segment}`)
      }
      if (part !== '' && part !== '.') parts.push(part)
    }
  }
  const base = path.resolve(root)
  const joined = path.resolve(base, ...parts)
  if (!isInside(base, joined)) throw new SafePathError('traversal', segments.join('/'), 'path leaves its root')
  return joined
}

/**
 * Like safeJoin, then follows links (symbolic links, junctions) on the part of the path that
 * exists, and refuses a result outside the real root. Returns the real path.
 */
export async function safeJoinReal(root: string, ...segments: readonly string[]): Promise<string> {
  const candidate = safeJoin(root, ...segments)
  const realRoot = await realpath(root)
  // Climb to the deepest part that exists, then put back the missing names (deepest first).
  const missing: string[] = []
  let existing = candidate
  let realExisting: string
  for (;;) {
    try {
      realExisting = await realpath(existing)
      break
    } catch (error) {
      const parent = path.dirname(existing)
      if (errorCode(error) !== 'ENOENT' || parent === existing) throw error
      missing.push(path.basename(existing))
      existing = parent
    }
  }
  const real = path.join(realExisting, ...missing.reverse())
  if (!isInside(realRoot, real)) {
    throw new SafePathError('outside', segments.join('/'), `path leads outside its root through a link: ${real}`)
  }
  return real
}
