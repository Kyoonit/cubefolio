// What `mas packs`, `mas mods`, `mas environment` and the commands that prepare a collection's game
// share (waves U6A, U6B): the pack and mod stores of the data folder, the client jar of a version when
// it is installed, what the game of a version gives mods (ModGame), the instance an environment launches
// the game in, the environment of a collection resolved and checked before any launch, and the codes and
// advice of the errors of environments. No engine logic: every rule is a call to @mas/core
// (environments/, workflows/environment.ts).
import { lstat, readdir, readFile, stat } from 'node:fs/promises'
import {
  packFormatText,
  type AgentLoader,
  type ModCheck,
  type ModChecks,
  type ModRef,
  type ModSupport,
  type PackCompatibility,
  type PackFormatRange,
  type PackMetadata,
  type ResourcePackRef,
} from '@mas/contracts'
import {
  agentModIdOf,
  createModStore,
  createPackStore,
  dataFolders,
  describeModCheck,
  EnvironmentError,
  environmentId,
  type EnvironmentInstance,
  type InstanceEnvironment,
  javaRequirementOf,
  type Logger,
  ModImportError,
  type ModGame,
  ModLayerError,
  ModRecordError,
  type ModStore,
  openEnvironmentLayers,
  openModLayers,
  PackImportError,
  PackLayerError,
  PackPatternError,
  PackRecordError,
  type PackStore,
  resolveEnvironment,
  type ResolvedEnvironment,
  safeJoin,
  storePaths,
  VersionPackFormatError,
} from '@mas/core'

/** The packs kept under <data>/environments/packs/ (D-210). */
export function packStoreOf(dataDir: string, logger?: Logger): PackStore {
  return createPackStore({ dataDir, ...(logger === undefined ? {} : { logger }) })
}

/** Wave U6B (D-220): the Fabric mods kept under <data>/environments/mods/. */
export function modStoreOf(dataDir: string, logger?: Logger): ModStore {
  return createModStore({ dataDir, ...(logger === undefined ? {} : { logger }) })
}

/** What ModGame needs of a version's agent entry (agents/dist/agents.json). */
export interface AgentOfVersion {
  readonly family: string
  readonly loader: { readonly kind: AgentLoader; readonly version: string }
}

/**
 * What the game of `version` gives mods (D-222), as the engine builds it (apps/desktop/src/engine,
 * lot E1): the family and the loader of the agent built for the version, the major of its Java runtime
 * (`javaVersion.majorVersion` of the version file; null while it is not installed) and the agent's own
 * mod id (agentModIdOf: it is in mods/ next to the user's). null when no agent is built for the
 * version, or for a family without a capture agent of ours (agentModIdOf throws for it): such a
 * version takes no mod. Kept equal to the engine's modGameOf (apps/desktop/src/engine/backend.ts).
 */
export function modGameOf(version: string, agent: AgentOfVersion | null, javaMajor: number | null): ModGame | null {
  if (agent === null) return null
  let agentModId: string
  try {
    agentModId = agentModIdOf(agent.family)
  } catch {
    return null
  }
  return {
    version,
    family: agent.family,
    loader: { kind: agent.loader.kind, version: agent.loader.version },
    javaMajor,
    agentModId,
  }
}

/**
 * The ModGame of `version` without preparing it (`mas environment`): the agent listed for the version in
 * agents.json (not verified: nothing is launched here), and the Java of its version file when installed.
 */
export async function versionModGame(
  agents: { readonly agents: readonly (AgentOfVersion & { readonly gameVersions: readonly string[] })[] },
  dataDir: string,
  version: string,
): Promise<ModGame | null> {
  const agent = agents.agents.find((entry) => entry.gameVersions.includes(version)) ?? null
  return modGameOf(version, agent, agent === null ? null : await installedJavaMajor(dataDir, version))
}

/**
 * The Java major a version's file asks for (`javaVersion.majorVersion`; 8 for the old files without the
 * field), or null while the version file is not installed or cannot be read. Nothing is downloaded.
 */
export async function installedJavaMajor(dataDir: string, version: string): Promise<number | null> {
  let file: string
  try {
    file = storePaths(dataFolders(dataDir).store).versionJson(version)
  } catch {
    return null // an id the store cannot hold: never installed
  }
  try {
    return javaRequirementOf(JSON.parse(await readFile(file, 'utf8'))).majorVersion
  } catch {
    return null
  }
}

/**
 * The client jar of `version` in the store when it is there, else null: its pack format from 1.14
 * (environments/packFormats.ts). Nothing is downloaded; a damaged jar says so when it is read.
 */
export async function installedClientJar(dataDir: string, version: string): Promise<string | null> {
  const jar = storePaths(dataFolders(dataDir).store).clientJar(version)
  const info = await stat(jar).catch(() => null)
  return info?.isFile() === true ? jar : null
}

/** Bytes of the regular files under `dir`; a link is never followed (it counts for nothing). */
async function folderBytes(dir: string): Promise<number> {
  const info = await lstat(dir).catch(() => null)
  if (info === null || info.isSymbolicLink()) return 0
  if (info.isFile()) return info.size
  if (!info.isDirectory()) return 0
  let bytes = 0
  for (const name of await readdir(dir)) bytes += await folderBytes(safeJoin(dir, name))
  return bytes
}

/**
 * The instance of the environment of `refs` and `mods` for `version` (`<version>__<family>__<env-id>`,
 * D-215, D-223) and its disk use; null without packs nor mods (the game alone keeps the shared
 * instance) or when it was never prepared. The command line does not choose the agent family without
 * the version catalog, so the folder is found by its version and its environment id; if several
 * families left one, the first by name is shown.
 */
export async function environmentInstance(
  dataDir: string,
  version: string,
  refs: readonly ResourcePackRef[],
  mods: readonly ModRef[] = [],
): Promise<EnvironmentInstance | null> {
  if (refs.length === 0 && mods.length === 0) return null
  const suffix = `__${environmentId(refs, mods)}`
  const instances = dataFolders(dataDir).instances
  const names = await readdir(instances).catch(() => [] as string[])
  const id = names.sort().find((name) => name.startsWith(`${version}__`) && name.endsWith(suffix))
  if (id === undefined) return null
  const dir = safeJoin(instances, id)
  if ((await lstat(dir)).isSymbolicLink()) return null
  return { id, bytes: await folderBytes(dir) }
}

/**
 * What the instance manager needs of a resolved environment (D-215). `acceptIncompatible` only for a
 * pack the version's game itself takes as made for another version (`partial`): from 1.13 the game
 * skips a compatible pack listed in `incompatibleResourcePacks` (lot C, Options.loadSelectedResourcePacks).
 * Wave U6B (D-223): the mods' kept jars, each checked by its SHA-256 when copied into mods/; the key is
 * absent without mods, so a packs-only instance is asked exactly as in U6A.
 */
export function instanceEnvironmentOf(environment: ResolvedEnvironment): InstanceEnvironment {
  const mods = environment.mods ?? []
  return {
    id: environment.id,
    resourcePacks: environment.packs.map((pack) => ({
      path: pack.zipPath,
      sha256: pack.record.sha256,
      acceptIncompatible: pack.compatibility.verdict === 'partial',
    })),
    ...(mods.length === 0 ? {} : { mods: mods.map((mod) => ({ path: mod.jarPath, sha256: mod.record.sha256 })) }),
  }
}

/** Wave U6B: the collection's mods and what the version's game gives them, for collectionEnvironment. */
export interface CollectionMods {
  readonly refs: readonly ModRef[]
  /** null: no agent for the version (refused `mods-not-supported` when there are mods). */
  readonly game: ModGame | null
}

/** The ModGame of a version without agent: no family, no loader (checkMods says `mods-not-supported`). */
const noAgentGame = (version: string): ModGame => ({
  version,
  family: null,
  loader: null,
  javaMajor: null,
  agentModId: null,
})

/**
 * The environment a collection renders with at `version` (its `profile.resourcePacks`, top first, and
 * wave U6B its `profile.mods`, a set), resolved after the version is prepared (its client jar gives the
 * pack format), then each pack opened once as a layer and closed (D-217), and the mods' layers too when
 * the game reads their assets (D-224): a pack that is missing, refused by the version, not accepted, or
 * whose filter or overlays cannot be read stops here, with its name, before any game is launched; so
 * does a mod missing, never approved (D-225), or any check of the mods that is an error (D-222,
 * EnvironmentError with every check). null without packs nor mods: the game alone, exactly as before.
 */
export async function collectionEnvironment(
  dataDir: string,
  refs: readonly ResourcePackRef[],
  version: string,
  clientJar: string,
  logger?: Logger,
  mods?: CollectionMods,
): Promise<ResolvedEnvironment | null> {
  const modInput =
    mods === undefined || mods.refs.length === 0
      ? undefined
      : { store: modStoreOf(dataDir, logger), refs: mods.refs, game: mods.game ?? noAgentGame(version) }
  const environment = await resolveEnvironment(packStoreOf(dataDir, logger), refs, version, clientJar, modInput)
  if (environment === null) return null
  for (const pack of environment.packs) {
    let opened
    try {
      opened = await openEnvironmentLayers({ id: environment.id, version: environment.version, packs: [pack] })
    } catch (error) {
      if (error instanceof PackLayerError) throw error
      throw new PackLayerError(
        pack,
        `the pack ${pack.record.name} (${pack.record.sha256}) cannot be opened: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      )
    }
    await opened.close()
  }
  // D-224: the mods are layers only when a mod loads mod resources; openModLayers names the mod it
  // cannot read (ModLayerError) and closes what it opened.
  if (environment.modResourcesLoaded === true && (environment.mods ?? []).length > 0) {
    await (await openModLayers(environment.mods ?? [])).close()
  }
  return environment
}

// ---- Errors -------------------------------------------------------------------------------------------

/**
 * The code an error of environments is shown with, as the window shows it (B2's point: never a
 * generic `environment`): EnvironmentError its problem, PackImportError its code; the errors without a
 * code get one here. null for any other error.
 */
export function environmentErrorCode(error: unknown): string | null {
  if (error instanceof EnvironmentError) return error.problem
  if (error instanceof PackImportError) return error.code
  if (error instanceof ModImportError) return error.code
  if (error instanceof PackLayerError) return 'pack-unreadable'
  if (error instanceof ModLayerError) return 'mod-unreadable'
  if (error instanceof PackPatternError) return 'pack-pattern'
  if (error instanceof VersionPackFormatError) return 'version-format-unreadable'
  if (error instanceof PackRecordError) return 'pack-record-unreadable'
  if (error instanceof ModRecordError) return 'mod-record-unreadable'
  return null
}

/** The codes of environmentErrorCode for errors that reach the command line by name only (the queue's outcomes). */
export const ENVIRONMENT_ERROR_CODES_BY_NAME: Readonly<Partial<Record<string, string>>> = {
  PackLayerError: 'pack-unreadable',
  ModLayerError: 'mod-unreadable',
  PackPatternError: 'pack-pattern',
  VersionPackFormatError: 'version-format-unreadable',
  PackRecordError: 'pack-record-unreadable',
  ModRecordError: 'mod-record-unreadable',
}

/** Names of the errors of environments: their code is printed in brackets before their message. */
export const ENVIRONMENT_ERROR_NAMES: ReadonlySet<string> = new Set([
  'EnvironmentError',
  'PackImportError',
  'ModImportError',
  ...Object.keys(ENVIRONMENT_ERROR_CODES_BY_NAME),
])

/** The collection an error of environments came from, when known: the advice then gives the whole command. */
export interface EnvironmentErrorContext {
  readonly collectionId: string
  /** Its `profile.resourcePacks`, top first. */
  readonly resourcePacks: readonly ResourcePackRef[]
}

/**
 * What to do about an error of environments, or null when the message says enough. A pack not accepted
 * for the version an update moves to (D-216: an acceptance is a standing permission, also given ahead
 * on a pack the collection's own version calls compatible) gets the full `mas environment set` that
 * accepts it, the other packs and acceptances unchanged, when the collection is known.
 */
export function environmentErrorAdvice(error: unknown, context?: EnvironmentErrorContext): string | null {
  if (error instanceof EnvironmentError) {
    const sha = error.pack?.sha256.slice(0, 12) ?? '<sha256>'
    switch (error.problem) {
      case 'pack-missing':
        return `import it again (mas packs import <zip or folder>), or leave it out (mas environment set)`
      case 'pack-incompatible':
        return `leave it out (mas environment set): the game of ${error.version} cannot use it`
      case 'pack-not-accepted': {
        const pack = error.pack
        if (
          context === undefined ||
          pack === null ||
          !context.resourcePacks.some((ref) => ref.sha256 === pack.sha256)
        ) {
          return `accept it by writing ${sha}:accept in mas environment set --packs, or leave it out`
        }
        const packs = context.resourcePacks
          .map(
            (ref) => `${shortSha(ref.sha256)}${ref.allowIncompatible || ref.sha256 === pack.sha256 ? ':accept' : ''}`,
          )
          .join(',')
        return (
          `accept it for ${error.version} and any version that calls it made for another: ` +
          `mas environment set --collection ${context.collectionId} --packs ${packs} --yes (the same packs, so nothing is ` +
          `rendered again for it), or leave it out`
        )
      }
      case 'texture-packs':
        return 'a collection of Minecraft 1.0 to 1.5.2 renders with the game alone (D-213)'
      case 'too-many-packs':
        return 'leave packs out with mas environment set'
      case 'version-format-unknown':
        return `install the version first: mas versions install ${error.version}`
      // Wave U6B (D-222, D-225).
      case 'mods-not-supported':
        return `leave the mods out: mas environment set --collection ${context?.collectionId ?? '<id>'} --no-mods --yes`
      case 'mod-missing':
        return 'import the same jar again (mas mods import <jar>), or leave the mod out (mas environment set --mod)'
      case 'mod-not-approved':
        return (
          `confirm the environment again to read the warning and approve its mods: ` +
          `mas environment set --collection ${context?.collectionId ?? '<id>'} --yes`
        )
      case 'mod-checks':
        return `every check and what to do: mas environment checks --collection ${context?.collectionId ?? '<id>'}`
    }
  }
  if (error instanceof ModImportError) return modImportAdvice(error)
  if (error instanceof PackImportError) {
    switch (error.code) {
      case 'not-a-zip':
        return 'give a ZIP file, or a folder (found by itself, or with --folder)'
      case 'not-a-folder':
        return 'give the folder that holds pack.mcmeta, or leave --folder out for a ZIP file'
      case 'nested-folder':
        return `pack.mcmeta is inside ${error.entry ?? 'a folder'}: import that folder, or a ZIP of it`
      case 'no-pack-mcmeta':
        return 'a resource pack has pack.mcmeta at its root'
      case 'encrypted':
        return 'save the archive again without a password'
      case 'corrupt':
        return 'the archive is damaged: download it again'
      case 'link':
        return 'give the file or the folder itself, not a link to it'
      case 'cancelled':
        return 'nothing was kept'
      default:
        return null
    }
  }
  if (error instanceof PackLayerError) return 'import the pack again, or leave it out (mas environment set)'
  if (error instanceof ModLayerError)
    return 'import the mod again (mas mods import <jar>), or leave it out (mas environment set)'
  if (error instanceof VersionPackFormatError) {
    return `its client jar is damaged: mas versions install ${error.version} checks it again`
  }
  return null
}

/** What to do about a jar refused at import (D-220), or null when the message says enough. */
export function modImportAdvice(error: Pick<ModImportError, 'code' | 'loader'>): string | null {
  switch (error.code) {
    case 'not-found':
      return 'check the path of the jar'
    case 'not-a-jar':
      return 'give the .jar file of a Fabric mod'
    case 'unreadable':
      return 'check that the file can be read (not opened by another program)'
    case 'encrypted':
      return 'the jar is protected by a password: Cubefolio reads only plain jars'
    case 'corrupt':
      return 'the jar is damaged: download it again from its author'
    case 'no-mod-metadata':
      return 'a Fabric mod has fabric.mod.json at the root of its jar'
    case 'invalid-mod-metadata':
      return 'Fabric Loader would refuse this fabric.mod.json too: use another build of the mod'
    case 'loader-not-supported':
      // The store's sentence already says that only Fabric mods are supported for now (U6B R wording).
      return 'use the Fabric build of the mod if its author makes one'
    case 'nested-jar':
      return 'the jar is incomplete: download it again from its author'
    case 'cancelled':
      return 'nothing was kept'
    default:
      return null
  }
}

/**
 * `message; advice`, or the message alone. A message that ends a sentence (a check's paragraph ends with
 * a full stop) loses it, so the line never reads ".;" (U6B R wording).
 */
export function withAdvice(message: string, advice: string | null): string {
  if (advice === null) return message
  return `${message.endsWith('.') ? message.slice(0, -1) : message}; ${advice}`
}

/** `[code] message; advice` for an error of environments, else null. */
export function explainEnvironmentError(
  error: unknown,
  message: string,
  context?: EnvironmentErrorContext,
): string | null {
  const code = environmentErrorCode(error)
  if (code === null) return null
  const advice = environmentErrorAdvice(error, context)
  return `[${code}] ${withAdvice(message, advice)}`
}

// ---- Text ---------------------------------------------------------------------------------------------

/** The 12 first hexadecimal digits of a SHA-256: what `pack-<12 hex>` source ids carry. */
export const shortSha = (sha256: string): string => sha256.slice(0, 12)

/**
 * The checks of mods (D-222), one paragraph each with its level and code first (describeModCheck says
 * the problem, the file, what is expected and found, the effect on the images and what to do), errors
 * first as checkMods sorts them. '' without checks.
 */
export function modChecksText(checks: ModChecks, indent = '  '): string {
  return checks.checks.map((check) => `${indent}${check.level} [${check.code}] ${describeModCheck(check)}\n`).join('')
}

/** One line for the checks: whether a generation may launch, and how many errors, warnings, notes. */
export function modChecksSummary(checks: ModChecks): string {
  const count = (level: ModCheck['level']) => checks.checks.filter((check) => check.level === level).length
  const [errors, warnings, infos] = [count('error'), count('warning'), count('info')]
  if (checks.checks.length === 0) return 'no problem found: a generation may launch the game'
  return (
    `${checks.launchable ? 'a generation may launch the game' : 'a generation is refused before any launch'} ` +
    `(${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'}, ${infos} note${infos === 1 ? '' : 's'})`
  )
}

/** What a version gives mods (EnvironmentView `modSupport`), in one line. */
export function modSupportText(support: ModSupport, version: string): string {
  if (!support.supported) {
    if (support.family === null) return `none: no capture agent is built for ${version}`
    const loader = support.loader === null ? '' : ` (it runs ${support.loader.kind} ${support.loader.version})`
    return `none: the capture agent of ${version}, family ${support.family}, does not run Fabric Loader${loader}`
  }
  const loader = support.loader === null ? 'Fabric Loader' : `Fabric Loader ${support.loader.version}`
  const java = support.java === null ? `Java not known yet (install ${version} first)` : `Java ${support.java}`
  // The caller writes the "Fabric mods:" label (it was printed twice, U6B R).
  return `${loader}, family ${support.family ?? '?'}, ${java}`
}

function rangeText(range: PackFormatRange): string {
  const min = packFormatText(range.min)
  const max = packFormatText(range.max)
  return min === max ? min : `${min} to ${max}`
}

/** What a pack.mcmeta declares about formats, overlays and filters, in one line. */
export function declaredFormatsText(metadata: PackMetadata): string {
  const parts: string[] = []
  if (metadata.packFormat !== null) parts.push(`pack_format ${metadata.packFormat}`)
  if (metadata.supportedFormats !== null) parts.push(`supported_formats ${rangeText(metadata.supportedFormats)}`)
  if (metadata.formatRange !== null) parts.push(`min_format to max_format ${rangeText(metadata.formatRange)}`)
  if (parts.length === 0) parts.push('no format')
  if (metadata.overlays.length > 0) parts.push(`${metadata.overlays.length} overlay(s)`)
  if (metadata.filter.length > 0) parts.push(`${metadata.filter.length} filter pattern(s)`)
  return parts.join('; ')
}

const REASONS: Readonly<Record<PackCompatibility['reason'], string>> = {
  'same-format': 'made for this version',
  'declared-range': 'declares a range of formats that holds this version',
  'older-format': 'made for an older version, loaded only once accepted',
  'newer-format': 'made for a newer version, loaded only once accepted',
  'unknown-format': "pack.mcmeta breaks this version's rules on formats, loaded only once accepted",
  'no-format': 'declares no format this version reads, never loaded',
  'texture-packs': 'this version uses texture packs, never loaded',
}

/** `partial: made for an older version… (pack 34, version 46)`, or "not checked" while the format is unknown. */
export function compatibilityText(compatibility: PackCompatibility | null, version: string): string {
  if (compatibility === null) return `not checked: install ${version} first (mas versions install ${version})`
  const formats = [
    ...(compatibility.packFormats === null ? [] : [`pack ${rangeText(compatibility.packFormats)}`]),
    ...(compatibility.versionFormat === null ? [] : [`version ${packFormatText(compatibility.versionFormat)}`]),
  ]
  return `${compatibility.verdict}: ${REASONS[compatibility.reason]}${formats.length === 0 ? '' : ` (${formats.join(', ')})`}`
}
