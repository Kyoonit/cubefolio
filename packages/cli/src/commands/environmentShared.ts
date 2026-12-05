// What `mas packs`, `mas environment` and the commands that prepare a collection's game share (wave
// U6A): the pack store of the data folder, the client jar of a version when it is installed, the
// instance an environment launches the game in, the environment of a collection resolved and checked
// before any launch, and the codes and advice of the errors of environments. No engine logic: every
// rule is a call to @mas/core (environments/, workflows/environment.ts).
import { lstat, readdir, stat } from 'node:fs/promises'
import {
  packFormatText,
  type PackCompatibility,
  type PackFormatRange,
  type PackMetadata,
  type ResourcePackRef,
} from '@mas/contracts'
import {
  createPackStore,
  dataFolders,
  EnvironmentError,
  environmentId,
  type EnvironmentInstance,
  type InstanceEnvironment,
  type Logger,
  openEnvironmentLayers,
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
 * The instance of the environment of `refs` for `version` (`<version>__<family>__<env-id>`, D-215)
 * and its disk use; null without packs (the game alone keeps the shared instance) or when it was
 * never prepared. The command line does not choose the agent family without the version catalog, so
 * the folder is found by its version and its environment id; if several families left one, the first
 * by name is shown.
 */
export async function environmentInstance(
  dataDir: string,
  version: string,
  refs: readonly ResourcePackRef[],
): Promise<EnvironmentInstance | null> {
  if (refs.length === 0) return null
  const suffix = `__${environmentId(refs)}`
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
 */
export function instanceEnvironmentOf(environment: ResolvedEnvironment): InstanceEnvironment {
  return {
    id: environment.id,
    resourcePacks: environment.packs.map((pack) => ({
      path: pack.zipPath,
      sha256: pack.record.sha256,
      acceptIncompatible: pack.compatibility.verdict === 'partial',
    })),
  }
}

/**
 * The environment a collection renders with at `version` (its `profile.resourcePacks`, top first),
 * resolved after the version is prepared (its client jar gives the pack format), then each pack opened
 * once as a layer and closed (D-217): a pack that is missing, refused by the version, not accepted, or
 * whose filter or overlays cannot be read stops here, with its name, before any game is launched.
 * null without packs: the game alone, exactly as before the wave.
 */
export async function collectionEnvironment(
  dataDir: string,
  refs: readonly ResourcePackRef[],
  version: string,
  clientJar: string,
  logger?: Logger,
): Promise<ResolvedEnvironment | null> {
  const environment = await resolveEnvironment(packStoreOf(dataDir, logger), refs, version, clientJar)
  if (environment === null) return null
  for (const pack of environment.packs) {
    let opened
    try {
      opened = await openEnvironmentLayers({ ...environment, packs: [pack] })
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
  if (error instanceof PackLayerError) return 'pack-unreadable'
  if (error instanceof PackPatternError) return 'pack-pattern'
  if (error instanceof VersionPackFormatError) return 'version-format-unreadable'
  if (error instanceof PackRecordError) return 'pack-record-unreadable'
  return null
}

/** The codes of environmentErrorCode for errors that reach the command line by name only (the queue's outcomes). */
export const ENVIRONMENT_ERROR_CODES_BY_NAME: Readonly<Partial<Record<string, string>>> = {
  PackLayerError: 'pack-unreadable',
  PackPatternError: 'pack-pattern',
  VersionPackFormatError: 'version-format-unreadable',
  PackRecordError: 'pack-record-unreadable',
}

/** Names of the errors of environments: their code is printed in brackets before their message. */
export const ENVIRONMENT_ERROR_NAMES: ReadonlySet<string> = new Set([
  'EnvironmentError',
  'PackImportError',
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
    }
  }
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
  if (error instanceof VersionPackFormatError) {
    return `its client jar is damaged: mas versions install ${error.version} checks it again`
  }
  return null
}

/** `[code] message; advice` for an error of environments, else null. */
export function explainEnvironmentError(error: unknown, message: string): string | null {
  const code = environmentErrorCode(error)
  if (code === null) return null
  const advice = environmentErrorAdvice(error)
  return `[${code}] ${message}${advice === null ? '' : `; ${advice}`}`
}

// ---- Text ---------------------------------------------------------------------------------------------

/** The 12 first hexadecimal digits of a SHA-256: what `pack-<12 hex>` source ids carry. */
export const shortSha = (sha256: string): string => sha256.slice(0, 12)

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
