// openLibrary: read-only access to the LIBRARY/ folder of a collection or to an export folder
// (docs/ASSET_FORMAT.md, D.4). The index is read and checked once at opening; lookups then work in
// memory. Nothing is ever written, and nothing is read or given outside the folder: a path must be
// safe as written, and its real path (links and junctions followed) inside the real folder.
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { SdkError } from './errors.ts'
import { assertReallyInside, assertReallyInsideSync, isMissing, realFolder, resolveInside } from './paths.ts'
import type {
  Asset,
  AssetFilter,
  AssetIndex,
  AssetSource,
  CollectionInfo,
  ExportManifest,
  RenderType,
  ResolvedSpriteSheets,
} from './types.ts'
import { parseJson, readAssetIndex, readExportManifest, readSpriteSheets } from './validate.ts'
import { FILES } from './version.ts'

/** An opened library or export. Every element and every list is frozen. */
export interface Library {
  /** Absolute path of the folder given to openLibrary. */
  readonly dir: string
  /** The whole index.json, as read. */
  readonly index: AssetIndex
  /** `formatVersion` of index.json, for example `1.0`. */
  readonly formatVersion: string
  /** Version of Minecraft of the collection (`collection.minecraftVersion`). */
  readonly minecraftVersion: string
  readonly collection: CollectionInfo
  /** Every element, in the order of the index (B.2), removed ones included. */
  readonly assets: readonly Asset[]
  /** export.json of an export folder; null for the LIBRARY/ folder of a collection. */
  readonly export: ExportManifest | null
  /**
   * index.json 1.1: the sources of the images (resource packs, then mods, then the game), highest
   * priority first; null for an index of the game alone.
   */
  readonly sources: readonly AssetSource[] | null
  /** The element of that key, or undefined. */
  get(key: string): Asset | undefined
  /**
   * The source an element's image is drawn from (its `source` in `sources`); null when the index
   * lists no sources or does not know it for that element (entity portraits, code alone).
   */
  sourceOf(asset: Pick<Asset, 'source'>): AssetSource | null
  /** Inventory icon of an id (and a variant; none when left out). */
  icon(id: string, variant?: string | null): Asset | undefined
  /** Block view (render `blockstate`) of an id. */
  blockView(id: string, variant?: string | null): Asset | undefined
  /** Entity portrait of an id, default camera. */
  entity(id: string, variant?: string | null): Asset | undefined
  /** Every element of an id (every variant and camera), optionally of one render, in index order. */
  variantsOf(id: string, render?: RenderType): readonly Asset[]
  /** The elements that match every criterion given, in index order; no criterion keeps them all. */
  filter(criteria?: AssetFilter): readonly Asset[]
  /**
   * Absolute path of the PNG of an element, under `dir`; never outside the folder, even through a
   * link or a junction (SdkPathError).
   */
  resolve(asset: Pick<Asset, 'path'>): string
  /** sheets/sprites.json with the absolute paths of the sheets, or null when the folder has none. */
  sprites(): Promise<ResolvedSpriteSheets | null>
}

/**
 * The text of `relative` inside `root` (whose real path is `realRoot`), or null when it does not
 * exist. Throws an SdkPathError when its real path leaves the folder.
 */
async function readOptional(root: string, realRoot: string, relative: string): Promise<string | null> {
  const file = resolveInside(root, relative, relative, '')
  await assertReallyInside(realRoot, file, relative, '', relative)
  try {
    return await readFile(file, 'utf8')
  } catch (error) {
    if (isMissing(error)) return null
    throw new SdkError(
      relative,
      `${relative} cannot be read: ${error instanceof Error ? error.message : String(error)}`,
      {
        cause: error,
      },
    )
  }
}

/** True when `relative` exists inside the folder; false too when its real path leaves the folder. */
async function existsInside(root: string, realRoot: string, relative: string): Promise<boolean> {
  try {
    const file = resolveInside(root, relative, relative, '')
    await assertReallyInside(realRoot, file, relative, '', relative)
    await stat(file)
    return true
  } catch {
    return false
  }
}

function matches(value: string, criterion: string | readonly string[] | undefined): boolean {
  if (criterion === undefined) return true
  return typeof criterion === 'string' ? value === criterion : criterion.includes(value)
}

function matchesAny(values: readonly string[], criterion: string | readonly string[]): boolean {
  return values.some((value) => matches(value, criterion))
}

function viewKey(render: string, id: string, variant: string | null | undefined): string {
  return JSON.stringify([render, id, variant ?? null])
}

class OpenedLibrary implements Library {
  readonly dir: string
  readonly index: AssetIndex
  readonly formatVersion: string
  readonly minecraftVersion: string
  readonly collection: CollectionInfo
  readonly assets: readonly Asset[]
  readonly export: ExportManifest | null
  readonly sources: readonly AssetSource[] | null
  /** Real path of `dir`, which every file read or given must stay in. */
  readonly #realDir: string
  readonly #byKey = new Map<string, Asset>()
  readonly #sourceById = new Map<string, AssetSource>()
  readonly #byView = new Map<string, Asset>()
  readonly #byId = new Map<string, Asset[]>()
  #sprites: Promise<ResolvedSpriteSheets | null> | null = null

  constructor(dir: string, realDir: string, index: AssetIndex, manifest: ExportManifest | null) {
    this.dir = dir
    this.#realDir = realDir
    this.index = index
    this.formatVersion = index.formatVersion
    this.minecraftVersion = index.collection.minecraftVersion
    this.collection = index.collection
    this.assets = index.assets
    this.export = manifest
    this.sources = index.sources ?? null
    for (const source of index.sources ?? []) this.#sourceById.set(source.id, source)
    for (const asset of index.assets) {
      this.#byKey.set(asset.key, asset)
      if (asset.entity === null || asset.entity.camera === 'default') {
        const view = viewKey(asset.render, asset.id, asset.variant)
        if (!this.#byView.has(view)) this.#byView.set(view, asset)
      }
      const sameId = this.#byId.get(asset.id)
      if (sameId === undefined) this.#byId.set(asset.id, [asset])
      else sameId.push(asset)
    }
  }

  get(key: string): Asset | undefined {
    return this.#byKey.get(key)
  }

  sourceOf(asset: Pick<Asset, 'source'>): AssetSource | null {
    return typeof asset.source === 'string' ? (this.#sourceById.get(asset.source) ?? null) : null
  }

  icon(id: string, variant?: string | null): Asset | undefined {
    return this.#byView.get(viewKey('inventory', id, variant))
  }

  blockView(id: string, variant?: string | null): Asset | undefined {
    return this.#byView.get(viewKey('blockstate', id, variant))
  }

  entity(id: string, variant?: string | null): Asset | undefined {
    return this.#byView.get(viewKey('entity', id, variant))
  }

  variantsOf(id: string, render?: RenderType): readonly Asset[] {
    const all = this.#byId.get(id) ?? []
    return Object.freeze(render === undefined ? [...all] : all.filter((asset) => asset.render === render))
  }

  filter(criteria: AssetFilter = {}): readonly Asset[] {
    const { type, render, category, creativeTab, status, entityGroup } = criteria
    return Object.freeze(
      this.assets.filter(
        (asset) =>
          matches(asset.type, type) &&
          matches(asset.render, render) &&
          matches(asset.category, category) &&
          matches(asset.status, status) &&
          (creativeTab === undefined || (asset.creative !== null && matchesAny(asset.creative.tabs, creativeTab))) &&
          (entityGroup === undefined || (asset.entity !== null && matches(asset.entity.group, entityGroup))),
      ),
    )
  }

  resolve(asset: Pick<Asset, 'path'>): string {
    const file = resolveInside(this.dir, asset.path, FILES.index, 'path')
    assertReallyInsideSync(this.#realDir, file, FILES.index, 'path', asset.path)
    return file
  }

  sprites(): Promise<ResolvedSpriteSheets | null> {
    if (this.#sprites === null) {
      const reading = this.#readSprites()
      this.#sprites = reading
      reading.catch(() => {
        // A failed read is not kept: the next call reads the file again.
        if (this.#sprites === reading) this.#sprites = null
      })
    }
    return this.#sprites
  }

  async #readSprites(): Promise<ResolvedSpriteSheets | null> {
    const text = await readOptional(this.dir, this.#realDir, FILES.sprites)
    if (text === null) return null
    const sheets = readSpriteSheets(parseJson(text, FILES.sprites), FILES.sprites)
    const sheetsDir = resolveInside(this.dir, FILES.sheetsDir, FILES.sprites, '')
    const resolved = await Promise.all(
      sheets.sheets.map(async (sheet, i) => {
        const where = `sheets[${String(i)}].file`
        const absolutePath = resolveInside(sheetsDir, sheet.file, FILES.sprites, where)
        await assertReallyInside(this.#realDir, absolutePath, FILES.sprites, where, sheet.file)
        return Object.freeze({ ...sheet, absolutePath })
      }),
    )
    return Object.freeze({
      ...sheets,
      file: resolveInside(this.dir, FILES.sprites, FILES.sprites, ''),
      sheets: Object.freeze(resolved),
    })
  }
}

/**
 * The folders of an export of several sizes (`16px`, `32px`…) that export.json lists, or null when
 * the folder holds no readable export.json of several sizes.
 */
async function sizeFolders(root: string, realRoot: string): Promise<string[] | null> {
  try {
    const text = await readOptional(root, realRoot, FILES.manifest)
    if (text === null) return null
    const folders = readExportManifest(parseJson(text, FILES.manifest), FILES.manifest).contents.sizes
    return folders === undefined ? null : folders.map((entry) => entry.folder)
  } catch {
    // An unreadable export.json: the usual message about the missing index.
    return null
  }
}

/**
 * Opens the LIBRARY/ folder of a collection (`collections/<id>/LIBRARY`) or an export folder, read
 * only. An export of several sizes (mas.export 1.1) is opened one size at a time, by its folder
 * `<N>px` (each holds index.json): its root is refused with an SdkError that names those folders. Reads and checks index.json, and export.json when present. Throws an SdkFormatError for a
 * file of another format or of an unknown major (the message says which SDK to take), an
 * SdkValidationError for invalid content, an SdkPathError for a path that would leave the folder, as
 * written or through a link or a junction. The folder given may itself be a link.
 */
export async function openLibrary(dir: string): Promise<Library> {
  const root = path.resolve(dir)
  // The folder given may itself be a link or a junction: its real path is the limit.
  const realRoot = await realFolder(root).catch((error: unknown) => {
    throw new SdkError(
      FILES.index,
      `${root} cannot be read: ${error instanceof Error ? error.message : String(error)}`,
      {
        cause: error,
      },
    )
  })
  const text = realRoot === null ? null : await readOptional(root, realRoot, FILES.index)
  if (realRoot !== null && text === null) {
    // An export of several sizes (mas.export 1.1) has no index at its root: one folder per size has.
    const folders = await sizeFolders(root, realRoot)
    if (folders !== null) {
      throw new SdkError(
        FILES.index,
        `${root} is an export of several sizes, with no ${FILES.index} at its root: open one of its folders, ${folders.join(', ')} (for example ${path.join(root, folders[0] ?? '')}); each opens like an export of one size.`,
      )
    }
  }
  if (realRoot === null || text === null) {
    const hint =
      realRoot !== null && (await existsInside(root, realRoot, `LIBRARY/${FILES.index}`))
        ? ` ${path.join(root, 'LIBRARY')} holds one: open that folder.`
        : ''
    throw new SdkError(
      FILES.index,
      `no ${FILES.index} in ${root}: openLibrary takes the LIBRARY folder of a collection (collections/<id>/LIBRARY) or an export folder.${hint}`,
    )
  }
  const index = readAssetIndex(parseJson(text, FILES.index), FILES.index)
  const manifestText = await readOptional(root, realRoot, FILES.manifest)
  const manifest =
    manifestText === null ? null : readExportManifest(parseJson(manifestText, FILES.manifest), FILES.manifest)
  return new OpenedLibrary(root, realRoot, index, manifest)
}
