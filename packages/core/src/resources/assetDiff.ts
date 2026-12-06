// What changed in the assets between two versions (wave U4, item 4.3, D-159). An inventory holds the
// hash of every `assets/` file of a client jar (SHA-256 of its bytes, path kept as it is) and of every
// object of the asset index (the SHA-1 the index gives, path prefixed `index/`); two inventories give
// the counts, the class and the signals that a capture agent may need work. Reads the jar and the
// index, writes nothing. Code changes of the game are invisible here.
//
// A file "can change an image" (visual) unless it is: at the root or directly under a namespace
// (pack.mcmeta, sounds.json, gpu_warnlist.json); in the `realms` or `icons` namespaces (the Realms
// screens, the window icons); in a folder of languages, sounds, texts, fonts, window icons or built-in
// resource packs; in `textures/gui/`, the interface's own textures (screens, sprites, title panorama),
// which no icon, block view or entity portrait draws. When in doubt a file counts as visual: a false
// "modified" costs a look, a false "unchanged" hides a change.
//
// Before 1.6 (wave U5B) a jar has nothing under assets/: its resources sit at its root (`terrain.png`,
// `gui/items.png` until 1.4, `textures/blocks/` from 1.5, `mob/`, `item/`, `misc/`…) and are read
// there, under their own path, classes and signatures left out. An image at the root counts as visual
// apart from the pack's icon, and so does any file of a root folder apart from languages, fonts, the
// title screen, achievements and the interface (`gui/`, but `gui/items.png`, the item atlas of 1.0 to
// 1.4). The asset indexes before 1.7.6 have no namespace (`sound/…`, `sounds/…`, `sound3/…`): their
// sounds, music and records change no image.
import {
  ASSET_GROUPS,
  type AssetAdaptation,
  type AssetChangeClass,
  type AssetCounts,
  type AssetGroup,
  type VersionsDiff,
} from '@mas/contracts'
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { openResourceReader, type ResourceReader } from './resourceReader.ts'

/**
 * Revision of the rules of this file (what is visual, the groups, the signals). A kept comparison
 * made under another revision is ignored. Raise it with any change of those rules.
 */
export const ASSET_DIFF_RULES = 2

export interface AssetInventory {
  readonly version: string
  /** The Java major version the version file asks for. */
  readonly javaMajor: number
  /** `assets/…` paths of the jar and `index/…` paths of the asset index, with their hash. */
  readonly files: ReadonlyMap<string, string>
  /**
   * What the item definitions (`assets/<namespace>/items/*.json`) use: `model:<type>`,
   * `special:<type>`, `tint:<type>`, `property:<id>`; `unreadable:<path>` for a definition whose
   * model tree cannot be followed.
   */
  readonly itemTypes: ReadonlySet<string>
  /** `<namespace>/<folder>` of every visual file. */
  readonly visualFolders: ReadonlySet<string>
}

export interface AssetInventoryRequest {
  readonly version: string
  readonly jarPath: string
  readonly assetIndexPath: string
  readonly javaMajor: number
  readonly signal?: AbortSignal | undefined
}

// ---- what can change an image -------------------------------------------------------------------

/**
 * `realms` and `icons`, then the first folders of the asset indexes without namespace (before 1.7.6),
 * which stand where a namespace stands: sounds, music, records (wave U5B).
 */
const NON_VISUAL_NAMESPACES: ReadonlySet<string> = new Set([
  'realms',
  'icons',
  'sound',
  'sounds',
  'sound3',
  'newsound',
  'music',
  'newmusic',
  'records',
  'streaming',
])
const NON_VISUAL_FOLDERS: ReadonlySet<string> = new Set(['lang', 'sounds', 'texts', 'font', 'icons', 'resourcepacks'])
/** Sub-folders of `textures/` that no render of the studio draws: the interface (rules revision 2). */
const NON_VISUAL_TEXTURE_FOLDERS: ReadonlySet<string> = new Set(['gui'])
const GROUP_OF_FOLDER: ReadonlyMap<string, AssetGroup> = new Map<string, AssetGroup>([
  ['textures', 'textures'],
  ['models', 'models'],
  ['blockstates', 'blockstates'],
  ['items', 'items'],
  ['shaders', 'shaders'],
  ['post_effect', 'shaders'],
  ['atlases', 'atlases'],
  ['equipment', 'equipment'],
  ['particles', 'particles'],
])

export interface VisualPlace {
  /** `<namespace>/<folder>`. */
  readonly folder: string
  readonly group: AssetGroup
}

// Before 1.6: the root of the jar.
/** Root folders that no render draws: languages, fonts, the title screen, achievements, the interface. */
const LEGACY_NON_VISUAL_FOLDERS: ReadonlySet<string> = new Set(['lang', 'font', 'title', 'achievement', 'gui'])
/** Files of those folders that a render draws all the same: the item atlas of 1.0 to 1.4. */
const LEGACY_VISUAL_EXCEPTIONS: ReadonlySet<string> = new Set(['gui/items.png'])
/** Root folders of textures; any other root folder counts as visual, in the group `other`. */
const LEGACY_TEXTURE_FOLDERS: ReadonlySet<string> = new Set([
  'textures',
  'terrain',
  'gui',
  'misc',
  'mob',
  'item',
  'armor',
  'art',
  'environment',
])
/** The icon of the default pack, the only image at the root that no render draws. */
const LEGACY_NON_VISUAL_ROOT_FILES: ReadonlySet<string> = new Set(['pack.png'])
/** `<namespace>/<folder>` stands for `jar/<folder>` at the root of a jar, and `jar` for its own files. */
const LEGACY_JAR_FOLDER = 'jar'

function jarRootPlaceOf(file: string, parts: readonly string[]): VisualPlace | null {
  if (parts.length === 1) {
    if (!file.endsWith('.png') || LEGACY_NON_VISUAL_ROOT_FILES.has(file)) return null
    return { folder: LEGACY_JAR_FOLDER, group: 'textures' }
  }
  const folder = parts[0] as string
  if (LEGACY_NON_VISUAL_FOLDERS.has(folder) && !LEGACY_VISUAL_EXCEPTIONS.has(file)) return null
  return { folder: `${LEGACY_JAR_FOLDER}/${folder}`, group: LEGACY_TEXTURE_FOLDERS.has(folder) ? 'textures' : 'other' }
}

/**
 * Where an inventory path (`assets/<namespace>/<folder>/…` or `index/<namespace>/<folder>/…`, or a
 * path at the root of a jar before 1.6) sits when it can change an image; null when it cannot.
 */
export function visualPlaceOf(file: string): VisualPlace | null {
  const parts = file.split('/')
  if (parts[0] !== 'assets' && parts[0] !== 'index') return jarRootPlaceOf(file, parts)
  if (parts.length < 4) return null
  const namespace = parts[1] as string
  const folder = parts[2] as string
  if (NON_VISUAL_NAMESPACES.has(namespace) || NON_VISUAL_FOLDERS.has(folder)) return null
  if (folder === 'textures' && parts.length > 4 && NON_VISUAL_TEXTURE_FOLDERS.has(parts[3] as string)) return null
  return { folder: `${namespace}/${folder}`, group: GROUP_OF_FOLDER.get(folder) ?? 'other' }
}

// ---- item definitions ---------------------------------------------------------------------------

const ITEM_DEFINITION = /^assets\/[^/]+\/items\/.+\.json$/
const MAX_MODEL_DEPTH = 64

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const namespaced = (id: string): string => (id.includes(':') ? id : `minecraft:${id}`)

const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

/**
 * Records what one node of an item model tree uses, then walks its children (every child, even after
 * one that cannot be followed). False when a node of the tree is not an item model.
 */
function walkItemModel(node: unknown, depth: number, found: Set<string>): boolean {
  if (depth > MAX_MODEL_DEPTH || !isRecord(node) || typeof node.type !== 'string') return false
  const type = namespaced(node.type)
  found.add(`model:${type}`)
  if (typeof node.property === 'string') found.add(`property:${namespaced(node.property)}`)
  // `minecraft:special` names its renderer in `model`; `minecraft:model` names a model file there.
  if (type === 'minecraft:special' && isRecord(node.model) && typeof node.model.type === 'string') {
    found.add(`special:${namespaced(node.model.type)}`)
  }
  for (const tint of listOf(node.tints)) {
    if (isRecord(tint) && typeof tint.type === 'string') found.add(`tint:${namespaced(tint.type)}`)
  }
  const children: unknown[] = [
    ...[node.on_true, node.on_false, node.fallback].filter((child) => child !== undefined),
    ...listOf(node.models),
    // `cases[].when` and `entries[].threshold` are values, not models.
    ...[...listOf(node.cases), ...listOf(node.entries)].map((choice) => (isRecord(choice) ? choice.model : choice)),
  ]
  return children.map((child) => walkItemModel(child, depth + 1, found)).every(Boolean)
}

function readItemTypes(file: string, bytes: Uint8Array, found: Set<string>): void {
  let definition: unknown
  try {
    const text = Buffer.from(bytes).toString('utf8')
    definition = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) // without a byte order mark
  } catch {
    definition = undefined
  }
  if (!isRecord(definition) || !walkItemModel(definition.model, 0, found)) found.add(`unreadable:${file}`)
}

// ---- inventories --------------------------------------------------------------------------------

const AssetIndexSchema = z.object({
  objects: z.record(z.string(), z.object({ hash: z.string().regex(/^[0-9a-f]{40}$/) })),
})

/** Files read at once from the jar: the reads overlap their inflating and hashing. */
const READS_IN_FLIGHT = 8

async function hashJarFiles(
  reader: ResourceReader,
  wanted: readonly string[],
  files: Map<string, string>,
  itemTypes: Set<string>,
  signal: AbortSignal | undefined,
): Promise<void> {
  const total = wanted.length
  let next = 0
  const worker = async (): Promise<void> => {
    try {
      while (next < total) {
        signal?.throwIfAborted()
        const file = wanted[next++] as string
        // read() caches the hash, so an item definition is inflated once.
        if (ITEM_DEFINITION.test(file)) readItemTypes(file, await reader.read(file), itemTypes)
        files.set(file, await reader.sha256(file))
      }
    } catch (error) {
      next = total // the other readers stop at their next file
      throw error
    }
  }
  await Promise.all(Array.from({ length: READS_IN_FLIGHT }, worker))
}

/**
 * The resources at the root of a jar before 1.6: every file but the classes, the signatures and the
 * Java sources (the jar of 1.1 holds four, `isom/*.java`): code, not resources.
 */
const isRootResource = (file: string): boolean =>
  !file.startsWith('META-INF/') && !file.endsWith('.class') && !file.endsWith('.java')

/**
 * The resources a jar is compared by: its assets/ when one of them can change an image (1.6 and
 * later), otherwise its resources at the root (before 1.6). False, with nothing read, when neither
 * holds such a file.
 */
async function hashJar(
  jarPath: string,
  files: Map<string, string>,
  itemTypes: Set<string>,
  signal: AbortSignal | undefined,
): Promise<boolean> {
  const assets = await openResourceReader(jarPath)
  try {
    if (assets.files.some((file) => visualPlaceOf(file) !== null)) {
      await hashJarFiles(assets, assets.files, files, itemTypes, signal)
      return true
    }
  } finally {
    await assets.close()
  }
  signal?.throwIfAborted()
  const root = await openResourceReader(jarPath, { prefixes: [''] })
  try {
    const resources = root.files.filter(isRootResource)
    if (!resources.some((file) => visualPlaceOf(file) !== null)) return false
    // An `index/` folder would mix with the objects of the asset index: no jar of Mojang has one.
    const clash = resources.find((file) => file.startsWith('index/'))
    if (clash !== undefined) throw new Error(`the client jar holds ${clash}, a path kept for the asset index`)
    await hashJarFiles(root, resources, files, itemTypes, signal)
    return true
  } finally {
    await root.close()
  }
}

/**
 * Hashes every asset of one version. Throws when the jar holds no file that can change an image,
 * under assets/ or at its root: an empty inventory would read as "unchanged".
 */
export async function readAssetInventory(request: AssetInventoryRequest): Promise<AssetInventory> {
  const { version, signal } = request
  signal?.throwIfAborted()
  const files = new Map<string, string>()
  const itemTypes = new Set<string>()
  if (!(await hashJar(request.jarPath, files, itemTypes, signal))) {
    throw new Error(
      `the client jar of Minecraft ${version} has no asset that can change an image, under assets/ or at its ` +
        'root: its assets cannot be compared',
    )
  }
  signal?.throwIfAborted()
  const index = AssetIndexSchema.safeParse(JSON.parse(await readFile(request.assetIndexPath, 'utf8')))
  if (!index.success) {
    throw new Error(`the asset index of Minecraft ${version} is not one: ${z.prettifyError(index.error)}`)
  }
  for (const [name, object] of Object.entries(index.data.objects)) files.set(`index/${name}`, object.hash)

  const visualFolders = new Set<string>()
  for (const file of files.keys()) {
    const place = visualPlaceOf(file)
    if (place !== null) visualFolders.add(place.folder)
  }
  return { version, javaMajor: request.javaMajor, files, itemTypes, visualFolders }
}

// ---- comparison ---------------------------------------------------------------------------------

type Counts = { -readonly [K in keyof AssetCounts]: number }

const noCounts = (): Counts => ({ added: 0, modified: 0, removed: 0 })

/** What `newer` has and `older` has not, sorted. */
const onlyIn = (newer: ReadonlySet<string>, older: ReadonlySet<string>): string[] =>
  [...newer].filter((value) => !older.has(value)).sort()

function adaptationOf(older: AssetInventory, newer: AssetInventory): AssetAdaptation[] {
  const signals: AssetAdaptation[] = []
  const types = onlyIn(newer.itemTypes, older.itemTypes)
  if (types.length > 0) signals.push({ reason: 'item-types', values: types })
  const folders = onlyIn(newer.visualFolders, older.visualFolders)
  if (folders.length > 0) signals.push({ reason: 'asset-folder', values: folders })
  if (older.javaMajor !== newer.javaMajor) {
    signals.push({ reason: 'java', values: [`${older.javaMajor} → ${newer.javaMajor}`] })
  }
  return signals
}

function classOf(visual: AssetCounts, adaptation: readonly AssetAdaptation[]): AssetChangeClass {
  if (adaptation.length > 0) return 'adaptation'
  if (visual.modified + visual.removed > 0) return 'modified'
  return visual.added > 0 ? 'new' : 'unchanged'
}

/**
 * What changed from `older` to `newer` (`against` and `version` of the summary): the counts, the
 * class, the signals and every visual file that differs, sorted by path. `comparedAt` is an ISO date.
 */
export function compareAssetInventories(
  older: AssetInventory,
  newer: AssetInventory,
  comparedAt: string,
): VersionsDiff {
  if (older.version === newer.version) throw new Error(`Minecraft ${newer.version} cannot be compared with itself`)
  const visual = noCounts()
  const other = noCounts()
  const groups = new Map<AssetGroup, Counts>()
  const files: VersionsDiff['files'] = []
  const paths = [...new Set([...older.files.keys(), ...newer.files.keys()])].sort()
  for (const file of paths) {
    const before = older.files.get(file)
    const after = newer.files.get(file)
    if (before === after) continue
    const change = before === undefined ? 'added' : after === undefined ? 'removed' : 'modified'
    const place = visualPlaceOf(file)
    if (place === null) {
      other[change]++
      continue
    }
    visual[change]++
    const counts = groups.get(place.group) ?? noCounts()
    counts[change]++
    groups.set(place.group, counts)
    files.push({ path: file, change })
  }
  const adaptation = adaptationOf(older, newer)
  return {
    schema: 1,
    summary: {
      version: newer.version,
      against: older.version,
      comparedAt,
      class: classOf(visual, adaptation),
      visual,
      groups: ASSET_GROUPS.flatMap((group) => {
        const counts = groups.get(group)
        return counts === undefined ? [] : [{ group, ...counts }]
      }),
      other,
      adaptation,
    },
    files,
  }
}
