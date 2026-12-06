// Export profiles (docs/ASSET_FORMAT.md, C.1): what an export takes from a collection and what it
// writes. The five built-in profiles are fixed here; personal profiles live in settings.json
// (settings.ts, `exports.profiles`) and follow the same schema.
import { z } from 'zod'
import { MAX_CANVAS_SIZE, RENDER_TYPES } from './agentProtocol.ts'
import { ASSET_CATEGORIES, ASSET_STATUSES, ASSET_TYPES, AssetKeySchema } from './assetIndex.ts'
import { LanguageCodeSchema } from './collection.ts'
import { MAX_SIZES } from './sizes.ts'

/** `category`: the folders of LIBRARY/; `flat`: one folder; `type`: blocks, items, blockstates, entities. */
export const EXPORT_LAYOUTS = ['category', 'flat', 'type'] as const
export type ExportLayout = (typeof EXPORT_LAYOUTS)[number]

/** What an export writes besides export.json (C.2). */
export const EXPORT_FORMATS = ['png', 'json', 'csv', 'sprites', 'catalogue'] as const
export type ExportFormat = (typeof EXPORT_FORMATS)[number]

/** How tiles are split between sheets (C.4): one series per render, per type, or a single series. */
export const SPRITE_GROUPINGS = ['render', 'type', 'none'] as const
export type SpriteGrouping = (typeof SPRITE_GROUPINGS)[number]

/** Smallest exported side (SIZE_PRESETS' smallest); the largest is the largest canvas of a collection. */
export const EXPORT_MIN_SIZE = 16
export const EXPORT_MAX_SIZE = MAX_CANVAS_SIZE
/** Largest side of a sprite sheet: 8192 × 8192 RGBA is 256 MiB in memory, the bound of one sheet. */
export const MAX_SPRITE_SHEET_SIZE = 8192
/** Personal profiles kept in settings.json. */
export const MAX_PERSONAL_EXPORT_PROFILES = 100
/** Elements an export by keys may name (the explorer's selection). */
export const MAX_EXPORT_KEYS = 50_000

/** `launcher`, `sprites-64`: lower case letters, digits and inner hyphens, 1 to 48 characters. */
export const ExportProfileNameSchema = z
  .string()
  .max(48)
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, { message: 'lower case letters, digits and inner hyphens' })

/** Side of the exported images in pixels, or `source` to keep the collection's size. */
export const ExportSizeSchema = z.union([z.literal('source'), z.int().min(EXPORT_MIN_SIZE).max(EXPORT_MAX_SIZE)])
export type ExportSize = z.infer<typeof ExportSizeSchema>

function duplicates<T>(values: readonly T[]): T[] {
  const seen = new Set<T>()
  const twice = new Set<T>()
  for (const value of values) {
    if (seen.has(value)) twice.add(value)
    seen.add(value)
  }
  return [...twice]
}

/** Filters of a profile; null keeps every value of that field. */
export const ExportIncludeSchema = z.object({
  types: z.array(z.enum(ASSET_TYPES)).min(1).nullable().default(null),
  renders: z.array(z.enum(RENDER_TYPES)).min(1).nullable().default(null),
  categories: z.array(z.enum(ASSET_CATEGORIES)).min(1).nullable().default(null),
  /** Removed elements are left out unless the profile asks for them. */
  statuses: z.array(z.enum(ASSET_STATUSES)).min(1).default(['active']),
  /** false: only the elements without a variant. */
  variants: z.boolean().default(true),
})
export type ExportInclude = z.infer<typeof ExportIncludeSchema>

/** Sprite sheets (C.4): square tiles of `tile` pixels, `columns` per row, no side above `maxSheetSize`. */
export const SpriteSheetSettingsSchema = z.object({
  tile: z.int().min(8).max(512),
  columns: z.int().min(1).max(1024),
  maxSheetSize: z.int().min(64).max(MAX_SPRITE_SHEET_SIZE).default(4096),
  groupBy: z.enum(SPRITE_GROUPINGS).default('render'),
})
export type SpriteSheetSettings = z.infer<typeof SpriteSheetSettingsSchema>

/**
 * Several sizes of one export (D-154), each written to its own folder `<N>px/`: pixels, or `source`
 * for the collection's size. Two to nine, each once.
 */
export const ExportSizesSchema = z.array(ExportSizeSchema).min(2).max(MAX_SIZES)
export type ExportSizes = z.infer<typeof ExportSizesSchema>

const ExportProfileObject = z.object({
  name: ExportProfileNameSchema,
  /** Name shown for a personal profile; null for the built-in ones, named by the window's translations. */
  label: z.string().min(1).max(80).nullable().default(null),
  size: ExportSizeSchema.default('source'),
  /**
   * Several sizes instead of one (D-154): absent for an export of one size (`size`), which stays
   * exactly as in mas.export 1.0. When present, `size` is left at `source` and unused.
   */
  sizes: ExportSizesSchema.optional(),
  layout: z.enum(EXPORT_LAYOUTS).default('category'),
  include: ExportIncludeSchema.prefault({}),
  formats: z.array(z.enum(EXPORT_FORMATS)).min(1).default(['png', 'json']),
  /** Writes one ZIP archive of the export instead of a folder (C.2). */
  zip: z.boolean().default(false),
  /** Set exactly when `formats` holds `sprites`. */
  sprites: SpriteSheetSettingsSchema.nullable().default(null),
  /** Languages of the names; null keeps those of the collection. en_us is always kept. */
  languages: z.array(LanguageCodeSchema).min(1).nullable().default(null),
})
type ExportProfileShape = z.infer<typeof ExportProfileObject>

/** Rules between the fields of a profile; each broken rule is one message. */
export function exportProfileProblems(profile: ExportProfileShape): string[] {
  const problems: string[] = []
  const twiceFormats = duplicates(profile.formats)
  if (twiceFormats.length > 0) problems.push(`a format is listed twice: ${twiceFormats.join(', ')}`)
  const wantsSprites = profile.formats.includes('sprites')
  if (wantsSprites !== (profile.sprites !== null)) {
    problems.push('sprites settings are given exactly when the formats hold sprites')
  }
  for (const format of ['json', 'csv', 'catalogue'] as const) {
    if (profile.formats.includes(format) && !profile.formats.includes('png')) {
      problems.push(`${format} lists the exported images: it needs the png format`)
    }
  }
  if (profile.sprites !== null && profile.sprites.tile * profile.sprites.columns > profile.sprites.maxSheetSize) {
    problems.push(
      `${String(profile.sprites.columns)} columns of ${String(profile.sprites.tile)} px exceed the largest sheet side (${String(profile.sprites.maxSheetSize)} px)`,
    )
  }
  const include = profile.include
  for (const [field, values] of [
    ['types', include.types],
    ['renders', include.renders],
    ['categories', include.categories],
    ['statuses', include.statuses],
  ] as const) {
    const twice = values === null ? [] : duplicates<string>(values)
    if (twice.length > 0) problems.push(`include.${field} lists a value twice: ${twice.join(', ')}`)
  }
  const twiceLanguages = profile.languages === null ? [] : duplicates(profile.languages)
  if (twiceLanguages.length > 0) problems.push(`a language is listed twice: ${twiceLanguages.join(', ')}`)
  if (profile.sizes !== undefined) {
    const twiceSizes = duplicates<ExportSize>(profile.sizes)
    if (twiceSizes.length > 0) problems.push(`a size is listed twice: ${twiceSizes.map(String).join(', ')}`)
    if (profile.size !== 'source') {
      problems.push('a profile gives one size (size) or several (sizes), not both: leave size at source')
    }
    if (profile.sprites !== null) {
      problems.push('sprite sheets have a tile size of their own: they are written by a profile of one size')
    }
  }
  return problems
}

/**
 * The profile with its size or sizes replaced by those a request names (D-154): one size gives an
 * export of one size, two or more an export of several sizes. Not validated: the caller parses the
 * result with ExportProfileSchema (a profile with sprite sheets refuses several sizes).
 */
export function withExportSizes(profile: ExportProfile, sizes: readonly ExportSize[]): ExportProfileInput {
  const rest: ExportProfileInput = { ...profile }
  delete rest.sizes
  if (sizes.length === 1) return { ...rest, size: sizes[0] ?? 'source' }
  return { ...rest, size: 'source', sizes: [...sizes] }
}

/** The sizes of a profile as written: `sizes`, or its one `size`. */
export function exportProfileSizes(profile: Pick<ExportProfile, 'size' | 'sizes'>): ExportSize[] {
  return profile.sizes === undefined ? [profile.size] : [...profile.sizes]
}

export const ExportProfileSchema = ExportProfileObject.superRefine((profile, ctx) => {
  for (const message of exportProfileProblems(profile)) ctx.addIssue({ code: 'custom', message })
}).meta({ title: 'MAS export profile', description: 'An export profile (docs/ASSET_FORMAT.md, C.1).' })
export type ExportProfile = z.infer<typeof ExportProfileSchema>
/** A profile as a user or a file writes it: every field but the name may be left out. */
export type ExportProfileInput = z.input<typeof ExportProfileSchema>

// The built-in profiles (C.1). Their names are reserved: a personal profile cannot take one.

export const BUILT_IN_EXPORT_PROFILE_NAMES = ['launcher', 'herald', 'archive', 'web', 'sprites-64'] as const
export type BuiltInExportProfileName = (typeof BUILT_IN_EXPORT_PROFILE_NAMES)[number]

const BUILT_IN_INPUTS: Readonly<Record<BuiltInExportProfileName, ExportProfileInput>> = {
  /** Interface of the launcher: 256 px, PNG and JSON. */
  launcher: { name: 'launcher', size: 256 },
  /** Herald: 512 px, PNG and JSON. */
  herald: { name: 'herald', size: 512 },
  /** Keeping: source size, PNG, JSON and CSV, in one ZIP archive. */
  archive: { name: 'archive', formats: ['png', 'json', 'csv'], zip: true },
  /** Sites and tools: 128 px, PNG, JSON and the catalogue page. */
  web: { name: 'web', size: 128, formats: ['png', 'json', 'catalogue'] },
  /**
   * The icon chain of the Shopping District: 64 px tiles on 32 columns, one series of sheets per
   * render. The 64 px images and index.json come with the sheets, so that the export stays a valid
   * library (D.1) that the SDK opens (D-94, provisional).
   */
  'sprites-64': {
    name: 'sprites-64',
    size: 64,
    formats: ['png', 'json', 'sprites'],
    sprites: { tile: 64, columns: 32, maxSheetSize: 8192, groupBy: 'render' },
  },
}

/** The five built-in profiles, in the order of C.1. */
export const BUILT_IN_EXPORT_PROFILES: readonly ExportProfile[] = BUILT_IN_EXPORT_PROFILE_NAMES.map((name) =>
  ExportProfileSchema.parse(BUILT_IN_INPUTS[name]),
)

const BUILT_IN_SET: ReadonlySet<string> = new Set(BUILT_IN_EXPORT_PROFILE_NAMES)

export function isBuiltInExportProfileName(name: string): name is BuiltInExportProfileName {
  return BUILT_IN_SET.has(name)
}

/** The built-in profile of that name, or undefined. */
export function builtInExportProfile(name: string): ExportProfile | undefined {
  return BUILT_IN_EXPORT_PROFILES.find((profile) => profile.name === name)
}

// What an export takes from the collection, besides the profile's filters.

/** The whole collection, some categories, or chosen elements (the explorer's selection). */
export const ExportScopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('collection') }),
  z.object({
    kind: z.literal('categories'),
    categories: z.array(z.enum(ASSET_CATEGORIES)).min(1).max(ASSET_CATEGORIES.length),
  }),
  z.object({ kind: z.literal('keys'), keys: z.array(AssetKeySchema).min(1).max(MAX_EXPORT_KEYS) }),
])
export type ExportScope = z.infer<typeof ExportScopeSchema>

/** The scope as export.json records it: the categories, or how many keys were chosen. */
export const ExportManifestScopeSchema = z.object({
  kind: z.enum(['collection', 'categories', 'keys']),
  categories: z.array(z.enum(ASSET_CATEGORIES)).nullable(),
  keys: z.int().min(1).nullable(),
})
export type ExportManifestScope = z.infer<typeof ExportManifestScopeSchema>

/** What export.json says of a scope. */
export function manifestScope(scope: ExportScope): ExportManifestScope {
  if (scope.kind === 'categories') return { kind: 'categories', categories: [...scope.categories], keys: null }
  if (scope.kind === 'keys') return { kind: 'keys', categories: null, keys: scope.keys.length }
  return { kind: 'collection', categories: null, keys: null }
}
