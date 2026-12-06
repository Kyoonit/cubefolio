// The asset comparisons of the simulated engine (wave U4, D-159): what each version is compared
// with (the engine's rule), the results already kept when it starts (one of each class), and what a
// check of the simulation finds. Synthetic data only: no game file is downloaded or read, and the
// counts mean nothing.
import {
  IMAGE_ALPHA_KINDS,
  type AssetChangeSummary,
  type AssetCounts,
  type AssetGroup,
  type FileImageChange,
  type ImageFacts,
  type VersionsDiff,
  type VersionsDiffFile,
} from '@mas/contracts'
import { fakeSha256, fnv } from './simulatedCatalog.ts'
import { CATALOG, previousInCatalog } from './simulatedWorld.ts'

/** A version of the simulation whose game file never matches its fingerprint: it cannot be compared. */
export const UNCOMPARABLE_VERSION = '26.4-snapshot-3'

/** What a check downloads for a version missing from the store: version file, client jar, asset index. */
export const SCAN_FILES_PER_VERSION = 3
export const SCAN_BYTES_PER_VERSION = 41_276_503

const SHA1 = (text: string): string => fakeSha256(text).slice(0, 40)

export const UNCOMPARABLE_MESSAGE =
  `The download of https://piston-data.mojang.com/v1/objects/${SHA1(UNCOMPARABLE_VERSION)}/client.jar failed ` +
  `three times: its fingerprint does not match (expected ${SHA1('expected')}, received ${SHA1('received')}). ` +
  'Nothing of it was kept; check the connection, then run the check again.'

// ---- what a version is compared with (simulatedSeries.ts, the engine's rule)

/** The comparisons of a check, oldest version first (each inventory is read once), as the engine. */
export function scanPairsOf(versions: readonly string[]): { version: string; against: string | null }[] {
  const wanted = new Set(versions)
  // CATALOG is newest first, as Mojang's list.
  return CATALOG.filter((entry) => wanted.has(entry.id))
    .reverse()
    .map((entry) => ({ version: entry.id, against: previousInCatalog(entry.id) }))
}

// ---- the verdicts

type Changes = Pick<AssetChangeSummary, 'visual' | 'groups' | 'other' | 'adaptation'>

const counts = (added: number, modified: number, removed: number): AssetCounts => ({ added, modified, removed })
const NONE = counts(0, 0, 0)

/** The class of a summary, as the contract defines it. */
function classOf({ visual, adaptation }: Changes): AssetChangeSummary['class'] {
  if (adaptation.length > 0) return 'adaptation'
  if (visual.modified + visual.removed > 0) return 'modified'
  return visual.added > 0 ? 'new' : 'unchanged'
}

const UNCHANGED: Changes = { visual: NONE, groups: [], other: counts(0, 3, 0), adaptation: [] }
const NEW: Changes = {
  visual: counts(10, 0, 0),
  groups: [
    { group: 'textures', ...counts(6, 0, 0) },
    { group: 'models', ...counts(2, 0, 0) },
    { group: 'blockstates', ...counts(2, 0, 0) },
  ],
  other: counts(4, 2, 0),
  adaptation: [],
}
const MODIFIED: Changes = {
  visual: counts(3, 1_204, 2),
  groups: [
    { group: 'textures', ...counts(3, 1_188, 2) },
    { group: 'models', ...counts(0, 12, 0) },
    { group: 'shaders', ...counts(0, 4, 0) },
  ],
  other: counts(5, 20, 1),
  adaptation: [],
}
const ADAPTATION: Changes = {
  visual: counts(14, 3, 1),
  groups: [
    { group: 'items', ...counts(2, 1, 0) },
    { group: 'textures', ...counts(12, 2, 1) },
  ],
  other: counts(40, 12, 0),
  adaptation: [
    {
      reason: 'item-types',
      values: [
        'minecraft:special/banner_layers',
        'minecraft:condition/has_component',
        'minecraft:tint/dye_color_of_the_wearer',
      ],
    },
    { reason: 'asset-folder', values: ['equipment', 'waypoint_style'] },
    { reason: 'java', values: ['25 → 26'] },
  ],
}

const summary = (version: string, against: string, changes: Changes, comparedAt: string): AssetChangeSummary => ({
  version,
  against,
  comparedAt,
  class: classOf(changes),
  ...changes,
})

/** The results the simulated data folder holds when the engine starts: one of each class. */
export function keptAssetChanges(): Map<string, AssetChangeSummary> {
  const at = '2026-11-28T08:30:00Z'
  const kept = [
    summary('26.4-pre-2', '26.4-pre-1', ADAPTATION, at),
    summary('26.4-pre-1', '26.4-snapshot-8', MODIFIED, at),
    summary('26.4-snapshot-8', '26.4-snapshot-7', NEW, at),
    summary('26.4-snapshot-7', '26.4-snapshot-6', UNCHANGED, at),
    summary('26.4-snapshot-5', '26.4-snapshot-4', MODIFIED, at),
    summary('26.3', '26.3-rc-1', UNCHANGED, at),
  ]
  return new Map(kept.map((item) => [item.version, item]))
}

/** What a check finds for a version compared with the one before it: always the same for a pair. */
export function compareAssets(version: string, against: string, comparedAt: string): AssetChangeSummary {
  const found = [UNCHANGED, NEW, MODIFIED, ADAPTATION][fnv(`${version} ${against}`) % 4] ?? UNCHANGED
  return summary(version, against, found, comparedAt)
}

// ---- the comparator of any two versions (wave U7, D-236)

/**
 * What the comparator finds between two versions: modified assets for most pairs, and for some pairs
 * new assets only, a need for adaptation, or nothing at all. Always the same for a pair.
 */
export function compareAnyAssets(newer: string, older: string, comparedAt: string): AssetChangeSummary {
  const found = [UNCHANGED, NEW, ADAPTATION, MODIFIED, MODIFIED, MODIFIED][fnv(`${older} → ${newer}`) % 6] ?? MODIFIED
  return summary(newer, older, found, comparedAt)
}

const NAMES = [
  'oak_planks',
  'copper_bulb',
  'weathered_cut_copper_stairs',
  'pale_oak_hanging_sign',
  'amber_lantern',
  'glimmer_shard',
  'red_stained_glass_pane',
  'creaking_heart',
  'trial_spawner_top_ejecting_reward',
  'resin_brick_wall',
  'firefly_bush',
  'cactus_flower',
  'chiseled_tuff_bricks',
  'sculk_sensor_tendril_active',
  'bundle_open_back',
  'wind_charge',
] as const

const FOLDERS: Readonly<Record<AssetGroup, { readonly folder: string; readonly extension: string }>> = {
  textures: { folder: 'textures/block', extension: 'png' },
  models: { folder: 'models/block', extension: 'json' },
  blockstates: { folder: 'blockstates', extension: 'json' },
  items: { folder: 'items', extension: 'json' },
  shaders: { folder: 'shaders/core', extension: 'fsh' },
  atlases: { folder: 'atlases', extension: 'json' },
  equipment: { folder: 'equipment', extension: 'json' },
  particles: { folder: 'particles', extension: 'json' },
  other: { folder: 'misc', extension: 'png' },
}

/** One of the eight texture sizes the simulation uses, and the alpha kinds in turn. */
const facts = (seed: number): ImageFacts => ({
  width: [16, 16, 16, 32, 16, 64, 16, 48][seed % 8] ?? 16,
  height: [16, 16, 16, 32, 32, 64, 16, 16][seed % 8] ?? 16,
  alpha: IMAGE_ALPHA_KINDS[seed % 3] ?? 'opaque',
})

/** A modified texture: most keep their size and transparency, every 7th is resized, every 5th changes its alpha. */
function modifiedImage(index: number): FileImageChange {
  // amber_lantern.png: the first modified texture of the list, so the first page shows it.
  if (index === 4) {
    return {
      before: facts(index),
      after: null,
      dimensions: null,
      transparency: null,
      problem: 'the PNG could not be decoded: its IDAT data ends before the last row',
    }
  }
  const before = facts(index)
  const resized = index % 7 === 1
  const realpha = index % 5 === 2
  const after: ImageFacts = {
    width: resized ? before.width * 2 : before.width,
    height: resized ? before.height * 2 : before.height,
    alpha: realpha ? (IMAGE_ALPHA_KINDS[(index + 1) % 3] ?? 'opaque') : before.alpha,
  }
  return {
    before,
    after,
    dimensions: resized ? 'changed' : 'same',
    transparency: realpha ? 'changed' : 'same',
    problem: null,
  }
}

function imageOf(change: VersionsDiffFile['change'], index: number): FileImageChange {
  switch (change) {
    case 'added':
      return { before: null, after: facts(index), dimensions: null, transparency: null, problem: null }
    case 'removed':
      return { before: facts(index), after: null, dimensions: null, transparency: null, problem: null }
    case 'modified':
      return modifiedImage(index)
  }
}

/**
 * `versions.compare` (D-236): the summary of the pair and one file per visual change, PNG files with
 * the facts of each side. Synthetic paths and facts; their counts add up to the summary's.
 */
export function versionsDiffOf(older: string, newer: string, comparedAt: string): VersionsDiff {
  const found = compareAnyAssets(newer, older, comparedAt)
  const files: VersionsDiffFile[] = []
  for (const group of found.groups) {
    const { folder, extension } = FOLDERS[group.group]
    const changes = (['added', 'modified', 'removed'] as const).flatMap((change) =>
      Array.from({ length: group[change] }, (_, index) => ({ change, index })),
    )
    for (const { change, index } of changes) {
      const name = `${NAMES[index % NAMES.length] ?? 'stone'}${index < NAMES.length ? '' : `_${String(Math.floor(index / NAMES.length))}`}`
      const prefix = change === 'added' ? 'new_' : change === 'removed' ? 'retired_' : ''
      const path = `assets/minecraft/${folder}/${prefix}${name}.${extension}`
      files.push(extension === 'png' ? { path, change, image: imageOf(change, index) } : { path, change })
    }
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return { schema: 1, summary: found, files }
}
