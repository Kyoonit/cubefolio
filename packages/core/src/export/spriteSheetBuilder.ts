// Sprite sheets of an export (docs/ASSET_FORMAT.md, C.4; D-96): square tiles without margin, left
// to right then top to bottom, in the order of the index; one series of sheets per group of the
// profile's groupBy (`render`: inventory, blockstate, entity; `type`: block, item, entity; `none`:
// all), `sheets/<group>-<n>.png` with n from 0 in each group. A sheet holds at most
// floor(maxSheetSize / tile) rows of `columns` tiles; it is built one row of tiles at a time through
// the streaming PNG encoder, so memory holds about one row of tiles and the compressed sheet.
import {
  ASSET_TYPES,
  type AssetType,
  FILE_FORMATS,
  RENDER_TYPES,
  type RenderType,
  type Sprite,
  type SpriteSheet,
  type SpriteSheets,
  SPRITE_SHEETS_DIR,
  type SpriteSheetSettings,
  SpriteSheetsSchema,
} from '@mas/contracts'
import { type RgbaImage } from '../imaging/png.ts'
import { createPngStreamEncoder } from '../imaging/pngStream.ts'

export interface SpriteItem {
  readonly key: string
  readonly render: RenderType
  readonly type: AssetType
  /** The image of the tile, exactly tile × tile RGBA (the exporter resizes it before). */
  readonly loadTile: () => Promise<RgbaImage>
}

export interface SpriteSheetFile {
  /** 'sheets/<group>-<n>.png' */
  readonly path: string
  readonly bytes: Uint8Array
}

export interface BuildSpriteSheetsOptions {
  /** In the order of the index. */
  readonly items: readonly SpriteItem[]
  /** tile, columns, maxSheetSize, groupBy. */
  readonly settings: SpriteSheetSettings
  /** Called sheet by sheet, in the order of `sheets`, each after its last tile. */
  readonly writeSheet: (sheet: SpriteSheetFile) => Promise<void>
  readonly signal?: AbortSignal
  /** Called after each tile placed. */
  readonly onTile?: () => void
}

/** The groups of a groupBy, in the order of their sheets. */
const GROUPS: Readonly<Record<SpriteSheetSettings['groupBy'], readonly string[]>> = {
  render: RENDER_TYPES,
  type: ASSET_TYPES,
  none: ['all'],
}

function groupOf(item: SpriteItem, groupBy: SpriteSheetSettings['groupBy']): string {
  return groupBy === 'render' ? item.render : groupBy === 'type' ? item.type : 'all'
}

interface PlannedSheet {
  readonly sheet: SpriteSheet
  readonly items: readonly SpriteItem[]
}

/**
 * Builds the sheets and returns sprites.json (valid for SpriteSheetsSchema). Throws a RangeError
 * for settings whose row of tiles is wider than maxSheetSize, for no item, for a key listed twice,
 * and for a tile that is not tile × tile RGBA; the signal's reason when it is aborted.
 */
export async function buildSpriteSheets(options: BuildSpriteSheetsOptions): Promise<SpriteSheets> {
  const { items, settings, writeSheet, signal, onTile } = options
  const { tile, columns, maxSheetSize, groupBy } = settings
  if (!Number.isInteger(tile) || tile < 1 || !Number.isInteger(columns) || columns < 1) {
    throw new RangeError(`Invalid sprite sheet settings: tile ${String(tile)}, columns ${String(columns)}.`)
  }
  if (columns * tile > maxSheetSize) {
    throw new RangeError(
      `${String(columns)} columns of ${String(tile)} px exceed the largest sheet side (${String(maxSheetSize)} px).`,
    )
  }
  if (items.length === 0) throw new RangeError('No sprite to place: a sprite sheet holds at least one tile.')
  const perSheet = Math.floor(maxSheetSize / tile) * columns

  const byGroup = new Map<string, SpriteItem[]>(GROUPS[groupBy].map((group) => [group, []]))
  const keys = new Set<string>()
  for (const item of items) {
    if (keys.has(item.key)) throw new RangeError(`The sprite ${item.key} is listed twice.`)
    keys.add(item.key)
    byGroup.get(groupOf(item, groupBy))?.push(item)
  }

  const planned: PlannedSheet[] = []
  const placed = new Map<string, Sprite>()
  for (const [group, members] of byGroup) {
    for (let start = 0, n = 0; start < members.length; start += perSheet, n++) {
      const slice = members.slice(start, start + perSheet)
      const sheetIndex = planned.length
      slice.forEach((item, index) => {
        placed.set(item.key, {
          sheet: sheetIndex,
          index,
          x: (index % columns) * tile,
          y: Math.floor(index / columns) * tile,
          w: tile,
          h: tile,
        })
      })
      planned.push({
        sheet: {
          file: `${group}-${String(n)}.png`,
          group,
          width: columns * tile,
          height: Math.ceil(slice.length / columns) * tile,
          count: slice.length,
        },
        items: slice,
      })
    }
  }

  for (const { sheet, items: members } of planned) {
    const bytes = await drawSheet(sheet, members, tile, columns, signal, onTile)
    signal?.throwIfAborted()
    await writeSheet({ path: `${SPRITE_SHEETS_DIR}/${sheet.file}`, bytes })
  }

  // Sprites by key in the order of the index.
  const sprites: Record<string, Sprite> = {}
  for (const item of items) sprites[item.key] = placed.get(item.key)!
  return SpriteSheetsSchema.parse({
    format: FILE_FORMATS.spriteSheets.format,
    formatVersion: FILE_FORMATS.spriteSheets.version,
    tile,
    columns,
    sheets: planned.map((entry) => entry.sheet),
    sprites,
  })
}

/** One sheet, one row of tiles at a time; the free end of the last row stays transparent. */
async function drawSheet(
  sheet: SpriteSheet,
  members: readonly SpriteItem[],
  tile: number,
  columns: number,
  signal: AbortSignal | undefined,
  onTile: (() => void) | undefined,
): Promise<Uint8Array> {
  const encoder = createPngStreamEncoder(sheet.width, sheet.height)
  const rowStride = sheet.width * 4
  const tileStride = tile * 4
  const band = new Uint8Array(rowStride * tile)
  for (let first = 0; first < members.length; first += columns) {
    band.fill(0)
    const row = members.slice(first, first + columns)
    for (let column = 0; column < row.length; column++) {
      signal?.throwIfAborted()
      const item = row[column]!
      const image = await item.loadTile()
      if (image.width !== tile || image.height !== tile || image.data.length !== tile * tile * 4) {
        throw new RangeError(
          `The tile of ${item.key} is ${String(image.width)}×${String(image.height)} (${String(image.data.length)} bytes), not ${String(tile)}×${String(tile)} RGBA.`,
        )
      }
      const left = column * tileStride
      for (let y = 0; y < tile; y++) {
        band.set(image.data.subarray(y * tileStride, (y + 1) * tileStride), y * rowStride + left)
      }
      onTile?.()
    }
    encoder.writeRows(band)
  }
  return encoder.finish()
}
