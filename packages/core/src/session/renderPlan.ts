// From an enumeration and a render request to the jobs of a session (wave 03, section 6.5): which
// entries feed which render, the filter, the file names (docs/ASSET_FORMAT.md, A.2), the order and
// numbering of the jobs, and the settings the agent can honour. Pure functions, no I/O.
// Wave 04: entity portraits, one job per entity entry and per requested camera, and the measure
// that sets the shared scale (D-46).
import {
  CAMERA_PRESETS,
  RENDER_TYPES,
  SHARED_SCALE_MEASURE_SIZE,
  SHARED_SCALE_SAFETY,
  SUPERSAMPLE_FACTORS,
  findNameCollisions,
  paddingPixels,
  sessionImagePath,
  targetKey,
  type CameraPreset,
  type EntryKind,
  type InventoryEntry,
  type NameCollision,
  type RenderRequest,
  type RenderSettings,
  type RenderType,
  type SessionManifest,
} from '@mas/contracts'
import type { EnumerateBody, HelloBody, RenderBody } from './types.ts'

/** Which kind of enumerated entry each render uses: icons of items, block views of blocks. */
export const ENTRY_KIND_FOR_RENDER: { readonly [R in RenderType]: EntryKind } = {
  inventory: 'item',
  blockstate: 'block',
  entity: 'entity',
}

export type SettingsAdjustment = SessionManifest['adjustments'][number]

/** One job of the plan, before it is sent. */
export interface PlannedJob {
  /** `j-000001`, `j-000002`… in plan order. */
  readonly job: string
  readonly render: RenderType
  readonly entry: InventoryEntry
  /** `default` except for the other cameras of an entity portrait. */
  readonly camera: CameraPreset
  /** Relative to the session folder (sessionImagePath). */
  readonly file: string
  /** `<render>:<id>#<variant>[@<camera>]`, the key of the job across a resume. */
  readonly key: string
}

export interface RenderPlan {
  /**
   * The jobs to render: every job `kinds`, `filter` and the cameras keep, or, when the request has
   * `targets`, only those, in plan order with the numbers they have without targets.
   */
  readonly jobs: readonly PlannedJob[]
  /**
   * Non-empty: two elements would share a file; nothing may be rendered (ASSET_FORMAT A.2). Looked
   * for over every job the request keeps, targeted or not: a name shared in the set is an error even
   * when only one of the two is asked for.
   */
  readonly collisions: readonly NameCollision[]
  /** Targets of the request that are no job of the plan, in request order; non-empty: nothing may be rendered. */
  readonly missingTargets: readonly string[]
  /**
   * Settings entity.scale "shared": the jobs whose measure sets the shared scale (D-46), every entity
   * job the request keeps that takes part in it (inSharedScale), targeted or not, in plan order; the
   * same with or without targets, so that a portrait rendered alone gets the scale of the whole set.
   * Empty in "fit" mode.
   */
  readonly measureJobs: readonly PlannedJob[]
}

/**
 * `<render>:<id>#<variant>[@<camera>]`: the key of a job's target, defined once in contracts
 * (targetKey); the camera is written only when it is not `default`.
 */
export const jobKey: (render: RenderType, id: string, variant: string | null, camera?: CameraPreset) => string =
  targetKey

/** `j-000001` for 1. */
export function jobIdFor(index: number): string {
  return `j-${String(index).padStart(6, '0')}`
}

/**
 * The enumeration a request needs: the entry kinds of its renders, variants included, and the
 * optional entity variants of its settings when it renders entity portraits.
 */
export function enumerationFor(request: RenderRequest): EnumerateBody {
  const kinds = RENDER_TYPES.filter((render) => request.kinds.includes(render)).map(
    (render) => ENTRY_KIND_FOR_RENDER[render],
  )
  const body: EnumerateBody = { kinds: [...new Set(kinds)], includeVariants: true }
  return request.kinds.includes('entity') ? { ...body, entityVariants: { ...request.settings.entity.variants } } : body
}

/**
 * The cameras of a render: those of the entity settings for portraits, in the order of
 * CAMERA_PRESETS; `default` alone for icons and block views.
 */
export function camerasFor(render: RenderType, settings: RenderSettings): readonly CameraPreset[] {
  if (render !== 'entity') return ['default']
  return CAMERA_PRESETS.filter((camera) => settings.entity.cameras.includes(camera))
}

function escapeRegExp(text: string): string {
  return text.replace(/[\\^$.|+()[\]{}]/g, '\\$&')
}

/**
 * The filter of a request (renderSettings.ts): comma-separated patterns, `*` any run of characters,
 * `?` one character, compared with the full identifier, its path alone and, for a pattern holding
 * `__`, with `<path>__<variant>`. Case-sensitive. Spaces around a pattern are ignored. null keeps
 * everything; a filter without any pattern is a RangeError.
 */
export function compileRenderFilter(filter: string | null): (id: string, variant: string | null) => boolean {
  if (filter === null) return () => true
  const patterns = filter
    .split(',')
    .map((pattern) => pattern.trim())
    .filter((pattern) => pattern !== '')
  if (patterns.length === 0) throw new RangeError(`the filter "${filter}" holds no pattern`)
  const compiled = patterns.map((pattern) => ({
    regex: new RegExp(`^${escapeRegExp(pattern).replaceAll('*', '.*').replaceAll('?', '.')}$`, 's'),
    withVariant: pattern.includes('__'),
  }))
  return (id, variant) => {
    const colon = id.indexOf(':')
    const path = colon === -1 ? id : id.slice(colon + 1)
    return compiled.some(
      ({ regex, withVariant }) =>
        regex.test(id) || regex.test(path) || (withVariant && variant !== null && regex.test(`${path}__${variant}`)),
    )
  }
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** Plan order: render type, creative rank (absent last), identifier, variant (null first). */
function compareTargets(
  a: { render: RenderType; entry: InventoryEntry },
  b: { render: RenderType; entry: InventoryEntry },
): number {
  const byRender = RENDER_TYPES.indexOf(a.render) - RENDER_TYPES.indexOf(b.render)
  if (byRender !== 0) return byRender
  const orderA = a.entry.creative.order ?? Number.POSITIVE_INFINITY
  const orderB = b.entry.creative.order ?? Number.POSITIVE_INFINITY
  if (orderA !== orderB) return orderA < orderB ? -1 : 1
  const byId = compareText(a.entry.id, b.entry.id)
  if (byId !== 0) return byId
  if (a.entry.variant === b.entry.variant) return 0
  if (a.entry.variant === null) return -1
  if (b.entry.variant === null) return 1
  return compareText(a.entry.variant, b.entry.variant)
}

/**
 * The jobs of a request over an enumeration: entries of the kind each requested render uses, kept
 * by the filter, sorted and numbered; an entity entry gives one job per requested camera, next to
 * each other. With `targets`, only the targeted jobs are kept, with their numbers; a target that
 * is no job of the plan is reported in `missingTargets`. Collisions of file names are reported,
 * never renamed. In shared-scale mode, `measureJobs` lists the jobs to measure (D-46, D-55).
 */
export function planRender(request: RenderRequest, entries: readonly InventoryEntry[]): RenderPlan {
  const keep = compileRenderFilter(request.filter)
  const targets: { render: RenderType; entry: InventoryEntry }[] = []
  for (const render of RENDER_TYPES) {
    if (!request.kinds.includes(render)) continue
    const kind = ENTRY_KIND_FOR_RENDER[render]
    for (const entry of entries) {
      if (entry.kind === kind && keep(entry.id, entry.variant)) targets.push({ render, entry })
    }
  }
  targets.sort(compareTargets)
  const views = targets.flatMap(({ render, entry }) =>
    camerasFor(render, request.settings).map((camera) => ({ render, entry, camera })),
  )
  const collisions = findNameCollisions(
    views.map(({ render, entry, camera }) => ({ render, id: entry.id, variant: entry.variant, camera })),
  )
  const all: PlannedJob[] = views.map(({ render, entry, camera }, index) => ({
    job: jobIdFor(index + 1),
    render,
    entry,
    camera,
    file: sessionImagePath(render, entry.id, entry.variant, camera),
    key: jobKey(render, entry.id, entry.variant, camera),
  }))
  const measureJobs =
    request.settings.entity.scale === 'shared'
      ? all.filter((job) => job.render === 'entity' && inSharedScale(job.entry))
      : []
  if (request.targets === undefined) return { jobs: all, collisions, missingTargets: [], measureJobs }
  const wanted = new Set(request.targets)
  const known = new Set(all.map((job) => job.key))
  return {
    jobs: all.filter((job) => wanted.has(job.key)),
    collisions,
    missingTargets: [...wanted].filter((key) => !known.has(key)),
    measureJobs,
  }
}

export class CanvasTooLargeError extends RangeError {
  constructor(message: string) {
    super(message)
    this.name = 'CanvasTooLargeError'
  }
}

/**
 * The settings the agent can honour: a smaller supersample when `size × supersample` exceeds its
 * maxCanvas, the matte alpha when it does not offer the direct one. Every change is an adjustment.
 * Throws CanvasTooLargeError when even supersample 1 does not fit.
 */
export function fitSettings(
  settings: RenderSettings,
  capabilities: Pick<HelloBody['capabilities'], 'maxCanvas' | 'directAlpha'>,
): { readonly settings: RenderSettings; readonly adjustments: readonly SettingsAdjustment[] } {
  const adjustments: SettingsAdjustment[] = []
  const { maxCanvas } = capabilities
  if (settings.size > maxCanvas) {
    throw new CanvasTooLargeError(
      `images of ${settings.size} px exceed the largest render target of the agent (maxCanvas ${maxCanvas} px), even without supersampling`,
    )
  }
  let { supersample, alpha } = settings
  if (settings.size * supersample > maxCanvas) {
    const fitting = [...SUPERSAMPLE_FACTORS].reverse().find((factor) => settings.size * factor <= maxCanvas) ?? 1
    adjustments.push({
      setting: 'supersample',
      requested: supersample,
      used: fitting,
      reason: `size ${settings.size} × supersample ${supersample} = ${settings.size * supersample} px exceeds the largest render target of the agent (maxCanvas ${maxCanvas} px)`,
    })
    supersample = fitting
  }
  if (alpha === 'direct' && !capabilities.directAlpha) {
    adjustments.push({
      setting: 'alpha',
      requested: 'direct',
      used: 'matte',
      reason: 'the agent does not offer direct alpha (capability directAlpha is false)',
    })
    alpha = 'matte'
  }
  return { settings: { ...settings, supersample, alpha }, adjustments }
}

export interface BodyJob {
  readonly job: string
  readonly render: RenderType
  readonly entry: InventoryEntry
  readonly file: string
  /** `default` when absent. */
  readonly camera?: CameraPreset
}

/**
 * The `render` message body of a planned job with the settings in use. `pixelsPerBlock` (the shared
 * scale of the session) is sent as `scale` for an entity portrait only; without it the agent fits
 * the content to the image, and the body has no `scale` field (as in wave 03).
 */
export function renderBodyFor(
  job: BodyJob,
  settings: RenderSettings,
  pixelsPerBlock: number | null = null,
): RenderBody {
  const body: RenderBody = {
    job: job.job,
    target: { render: job.render, id: job.entry.id, variant: job.entry.variant, data: job.entry.data },
    canvas: {
      size: settings.size,
      supersample: settings.supersample,
      padding: paddingPixels(settings.size, settings.padding[job.render]),
    },
    camera: job.camera ?? 'default',
    lighting: 'default',
    glint: settings.glint,
    tick: 0,
    staging: null,
    alpha: settings.alpha,
    out: job.file,
  }
  return job.render === 'entity' && pixelsPerBlock !== null ? { ...body, scale: { pixelsPerBlock } } : body
}

// ---- shared entity scale (settings entity.scale "shared", D-46) -----------------------------------

/** Folder of the session that holds the measure renders: never checked, never exported. */
export const MEASURE_DIR = 'measure'

/** `m-000012` for the job `j-000012`: the measure of a job never shares its identifier. */
export function measureJobId(job: string): string {
  return job.replace(/^j-/, 'm-')
}

/**
 * The measure render of an entity job: SHARED_SCALE_MEASURE_SIZE pixels, supersample 1, fitted, the
 * padding percentage of the settings, written to `measure/<file of the job>`.
 */
export function measureBodyFor(job: BodyJob, settings: RenderSettings): RenderBody {
  const measureSettings: RenderSettings = { ...settings, size: SHARED_SCALE_MEASURE_SIZE, supersample: 1 }
  return renderBodyFor(
    { ...job, job: measureJobId(job.job), file: `${MEASURE_DIR}/${job.file}` },
    measureSettings,
    null,
  )
}

/**
 * The pixels per block a measured fit brings at the final size: the content fills the image minus
 * the margin, so the scale grows as `size − 2·padding` over `128 − 2·padding128`, both paddings
 * from the same percentage (paddingPixels).
 */
export function finalPixelsPerBlock(measuredPixelsPerBlock: number, settings: RenderSettings): number {
  const percent = settings.padding.entity
  const finalSpan = settings.size - 2 * paddingPixels(settings.size, percent)
  const measureSpan = SHARED_SCALE_MEASURE_SIZE - 2 * paddingPixels(SHARED_SCALE_MEASURE_SIZE, percent)
  return (measuredPixelsPerBlock * finalSpan) / measureSpan
}

/**
 * Whether an entity entry takes part in the shared scale (D-55): every entity but the group `other`
 * (effects and technical entities: the lightning bolt alone is ten times taller than the giant).
 * An entity outside the shared scale is neither measured nor sent a scale: it is fitted on its own,
 * and its `scale.pixelsPerBlock` says so.
 */
export function inSharedScale(entry: Pick<InventoryEntry, 'entity'> | null): boolean {
  return entry?.entity?.group !== 'other'
}

export type SharedScale = NonNullable<SessionManifest['sharedScale']>

/**
 * The shared scale over the measured jobs (key → pixels per block at the measure size): the
 * smallest fit brought to the final size, times SHARED_SCALE_SAFETY; `largest` is the key of that
 * job (ties: the first key in plan order). null when nothing was measured.
 */
export function sharedScaleOf(
  measured: ReadonlyMap<string, number> | readonly (readonly [string, number])[],
  settings: RenderSettings,
): SharedScale | null {
  let smallest: { key: string; pixelsPerBlock: number } | null = null
  let count = 0
  for (const [key, ppb] of measured) {
    count++
    const target = finalPixelsPerBlock(ppb, settings)
    if (smallest === null || target < smallest.pixelsPerBlock) smallest = { key, pixelsPerBlock: target }
  }
  if (smallest === null) return null
  return { pixelsPerBlock: smallest.pixelsPerBlock * SHARED_SCALE_SAFETY, measured: count, largest: smallest.key }
}
