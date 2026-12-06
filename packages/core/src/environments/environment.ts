// The environment of a collection for one version (wave U6A, D-210, D-215; mods, wave U6B, D-222 to
// D-225): its packs, top first, each one kept, checked against the version's own rule and accepted when
// the game would ask; its mods, a set, each one kept, accepted to run and checked as Fabric Loader would
// check it; the id that names its instance; the sources its images are drawn from. A collection
// without packs or mods has no environment: it renders exactly as before, with the game's jar alone.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import {
  type AssetSource,
  GAME_SOURCE_ID,
  type KeptModLoader,
  MAX_RESOURCE_PACKS,
  MOD_RESOURCE_LOADER_IDS,
  type ModCheck,
  type ModChecks,
  type ModRecord,
  type ModRef,
  modSourceId,
  type PackCompatibility,
  packSourceId,
  type ResourcePackRef,
  sortModRefs,
} from '@mas/contracts'
import { canonicalJson } from '../resources/fingerprinter.ts'
import { packCompatibility } from './compatibility.ts'
import { checkMods, describeModCheck, type ModCheckEntry } from './modChecks.ts'
import { clientModContainers, modLayerOrder } from './modLayers.ts'
import { isTexturePackEra, packLimitFor, versionPackFormat } from './packFormats.ts'
import type {
  EnvironmentProblem,
  ModEnvironmentInput,
  PackStore,
  ResolvedEnvironment,
  ResolvedMod,
  ResolvedPack,
} from './types.ts'

/**
 * Why an environment cannot render now; `pack` and `compatibility` name the pack concerned, if one;
 * `mod` the mod concerned and `modChecks` every check of the mods, for the mod problems (wave U6B).
 */
export class EnvironmentError extends Error {
  readonly problem: EnvironmentProblem
  readonly version: string
  readonly pack: ResourcePackRef | null
  readonly compatibility: PackCompatibility | null
  readonly mod: ModRef | null
  readonly modChecks: ModChecks | null

  constructor(
    problem: EnvironmentProblem,
    version: string,
    message: string,
    pack: ResourcePackRef | null = null,
    compatibility: PackCompatibility | null = null,
    mods: { readonly mod?: ModRef | null; readonly modChecks?: ModChecks | null } = {},
  ) {
    super(message)
    this.name = 'EnvironmentError'
    this.problem = problem
    this.version = version
    this.pack = pack
    this.compatibility = compatibility
    this.mod = mods.mod ?? null
    this.modChecks = mods.modChecks ?? null
  }
}

const shortId = (identity: string) => `env-${createHash('sha256').update(identity, 'utf8').digest('hex').slice(0, 12)}`

/**
 * `env-` and the first 12 hexadecimal digits of a SHA-256: the same packs in the same order and the
 * same mods give the same instance. Without mods, the U6A formula, unchanged (a packs-only instance
 * keeps its folder): the canonical JSON of the packs' SHA-256, top first. With mods (D-223), the
 * canonical JSON of `{ mods: [their SHA-256, sorted], resourcePacks: [the packs' SHA-256, top first] }`:
 * mods are a set, Fabric Loader orders them. A name does not count, nor a pack's acceptance: an
 * acceptance only lets a partial pack render, and what the game receives (incompatibleResourcePacks)
 * follows the version's verdict (D-214, D-216). Throws when both lists are empty (no environment).
 */
export function environmentId(packs: readonly ResourcePackRef[], mods: readonly ModRef[] = []): string {
  if (mods.length === 0) {
    if (packs.length === 0) throw new RangeError('an environment has at least one pack or one mod')
    return shortId(canonicalJson(packs.map((ref) => ref.sha256)))
  }
  return shortId(
    canonicalJson({
      mods: sortModRefs(mods).map((ref) => ref.sha256),
      resourcePacks: packs.map((ref) => ref.sha256),
    }),
  )
}

/** The packs of `refs` (top first) for `version`, every one checked; the first problem, top first. */
async function resolvePacks(
  store: PackStore,
  refs: readonly ResourcePackRef[],
  version: string,
  clientJar: string | null,
): Promise<ResolvedPack[]> {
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
  return packs
}

/**
 * True when a mod the game loads on the client (top-level or nested, not `server`) is, or provides,
 * a module that adds every mod's assets/ to the game's resources (MOD_RESOURCE_LOADER_IDS, D-224).
 */
function loadsModResources(records: readonly ModRecord[], loader: KeptModLoader): boolean {
  // D-234: NeoForge itself adds every mod file's assets/ to the game's resources (ResourcePackLoader).
  if (loader === 'neoforge') return true
  const loaders: ReadonlySet<string> = new Set(MOD_RESOURCE_LOADER_IDS)
  return records.some((record) =>
    clientModContainers(record).some(
      (container) => loaders.has(container.metadata.id) || container.metadata.provides.some((id) => loaders.has(id)),
    ),
  )
}

/** SHA-256 of a file's bytes, streamed. */
async function sha256OfFile(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** The ref a check names, when it names a mod of the collection. */
const refOfCheck = (refs: readonly ModRef[], check: ModCheck | undefined) =>
  refs.find((ref) => ref.sha256 === check?.mod?.sha256) ?? null

/**
 * The mods of `input` for `version`, as a set (D-222 to D-225): every record read, the checks run, then
 * the first of `mods-not-supported`, `mod-missing` (a mod, or one of its nested jars, no longer kept),
 * `mod-not-approved` and `mod-checks` (any other error) is thrown, with every check attached.
 */
async function resolveMods(
  input: ModEnvironmentInput,
  version: string,
): Promise<{ mods: ResolvedMod[]; modChecks: ModChecks; modResourcesLoaded: boolean }> {
  const refs = sortModRefs(input.refs)
  const loader: KeptModLoader = input.loader ?? 'fabric'
  const entries: ModCheckEntry[] = []
  for (const ref of refs) entries.push({ ref, record: await input.store.get(ref.sha256) })
  // D-231: the checks of the collection's loader; a mod of the other loader is `wrong-loader`.
  const modChecks = checkMods(entries, input.game, loader)
  const fail = (problem: EnvironmentProblem, message: string, mod: ModRef | null): never => {
    throw new EnvironmentError(problem, version, message, null, null, { mod, modChecks })
  }
  const errors = modChecks.checks.filter((check) => check.level === 'error')

  const unsupported = errors.find((check) => check.code === 'mods-not-supported')
  if (unsupported !== undefined) {
    fail('mods-not-supported', describeModCheck(unsupported, loader), null)
  }
  // D-228: NeoForge mods launch only with the version's NeoForge agent, whatever the checks said.
  if (loader === 'neoforge' && input.game.loader?.kind !== 'neoforge') {
    fail('mods-not-supported', `${version} has no NeoForge agent: NeoForge mods cannot be used with it`, null)
  }
  if (loader === 'fabric' && input.game.loader?.kind === 'neoforge') {
    fail('mods-not-supported', `Fabric mods cannot be used with the NeoForge agent of ${version}`, null)
  }
  const missing = entries.find((entry) => entry.record === null)
  if (missing !== undefined) {
    fail('mod-missing', `the mod ${missing.ref.name} (${missing.ref.sha256}) is no longer kept`, missing.ref)
  }
  const mods: ResolvedMod[] = []
  for (const { ref, record } of entries as { ref: ModRef; record: ModRecord }[]) {
    const nestedJarPaths: Record<string, string> = {}
    for (const nested of record.nested) {
      if (nestedJarPaths[nested.sha256] !== undefined) continue
      const file = input.store.nestedJarPath(nested.sha256)
      const kept = await stat(file).catch(() => null)
      if (kept?.isFile() !== true || kept.size !== nested.bytes) {
        fail(
          'mod-missing',
          `the nested jar ${nested.path.join(' › ')} of the mod ${ref.name} (${ref.sha256}) is no longer kept: import the mod again`,
          ref,
        )
      }
      // Its SHA-256 is its identity (D-220), as the top-level jar's is checked on its copy to the
      // instance: a copy changed at the same size would give the layers files the game never reads
      // (the game reads the nested jar inside the top-level one). U6B review P3.
      if ((await sha256OfFile(file).catch(() => null)) !== nested.sha256) {
        fail(
          'mod-missing',
          `the nested jar ${nested.path.join(' › ')} of the mod ${ref.name} (${ref.sha256}) was changed after its import: import the mod again`,
          ref,
        )
      }
      nestedJarPaths[nested.sha256] = file
    }
    mods.push({
      ref,
      record,
      jarPath: input.store.jarPath(ref.sha256),
      nestedJarPaths,
      sourceId: modSourceId(ref.sha256),
    })
  }
  // D-225: a mod never accepted to run is refused even if the checks were to miss it.
  const notApproved =
    refOfCheck(
      refs,
      errors.find((check) => check.code === 'not-approved'),
    ) ?? mods.find((mod) => mod.record.approvedAt === null)?.ref
  if (notApproved !== undefined && notApproved !== null) {
    fail(
      'mod-not-approved',
      `the mod ${notApproved.name} (${notApproved.sha256}) was never accepted to run on this computer`,
      notApproved,
    )
  }
  const other = errors[0]
  if (other !== undefined) {
    const count = errors.length
    // The sentence keeps its full stop at its end, after the count of the other errors; a caller that
    // adds advice after it drops that stop (never ".;", U6B R wording).
    const sentence = describeModCheck(other, loader).replace(/\.$/, '')
    fail(
      'mod-checks',
      `${sentence}${count > 1 ? ` (and ${count - 1} other error${count > 2 ? 's' : ''} in the checks of the mods)` : ''}.`,
      refOfCheck(refs, other),
    )
  }
  return {
    mods,
    modChecks,
    modResourcesLoaded: loadsModResources(
      mods.map((mod) => mod.record),
      loader,
    ),
  }
}

/**
 * The environment of `refs` (top first) and of `mods` (a set) for `version`: null without packs or
 * mods. With packs, every pack checked as before: EnvironmentError (`texture-packs`,
 * `too-many-packs`, `version-format-unknown`, `pack-missing`, `pack-incompatible`,
 * `pack-not-accepted`) for the first problem, top first; with mods only, no pack check. Then the mods
 * (resolveMods). `clientJar` is the version's client jar (its pack format from 1.14), null while it is
 * not installed. A packs-only environment is exactly the U6A one: same id, same object.
 */
export async function resolveEnvironment(
  store: PackStore,
  refs: readonly ResourcePackRef[],
  version: string,
  clientJar: string | null,
  mods?: ModEnvironmentInput,
): Promise<ResolvedEnvironment | null> {
  const modRefs = mods?.refs ?? []
  if (refs.length === 0 && modRefs.length === 0) return null
  const packs = refs.length === 0 ? [] : await resolvePacks(store, refs, version, clientJar)
  if (mods === undefined || modRefs.length === 0) return { id: environmentId(refs), version, packs }
  const resolved = await resolveMods(mods, version)
  return {
    id: environmentId(refs, modRefs),
    version,
    packs,
    mods: resolved.mods,
    modChecks: resolved.modChecks,
    modResourcesLoaded: resolved.modResourcesLoaded,
    // D-231: present for NeoForge only, so that a Fabric environment stays the U6B object.
    ...(mods.loader === 'neoforge' ? { modLoader: 'neoforge' as const } : {}),
  }
}

/**
 * The sources of an environment's images, top first, the game last (index.json 1.1 `sources`, D-211):
 * the packs, then the mods in the order of their layers (D-224: the greatest mod id first), then the
 * game.
 */
export function environmentSources(environment: ResolvedEnvironment): AssetSource[] {
  return [
    ...environment.packs.map((pack) => ({
      id: pack.sourceId,
      kind: 'resource-pack',
      name: pack.record.name,
      sha256: pack.record.sha256,
    })),
    ...modLayerOrder(environment.mods ?? [], environment.modLoader ?? 'fabric').map((mod) => ({
      id: mod.sourceId,
      kind: 'mod',
      name: mod.record.name,
      sha256: mod.record.sha256,
    })),
    { id: GAME_SOURCE_ID, kind: 'game', name: `Minecraft ${environment.version}`, sha256: null },
  ]
}
