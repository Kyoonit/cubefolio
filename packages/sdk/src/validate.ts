// Reading of the public files, written by hand (D-95): `format` and the major of `formatVersion`
// first (SdkFormatError), then every field the SDK exposes, with its type (SdkValidationError).
// Unknown fields are ignored (left out of the result), unknown values of an enumeration are kept as
// they are, paths are checked (SdkPathError). The results are frozen copies.
import { majorOf, SdkFormatError, SdkPathError, SdkValidationError } from './errors.ts'
import { isSafeRelativePath } from './paths.ts'
import type {
  Asset,
  AssetCounts,
  AssetCreative,
  AssetEntity,
  AssetIndex,
  AssetLegacy,
  AssetSource,
  CollectionInfo,
  ContentBox,
  ExportEnvironment,
  ExportEnvironmentEntry,
  ExportInclude,
  ExportManifest,
  ExportProfile,
  ExportSizeFolder,
  Generator,
  RenderSettings,
  Sprite,
  SpriteSheet,
  SpriteSheets,
  SpriteSheetSettings,
} from './types.ts'
import { FORMATS, type FormatName, SUPPORTED_FORMAT_MAJOR } from './version.ts'

type Json = { readonly [key: string]: unknown }

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function at(where: string, key: string | number): string {
  if (typeof key === 'number') return `${where}[${String(key)}]`
  return where === '' ? key : `${where}.${key}`
}

function describe(value: unknown): string {
  if (value === undefined) return 'missing'
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'an array'
  if (typeof value === 'string') return `the text ${JSON.stringify(value.slice(0, 80))}`
  if (typeof value === 'number' || typeof value === 'boolean') return `${typeof value} ${String(value)}`
  return typeof value === 'object' ? 'an object' : typeof value
}

/** Typed reads of one file; the first problem throws an SdkValidationError naming the file and the field. */
class FieldReader {
  readonly file: string

  constructor(file: string) {
    this.file = file
  }

  fail(where: string, expected: string, value: unknown): never {
    throw new SdkValidationError(this.file, where, `must be ${expected}, found ${describe(value)}`)
  }

  object(value: unknown, where: string): Json {
    if (!isObject(value)) this.fail(where === '' ? '(root)' : where, 'an object', value)
    return value
  }

  get(record: Json, key: string): unknown {
    return Object.hasOwn(record, key) ? record[key] : undefined
  }

  child(record: Json, key: string, where: string): Json {
    return this.object(this.get(record, key), at(where, key))
  }

  string(record: Json, key: string, where: string): string {
    const value = this.get(record, key)
    if (typeof value !== 'string' || value.length === 0) this.fail(at(where, key), 'a non-empty text', value)
    return value
  }

  nullableString(record: Json, key: string, where: string): string | null {
    return this.get(record, key) === null ? null : this.string(record, key, where)
  }

  integer(record: Json, key: string, where: string, min: number): number {
    const value = this.get(record, key)
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) {
      this.fail(at(where, key), `an integer of at least ${String(min)}`, value)
    }
    return value
  }

  nullableInteger(record: Json, key: string, where: string, min: number): number | null {
    return this.get(record, key) === null ? null : this.integer(record, key, where, min)
  }

  positiveNumber(record: Json, key: string, where: string): number {
    const value = this.get(record, key)
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      this.fail(at(where, key), 'a number above 0', value)
    }
    return value
  }

  boolean(record: Json, key: string, where: string): boolean {
    const value = this.get(record, key)
    if (typeof value !== 'boolean') this.fail(at(where, key), 'true or false', value)
    return value
  }

  array(record: Json, key: string, where: string): readonly unknown[] {
    const value = this.get(record, key)
    if (!Array.isArray(value)) this.fail(at(where, key), 'an array', value)
    return value
  }

  strings(record: Json, key: string, where: string): readonly string[] {
    const list = this.array(record, key, where)
    list.forEach((value, position) => {
      if (typeof value !== 'string' || value.length === 0)
        this.fail(at(at(where, key), position), 'a non-empty text', value)
    })
    return Object.freeze([...(list as string[])])
  }

  nullableStrings(record: Json, key: string, where: string): readonly string[] | null {
    return this.get(record, key) === null ? null : this.strings(record, key, where)
  }

  /** An object whose values are all read by `read`, copied without touching any prototype. */
  record<T>(record: Json, key: string, where: string, read: (value: unknown, where: string) => T): Record<string, T> {
    const source = this.child(record, key, where)
    const entries = Object.keys(source).map((name): [string, T] => [
      name,
      read(source[name], `${at(where, key)}[${JSON.stringify(name)}]`),
    ])
    return Object.freeze(Object.fromEntries(entries) as Record<string, T>)
  }

  nullable<T>(record: Json, key: string, where: string, read: (value: Json, where: string) => T): T | null {
    const value = this.get(record, key)
    if (value === null) return null
    return read(this.object(value, at(where, key)), at(where, key))
  }
}

/**
 * Checks `format` and the major of `formatVersion` before anything else, so that a file of another
 * major gets a clear message rather than a list of field errors. Returns `formatVersion`.
 */
export function checkHeader(value: unknown, file: string, name: FormatName): string {
  const format = FORMATS[name]
  const record = isObject(value) ? value : {}
  const foundFormat = typeof record.format === 'string' ? record.format : null
  const foundVersion = typeof record.formatVersion === 'string' ? record.formatVersion : null
  if (foundFormat !== format || foundVersion === null || majorOf(foundVersion) !== SUPPORTED_FORMAT_MAJOR) {
    throw new SdkFormatError(file, format, foundFormat, foundVersion)
  }
  return foundVersion
}

/** The text of a JSON file (a UTF-8 byte order mark is accepted). */
export function parseJson(text: string, file: string): unknown {
  try {
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as unknown
  } catch (error) {
    throw new SdkValidationError(
      file,
      '',
      `is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      {
        cause: error,
      },
    )
  }
}

// Parts shared by several files.

function readGenerator(r: FieldReader, record: Json, where: string): Generator {
  const value = r.child(record, 'generator', where)
  const w = at(where, 'generator')
  return Object.freeze({ name: r.string(value, 'name', w), version: r.string(value, 'version', w) })
}

function readCollection(r: FieldReader, record: Json, where: string): CollectionInfo {
  const value = r.child(record, 'collection', where)
  const w = at(where, 'collection')
  return Object.freeze({
    id: r.string(value, 'id', w),
    name: r.string(value, 'name', w),
    kind: r.string(value, 'kind', w),
    minecraftVersion: r.string(value, 'minecraftVersion', w),
    revision: r.integer(value, 'revision', w, 0),
  })
}

// index.json (part B).

function readContentBox(r: FieldReader, record: Json, where: string): ContentBox {
  const value = r.child(record, 'contentBox', where)
  const w = at(where, 'contentBox')
  return Object.freeze({
    x: r.integer(value, 'x', w, 0),
    y: r.integer(value, 'y', w, 0),
    w: r.integer(value, 'w', w, 1),
    h: r.integer(value, 'h', w, 1),
  })
}

function readCreative(r: FieldReader, value: Json, where: string): AssetCreative {
  return Object.freeze({
    in: r.boolean(value, 'in', where),
    tabs: r.strings(value, 'tabs', where),
    order: r.nullableInteger(value, 'order', where, 0),
  })
}

function readLegacy(r: FieldReader, value: Json, where: string): AssetLegacy {
  return Object.freeze({
    numericId: r.integer(value, 'numericId', where, 0),
    meta: r.integer(value, 'meta', where, 0),
    unlocalizedName: r.string(value, 'unlocalizedName', where),
  })
}

function readEntity(r: FieldReader, value: Json, where: string): AssetEntity {
  return Object.freeze({
    group: r.string(value, 'group', where),
    spawnable: r.boolean(value, 'spawnable', where),
    camera: r.string(value, 'camera', where),
    pixelsPerBlock: r.positiveNumber(value, 'pixelsPerBlock', where),
  })
}

/**
 * `sources` of an index 1.1 (B.1, D-211), when present: one source or more, each with an id given
 * once; null when absent (an index 1.0, or the game alone). The kind is open: `mod` (wave U6B) is
 * read like any kind, known or not.
 */
function readSources(r: FieldReader, record: Json): readonly AssetSource[] | null {
  if (r.get(record, 'sources') === undefined) return null
  const list = r.array(record, 'sources', '')
  if (list.length === 0) r.fail('sources', 'a list of at least one source', list)
  const ids = new Set<string>()
  return Object.freeze(
    list.map((value, i): AssetSource => {
      const w = at('sources', i)
      const source = r.object(value, w)
      const id = r.string(source, 'id', w)
      if (ids.has(id)) throw new SdkValidationError(r.file, at(w, 'id'), `lists ${id} twice`)
      ids.add(id)
      return Object.freeze({
        id,
        kind: r.string(source, 'kind', w),
        name: r.string(source, 'name', w),
        sha256: r.nullableString(source, 'sha256', w),
      })
    }),
  )
}

/**
 * `source` of an element of an index that lists `sources`: required, null or the id of one of them.
 * Without `sources` the field is not read (an unknown field, B.3).
 */
function readAssetSource(r: FieldReader, record: Json, where: string, ids: ReadonlySet<string>): string | null {
  const value = r.get(record, 'source')
  if (value === null) return null
  if (typeof value !== 'string' || !ids.has(value)) {
    r.fail(at(where, 'source'), 'null or the id of a source listed in sources', value)
  }
  return value
}

function readAsset(r: FieldReader, value: unknown, where: string, sourceIds: ReadonlySet<string> | null): Asset {
  const record = r.object(value, where)
  const path = r.get(record, 'path')
  if (!isSafeRelativePath(path)) {
    if (typeof path !== 'string') r.fail(at(where, 'path'), 'a relative path', path)
    throw new SdkPathError(r.file, at(where, 'path'), path)
  }
  const variantProps =
    r.get(record, 'variantProps') === null
      ? null
      : r.record(record, 'variantProps', where, (prop, w) => {
          if (typeof prop !== 'string' && typeof prop !== 'number' && typeof prop !== 'boolean') {
            r.fail(w, 'a text, a number or a boolean', prop)
          }
          return prop
        })
  const names = r.record(record, 'names', where, (name, w) => {
    if (typeof name !== 'string' || name.length === 0) r.fail(w, 'a non-empty text', name)
    return name
  })
  const enUs = names.en_us
  if (enUs === undefined) r.fail(at(at(where, 'names'), 'en_us'), 'a non-empty text', undefined)
  return Object.freeze({
    key: r.string(record, 'key', where),
    id: r.string(record, 'id', where),
    type: r.string(record, 'type', where),
    render: r.string(record, 'render', where),
    category: r.string(record, 'category', where),
    variant: r.nullableString(record, 'variant', where),
    variantProps,
    name: r.string(record, 'name', where),
    names: names as Asset['names'],
    path,
    width: r.integer(record, 'width', where, 1),
    height: r.integer(record, 'height', where, 1),
    contentBox: readContentBox(r, record, where),
    transparent: r.boolean(record, 'transparent', where),
    sha256: r.string(record, 'sha256', where),
    pixelHash: r.string(record, 'pixelHash', where),
    creative: r.nullable(record, 'creative', where, (v, w) => readCreative(r, v, w)),
    maxStackSize: r.nullableInteger(record, 'maxStackSize', where, 0),
    status: r.string(record, 'status', where),
    renderedWith: r.string(record, 'renderedWith', where),
    verifiedWith: r.string(record, 'verifiedWith', where),
    addedIn: r.nullableString(record, 'addedIn', where),
    updatedIn: r.nullableString(record, 'updatedIn', where),
    removedIn: r.nullableString(record, 'removedIn', where),
    legacy: r.nullable(record, 'legacy', where, (v, w) => readLegacy(r, v, w)),
    entity: r.nullable(record, 'entity', where, (v, w) => readEntity(r, v, w)),
    ...(sourceIds === null ? {} : { source: readAssetSource(r, record, where, sourceIds) }),
  })
}

function readCounts(r: FieldReader, record: Json): AssetCounts {
  const value = r.child(record, 'counts', '')
  const count = (n: unknown, w: string): number => {
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) r.fail(w, 'an integer of at least 0', n)
    return n
  }
  return Object.freeze({
    total: r.integer(value, 'total', 'counts', 0),
    byType: r.record(value, 'byType', 'counts', count),
    byCategory: r.record(value, 'byCategory', 'counts', count),
  })
}

function readRender(r: FieldReader, record: Json): RenderSettings {
  const value = r.child(record, 'render', '')
  return Object.freeze({
    size: r.integer(value, 'size', 'render', 1),
    supersample: r.integer(value, 'supersample', 'render', 1),
    background: r.string(value, 'background', 'render'),
    glint: r.string(value, 'glint', 'render'),
  })
}

/** Reads the value of an index.json: any 1.x (B.3); `sources` and each element's `source` of 1.1 when present. */
export function readAssetIndex(value: unknown, file: string): AssetIndex {
  const formatVersion = checkHeader(value, file, 'assetIndex')
  const r: FieldReader = new FieldReader(file)
  const record = r.object(value, '')
  const generator = readGenerator(r, record, '')
  const generatedAt = r.string(record, 'generatedAt', '')
  const collection = readCollection(r, record, '')
  const render = readRender(r, record)
  const sources = readSources(r, record)
  const sourceIds = sources === null ? null : new Set(sources.map((source) => source.id))
  const counts = readCounts(r, record)
  const assets = Object.freeze(
    r.array(record, 'assets', '').map((asset, i) => readAsset(r, asset, at('assets', i), sourceIds)),
  )
  const keys = new Set<string>()
  assets.forEach((asset, i) => {
    if (keys.has(asset.key)) throw new SdkValidationError(file, at(at('assets', i), 'key'), `lists ${asset.key} twice`)
    keys.add(asset.key)
  })
  return Object.freeze({
    format: FORMATS.assetIndex,
    formatVersion,
    generator,
    generatedAt,
    collection,
    render,
    ...(sources === null ? {} : { sources }),
    counts,
    assets,
  })
}

// sheets/sprites.json (C.4).

function readSheet(r: FieldReader, value: unknown, where: string): SpriteSheet {
  const record = r.object(value, where)
  const file = r.get(record, 'file')
  if (!isSafeRelativePath(file) || file.includes('/')) {
    if (typeof file !== 'string') r.fail(at(where, 'file'), 'a file name', file)
    throw new SdkPathError(r.file, at(where, 'file'), file)
  }
  return Object.freeze({
    file,
    group: r.string(record, 'group', where),
    width: r.integer(record, 'width', where, 1),
    height: r.integer(record, 'height', where, 1),
    count: r.integer(record, 'count', where, 1),
  })
}

/** Reads the value of a sprites.json: any 1.x (B.3). Each sprite is on a sheet of the file. */
export function readSpriteSheets(value: unknown, file: string): SpriteSheets {
  const formatVersion = checkHeader(value, file, 'spriteSheets')
  const r: FieldReader = new FieldReader(file)
  const record = r.object(value, '')
  const sheets = Object.freeze(r.array(record, 'sheets', '').map((sheet, i) => readSheet(r, sheet, at('sheets', i))))
  if (sheets.length === 0) r.fail('sheets', 'a list of at least one sheet', [])
  const sprites = r.record(record, 'sprites', '', (sprite, w): Sprite => {
    const s = r.object(sprite, w)
    const read: Sprite = Object.freeze({
      sheet: r.integer(s, 'sheet', w, 0),
      index: r.integer(s, 'index', w, 0),
      x: r.integer(s, 'x', w, 0),
      y: r.integer(s, 'y', w, 0),
      w: r.integer(s, 'w', w, 1),
      h: r.integer(s, 'h', w, 1),
    })
    const sheet = sheets[read.sheet]
    if (sheet === undefined)
      r.fail(at(w, 'sheet'), `the position of one of the ${String(sheets.length)} sheets`, read.sheet)
    if (read.index >= sheet.count)
      r.fail(at(w, 'index'), `below the ${String(sheet.count)} tiles of ${sheet.file}`, read.index)
    return read
  })
  return Object.freeze({
    format: FORMATS.spriteSheets,
    formatVersion,
    tile: r.integer(record, 'tile', '', 1),
    columns: r.integer(record, 'columns', '', 1),
    sheets,
    sprites,
  })
}

// export.json (C.2).

function readInclude(r: FieldReader, value: Json, where: string): ExportInclude {
  return Object.freeze({
    types: r.nullableStrings(value, 'types', where),
    renders: r.nullableStrings(value, 'renders', where),
    categories: r.nullableStrings(value, 'categories', where),
    statuses: r.strings(value, 'statuses', where),
    variants: r.boolean(value, 'variants', where),
  })
}

function readSpriteSettings(r: FieldReader, value: Json, where: string): SpriteSheetSettings {
  return Object.freeze({
    tile: r.integer(value, 'tile', where, 1),
    columns: r.integer(value, 'columns', where, 1),
    maxSheetSize: r.integer(value, 'maxSheetSize', where, 1),
    groupBy: r.string(value, 'groupBy', where),
  })
}

/** `sizes` of a profile (mas.export 1.1), when present: sides in pixels or `source`. */
function readProfileSizes(r: FieldReader, value: Json, where: string): readonly ('source' | number)[] | undefined {
  if (r.get(value, 'sizes') === undefined) return undefined
  const list = r.array(value, 'sizes', where)
  return Object.freeze(
    list.map((size, i): 'source' | number => {
      if (size === 'source') return size
      if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 1) {
        r.fail(at(at(where, 'sizes'), i), 'an integer of at least 1 or "source"', size)
      }
      return size
    }),
  )
}

function readProfile(r: FieldReader, record: Json): ExportProfile {
  const value = r.child(record, 'profile', '')
  const w = 'profile'
  const size = r.get(value, 'size')
  const sizes = readProfileSizes(r, value, w)
  return Object.freeze({
    name: r.string(value, 'name', w),
    label: r.nullableString(value, 'label', w),
    size: size === 'source' ? 'source' : r.integer(value, 'size', w, 1),
    ...(sizes === undefined ? {} : { sizes }),
    layout: r.string(value, 'layout', w),
    include: readInclude(r, r.child(value, 'include', w), at(w, 'include')),
    formats: r.strings(value, 'formats', w),
    zip: r.boolean(value, 'zip', w),
    sprites: r.nullable(value, 'sprites', w, (v, ww) => readSpriteSettings(r, v, ww)),
    languages: r.nullableStrings(value, 'languages', w),
  })
}

function readContentPath(r: FieldReader, record: Json, key: string, where: string): string | null {
  const value = r.get(record, key)
  if (value === null) return null
  if (!isSafeRelativePath(value)) {
    if (typeof value !== 'string') r.fail(at(where, key), 'a relative path or null', value)
    throw new SdkPathError(r.file, at(where, key), value)
  }
  return value
}

/** `sizes` of export.json (mas.export 1.1), when present: two sides or more, ascending, the last being `size`. */
function readManifestSizes(r: FieldReader, record: Json, size: number): readonly number[] | undefined {
  if (r.get(record, 'sizes') === undefined) return undefined
  const list = r.array(record, 'sizes', '')
  const sizes = list.map((side, i) => {
    if (typeof side !== 'number' || !Number.isSafeInteger(side) || side < 1) {
      r.fail(at('sizes', i), 'an integer of at least 1', side)
    }
    return side
  })
  if (sizes.length < 2) r.fail('sizes', 'a list of at least two sizes', list)
  sizes.forEach((side, i) => {
    if (i > 0 && side <= (sizes[i - 1] ?? 0)) r.fail(at('sizes', i), `larger than the size before it`, side)
  })
  if (sizes.at(-1) !== size) r.fail('size', `the largest of sizes (${String(sizes.at(-1))})`, size)
  return Object.freeze(sizes)
}

/** `contents.sizes` (mas.export 1.1): one folder per size of `sizes`, in the same order, paths inside the export. */
function readSizeFolders(
  r: FieldReader,
  contents: Json,
  sizes: readonly number[] | undefined,
): readonly ExportSizeFolder[] | undefined {
  const given = r.get(contents, 'sizes')
  if (given === undefined && sizes === undefined) return undefined
  if (given === undefined || sizes === undefined) {
    r.fail('contents.sizes', 'given exactly when sizes is', given)
  }
  const list = r.array(contents, 'sizes', 'contents')
  if (list.length !== sizes.length) r.fail('contents.sizes', `one entry per size (${String(sizes.length)})`, list)
  return Object.freeze(
    list.map((entry, i): ExportSizeFolder => {
      const w = at(at('contents', 'sizes'), i)
      const item = r.object(entry, w)
      const size = r.integer(item, 'size', w, 1)
      if (size !== sizes[i]) r.fail(at(w, 'size'), `the size ${String(sizes[i])} of sizes`, size)
      const folder = readContentPath(r, item, 'folder', w)
      if (folder === null || folder.includes('/')) r.fail(at(w, 'folder'), 'a folder name', folder)
      return Object.freeze({
        size,
        folder,
        index: readContentPath(r, item, 'index', w),
        csv: readContentPath(r, item, 'csv', w),
        catalogue: readContentPath(r, item, 'catalogue', w),
      })
    }),
  )
}

const SHA256 = /^[0-9a-f]{64}$/

/** The packs or the mods of `environment`: each a SHA-256 (64 lowercase hex) and a name. */
function readEnvironmentEntries(r: FieldReader, environment: Json, key: string): readonly ExportEnvironmentEntry[] {
  const where = at('environment', key)
  return Object.freeze(
    r.array(environment, key, 'environment').map((value, i): ExportEnvironmentEntry => {
      const w = at(where, i)
      const entry = r.object(value, w)
      const sha256 = r.string(entry, 'sha256', w)
      if (!SHA256.test(sha256)) r.fail(at(w, 'sha256'), 'a SHA-256 (64 lowercase hexadecimal digits)', sha256)
      return Object.freeze({ sha256, name: r.string(entry, 'name', w) })
    }),
  )
}

/**
 * `environment` of export.json 1.2 (D-238), when present: the packs top first, the mods, and their loader
 * (an open list), null exactly when there is no mod; never empty.
 */
function readEnvironment(r: FieldReader, record: Json): ExportEnvironment | undefined {
  if (r.get(record, 'environment') === undefined) return undefined
  const environment = r.child(record, 'environment', '')
  const resourcePacks = readEnvironmentEntries(r, environment, 'resourcePacks')
  const mods = readEnvironmentEntries(r, environment, 'mods')
  const modLoader = r.nullableString(environment, 'modLoader', 'environment')
  if (resourcePacks.length === 0 && mods.length === 0) {
    r.fail('environment', 'an environment with resource packs or mods', environment)
  }
  if ((modLoader === null) !== (mods.length === 0)) {
    r.fail('environment.modLoader', mods.length === 0 ? 'null without mods' : 'the loader of the mods', modLoader)
  }
  return Object.freeze({ modLoader, resourcePacks, mods })
}

/**
 * Reads the value of an export.json: any 1.x (B.3); `sizes` and `contents.sizes` of 1.1 when present,
 * `environment` of 1.2 when present.
 */
export function readExportManifest(value: unknown, file: string): ExportManifest {
  const formatVersion = checkHeader(value, file, 'exportManifest')
  const r: FieldReader = new FieldReader(file)
  const record = r.object(value, '')
  const scope = r.child(record, 'scope', '')
  const counts = r.child(record, 'counts', '')
  const contents = r.child(record, 'contents', '')
  const schemas = r.strings(contents, 'schemas', 'contents')
  schemas.forEach((schema, i) => {
    if (!isSafeRelativePath(schema)) throw new SdkPathError(file, at(at('contents', 'schemas'), i), schema)
  })
  const size = r.integer(record, 'size', '', 1)
  const sizes = readManifestSizes(r, record, size)
  const sizeFolders = readSizeFolders(r, contents, sizes)
  const environment = readEnvironment(r, record)
  return Object.freeze({
    format: FORMATS.exportManifest,
    formatVersion,
    generator: readGenerator(r, record, ''),
    exportedAt: r.string(record, 'exportedAt', ''),
    collection: readCollection(r, record, ''),
    sourceIndexSha256: r.string(record, 'sourceIndexSha256', ''),
    profile: readProfile(r, record),
    scope: Object.freeze({
      kind: r.string(scope, 'kind', 'scope'),
      categories: r.nullableStrings(scope, 'categories', 'scope'),
      keys: r.nullableInteger(scope, 'keys', 'scope', 1),
    }),
    size,
    ...(sizes === undefined ? {} : { sizes }),
    counts: Object.freeze({
      assets: r.integer(counts, 'assets', 'counts', 0),
      files: r.integer(counts, 'files', 'counts', 0),
      bytes: r.integer(counts, 'bytes', 'counts', 0),
    }),
    contents: Object.freeze({
      index: readContentPath(r, contents, 'index', 'contents'),
      csv: readContentPath(r, contents, 'csv', 'contents'),
      sprites: readContentPath(r, contents, 'sprites', 'contents'),
      catalogue: readContentPath(r, contents, 'catalogue', 'contents'),
      schemas,
      ...(sizeFolders === undefined ? {} : { sizes: sizeFolders }),
    }),
    ...(environment === undefined ? {} : { environment }),
  })
}
