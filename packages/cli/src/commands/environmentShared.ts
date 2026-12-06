// What `mas packs`, `mas mods`, `mas environment` and the commands that prepare a collection's game
// share (waves U6A, U6B, U6C): the pack and mod stores of the data folder, the client jar of a version
// when it is installed, what the agents of a version give mods (ModGame, Fabric and NeoForge), the
// instance an environment launches the game in, the environment of a collection resolved and checked
// before any launch, and the codes and advice of the errors of environments. No engine logic: every rule is a call to @mas/core
// (environments/, workflows/environment.ts).
import { lstat, readdir, readFile, stat } from 'node:fs/promises'
import {
  packFormatText,
  type KeptModLoader,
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
  createModStore,
  createPackStore,
  dataFolders,
  describeModCheck,
  EnvironmentError,
  environmentId,
  type EnvironmentInstance,
  type FmlOrderContext,
  type InstanceEnvironment,
  javaRequirementOf,
  type Logger,
  ModImportError,
  type ModGame,
  type ModGameAgent,
  modGameOf,
  ModLayerError,
  ModRecordError,
  type ModStore,
  noModGame,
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

/** An agent entry of agents/dist/agents.json, as far as the ModGame of a version needs it. */
export type AgentOfVersion = ModGameAgent & { readonly gameVersions: readonly string[] }

/** What a version's agents give mods: its own agent (Fabric or Ornithe), and its NeoForge agent (wave U6C). */
export interface VersionModGames {
  readonly modGame: ModGame | null
  readonly neoforgeModGame: ModGame | null
}

/**
 * The agents listed for exactly `version` (as AgentCatalog.agentsOf: at most one per loader, D-228): its
 * own agent and its NeoForge agent, each null when there is none.
 */
export function agentsOfVersion<T extends AgentOfVersion>(
  agents: readonly T[],
  version: string,
): { readonly own: T | null; readonly neoforge: T | null } {
  const listed = agents.filter((entry) => entry.gameVersions.includes(version))
  return {
    own: listed.find((entry) => entry.loader.kind !== 'neoforge') ?? null,
    neoforge: listed.find((entry) => entry.loader.kind === 'neoforge') ?? null,
  }
}

/**
 * The ModGames of `version` without preparing it (`mas environment`), built by the engine's own
 * modGameOf (workflows/environment.ts, shared with the window since wave U6C): the agents listed for the
 * version in agents.json (not verified: nothing is launched here) and the Java of its version file when
 * installed. `neoforgeModGame`: the version's NeoForge agent's (D-228), for NeoForge mods.
 */
export async function versionModGames(
  agents: { readonly agents: readonly AgentOfVersion[] },
  dataDir: string,
  version: string,
): Promise<VersionModGames> {
  const { own, neoforge } = agentsOfVersion(agents.agents, version)
  const java = own === null && neoforge === null ? null : await installedJavaMajor(dataDir, version)
  return { modGame: modGameOf(version, own, java), neoforgeModGame: modGameOf(version, neoforge, java) }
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
 * families left one, the first by name is shown. Wave U6C: `loader` `neoforge` looks only at the
 * instances of the NeoForge families (`neoforge-*`, D-228), any other loader only at the others: a packs-only
 * environment has the same id under both agents.
 */
export async function environmentInstance(
  dataDir: string,
  version: string,
  refs: readonly ResourcePackRef[],
  mods: readonly ModRef[] = [],
  loader: KeptModLoader = 'fabric',
): Promise<EnvironmentInstance | null> {
  if (refs.length === 0 && mods.length === 0) return null
  const suffix = `__${environmentId(refs, mods)}`
  const prefix = `${version}__`
  const instances = dataFolders(dataDir).instances
  const names = await readdir(instances).catch(() => [] as string[])
  const id = names
    .sort()
    .find(
      (name) =>
        name.startsWith(prefix) &&
        name.endsWith(suffix) &&
        name.startsWith(`${prefix}neoforge-`) === (loader === 'neoforge'),
    )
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
  /** Wave U6C (D-231): the collection's loader (collectionModLoader); absent, Fabric as in U6B. */
  readonly loader?: KeptModLoader | undefined
  /** Wave U6C (D-234): what FancyModLoader's order of the mods needs of the NeoForge agent in mods/. */
  readonly order?: FmlOrderContext | undefined
}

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
  // The loader key only for NeoForge: a Fabric collection's input stays the U6B one.
  const modInput =
    mods === undefined || mods.refs.length === 0
      ? undefined
      : {
          store: modStoreOf(dataDir, logger),
          refs: mods.refs,
          game: mods.game ?? noModGame(version),
          ...(mods.loader === 'neoforge' ? { loader: mods.loader } : {}),
        }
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
  // cannot read (ModLayerError) and closes what it opened. Wave U6C (D-234): NeoForge always loads the
  // mods' assets, in FancyModLoader's order, which places the agent's jar by its name in mods/.
  if (environment.modResourcesLoaded === true && (environment.mods ?? []).length > 0) {
    const opened =
      environment.modLoader === 'neoforge'
        ? await openModLayers(environment.mods ?? [], 'neoforge', mods?.order ?? {})
        : await openModLayers(environment.mods ?? [])
    await opened.close()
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

/**
 * What to do about a jar refused at import (D-220; wave U6C, D-229, D-230), or null when the message says
 * enough. `message` tells a NeoForge descriptor's refusal from a Fabric one (the refusal names no loader
 * for `invalid-mod-metadata`).
 */
export function modImportAdvice(
  error: Pick<ModImportError, 'code' | 'loader'> & { readonly message?: string },
): string | null {
  switch (error.code) {
    case 'not-found':
      return 'check the path of the jar'
    case 'not-a-jar':
      return 'give the .jar file of a Fabric or NeoForge mod'
    case 'unreadable':
      return 'check that the file can be read (not opened by another program)'
    case 'encrypted':
      return 'the jar is protected by a password: Cubefolio reads only plain jars'
    case 'corrupt':
      return 'the jar is damaged: download it again from its author'
    case 'no-mod-metadata':
      return 'a Fabric mod has fabric.mod.json at the root of its jar, a NeoForge mod META-INF/neoforge.mods.toml'
    case 'invalid-mod-metadata':
      return /neoforge\.mods\.toml|toml/i.test(error.message ?? '')
        ? 'NeoForge would refuse this neoforge.mods.toml too: use another build of the mod'
        : 'Fabric Loader would refuse this fabric.mod.json too: use another build of the mod'
    case 'loader-not-supported':
      // The store's sentence already says that Forge is not supported, only Fabric and NeoForge (D-229).
      return 'use the NeoForge or Fabric build of the mod if its author makes one'
    case 'several-loaders':
      // D-230: which loader runs it is not Cubefolio's choice.
      return 'ask its author for the jar of one loader (its NeoForge or its Fabric build)'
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
export function modChecksText(checks: ModChecks, indent = '  ', loader: KeptModLoader = 'fabric'): string {
  // Wave U6C (D-231): the sentences of the loader the checks ran with (NeoForge's for a NeoForge list).
  return checks.checks
    .map((check) => `${indent}${check.level} [${check.code}] ${describeModCheck(check, loader)}\n`)
    .join('')
}

/** The name of a mod loader in the text: `Fabric` or `NeoForge` (wave U6C). */
export const loaderName = (loader: KeptModLoader): string => (loader === 'neoforge' ? 'NeoForge' : 'Fabric')

/** The loader that orders a collection's mods, as the text says it: `Fabric Loader`, `NeoForge`. */
export const orderingLoaderName = (loader: KeptModLoader): string =>
  loader === 'neoforge' ? 'NeoForge' : 'Fabric Loader'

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

/**
 * What a version gives mods (EnvironmentView `modSupport`), in one line. Wave U6C: for a NeoForge
 * collection (`modLoader`), what the version's NeoForge agent gives; the Fabric text is U6B's.
 */
export function modSupportText(support: ModSupport, version: string): string {
  if (support.modLoader === 'neoforge') {
    if (!support.supported) return `none: ${version} has no NeoForge capture agent`
    const java = support.java === null ? `Java not known yet (install ${version} first)` : `Java ${support.java}`
    return `NeoForge ${support.loader?.version ?? '?'}, family ${support.family ?? '?'}, ${java}`
  }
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

/**
 * Every loader the version launches mods with (ModSupport `loaders`, D-228), in one line:
 * `Fabric Loader 0.20.1 (fabric-1.21.2-1.21.4), NeoForge 21.4.161 (neoforge-1.21.2-1.21.4)`; null when
 * NeoForge is neither offered for the version nor the collection's loader, so that a Fabric-only version
 * prints as in U6B.
 */
export function modLoadersText(support: ModSupport): string | null {
  if (support.modLoader !== 'neoforge' && !support.loaders.some((loader) => loader.kind === 'neoforge')) return null
  if (support.loaders.length === 0) return 'none'
  return support.loaders
    .map((loader) => `${orderingLoaderName(loader.kind)} ${loader.version} (${loader.family})`)
    .join(', ')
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
