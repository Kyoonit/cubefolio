// sheets/sprites.json of an export (docs/ASSET_FORMAT.md, C.4), format mas.sprite-sheets 1.x,
// published as the JSON schema sprite-sheets-v1. Square tiles without margin, left to right then top
// to bottom, in the order of the index; `index` is the number of the tile in its sheet.
import { z } from 'zod'
import { checkFormatHeader, FILE_FORMATS, formatVersionSchema } from './assetFormat.ts'
import { AssetKeySchema } from './assetIndex.ts'

const count = z.int().min(0)

/** Folder of the sheets in an export, and the name of their description file in it. */
export const SPRITE_SHEETS_DIR = 'sheets'
export const SPRITE_SHEETS_FILE = 'sprites.json'

/**
 * Series of sheets: the render (`inventory`, `blockstate`, `entity`) or the type (`block`, `item`,
 * `entity`) of the profile's `groupBy`, or `all` for a single series. A sheet is `<group>-<n>.png`.
 */
export const SpriteGroupSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/)

export const SpriteSheetSchema = z.object({
  /** File name in sheets/, `<group>-<n>.png`. */
  file: z.string().regex(/^[a-z][a-z0-9-]{0,31}-(0|[1-9][0-9]{0,5})\.png$/),
  group: SpriteGroupSchema,
  width: z.int().min(1),
  height: z.int().min(1),
  /** Tiles on the sheet. */
  count: z.int().min(1),
})
export type SpriteSheet = z.infer<typeof SpriteSheetSchema>

export const SpriteSchema = z.object({
  /** Position of the sheet in `sheets`. */
  sheet: count,
  /** Number of the tile in its sheet. */
  index: count,
  x: count,
  y: count,
  w: z.int().min(1),
  h: z.int().min(1),
})
export type Sprite = z.infer<typeof SpriteSchema>

const SpriteSheetsObject = z.object({
  format: z.literal(FILE_FORMATS.spriteSheets.format),
  formatVersion: formatVersionSchema(1),
  tile: z.int().min(1),
  columns: z.int().min(1),
  sheets: z.array(SpriteSheetSchema).min(1),
  /** By asset key, in the order of the index. */
  sprites: z.record(AssetKeySchema, SpriteSchema),
})
type SpriteSheetsShape = z.infer<typeof SpriteSheetsObject>

/** Rules between the fields: each sprite in its sheet, at the place its index gives. */
export function spriteSheetsProblems(value: SpriteSheetsShape): string[] {
  const problems: string[] = []
  const { tile, columns, sheets } = value
  const files = new Set<string>()
  for (const sheet of sheets) {
    if (files.has(sheet.file)) problems.push(`sheet listed twice: ${sheet.file}`)
    files.add(sheet.file)
    if (!sheet.file.startsWith(`${sheet.group}-`)) problems.push(`sheet ${sheet.file} is not of group ${sheet.group}`)
    if (sheet.width !== columns * tile) problems.push(`sheet ${sheet.file} is not ${String(columns)} tiles wide`)
    if (sheet.height !== Math.ceil(sheet.count / columns) * tile) {
      problems.push(`sheet ${sheet.file} is not as high as its rows of tiles`)
    }
  }
  const used = sheets.map(() => new Set<number>())
  for (const [key, sprite] of Object.entries(value.sprites)) {
    const sheet = sheets[sprite.sheet]
    if (sheet === undefined) {
      problems.push(`${key}: no sheet ${String(sprite.sheet)}`)
      continue
    }
    if (sprite.index >= sheet.count) problems.push(`${key}: tile ${String(sprite.index)} is not on ${sheet.file}`)
    if (sprite.w !== tile || sprite.h !== tile) problems.push(`${key}: a tile is ${String(tile)} px square`)
    if (sprite.x !== (sprite.index % columns) * tile || sprite.y !== Math.floor(sprite.index / columns) * tile) {
      problems.push(`${key}: x and y do not match tile ${String(sprite.index)}`)
    }
    const taken = used[sprite.sheet]
    if (taken?.has(sprite.index) === true)
      problems.push(`${key}: tile ${String(sprite.index)} of ${sheet.file} is taken twice`)
    taken?.add(sprite.index)
  }
  sheets.forEach((sheet, position) => {
    if ((used[position]?.size ?? 0) !== sheet.count)
      problems.push(`sheet ${sheet.file} does not hold ${String(sheet.count)} sprites`)
  })
  return problems
}

export const SpriteSheetsSchema = SpriteSheetsObject.superRefine((value, ctx) => {
  for (const message of spriteSheetsProblems(value)) ctx.addIssue({ code: 'custom', message })
}).meta({
  title: 'MAS sprite sheets',
  description:
    'sheets/sprites.json of a Minecraft Asset Studio export (mas.sprite-sheets 1.x, docs/ASSET_FORMAT.md, C.4).',
})
export type SpriteSheets = z.infer<typeof SpriteSheetsSchema>

/**
 * Reads sprites.json (B.3): any 1.x, unknown fields ignored; another major or another format throws
 * a FormatVersionError, an invalid 1.x a ZodError.
 */
export function parseSpriteSheets(value: unknown): SpriteSheets {
  checkFormatHeader(value, 'spriteSheets')
  return SpriteSheetsSchema.parse(value)
}

/** The bytes of sprites.json: two-space indentation and a final line feed. */
export function stringifySpriteSheets(value: SpriteSheets): string {
  return `${JSON.stringify(SpriteSheetsSchema.parse(value), null, 2)}\n`
}
