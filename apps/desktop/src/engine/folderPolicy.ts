// Where a library may live (audit of wave 07, #3). The window sends a folder path; the engine never
// trusts it to come from the folder picker. It refuses a network or device path, a drive root, the
// user's Minecraft folder and anything inside it (I-3: the user's installation is never written to),
// and the application's own configuration and data folders. The decision is pure; the engine adds
// the real path of the folder (links and junctions) before it writes anything. The usual places of
// the Minecraft folder are those of @mas/core (platform/minecraftFolder.ts), shared with the exports.
import { realpath } from 'node:fs/promises'
import path from 'node:path'
import {
  isSameOrInsideFolder,
  minecraftFolders,
  PATH_ENV,
  resolvePaths,
  type MasPaths,
  type PathContext,
} from '@mas/core'
import { EngineError } from './errors.ts'

export interface FolderPolicyContext {
  readonly platform: NodeJS.Platform
  readonly env: Readonly<Record<string, string | undefined>>
  readonly homeDir: string
  /** The application's own folders: configuration and data, those in use and the defaults. */
  readonly ownFolders: readonly string[]
  /** More places of the Minecraft folder: the real paths of the usual ones (links, short names). */
  readonly moreMinecraftFolders?: readonly string[]
}

export type FolderRefusalReason = 'network' | 'drive-root' | 'minecraft' | 'application'

export interface FolderRefusal {
  readonly reason: FolderRefusalReason
  /** The refused folder the candidate is in (Minecraft or application folder); null otherwise. */
  readonly within: string | null
}

const pathsOf = (platform: NodeJS.Platform) => (platform === 'win32' ? path.win32 : path.posix)

/** Why `candidate` (an absolute path) cannot hold a library; null when it can. */
export function libraryFolderRefusal(candidate: string, context: FolderPolicyContext): FolderRefusal | null {
  const p = pathsOf(context.platform)
  // \\host\share, \\?\UNC\host\share, \\?\C:\, \\.\device, //host/share: never a local folder of the user.
  if (context.platform === 'win32' && /^[\\/]{2}/.test(candidate)) return { reason: 'network', within: null }
  const resolved = p.resolve(candidate)
  if (p.parse(resolved).root === resolved) return { reason: 'drive-root', within: null }
  for (const folder of [...minecraftFolders(context), ...(context.moreMinecraftFolders ?? [])]) {
    if (isSameOrInsideFolder(context.platform, folder, resolved)) return { reason: 'minecraft', within: folder }
  }
  for (const folder of context.ownFolders) {
    if (isSameOrInsideFolder(context.platform, folder, resolved)) return { reason: 'application', within: folder }
  }
  return null
}

function refusalMessage(folder: string, refusal: FolderRefusal): string {
  switch (refusal.reason) {
    case 'network':
      return `${folder} cannot hold the library: it is a network or device path; choose a folder on a local drive`
    case 'drive-root':
      return `${folder} cannot hold the library: it is the root of a drive; choose a folder inside it`
    case 'minecraft':
      return `${folder} cannot hold the library: it is in the Minecraft folder ${refusal.within ?? ''}, which the studio never writes to`
    case 'application':
      return `${folder} cannot hold the library: it is in a folder of the application (${refusal.within ?? ''})`
  }
}

/** The real path of a folder that may not exist yet: that of its deepest existing parent, plus the rest. */
async function realFolder(folder: string): Promise<string | null> {
  const rest: string[] = []
  let current = path.resolve(folder)
  for (;;) {
    try {
      return path.join(await realpath(current), ...rest.reverse())
    } catch {
      const parent = path.dirname(current)
      if (parent === current) return null
      rest.push(path.basename(current))
      current = parent
    }
  }
}

/** The policy of this engine: its path context, the folders in use, and the default folders. */
async function policyOf(context: PathContext, paths: MasPaths, sameMachine: boolean): Promise<FolderPolicyContext> {
  const defaults = resolvePaths({
    ...context,
    env: {
      ...context.env,
      [PATH_ENV.configDir]: undefined,
      [PATH_ENV.dataDir]: undefined,
      [PATH_ENV.libraryDir]: undefined,
    },
  })
  const own = [paths.configDir.path, paths.dataDir.path, defaults.configDir.path, defaults.dataDir.path]
  const policy = { platform: context.platform, env: context.env, homeDir: context.homeDir, ownFolders: own }
  if (!sameMachine) return policy
  // The refused folders by their real path too: a short 8.3 name or a link must not hide them.
  const known = (items: readonly (string | null)[]) => items.filter((item): item is string => item !== null)
  const realOwn = known(await Promise.all(own.map(realFolder)))
  const realMinecraft = known(await Promise.all(minecraftFolders(policy).map(realFolder)))
  return { ...policy, ownFolders: [...new Set([...own, ...realOwn])], moreMinecraftFolders: realMinecraft }
}

/**
 * Refuses, with `folder-refused`, a folder that cannot hold a library. Checked on the path given,
 * then on its real path (a link or junction into the Minecraft folder is refused too).
 */
export async function assertLibraryFolder(context: PathContext, paths: MasPaths, folder: string): Promise<void> {
  const sameMachine = context.platform === process.platform
  const policy = await policyOf(context, paths, sameMachine)
  const refusal = libraryFolderRefusal(folder, policy)
  if (refusal !== null)
    throw new EngineError('folder-refused', refusalMessage(folder, refusal), `reason: ${refusal.reason}`)
  if (!sameMachine) return
  const real = await realFolder(folder)
  if (real === null) return
  const realRefusal = libraryFolderRefusal(real, policy)
  if (realRefusal !== null) {
    throw new EngineError(
      'folder-refused',
      refusalMessage(folder, realRefusal),
      `reason: ${realRefusal.reason}\nreal path: ${real}`,
    )
  }
}
