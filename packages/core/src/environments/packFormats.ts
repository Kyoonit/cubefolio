// The resource pack format of a Minecraft version and what the version allows (wave U6A, D-212 to
// D-214). From 1.14 the client jar says it (version.json `pack_version`, read from real jars in three
// shapes); before, a table of the release lines, each format proved by the game code of its releases
// (`ResourcePackEntry` 1.8.9: 1; 1.9.4, 1.10.2: 2; 1.11.2, 1.12.2: 3; `PackCompatibility` 1.13: 4).
// Weekly snapshots before 1.14 are not in the table: the format changed in the middle of the 1.13
// snapshots (17w48a), no agent renders them, and their jars could not be checked, so their format is
// unknown (null) rather than guessed. environments/ may not import minecraft/: the version name is
// read here, as resources/resourceGraph.ts does for the resource epoch.
import type { PackFormat, PackLimit } from '@mas/contracts'
import { z } from 'zod'
import { ArchiveError, readArchiveEntry } from '../platform/archive.ts'

/** version.json is read like minecraft/instanceManager.ts readDataVersion: a client jar has up to 200 000 entries. */
const CLIENT_JAR_LIMITS = { maxEntries: 200_000, maxBytes: 1024 * 1024 } as const

/** The release lines before 1.14 and their format (minor of `1.<minor>`). */
const RELEASE_LINE_FORMATS: ReadonlyMap<number, number> = new Map([
  [6, 1],
  [7, 1],
  [8, 1],
  [9, 2],
  [10, 2],
  [11, 3],
  [12, 3],
  [13, 4],
])

/** First weekly snapshot of the 1.14 line (18w43a): from it, the jar is read (version.json from 18w47b). */
const SNAPSHOT_1_14 = 1843
/** 13w24a: resource packs replace texture packs (the first 1.6 snapshot with them). */
const SNAPSHOT_RESOURCE_PACKS = 1324
/** 13w36a: first 1.7 snapshot; the 1.6 snapshots before it apply one pack, as 1.6.x. */
const SNAPSHOT_1_7 = 1336

type VersionName =
  | { readonly kind: 'release'; readonly minor: number }
  | { readonly kind: 'snapshot'; readonly code: number }
  /** Year-numbered versions (`26.3`, `26.4-snapshot-1`): resource packs, read from the jar. */
  | { readonly kind: 'yearly' }
  /** Alpha, beta, classic, indev, infdev: before resource packs. */
  | { readonly kind: 'old' }

/** What the name of a version says; null for a name it cannot read. */
function readVersionName(version: string): VersionName | null {
  const text = version.trim()
  // Releases, pre-releases (`1.12-pre5`, `1.14 Pre-Release 1`) and release candidates follow their release.
  const release = /^1\.(\d+)(?:\.\d+)?(?:[-_ ].*)?$/i.exec(text)
  if (release !== null) return { kind: 'release', minor: Number(release[1]) }
  const snapshot = /^(\d{2})w(\d{2})[a-z]$/.exec(text)
  if (snapshot !== null) return { kind: 'snapshot', code: Number(snapshot[1]) * 100 + Number(snapshot[2]) }
  const yearly = /^(\d+)\.\d+(?:\.\d+)?(?:-[a-z0-9.-]+)?$/i.exec(text)
  if (yearly !== null && Number(yearly[1]) >= 25) return { kind: 'yearly' }
  if (/^(?:a|b|c|inf-|in-|rd-)\d/i.test(text)) return { kind: 'old' }
  return null
}

/** True for the versions before 1.6.1 (and their snapshots before 13w24a): texture packs, not resource packs (D-213). */
export function isTexturePackEra(version: string): boolean {
  const name = readVersionName(version)
  if (name === null) return false
  if (name.kind === 'old') return true
  if (name.kind === 'release') return name.minor < 6
  if (name.kind === 'snapshot') return name.code < SNAPSHOT_RESOURCE_PACKS
  return false
}

/**
 * What the version allows: `texture-packs` before 1.6.1 (D-213), `one-pack` for 1.6.x, whose option
 * `skin` names a single pack (D-214), null otherwise (any number, up to MAX_RESOURCE_PACKS).
 */
export function packLimitFor(version: string): PackLimit | null {
  if (isTexturePackEra(version)) return 'texture-packs'
  const name = readVersionName(version)
  if (name?.kind === 'release' && name.minor === 6) return 'one-pack'
  if (name?.kind === 'snapshot' && name.code < SNAPSHOT_1_7) return 'one-pack'
  return null
}

/** version.json `pack_version`: an int (1.14 to 1.16.5), `{resource, data}` (1.17 to 1.21.8), `{resource_major, resource_minor, …}` (1.21.9 on). */
const PackVersionSchema = z.union([
  z.int().min(0),
  z.object({ resource_major: z.int().min(0), resource_minor: z.int().min(0) }),
  z.object({ resource: z.int().min(0) }),
])
const VersionJsonSchema = z.object({ pack_version: PackVersionSchema })

/** The client jar does not say its pack format: damaged, or not a client jar. */
export class VersionPackFormatError extends Error {
  readonly version: string
  readonly clientJar: string

  constructor(version: string, clientJar: string, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'VersionPackFormatError'
    this.version = version
    this.clientJar = clientJar
  }
}

/** `pack_version` of the jar's version.json; null when the jar has no version.json (before 18w47b). */
async function jarPackFormat(version: string, clientJar: string): Promise<PackFormat | null> {
  let bytes: Buffer
  try {
    bytes = await readArchiveEntry(clientJar, 'version.json', CLIENT_JAR_LIMITS)
  } catch (error) {
    if (error instanceof ArchiveError && error.problem === 'not-found') return null
    throw error
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(bytes.toString('utf8'))
  } catch (error) {
    throw new VersionPackFormatError(version, clientJar, `version.json of ${clientJar} is not JSON`, { cause: error })
  }
  const result = VersionJsonSchema.safeParse(parsed)
  if (!result.success) {
    throw new VersionPackFormatError(version, clientJar, `version.json of ${clientJar} has no readable pack_version`)
  }
  const value = result.data.pack_version
  if (typeof value === 'number') return { major: value, minor: 0 }
  if ('resource_major' in value) return { major: value.resource_major, minor: value.resource_minor }
  return { major: value.resource, minor: 0 }
}

/**
 * The resource pack format of `version`: from the table before 1.14, from `clientJar` (its
 * version.json) from 1.14. null before 1.6.1 (texture packs), for a weekly snapshot before 1.14 whose
 * jar has no version.json, for a name it cannot read, and from 1.14 while the jar is not installed
 * (`clientJar` null). VersionPackFormatError when the jar's version.json cannot be read.
 */
export async function versionPackFormat(version: string, clientJar: string | null): Promise<PackFormat | null> {
  if (isTexturePackEra(version)) return null
  const name = readVersionName(version)
  if (name === null) return null
  if (name.kind === 'release') {
    const format = RELEASE_LINE_FORMATS.get(name.minor)
    if (format !== undefined) return { major: format, minor: 0 }
  }
  if (name.kind === 'snapshot' && name.code < SNAPSHOT_1_14) return null
  if (clientJar === null) return null
  const format = await jarPackFormat(version, clientJar)
  if (format === null && name.kind !== 'snapshot') {
    throw new VersionPackFormatError(version, clientJar, `the client jar of ${version} has no version.json`)
  }
  return format
}
