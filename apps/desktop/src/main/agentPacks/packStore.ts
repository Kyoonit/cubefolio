// The installed agents packs (D-247), in the data folder, never in the library nor in the
// application's resources:
//   <data>/agent-packs/<appVersion>/<stamp>/    agents.json (the exact bytes signed), agents.json.sig,
//                                               and every jar it lists
// <stamp> is the pack's generatedAt in UTC with `-` for `:` and `.` (2026-12-10T08-00-00-000Z), so
// that the newest sorts last. A pack is written in `.tmp-*` beside it, every file checked, then the
// folder is renamed: a pack folder is complete or absent. At every start the newest folder of this
// version is checked again in full (checkPack, then each jar's SHA-256 and size) before the engine is
// given it; a folder that fails is not used: the bundled agents are, with the reason kept for the
// window. Only the folder in use is kept: older packs, a pack that failed, leftovers of an
// installation and the packs of other application versions are removed at start and after the
// engine moved to another pack (they can never be used again; a pack can be installed again).
// A link or junction is never followed: when the packs folder or the version folder is one, no pack is
// read, written or removed there (the bundled agents are used), and an entry that is one is left alone.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import {
  AGENTS_MANIFEST_FILE_NAME,
  AGENTS_PACK_FILES,
  AGENTS_PACK_LIMITS,
  AgentsManifestSchema,
  RELEASE_VERSION_PATTERN,
  type AgentsManifest,
} from '@mas/contracts'
import type { AgentsPackError, AgentsPackErrorCode } from '@mas/contracts/ipc'
import { safeJoin } from '@mas/core/safePath'
import { checkPack, sha256Hex, type PackCheck, type PackRules } from './packCheck.ts'
import type { PlannedJar } from './packPlan.ts'

/** The folder of the packs in the data folder (docs/ARCHITECTURE.md, section 4). */
export const PACKS_FOLDER = 'agent-packs'
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/
const TEMP_PREFIX = '.tmp-'

export class PackInstallError extends Error {
  readonly code: AgentsPackErrorCode

  constructor(code: AgentsPackErrorCode, message: string) {
    super(message)
    this.name = 'PackInstallError'
    this.code = code
  }
}

export function packsRoot(dataDir: string): string {
  return path.join(dataDir, PACKS_FOLDER)
}

/** The folder of the packs of one application version (a release version: a safe folder name). */
export function versionFolder(dataDir: string, appVersion: string): string {
  if (!RELEASE_VERSION_PATTERN.test(appVersion)) throw new Error(`${appVersion} is not a release version`)
  return path.join(packsRoot(dataDir), appVersion)
}

/** The folder name of a pack: its generatedAt in UTC, sortable, without `:`. */
export function stampOf(generatedAt: string): string {
  return new Date(Date.parse(generatedAt)).toISOString().replace(/[:.]/g, '-')
}

export interface BundledAgents {
  readonly dir: string
  readonly manifest: AgentsManifest
  /** SHA-256 of the agents.json read: the engine is given it and refuses another manifest. */
  readonly sha256: string
}

/** The agents of the installer (resources/agents): their manifest. Throws when it is missing or invalid. */
export async function readBundled(dir: string): Promise<BundledAgents> {
  const bytes = await readFile(path.join(dir, AGENTS_MANIFEST_FILE_NAME))
  return { dir, manifest: AgentsManifestSchema.parse(JSON.parse(bytes.toString('utf8'))), sha256: sha256Hex(bytes) }
}

async function sha256OfFile(file: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash)
  return hash.digest('hex')
}

/** Why one jar of a folder is not the one the manifest lists; null when it is. */
async function jarProblem(dir: string, file: string, sha256: string, size: number): Promise<string | null> {
  let target: string
  try {
    target = safeJoin(dir, file)
    const info = await stat(target)
    if (!info.isFile()) return `${file} is missing`
    if (info.size !== size) return `${file} has ${String(info.size)} bytes, agents.json says ${String(size)}`
  } catch {
    return `${file} is missing`
  }
  try {
    return (await sha256OfFile(target)) === sha256 ? null : `${file} does not match its SHA-256 in agents.json`
  } catch {
    return `${file} could not be read`
  }
}

/** A pack folder checked in full: the manifest and its signature (checkPack), then every jar. */
export async function verifyPackFolder(dir: string, rules: PackRules): Promise<PackCheck> {
  let bytes: Buffer
  let signature: string
  try {
    const manifestFile = path.join(dir, AGENTS_PACK_FILES.manifest)
    if ((await stat(manifestFile)).size > AGENTS_PACK_LIMITS.manifestBytes) {
      return { ok: false, error: { code: 'manifest', message: 'agents.json is too large' } }
    }
    bytes = await readFile(manifestFile)
    signature = await readFile(path.join(dir, AGENTS_PACK_FILES.signature), 'utf8')
  } catch {
    return { ok: false, error: { code: 'manifest', message: 'agents.json or its signature is missing' } }
  }
  const check = checkPack(bytes, signature, rules)
  if (!check.ok) return check
  const seen = new Set<string>()
  for (const agent of check.manifest.agents) {
    const { file, sha256, size } = agent.jar
    if (seen.has(file)) continue
    seen.add(file)
    const problem = await jarProblem(dir, file, sha256, size)
    if (problem !== null) return { ok: false, error: { code: 'jar', message: problem } }
  }
  return check
}

export interface AgentsChoice {
  /** The folder the engine reads its agents from. */
  readonly dir: string
  readonly source: 'bundled' | 'pack'
  readonly manifest: AgentsManifest
  /**
   * SHA-256 of the agents.json checked (its signature, for a pack): given to the engine at every
   * start, which compares the bytes it reads with it before it uses them (D-247).
   */
  readonly sha256: string
  /** The newest installed pack failed its check: why (the bundled agents are used). */
  readonly fallback: AgentsPackError | null
}

/** The entries of a folder that are not links or junctions (those are never followed nor removed). */
async function listOwnEntries(dir: string, log?: (message: string) => void): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.isSymbolicLink()) log?.(`left alone: ${path.join(dir, entry.name)} is a link`)
    }
    return entries.filter((entry) => !entry.isSymbolicLink()).map((entry) => entry.name)
  } catch {
    return []
  }
}

/**
 * The packs folder or the version folder that is not a plain folder (a link, a junction, a file),
 * or null when both are plain folders or absent. Packs are never read, written or removed through one.
 */
async function linkedFolder(dataDir: string, appVersion: string): Promise<string | null> {
  for (const folder of [packsRoot(dataDir), versionFolder(dataDir, appVersion)]) {
    try {
      const info = await lstat(folder)
      if (info.isSymbolicLink() || !info.isDirectory()) return folder
    } catch {
      return null // absent: nothing below it either
    }
  }
  return null
}

const linkedMessage = (folder: string) =>
  `${folder} is a link or not a folder: agents packs are never read, written or removed through it`

/** Throws PackInstallError(disk) when the packs folder or the version folder is a link. */
async function assertPlainFolders(dataDir: string, appVersion: string): Promise<void> {
  const linked = await linkedFolder(dataDir, appVersion)
  if (linked !== null) throw new PackInstallError('disk', linkedMessage(linked))
}

/**
 * Removes every pack but `keep` (a stamp of this version, or null for none): older packs, a pack
 * that failed, leftovers of an installation, the packs of other application versions. Never fails:
 * what cannot be removed now is logged and removed at a later start.
 */
export async function removeOtherPacks(
  dataDir: string,
  appVersion: string,
  keep: string | null,
  log?: (message: string, detail?: unknown) => void,
): Promise<void> {
  const root = packsRoot(dataDir)
  const remove = async (target: string): Promise<void> => {
    try {
      await rm(target, { recursive: true, force: true, maxRetries: 3 })
    } catch (error) {
      log?.(`an agents pack could not be removed: ${target}`, error instanceof Error ? error.message : error)
    }
  }
  const linked = await linkedFolder(dataDir, appVersion)
  if (linked !== null) {
    log?.(`agents packs left alone: ${linkedMessage(linked)}`)
    // The packs folder itself is a link: nothing below it is ours to remove.
    if (linked === root) return
  }
  const say = (message: string) => log?.(message)
  for (const name of await listOwnEntries(root, say)) {
    if (name !== appVersion) await remove(path.join(root, name))
  }
  if (linked !== null) return
  const versionDir = versionFolder(dataDir, appVersion)
  for (const name of await listOwnEntries(versionDir, say)) {
    if (name !== keep) await remove(path.join(versionDir, name))
  }
}

/**
 * The agents the engine is given at start: the newest pack of this version when it passes every
 * check, the bundled agents otherwise. Then everything but the folder in use is removed.
 */
export async function chooseAgents(options: {
  readonly dataDir: string
  readonly appVersion: string
  readonly bundled: BundledAgents
  readonly rules: PackRules
  readonly log?: ((message: string, detail?: unknown) => void) | undefined
}): Promise<AgentsChoice> {
  const { dataDir, appVersion, bundled, rules, log } = options
  const versionDir = versionFolder(dataDir, appVersion)
  const bundledChoice: AgentsChoice = {
    dir: bundled.dir,
    source: 'bundled',
    manifest: bundled.manifest,
    sha256: bundled.sha256,
    fallback: null,
  }
  const linked = await linkedFolder(dataDir, appVersion)
  if (linked !== null) {
    log?.(`the installed agents packs are not used: ${linkedMessage(linked)}`)
    return { ...bundledChoice, fallback: { code: 'disk', message: linkedMessage(linked) } }
  }
  const stamps = (await listOwnEntries(versionDir)).filter((name) => STAMP.test(name)).sort()
  const newest = stamps.at(-1)
  let choice: AgentsChoice = bundledChoice
  if (newest !== undefined) {
    const dir = path.join(versionDir, newest)
    const check = await verifyPackFolder(dir, rules)
    if (check.ok && stampOf(check.manifest.generatedAt) === newest) {
      choice = { dir, source: 'pack', manifest: check.manifest, sha256: check.sha256, fallback: null }
    } else {
      const error = check.ok
        ? { code: 'manifest' as const, message: 'the folder of the pack does not match its date' }
        : check.error
      log?.(`the installed agents pack ${newest} is not used: ${error.message}`)
      choice = { ...choice, fallback: error }
    }
  }
  await removeOtherPacks(dataDir, appVersion, choice.source === 'pack' ? path.basename(choice.dir) : null, log)
  return choice
}

async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (attempt >= 8 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw error
      await new Promise((done) => setTimeout(done, 100 * attempt))
    }
  }
}

export interface InstallInput {
  readonly dataDir: string
  readonly appVersion: string
  /** The exact bytes checked by checkPack, and the signature text checked with them. */
  readonly manifestBytes: Uint8Array
  readonly signatureText: string
  readonly manifest: AgentsManifest
  readonly jars: readonly PlannedJar[]
  readonly bundledDir: string
  /** The folder the engine uses now: never replaced (a pack is installed only when it is newer). */
  readonly inUseDir: string
  /** Downloads one jar of the release, at most `size` bytes (packFetch.ts). */
  readonly download: (file: string, size: number) => Promise<Uint8Array>
  readonly rules: PackRules
  readonly onProgress?: (done: number, total: number) => void
}

/**
 * Writes a checked pack: a temporary folder receives agents.json, its signature and every jar (each
 * one checked against the manifest as soon as it is read, a copy of the bundled agents included),
 * the folder is checked again in full, then renamed to its stamp. Returns the pack's folder. On any
 * failure the temporary folder is removed and nothing else changed.
 */
export async function installPack(input: InstallInput): Promise<string> {
  const versionDir = versionFolder(input.dataDir, input.appVersion)
  let temp: string
  await assertPlainFolders(input.dataDir, input.appVersion)
  try {
    await mkdir(versionDir, { recursive: true })
    await assertPlainFolders(input.dataDir, input.appVersion)
    temp = await mkdtemp(path.join(versionDir, TEMP_PREFIX))
  } catch (error) {
    if (error instanceof PackInstallError) throw error
    throw new PackInstallError('disk', `the agents could not be written: ${describe(error)}`)
  }
  try {
    await writeFile(path.join(temp, AGENTS_PACK_FILES.manifest), input.manifestBytes)
    await writeFile(path.join(temp, AGENTS_PACK_FILES.signature), input.signatureText, 'utf8')
    let done = 0
    input.onProgress?.(done, input.jars.length)
    for (const jar of input.jars) {
      const bytes =
        jar.from === 'bundle' && jar.bundledFile !== null
          ? await readFile(safeJoin(input.bundledDir, jar.bundledFile)).catch(() => {
              throw new PackInstallError('jar', `${jar.file} could not be copied from the installed agents`)
            })
          : await input.download(jar.file, jar.size)
      if (bytes.length !== jar.size || sha256Hex(bytes) !== jar.sha256) {
        throw new PackInstallError(
          'jar',
          `${jar.file} does not match its SHA-256 and size in agents.json${jar.from === 'bundle' ? ' (copy of the installed agents)' : ''}`,
        )
      }
      await writeFile(safeJoin(temp, jar.file), bytes)
      done += 1
      input.onProgress?.(done, input.jars.length)
    }
    const check = await verifyPackFolder(temp, input.rules)
    if (!check.ok) throw new PackInstallError(check.error.code, check.error.message)
    const final = path.join(versionDir, stampOf(check.manifest.generatedAt))
    if (path.resolve(final) === path.resolve(input.inUseDir)) {
      throw new PackInstallError('older', 'these agents are the ones in use')
    }
    await rm(final, { recursive: true, force: true, maxRetries: 3 })
    await renameWithRetry(temp, final)
    return final
  } catch (error) {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
    if (error instanceof PackInstallError) throw error
    const code = (error as NodeJS.ErrnoException | null)?.code
    if (typeof code === 'string')
      throw new PackInstallError('disk', `the agents could not be written: ${describe(error)}`)
    throw error
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
