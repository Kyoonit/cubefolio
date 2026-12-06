// collections/<id>/collection.json: the profile and the state of a collection (docs/ASSET_FORMAT.md,
// A.5), with the rules of its kind.
import { z } from 'zod'
import {
  CAMERA_PRESETS,
  GLINT_MODES,
  MAX_CANVAS_SIZE,
  MIN_CANVAS_SIZE,
  type RenderType,
  TROPICAL_FISH_MODES,
} from './agentProtocol.ts'
import { FILE_FORMATS, formatVersionSchema, IsoDateSchema, MinecraftVersionSchema } from './assetFormat.ts'
import { ASSET_CATEGORIES, type AssetCategory } from './assetIndex.ts'
import { ReportPathSchema } from './collectionLayout.ts'
import { ResourcePackListSchema } from './environment.ts'
import { COLLECTION_KINDS, CollectionIdSchema } from './library.ts'
import { ModListSchema } from './mods.ts'
import { ENTITY_SCALE_MODES, MAX_PADDING_PERCENT } from './renderSettings.ts'
import { SizeListSchema } from './sizes.ts'

/** `tracks` of a current collection: it follows the latest stable version. */
export const TRACKS_LATEST_RELEASE = 'latest-release'

/**
 * Upper bounds of the comparison settings: a looser threshold could call a changed image unchanged.
 * Provisional, until the calibration on two real generations (docs/RENDERING_GUIDE.md, section 10).
 */
export const COMPARE_LIMITS = {
  /** Largest difference of one channel (0-255) still read as equal. */
  maxChannelDelta: 32,
  /** Largest share of pixels, in percent, that may differ in an equivalent image. */
  maxDifferentPixelsPercent: 5,
  /** Share of the elements unchanged by fingerprint that are rendered again and compared. */
  controlSamplePercent: 100,
} as const

/** A language code as the profile asks for it, lower case: `en_us`, `fr_fr`, `enws`. */
export const LanguageCodeSchema = z.string().regex(/^[a-z][a-z0-9_]{1,15}$/)

function unique<T>(values: readonly T[]): boolean {
  return new Set(values).size === values.length
}

/**
 * The render that produces the images of each category (A.3). Defined here so that the engine and
 * the window (which cannot import core) share one table.
 */
export const CATEGORY_RENDER: { readonly [C in AssetCategory]: RenderType } = {
  entities: 'entity',
  blockstates: 'blockstate',
  special: 'inventory',
  redstone: 'inventory',
  plants: 'inventory',
  equipment: 'inventory',
  blocks: 'inventory',
  items: 'inventory',
  other: 'inventory',
}

export const ProfileRenderSchema = z.object({
  /** Side of every image, in pixels. */
  size: z.int().min(MIN_CANVAS_SIZE).max(MAX_CANVAS_SIZE),
  supersample: z.union([z.literal(1), z.literal(2), z.literal(4)]),
  glint: z.enum(GLINT_MODES),
  entityScale: z.enum(ENTITY_SCALE_MODES),
  /** Cameras of the entity portraits; `default` adds nothing to the key and the file name. */
  cameras: z.array(z.enum(CAMERA_PRESETS)).min(1).refine(unique, { message: 'a camera is listed twice' }),
  /** Margin of block views and entity portraits, in percent of size; inventory icons keep the game's framing. */
  paddingPercent: z.number().min(0).max(MAX_PADDING_PERCENT),
})

export const ProfileIncludeSchema = z.object({
  inventory: z.boolean(),
  blockstate: z.boolean(),
  entity: z.boolean(),
  /** `all`, or the categories kept (A.3). */
  categories: z.union([
    z.literal('all'),
    z.array(z.enum(ASSET_CATEGORIES)).min(1).refine(unique, { message: 'a category is listed twice' }),
  ]),
  includeBabies: z.boolean(),
  tropicalFish: z.enum(TROPICAL_FISH_MODES),
})

export const ProfileCompareSchema = z.object({
  maxChannelDelta: z.int().min(0).max(COMPARE_LIMITS.maxChannelDelta),
  maxDifferentPixelsPercent: z.number().min(0).max(COMPARE_LIMITS.maxDifferentPixelsPercent),
  controlSamplePercent: z.number().min(0).max(COMPARE_LIMITS.controlSamplePercent),
})

export const CollectionProfileSchema = z
  .object({
    render: ProfileRenderSchema,
    include: ProfileIncludeSchema,
    /** Languages of the names, besides en_us which is always there. */
    languages: z.array(LanguageCodeSchema).min(1).refine(unique, { message: 'a language is listed twice' }),
    compare: ProfileCompareSchema,
    /**
     * The resource packs the game loads to render the collection, top first: the first wins
     * (Minecraft's rule). Empty: the game's own resources only, as in format 1.0, where the list was
     * always empty. mas.collection 1.1 (wave U6A, D-210): a collection with packs is written 1.1.
     */
    resourcePacks: ResourcePackListSchema,
    /**
     * mas.collection 1.1 (D-153): the sizes the collection is wanted at, ascending, the largest being
     * `render.size` (the master image the game renders); the smaller ones are derived by the exports
     * (D-92). Absent: one size, `render.size`, as in 1.0.
     */
    sizes: SizeListSchema.optional(),
    /**
     * mas.collection 1.2 (wave U6B, D-219): the Fabric mods the game loads to render the collection, a
     * set written in SHA-256 order (Fabric Loader resolves the load order). Absent: no mod, as before;
     * an empty list is never written.
     */
    mods: ModListSchema.optional(),
    /**
     * mas.collection 1.3 (wave U6C, D-231): `neoforge` when the mods are NeoForge mods, so that the game
     * is launched with the version's NeoForge agent. Absent: Fabric mods (or no mod), as in 1.2. Written
     * only with mods; an application that writes 1.2 refuses to change a 1.3 collection (`newer-format`),
     * so it can never launch NeoForge mods with Fabric.
     */
    modLoader: z.literal('neoforge').optional(),
  })
  .superRefine((profile, ctx) => {
    if (profile.modLoader !== undefined && (profile.mods?.length ?? 0) === 0) {
      ctx.addIssue({ code: 'custom', message: 'modLoader is written only with mods', path: ['modLoader'] })
    }
    const { inventory, blockstate, entity } = profile.include
    if (!inventory && !blockstate && !entity) {
      ctx.addIssue({ code: 'custom', message: 'the profile renders nothing', path: ['include'] })
    }
    if (profile.sizes !== undefined && profile.sizes.at(-1) !== profile.render.size) {
      ctx.addIssue({
        code: 'custom',
        message: 'the largest of sizes is render.size: the game renders the largest size, the others are derived',
        path: ['sizes'],
      })
    }
  })
export type CollectionProfile = z.infer<typeof CollectionProfileSchema>

/** The sizes of a collection, ascending: `sizes`, or `[render.size]` for a collection of one size. */
export function collectionSizes(profile: Pick<CollectionProfile, 'render' | 'sizes'>): number[] {
  return profile.sizes === undefined ? [profile.render.size] : [...profile.sizes]
}

/**
 * The `formatVersion` a collection.json is written with (D-153, D-210, D-219, D-231): `1.3` when it has
 * NeoForge mods (`modLoader`), `1.2` when it has Fabric mods,
 * `1.1` when it uses another field of 1.1 (`profile.sizes`, or resource packs), `1.0` otherwise, so that
 * a collection of one size rendered by the game alone stays readable and writable by the versions that
 * write 1.0, and one with packs alone by those that write 1.1. A version that writes 1.1 refuses to
 * change a 1.2 collection (`newer-format`), so it can never drop its mods.
 */
export function collectionFormatVersion(
  profile: Pick<CollectionProfile, 'sizes' | 'resourcePacks'> & {
    readonly mods?: readonly unknown[] | undefined
    readonly modLoader?: 'neoforge' | undefined
  },
): '1.0' | '1.1' | '1.2' | '1.3' {
  if ((profile.mods?.length ?? 0) > 0) return profile.modLoader === 'neoforge' ? '1.3' : '1.2'
  return profile.sizes === undefined && profile.resourcePacks.length === 0 ? '1.0' : '1.1'
}

/**
 * The loader a collection's mods run on (wave U6C, D-231): `neoforge` when `profile.modLoader` says so,
 * else `fabric` (the mods of a 1.2 collection, and the default of a collection without mods).
 */
export function collectionModLoader(profile: { readonly modLoader?: 'neoforge' | undefined }): 'fabric' | 'neoforge' {
  return profile.modLoader === 'neoforge' ? 'neoforge' : 'fabric'
}

/** True when the collection renders with resource packs. */
export function hasResourcePacks(profile: Pick<CollectionProfile, 'resourcePacks'>): boolean {
  return profile.resourcePacks.length > 0
}

/** True when the collection renders with Fabric mods (wave U6B). */
export function hasMods(profile: { readonly mods?: readonly unknown[] | undefined }): boolean {
  return (profile.mods?.length ?? 0) > 0
}

/** True when the collection's environment is not the game alone: resource packs, mods or both. */
export function hasEnvironment(
  profile: Pick<CollectionProfile, 'resourcePacks'> & { readonly mods?: readonly unknown[] | undefined },
): boolean {
  return hasResourcePacks(profile) || hasMods(profile)
}

/** The profile of A.5: what a new collection gets unless told otherwise. */
export const DEFAULT_COLLECTION_PROFILE: CollectionProfile = {
  render: { size: 512, supersample: 4, glint: 'off', entityScale: 'fit', cameras: ['default'], paddingPercent: 4 },
  include: {
    inventory: true,
    blockstate: true,
    entity: true,
    categories: 'all',
    includeBabies: false,
    tropicalFish: 'named',
  },
  languages: ['en_us'],
  compare: { maxChannelDelta: 3, maxDifferentPixelsPercent: 0.1, controlSamplePercent: 2 },
  resourcePacks: [],
}

export const LastGenerationSchema = z.object({
  /** When the last generation or update was integrated. */
  at: IsoDateSchema,
  /** The render session that produced its images; null when nothing had to be rendered. */
  session: z.string().min(1).nullable(),
  /** Its integration report, relative to the collection folder. */
  report: ReportPathSchema,
})

/** What collection.json holds, and the rules of A.5 that tie the fields together. */
export function collectionProblems(collection: {
  kind: (typeof COLLECTION_KINDS)[number]
  frozen: boolean
  minecraftVersion: string
  tracks: string
  revision: number
  lastGeneration: unknown
}): { message: string; path: string }[] {
  const problems: { message: string; path: string }[] = []
  if (collection.kind === 'current') {
    if (collection.tracks !== TRACKS_LATEST_RELEASE) {
      problems.push({ message: `a current collection tracks ${TRACKS_LATEST_RELEASE}`, path: 'tracks' })
    }
  } else if (collection.tracks !== collection.minecraftVersion) {
    problems.push({
      message: `a ${collection.kind} collection tracks its fixed version (minecraftVersion)`,
      path: 'tracks',
    })
  }
  if (collection.frozen && (collection.kind === 'current' || collection.kind === 'snapshot')) {
    problems.push({ message: `a ${collection.kind} collection is never frozen`, path: 'frozen' })
  }
  if (collection.frozen && collection.revision === 0) {
    problems.push({ message: 'a collection is frozen only after its first integration', path: 'frozen' })
  }
  if (collection.kind === 'historical' && collection.revision > 0 && !collection.frozen) {
    problems.push({ message: 'a historical collection is frozen after its first integration', path: 'frozen' })
  }
  if ((collection.revision === 0) !== (collection.lastGeneration === null)) {
    problems.push({
      message: 'lastGeneration is null exactly until the first integration (revision 0)',
      path: 'lastGeneration',
    })
  }
  return problems
}

export const CollectionManifestSchema = z
  .object({
    format: z.literal(FILE_FORMATS.collection.format),
    formatVersion: formatVersionSchema(1),
    id: CollectionIdSchema,
    /** Display name; renaming a collection changes this, never its id or its folder. */
    name: z.string().min(1).max(200),
    kind: z.enum(COLLECTION_KINDS),
    /** Historical collections after their first integration, and custom ones by choice: read and verify only. */
    frozen: z.boolean(),
    /** Version of the content: the version of the last integration, or the one chosen at creation. */
    minecraftVersion: MinecraftVersionSchema,
    /** `latest-release` for a current collection, otherwise its fixed version. */
    tracks: z.union([z.literal(TRACKS_LATEST_RELEASE), MinecraftVersionSchema]),
    /** 0 at creation, plus one at each integration. */
    revision: z.int().min(0),
    profile: CollectionProfileSchema,
    createdAt: IsoDateSchema,
    /** null until the first integration. */
    lastGeneration: LastGenerationSchema.nullable(),
  })
  .superRefine((collection, ctx) => {
    for (const problem of collectionProblems(collection)) {
      ctx.addIssue({ code: 'custom', message: problem.message, path: [problem.path] })
    }
  })
  .meta({ title: 'MAS collection', description: 'collections/<id>/collection.json (mas.collection 1.x).' })
export type CollectionManifest = z.infer<typeof CollectionManifestSchema>
