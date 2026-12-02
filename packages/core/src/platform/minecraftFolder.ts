// The user's Minecraft folder (I-3: the studio never writes to the user's installation). Its usual
// places, defined once for the library folder policy of the window and for the export destination
// shared by the engine and the command line, and whether a path is that folder, lies inside it or
// holds it, by the names given and by the real paths (links, junctions, 8.3 short names, `subst`).
import { realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import type { PathContext } from './paths.ts'

/** What the usual places depend on; the caller gives its own (a test simulates `homeDir`). */
export type MinecraftFolderContext = Pick<PathContext, 'platform' | 'env' | 'homeDir'>

const pathsOf = (platform: NodeJS.Platform) => (platform === 'win32' ? path.win32 : path.posix)

/** The usual places of the user's Minecraft folder (the official launcher's game directory). */
export function minecraftFolders(context: MinecraftFolderContext): string[] {
  const p = pathsOf(context.platform)
  if (context.platform === 'win32') {
    const appData = context.env['APPDATA']
    const roaming =
      appData !== undefined && p.isAbsolute(appData) ? appData : p.join(context.homeDir, 'AppData', 'Roaming')
    const fallback = p.join(context.homeDir, 'AppData', 'Roaming', '.minecraft')
    return [...new Set([p.join(roaming, '.minecraft'), fallback])]
  }
  // Linux, then macOS: both refused on any POSIX system, which costs nothing.
  return [p.join(context.homeDir, '.minecraft'), p.join(context.homeDir, 'Library', 'Application Support', 'minecraft')]
}

/** `candidate` is `root` or inside it; case-insensitive on Windows. Both are resolved first. */
export function isSameOrInsideFolder(platform: NodeJS.Platform, root: string, candidate: string): boolean {
  const p = pathsOf(platform)
  const fold = (value: string) => (platform === 'win32' ? p.resolve(value).toLowerCase() : p.resolve(value))
  const relative = p.relative(fold(root), fold(candidate))
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${p.sep}`) && !p.isAbsolute(relative))
}

/**
 * The real path of `file`: the system resolves the links (symbolic links, junctions), the 8.3 short
 * names and the `subst` drives of its deepest existing part, then the missing names are put back.
 * The resolved path when no part of it can be resolved.
 */
export async function realPathOf(file: string): Promise<string> {
  const resolved = path.resolve(file)
  const missing: string[] = []
  let existing = resolved
  for (;;) {
    try {
      return path.join(await realpath(existing), ...missing.reverse())
    } catch {
      // missing, not a folder or unreadable: climb to the parent
      const parent = path.dirname(existing)
      if (parent === existing) return resolved
      missing.push(path.basename(existing))
      existing = parent
    }
  }
}

export interface MinecraftFolderOverlap {
  /** `inside`: the candidate is the Minecraft folder or lies inside it; `holds`: it holds it. */
  readonly relation: 'inside' | 'holds'
  /** The Minecraft folder concerned, as found by name or by its real path. */
  readonly folder: string
  /**
   * The real path of the candidate when only it shows the overlap; null when the names do, or when
   * only the identity of the files does (an administrative share such as `\\localhost\C$\…`).
   */
  readonly realPath: string | null
}

/** By the names alone (pure): how `candidate` (absolute) overlaps one of `folders`, or null. */
function overlapByName(
  platform: NodeJS.Platform,
  candidate: string,
  folders: readonly string[],
  realPath: string | null,
): MinecraftFolderOverlap | null {
  for (const folder of folders) {
    if (isSameOrInsideFolder(platform, folder, candidate)) return { relation: 'inside', folder, realPath }
  }
  for (const folder of folders) {
    if (isSameOrInsideFolder(platform, candidate, folder)) return { relation: 'holds', folder, realPath }
  }
  return null
}

/**
 * How `candidate` (an absolute path, which may not exist yet) overlaps the user's Minecraft folder:
 * it is that folder or lies inside it, or it holds it; null when it does neither. Compared by the
 * names given, then, on this machine (`context.platform` is the system's), by the real paths of the
 * candidate and of the usual places, so that a link, a junction, a short name or a `subst` drive
 * cannot hide the folder, and last by the identity of the files, so that an administrative share
 * cannot either. Reads the disk, never writes.
 */
export async function minecraftFolderOverlap(
  candidate: string,
  context: MinecraftFolderContext,
): Promise<MinecraftFolderOverlap | null> {
  const folders = minecraftFolders(context)
  const byName = overlapByName(context.platform, candidate, folders, null)
  if (byName !== null || context.platform !== process.platform) return byName
  const [real, ...realFolders] = await Promise.all([realPathOf(candidate), ...folders.map(realPathOf)])
  const known = [...new Set([...folders, ...realFolders])]
  return overlapByName(context.platform, real, known, real) ?? (await overlapByIdentity(candidate, folders))
}

/**
 * The identity of an existing file or folder: its volume and its file number, or null when it cannot
 * be read or the file system gives no number (0). Two paths with the same identity name the same
 * folder, whatever their form: `\\localhost\C$\…` or `\\127.0.0.1\C$\…` (the administrative share,
 * whose real path keeps that form) and `C:\…` (audit of wave 11, AUD-C-01).
 */
async function identityOf(file: string): Promise<string | null> {
  try {
    const found = await stat(file, { bigint: true })
    return found.ino === 0n ? null : `${found.dev}:${found.ino}`
  } catch {
    return null
  }
}

/** The identities of `file`, when it exists, and of each of its existing parents, up to the root. */
async function identitiesUpFrom(file: string): Promise<string[]> {
  const chain: string[] = []
  for (let current = path.resolve(file); ;) {
    chain.push(current)
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }
  const identities = await Promise.all(chain.map(identityOf))
  return identities.filter((identity): identity is string => identity !== null)
}

/**
 * By the identity of the files (reads the disk): `candidate` is inside a Minecraft folder when the
 * folder's identity is that of the candidate or of one of its parents; it holds one when its own
 * identity (it exists) is that of the folder or of one of the folder's parents. Only existing
 * folders have an identity, so a missing Minecraft folder or candidate is no match here.
 */
async function overlapByIdentity(
  candidate: string,
  folders: readonly string[],
): Promise<MinecraftFolderOverlap | null> {
  const [candidateChain, own, folderIdentities] = await Promise.all([
    identitiesUpFrom(candidate),
    identityOf(candidate),
    Promise.all(folders.map(identityOf)),
  ])
  const inCandidateChain = new Set(candidateChain)
  const existing = folders.flatMap((folder, index) => {
    const identity = folderIdentities[index]
    return identity === null || identity === undefined ? [] : [{ folder, identity }]
  })
  const inside = existing.find((item) => inCandidateChain.has(item.identity))
  if (inside !== undefined) return { relation: 'inside', folder: inside.folder, realPath: null }
  if (own === null) return null
  const chains = await Promise.all(existing.map((item) => identitiesUpFrom(item.folder)))
  const holder = existing.find((_, index) => chains[index]?.includes(own) === true)
  return holder === undefined ? null : { relation: 'holds', folder: holder.folder, realPath: null }
}
