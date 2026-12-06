// Collection profiles (docs/ASSET_FORMAT.md, A.5): the default profile of a new collection, the
// checks made when a collection is created, and the render request a profile asks for. Pure
// functions: nothing here reads or writes a file.
import {
  ASSET_CATEGORIES,
  type AssetCategory,
  CATEGORY_RENDER,
  CAMERA_PRESETS,
  type CollectionKind,
  type CollectionProfile,
  CollectionProfileSchema,
  DEFAULT_COLLECTION_PROFILE,
  DEFAULT_ENTITY_VARIANT_OPTIONS,
  DEFAULT_RENDER_SETTINGS,
  RENDER_TYPES,
  type RenderRequest,
  RenderRequestSchema,
  type RenderType,
} from '@mas/contracts'

/**
 * The profile of a new collection of this kind. Format 1.0 has one set of defaults for every kind
 * (A.5: the values of the example are the defaults of a new collection); the kind only changes
 * `tracks` and `frozen`, which are not part of the profile. A fresh copy each time.
 */
export function defaultProfile(_kind: CollectionKind): CollectionProfile {
  return structuredClone(DEFAULT_COLLECTION_PROFILE)
}

/** The render that produces the images of each category (A.3): the table of the contracts. */
export { CATEGORY_RENDER }

/** The categories the profile keeps (`include.categories`), in the order of A.3. */
export function keptCategories(profile: Pick<CollectionProfile, 'include'>): readonly AssetCategory[] {
  const kept = profile.include.categories
  return kept === 'all' ? ASSET_CATEGORIES : ASSET_CATEGORIES.filter((category) => kept.includes(category))
}

/** True when the profile keeps elements of this category. */
export function profileKeepsCategory(profile: Pick<CollectionProfile, 'include'>, category: AssetCategory): boolean {
  const kept = profile.include.categories
  return kept === 'all' || kept.includes(category)
}

/**
 * The renders a profile asks for: those `include` turns on and whose categories the profile keeps
 * (a profile that keeps only `entities` renders no icon), in the order of RENDER_TYPES.
 */
export function profileRenders(profile: Pick<CollectionProfile, 'include'>): RenderType[] {
  const categories = keptCategories(profile)
  return RENDER_TYPES.filter(
    (render) => profile.include[render] && categories.some((category) => CATEGORY_RENDER[category] === render),
  )
}

export type ProfileProblemSeverity = 'error' | 'warning'

/** One readable problem of a profile; an `error` refuses the profile, a `warning` is only reported. */
export interface ProfileProblem {
  readonly severity: ProfileProblemSeverity
  /** Dotted path in the profile (`render.size`), or `minecraftVersion`. */
  readonly field: string
  readonly message: string
}

export interface ProfileContext {
  /** The version the collection is created for. */
  readonly minecraftVersion: string
  /** The versions the studio can render (agent catalog). */
  readonly supportedVersions: readonly string[]
  /** Language codes the version offers, when known; absent: languages are checked by form only. */
  readonly languages?: readonly string[]
}

/** The inventory size whose pixels fall on the grid of a 16 × 16 drawing (docs/RENDERING_GUIDE.md, 3). */
const ICON_GRID = 16

function fieldOf(path: readonly PropertyKey[]): string {
  return path.length === 0 ? 'profile' : path.map(String).join('.')
}

/**
 * The problems of a profile for a new collection (wave 06, section 6.2): the schema of A.5 (size,
 * supersample, cameras, padding, categories, variants, languages, comparison thresholds), a version
 * the studio can render, categories that each have their render turned on and renders that each
 * keep a category, languages the version offers (when `languages` is given), `sizes` ascending with
 * `render.size` the largest (D-153). A size that is not a multiple of 16 is a warning, and so is each
 * size of `sizes` that does not divide `render.size`. Resource packs and mods are refused: they are
 * chosen afterwards with `environment.set` (D-216, D-225). An empty list: the profile is valid.
 */
export function validateProfile(profile: unknown, context: ProfileContext): ProfileProblem[] {
  const problems: ProfileProblem[] = []
  const error = (field: string, message: string) => problems.push({ severity: 'error', field, message })

  if (!context.supportedVersions.includes(context.minecraftVersion)) {
    error('minecraftVersion', `Minecraft ${context.minecraftVersion} is not a version the studio can render`)
  }

  const parsed = CollectionProfileSchema.safeParse(profile)
  if (!parsed.success) {
    for (const issue of parsed.error.issues) error(fieldOf(issue.path), issue.message)
    return problems
  }
  const valid = parsed.data

  // A new collection renders with the game alone: its packs are chosen afterwards with
  // `environment.set`, which checks them, asks for approval (I-6) and writes the history (D-216).
  if (valid.resourcePacks.length > 0) {
    error(
      'resourcePacks',
      'a new collection starts with the game alone: choose its resource packs afterwards on its Environment screen (mas environment set)',
    )
  }
  // Wave U6B (D-225): the same for mods, whose first launch also needs the user's approval.
  if ((valid.mods?.length ?? 0) > 0) {
    error(
      'mods',
      'a new collection starts with the game alone: choose its mods afterwards on its Environment screen (mas environment set)',
    )
  }

  if (valid.render.size % ICON_GRID !== 0) {
    problems.push({
      severity: 'warning',
      field: 'render.size',
      message: `${valid.render.size} is not a multiple of ${ICON_GRID}: the pixels of flat items will not fall on the grid`,
    })
  }
  // Several sizes (D-153): each smaller size is derived from the master by area averaging (D-92),
  // exact only for a whole ratio.
  for (const size of valid.sizes ?? []) {
    if (size === valid.render.size || valid.render.size % size === 0) continue
    problems.push({
      severity: 'warning',
      field: 'sizes',
      message: `${valid.render.size} is not a whole multiple of ${size}: at ${size} px, the pixels of flat items will not fall on the grid`,
    })
  }

  const categories = keptCategories(valid)
  for (const category of categories) {
    const render = CATEGORY_RENDER[category]
    if (valid.include.categories !== 'all' && !valid.include[render]) {
      error('include.categories', `the category ${category} needs include.${render}`)
    }
  }
  for (const render of RENDER_TYPES) {
    if (valid.include[render] && !categories.some((category) => CATEGORY_RENDER[category] === render)) {
      error(`include.${render}`, `include.${render} is on but no category of include.categories keeps its images`)
    }
  }

  if (context.languages !== undefined) {
    for (const language of valid.languages) {
      if (!context.languages.includes(language)) {
        error('languages', `Minecraft ${context.minecraftVersion} has no language ${language}`)
      }
    }
  }
  return problems
}

/** The errors only (what refuses the profile). */
export function profileErrors(problems: readonly ProfileProblem[]): ProfileProblem[] {
  return problems.filter((problem) => problem.severity === 'error')
}

/**
 * The render session a profile asks for on a version: the renders of profileRenders, every element
 * (no filter, no targets), the size, supersample and glint of the profile, `paddingPercent` for
 * block views and entity portraits while inventory icons keep the game's framing (A.5), the cameras
 * in the order of CAMERA_PRESETS, the entity scale mode and the entity variants (villager levels
 * off: the profile has no such field). The same profile always gives the same request. Throws a
 * ZodError for an invalid profile, a RangeError for a profile that renders nothing.
 */
export function renderRequestFor(profile: CollectionProfile, minecraftVersion: string): RenderRequest {
  const valid = CollectionProfileSchema.parse(profile)
  const kinds = profileRenders(valid)
  if (kinds.length === 0) throw new RangeError('the profile renders nothing: no render keeps a category')
  const { render, include } = valid
  return RenderRequestSchema.parse({
    version: minecraftVersion,
    kinds,
    filter: null,
    settings: {
      size: render.size,
      supersample: render.supersample,
      padding: { inventory: 0, blockstate: render.paddingPercent, entity: render.paddingPercent },
      glint: render.glint,
      alpha: DEFAULT_RENDER_SETTINGS.alpha,
      entity: {
        cameras: CAMERA_PRESETS.filter((camera) => render.cameras.includes(camera)),
        scale: render.entityScale,
        variants: {
          includeBabies: include.includeBabies,
          tropicalFish: include.tropicalFish,
          villagerLevels: DEFAULT_ENTITY_VARIANT_OPTIONS.villagerLevels,
        },
      },
    },
  })
}
