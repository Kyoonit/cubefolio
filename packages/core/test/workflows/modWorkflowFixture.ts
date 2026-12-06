// Mods for the environment workflow tests (wave U6B): a mod store holding jars the tests write (no
// real mod, nothing from the game), the game a Fabric family gives them, and a collection whose last
// integration was drawn with mods: environmentFixture's `integrated`, then a second transaction that
// writes collection.json 1.2 (profile.mods) and the integration report its lastGeneration names.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  type AssetSource,
  type CollectionManifest,
  FILE_FORMATS,
  type LibraryReport,
  type ModRecord,
  type ModRef,
  modSourceId,
  sortModRefs,
} from '@mas/contracts'
import { createModStore, type ModGame, type ModStore, runTransaction } from '../../src/index.ts'
import { fabricJar, jar, tempDir, writeIn } from '../environments/modFixtures.ts'
import { folderOf } from '../library/libraryFixture.ts'
import { GENERATOR, INTEGRATED_AT, type IntegratedInput, integrated, VERSION } from './environmentFixture.ts'

/** The game of 1.21.4 on its Fabric family (the agents' Fabric Loader 0.20.1, Java 21). */
export const MOD_GAME: ModGame = {
  version: VERSION,
  family: 'fabric-1.21.2-1.21.4',
  loader: { kind: 'fabric', version: '0.20.1' },
  javaMajor: 21,
  agentModId: 'mas_agent',
}

/** A version whose agent family runs Ornithe: no mod. */
export const ORNITHE_GAME: ModGame = {
  version: VERSION,
  family: 'legacy-1.8',
  loader: { kind: 'ornithe', version: '0.17.0' },
  javaMajor: 8,
  agentModId: 'mas_agent_legacy_1_8',
}

const NEEDS = { minecraft: '~1.21.4', fabricloader: '>=0.16' }
const png = Buffer.from('89504e470d0a1a0a', 'hex')

export interface ModSet {
  readonly dataDir: string
  readonly store: ModStore
  /** u6b_gems: assets in u6b_gems, nests u6b_gems_core; recommends u6b_resource_loader. */
  readonly gems: ModRecord
  /** u6b_resource_loader: provides fabric-resource-loader-v0. */
  readonly loader: ModRecord
  /** Depends on u6b_absent_lib, which no jar gives: `missing-dependency`, an error saved but not launched. */
  readonly needs: ModRecord
  /** Id `sodium`: `renderer-replaced`. */
  readonly sodium: ModRecord
}

/** A mod store with four mods, imported a second apart (none approved). */
export async function modSet(): Promise<ModSet> {
  const dataDir = await tempDir('environment-mods')
  let tick = 0
  const store = createModStore({ dataDir, now: () => new Date(Date.UTC(2026, 11, 5, 11, 0, tick++)) })
  const keep = async (file: string, bytes: Buffer) => (await store.importJar(await writeIn(dataDir, file, bytes))).mod
  const core = fabricJar(
    { id: 'u6b_gems_core', name: 'U6B Gems Core', depends: NEEDS },
    { 'assets/u6b_gems_core/textures/item/shard.png': png },
  )
  const gems = await keep(
    'u6b-gems-1.0.0.jar',
    fabricJar(
      { id: 'u6b_gems', name: 'U6B Gems', depends: NEEDS, recommends: { u6b_resource_loader: '*' } },
      { 'assets/u6b_gems/textures/item/ruby.png': png },
      { 'META-INF/jars/u6b-gems-core.jar': core },
    ),
  )
  const loader = await keep(
    'u6b-resource-loader-1.0.0.jar',
    fabricJar({
      id: 'u6b_resource_loader',
      name: 'U6B Resource Loader',
      depends: NEEDS,
      provides: ['fabric-resource-loader-v0'],
    }),
  )
  const needs = await keep(
    'needs-absent.jar',
    fabricJar({ id: 'u6b_needs_absent', name: 'Needs Absent', depends: { ...NEEDS, u6b_absent_lib: '>=1.0' } }),
  )
  const sodium = await keep(
    'sodium-like.jar',
    jar({
      'fabric.mod.json': JSON.stringify({ schemaVersion: 1, id: 'sodium', version: '1.0.0', name: 'Sodium Like' }),
    }),
  )
  return { dataDir, store, gems, loader, needs, sodium }
}

export const modRefOf = (record: ModRecord): ModRef => ({ sha256: record.sha256, name: record.name })

export const modSourceOf = (record: ModRecord): AssetSource => ({
  id: modSourceId(record.sha256),
  kind: 'mod',
  name: record.name,
  sha256: record.sha256,
})

/** The id of the integration report the fixture writes (REPORTS/<id>.json, named by lastGeneration). */
export const REPORT_ID = '20261204-100000-generation'

/**
 * A collection integrated with mods: `integrated` (packs, sources, elements, graph), then collection.json
 * 1.2 with `mods` and the integration report listing `failed`. Returns its folder.
 */
export async function integratedWithMods(
  root: string,
  input: IntegratedInput & {
    readonly mods: readonly ModRef[]
    readonly failed?: LibraryReport['lists']['failed']
  },
): Promise<string> {
  const dir = await integrated(root, input)
  const manifest = JSON.parse(await readFile(path.join(dir, 'collection.json'), 'utf8')) as CollectionManifest
  const failed = input.failed ?? []
  const next: CollectionManifest = {
    ...manifest,
    formatVersion: input.mods.length > 0 ? '1.2' : manifest.formatVersion,
    profile: { ...manifest.profile, ...(input.mods.length > 0 ? { mods: sortModRefs(input.mods) } : {}) },
  }
  const total = input.elements.length + failed.length
  const report: LibraryReport = {
    format: FILE_FORMATS.report.format,
    formatVersion: FILE_FORMATS.report.version,
    id: REPORT_ID,
    kind: 'integration',
    collection: { id: manifest.id, name: manifest.name, kind: manifest.kind, revision: 1 },
    versions: { from: null, to: manifest.minecraftVersion },
    generator: GENERATOR,
    startedAt: INTEGRATED_AT,
    finishedAt: INTEGRATED_AT,
    durations: { totalMs: 0, enumerationMs: null, renderMs: null, compareMs: null, integrationMs: null },
    plan: null,
    journal: null,
    counts: {
      total,
      rendered: total,
      new: 0,
      updated: 0,
      unchangedByFingerprint: input.elements.length,
      unchangedByComparison: 0,
      removed: 0,
      failed: failed.length,
      accepted: 0,
      rejected: 0,
    },
    lists: { new: [], updated: [], removed: [], failed: [...failed], accepted: [], rejected: [] },
    controlSample: null,
    alerts: [],
    verification: null,
    categoryOverrides: [],
  }
  await runTransaction(dir, {
    operation: 'metadata',
    steps: [
      { op: 'write', to: 'collection.json', data: `${JSON.stringify(next, null, 2)}\n` },
      { op: 'write', to: `REPORTS/${REPORT_ID}.json`, data: `${JSON.stringify(report, null, 2)}\n` },
    ],
  })
  return folderOf(root, input.id)
}
