// The environment of a collection for one version (wave U6A, D-210, D-215): its packs, top first,
// each one kept, checked against the version's own rule and accepted when the game would ask; the id
// that names its instance; the sources its images are drawn from. A collection without packs has no
// environment: it renders exactly as before, with the game's jar alone.
import { createHash } from 'node:crypto'
import {
  type AssetSource,
  GAME_SOURCE_ID,
  MAX_RESOURCE_PACKS,
  type PackCompatibility,
  packSourceId,
  type ResourcePackRef,
} from '@mas/contracts'
import { canonicalJson } from '../resources/fingerprinter.ts'
import { packCompatibility } from './compatibility.ts'
import { isTexturePackEra, packLimitFor, versionPackFormat } from './packFormats.ts'
import type { EnvironmentProblem, PackStore, ResolvedEnvironment, ResolvedPack } from './types.ts'

/** Why an environment cannot render now; `pack` and `compatibility` name the pack concerned, if one. */
export class EnvironmentError extends Error {
  readonly problem: EnvironmentProblem
  readonly version: string
  readonly pack: ResourcePackRef | null
  readonly compatibility: PackCompatibility | null

  constructor(
    problem: EnvironmentProblem,
    version: string,
    message: string,
    pack: ResourcePackRef | null = null,
    compatibility: PackCompatibility | null = null,
  ) {
    super(message)
    this.name = 'EnvironmentError'
    this.problem = problem
    this.version = version
    this.pack = pack
    this.compatibility = compatibility
  }
}

/**
 * `env-` and the first 12 hexadecimal digits of the SHA-256 of the canonical JSON of the packs'
 * SHA-256, top first: the same packs in the same order give the same instance. A pack's name does not
 * count, nor its acceptance: an acceptance only lets a partial pack render, and what the game receives
 * (incompatibleResourcePacks) follows the version's verdict (D-214, D-216). Throws for an empty list
 * (a collection without packs has no environment).
 */
export function environmentId(refs: readonly ResourcePackRef[]): string {
  if (refs.length === 0) throw new RangeError('an environment has at least one pack')
  const identity = canonicalJson(refs.map((ref) => ref.sha256))
  return `env-${createHash('sha256').update(identity, 'utf8').digest('hex').slice(0, 12)}`
}

/**
 * The environment of `refs` (top first) for `version`, every pack checked: null without packs;
 * EnvironmentError (`texture-packs`, `too-many-packs`, `version-format-unknown`, `pack-missing`,
 * `pack-incompatible`, `pack-not-accepted`) for the first problem, top first. `clientJar` is the
 * version's client jar (its pack format from 1.14), null while it is not installed.
 */
export async function resolveEnvironment(
  store: PackStore,
  refs: readonly ResourcePackRef[],
  version: string,
  clientJar: string | null,
): Promise<ResolvedEnvironment | null> {
  if (refs.length === 0) return null
  if (isTexturePackEra(version)) {
    throw new EnvironmentError('texture-packs', version, `${version} uses texture packs, not resource packs (D-213)`)
  }
  const limit = packLimitFor(version) === 'one-pack' ? 1 : MAX_RESOURCE_PACKS
  if (refs.length > limit) {
    throw new EnvironmentError(
      'too-many-packs',
      version,
      `${version} applies at most ${limit} resource pack${limit === 1 ? '' : 's'}, the collection lists ${refs.length}`,
    )
  }
  const versionFormat = await versionPackFormat(version, clientJar)
  if (versionFormat === null) {
    throw new EnvironmentError(
      'version-format-unknown',
      version,
      `the resource pack format of ${version} is not known: its game files are not installed`,
    )
  }
  const packs: ResolvedPack[] = []
  for (const ref of refs) {
    const record = await store.get(ref.sha256)
    if (record === null) {
      throw new EnvironmentError('pack-missing', version, `the pack ${ref.name} (${ref.sha256}) is no longer kept`, ref)
    }
    const compatibility = packCompatibility(record.metadata, version, versionFormat)
    if (compatibility.verdict === 'incompatible') {
      throw new EnvironmentError(
        'pack-incompatible',
        version,
        `the pack ${ref.name} cannot be used with ${version} (${compatibility.reason})`,
        ref,
        compatibility,
      )
    }
    if (compatibility.verdict === 'partial' && !ref.allowIncompatible) {
      throw new EnvironmentError(
        'pack-not-accepted',
        version,
        `the pack ${ref.name} was made for another version (${compatibility.reason}) and was not accepted for ${version}`,
        ref,
        compatibility,
      )
    }
    packs.push({ ref, record, zipPath: store.zipPath(ref.sha256), compatibility, sourceId: packSourceId(ref.sha256) })
  }
  return { id: environmentId(refs), version, packs }
}

/** The sources of an environment's images, top first, the game last (index.json 1.1 `sources`, D-211). */
export function environmentSources(environment: ResolvedEnvironment): AssetSource[] {
  return [
    ...environment.packs.map((pack) => ({
      id: pack.sourceId,
      kind: 'resource-pack',
      name: pack.record.name,
      sha256: pack.record.sha256,
    })),
    { id: GAME_SOURCE_ID, kind: 'game', name: `Minecraft ${environment.version}`, sha256: null },
  ]
}
