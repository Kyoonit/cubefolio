// The new-collection wizard without React: the draft, how a choice changes it, the checks of each
// step and the payload of `collections.create`. The engine checks the profile again
// (core library/profiles.ts, validateProfile); the window checks first so that a step never lets a
// profile through that the engine would refuse.
import {
  ASSET_CATEGORIES,
  CAMERA_PRESETS,
  CATEGORY_RENDER,
  CollectionIdSchema,
  CollectionProfileSchema,
  DEFAULT_COLLECTION_PROFILE,
  LanguageCodeSchema,
  MAX_CANVAS_SIZE,
  MAX_COLLECTION_ID_LENGTH,
  MAX_PADDING_PERCENT,
  MIN_CANVAS_SIZE,
  type AssetCategory,
  type CollectionKind,
  type CollectionProfile,
  type VersionsList,
} from '@mas/contracts'
import { type IpcPayload } from '@mas/contracts/ipc'
import { type Line } from './generationLogic.ts'

export type ProfileRender = CollectionProfile['render']
export type ProfileInclude = CollectionProfile['include']
export type CameraPreset = (typeof CAMERA_PRESETS)[number]

export const RENDER_VIEWS = ['inventory', 'blockstate', 'entity'] as const
export type RenderView = (typeof RENDER_VIEWS)[number]

/** The view whose images each category keeps: CATEGORY_RENDER of the contracts (A.3). */
export const CATEGORY_VIEW: Readonly<Record<AssetCategory, RenderView>> = CATEGORY_RENDER

/** The language of the names that every collection has (the profile always lists it). */
export const BASE_LANGUAGE = 'en_us'

export const SIZE_CHOICES: readonly number[] = [128, 256, 512, 1024, 2048]

export const WIZARD_STEPS = ['version', 'content', 'render', 'recap'] as const
export type WizardStepId = (typeof WIZARD_STEPS)[number]

export interface WizardDraft {
  readonly version: string | null
  readonly kind: CollectionKind
  /** The user picked the kind: choosing another version no longer changes it. */
  readonly kindChosen: boolean
  readonly name: string
  readonly nameEdited: boolean
  readonly id: string
  readonly idEdited: boolean
  readonly render: ProfileRender
  /** The margin as typed (a comma is read as the decimal mark). */
  readonly paddingText: string
  readonly include: ProfileInclude
  readonly languages: readonly string[]
}

/** The draft of a new collection: the profile of Settings' render defaults, or the default profile. */
export function initialDraft(renderDefaults: ProfileRender | null | undefined = null): WizardDraft {
  const render = renderDefaults ?? DEFAULT_COLLECTION_PROFILE.render
  return {
    version: null,
    kind: 'current',
    kindChosen: false,
    name: '',
    nameEdited: false,
    id: '',
    idEdited: false,
    render: { ...render, cameras: [...render.cameras] },
    paddingText: String(render.paddingPercent),
    include: { ...DEFAULT_COLLECTION_PROFILE.include },
    languages: [...DEFAULT_COLLECTION_PROFILE.languages],
  }
}

// ---- version, kind, name and id

const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/

/**
 * The id proposed for a name: lower case, accents dropped, dots kept (`Vanilla 1.16.5` →
 * `vanilla-1.16.5`), then `-2`, `-3`… when taken (ids are compared without case).
 */
export function suggestId(name: string, taken: ReadonlySet<string>): string {
  let base = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .slice(0, MAX_COLLECTION_ID_LENGTH)
    .replace(/[-.]+$/, '')
  if (base === '') base = 'collection'
  if (WINDOWS_DEVICE.test(base)) base = `${base.replace(/\./g, '-')}-collection`
  if (!taken.has(base)) return base
  for (let suffix = 2; ; suffix++) {
    const tail = `-${suffix}`
    const id = `${base.slice(0, MAX_COLLECTION_ID_LENGTH - tail.length).replace(/[-.]+$/, '')}${tail}`
    if (!taken.has(id)) return id
  }
}

type VersionType = VersionsList['versions'][number]['type']

/** The kind a version suggests: a snapshot, the current stable version, or a historical one. */
export function suggestedKind(type: VersionType, id: string, latestRelease: string | null): CollectionKind {
  if (type === 'snapshot') return 'snapshot'
  return id === latestRelease ? 'current' : 'historical'
}

export interface VersionPick {
  readonly id: string
  readonly type: VersionType
  readonly latestRelease: string | null
  /** The name proposed for this version ("Vanilla 1.16.5"), translated by the screen. */
  readonly defaultName: string
}

function followName(draft: WizardDraft, name: string, taken: ReadonlySet<string>): WizardDraft {
  return draft.idEdited ? { ...draft, name } : { ...draft, name, id: name.trim() === '' ? '' : suggestId(name, taken) }
}

export function chooseVersion(draft: WizardDraft, pick: VersionPick, taken: ReadonlySet<string>): WizardDraft {
  let next: WizardDraft = { ...draft, version: pick.id }
  if (!draft.kindChosen) next = { ...next, kind: suggestedKind(pick.type, pick.id, pick.latestRelease) }
  if (!draft.nameEdited) next = followName(next, pick.defaultName, taken)
  return next
}

export function chooseKind(draft: WizardDraft, kind: CollectionKind): WizardDraft {
  return { ...draft, kind, kindChosen: true }
}

export function setName(draft: WizardDraft, name: string, taken: ReadonlySet<string>): WizardDraft {
  return followName({ ...draft, nameEdited: true }, name, taken)
}

/** An emptied id follows the name again. */
export function setId(draft: WizardDraft, id: string, taken: ReadonlySet<string>): WizardDraft {
  if (id.trim() === '')
    return { ...draft, idEdited: false, id: draft.name.trim() === '' ? '' : suggestId(draft.name, taken) }
  return { ...draft, id: id.trim(), idEdited: true }
}

/** Ids and folder names used in the library, lower case, as the engine compares them. */
export function takenIdsOf(rows: readonly { readonly id: string; readonly collection: { readonly path: string } }[]) {
  const taken = new Set<string>()
  for (const row of rows) {
    taken.add(row.id.toLowerCase())
    taken.add((row.collection.path.split('/').pop() ?? row.collection.path).toLowerCase())
  }
  return taken
}

// ---- versions of the catalog

export type UnsupportedReason = 'family-none' | 'family-without-agent' | 'version-not-declared'

export interface VersionChoice {
  readonly id: string
  readonly type: VersionType
  readonly family: string | null
  readonly supported: boolean
  /** The latest release or snapshot of Mojang's catalog. */
  readonly latest: 'release' | 'snapshot' | null
  readonly installed: boolean
  readonly reason: UnsupportedReason | null
}

export interface VersionChoices {
  readonly choices: readonly VersionChoice[]
  /** Versions of the catalog that the filters leave out. */
  readonly hidden: number
}

export interface VersionFilter {
  readonly showSnapshots: boolean
  readonly showAll: boolean
  /** Always listed (the version already chosen). */
  readonly keep?: string | null
}

/** Why a version cannot be rendered: no family covers it, its family has no agent, or the agent does not declare it. */
export function unsupportedReason(
  version: VersionsList['versions'][number],
  familiesWithAgent: ReadonlySet<string>,
): UnsupportedReason | null {
  if (version.supported) return null
  if (version.family === null) return 'family-none'
  return familiesWithAgent.has(version.family) ? 'version-not-declared' : 'family-without-agent'
}

/**
 * The versions the first step offers, newest first. By default: the releases (and the snapshots
 * when asked) that a family covers, keeping the supported ones, the latest ones and the unsupported
 * neighbours of a supported one, so that the user sees where support stops. `showAll` lists the
 * whole catalog of those types, old betas and alphas included.
 */
export function versionChoices(list: VersionsList, filter: VersionFilter): VersionChoices {
  const familiesWithAgent = new Set<string>()
  for (const version of list.versions)
    if (version.supported && version.family !== null) familiesWithAgent.add(version.family)
  const latest = list.catalog.latest
  const sorted = [...list.versions].sort((a, b) => Date.parse(b.releaseTime) - Date.parse(a.releaseTime))
  const typed = sorted.filter((version) => {
    if (version.type === 'release') return true
    if (version.type === 'snapshot') return filter.showSnapshots
    return filter.showAll
  })
  const pool = filter.showAll ? typed : typed.filter((version) => version.family !== null || version.supported)
  const kept = pool.filter((version, index) => {
    if (filter.showAll || version.supported || version.id === filter.keep) return true
    if (version.id === latest.release || (filter.showSnapshots && version.id === latest.snapshot)) return true
    return pool[index - 1]?.supported === true || pool[index + 1]?.supported === true
  })
  const keep = filter.keep ?? null
  if (keep !== null && !kept.some((version) => version.id === keep)) {
    const chosen = sorted.find((version) => version.id === keep)
    if (chosen !== undefined) kept.push(chosen)
  }
  const choices = kept.map((version) => ({
    id: version.id,
    type: version.type,
    family: version.family,
    supported: version.supported,
    latest:
      version.id === latest.release
        ? ('release' as const)
        : version.id === latest.snapshot
          ? ('snapshot' as const)
          : null,
    installed: version.install === 'complete',
    reason: unsupportedReason(version, familiesWithAgent),
  }))
  return { choices, hidden: list.versions.length - choices.length }
}

// ---- content

/** Turns a view on or off; a chosen list of categories follows, so the profile stays consistent. */
export function setView(include: ProfileInclude, view: RenderView, on: boolean): ProfileInclude {
  const next: ProfileInclude = { ...include, [view]: on }
  if (include.categories === 'all') return next
  const ofView = ASSET_CATEGORIES.filter((category) => CATEGORY_VIEW[category] === view)
  const others = include.categories.filter((category) => CATEGORY_VIEW[category] !== view)
  const mine = include.categories.filter((category) => CATEGORY_VIEW[category] === view)
  const categories = on ? [...others, ...(mine.length > 0 ? mine : ofView)] : others
  return { ...next, categories: ASSET_CATEGORIES.filter((category) => categories.includes(category)) }
}

/** `all`, or the categories of the views turned on (the starting point of a chosen list). */
export function setAllCategories(include: ProfileInclude, all: boolean): ProfileInclude {
  if (all) return { ...include, categories: 'all' }
  return { ...include, categories: ASSET_CATEGORIES.filter((category) => include[CATEGORY_VIEW[category]]) }
}

export function setCategory(include: ProfileInclude, category: AssetCategory, on: boolean): ProfileInclude {
  const current = include.categories === 'all' ? [...ASSET_CATEGORIES] : include.categories
  const categories = on ? [...current, category] : current.filter((item) => item !== category)
  return { ...include, categories: ASSET_CATEGORIES.filter((item) => categories.includes(item)) }
}

export function isCategoryOn(include: ProfileInclude, category: AssetCategory): boolean {
  return include.categories === 'all' ? include[CATEGORY_VIEW[category]] : include.categories.includes(category)
}

export function setCamera(render: ProfileRender, camera: CameraPreset, on: boolean): ProfileRender {
  const cameras = on ? [...render.cameras, camera] : render.cameras.filter((item) => item !== camera)
  return { ...render, cameras: CAMERA_PRESETS.filter((item) => cameras.includes(item)) }
}

/** `fr-FR` → `fr_fr`: the codes of Minecraft's language files. */
export function normalizeLanguage(code: string): string {
  return code.trim().toLowerCase().replace(/-/g, '_')
}

export type LanguageAdd =
  { readonly ok: true; readonly languages: readonly string[] } | { readonly ok: false; readonly error: Line }

export function addLanguage(languages: readonly string[], code: string): LanguageAdd {
  const language = normalizeLanguage(code)
  if (!LanguageCodeSchema.safeParse(language).success) {
    return { ok: false, error: { key: 'wizard.errors.languageInvalid', values: { code: code.trim() } } }
  }
  if (languages.includes(language)) {
    return { ok: false, error: { key: 'wizard.errors.languageTwice', values: { code: language } } }
  }
  return { ok: true, languages: [...languages, language] }
}

/** en_us stays: every collection names its images in English. */
export function removeLanguage(languages: readonly string[], code: string): readonly string[] {
  return code === BASE_LANGUAGE ? languages : languages.filter((item) => item !== code)
}

// ---- render

/** The sizes offered: the usual ones, and the default size when it is another. */
export function sizeChoices(current: number): number[] {
  return [...new Set([...SIZE_CHOICES, current])].sort((a, b) => a - b)
}

/** "4", "4.5" or "4,5"; null when it is not a number. */
export function parsePercent(text: string): number | null {
  const normalized = text.trim().replace(',', '.')
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) return null
  return Number(normalized)
}

// ---- checks of each step

/** Errors by field; a key of the collections namespace and its values. */
export type StepErrors = Readonly<Partial<Record<WizardField, Line>>>
export type WizardField =
  'version' | 'name' | 'id' | 'views' | 'categories' | 'cameras' | 'languages' | 'size' | 'padding'

const error = (key: string, values: Record<string, string | number> = {}): Line => ({
  key: `wizard.errors.${key}`,
  values,
})

export interface VersionContext {
  /** The versions of the catalog, or null while versions.list is not read. */
  readonly versions: VersionsList | null
  readonly taken: ReadonlySet<string>
}

export function versionStepErrors(draft: WizardDraft, context: VersionContext): StepErrors {
  const errors: Partial<Record<WizardField, Line>> = {}
  if (draft.version === null) errors.version = error('versionMissing')
  else {
    const version = context.versions?.versions.find((item) => item.id === draft.version)
    if (version !== undefined && !version.supported)
      errors.version = error('versionUnsupported', { version: draft.version })
  }
  const name = draft.name.trim()
  if (name === '') errors.name = error('nameMissing')
  else if (name.length > 200) errors.name = error('nameTooLong', { max: 200 })
  if (draft.id === '') errors.id = error('idMissing')
  else if (!CollectionIdSchema.safeParse(draft.id).success) errors.id = error('idInvalid')
  else if (context.taken.has(draft.id.toLowerCase())) errors.id = error('idTaken', { id: draft.id })
  return errors
}

export function contentStepErrors(draft: WizardDraft): StepErrors {
  const errors: Partial<Record<WizardField, Line>> = {}
  const { include } = draft
  if (!RENDER_VIEWS.some((view) => include[view])) errors.views = error('viewsNone')
  else if (include.categories !== 'all') {
    const categories = include.categories
    if (categories.length === 0) errors.categories = error('categoriesNone')
    else {
      const orphan = RENDER_VIEWS.find(
        (view) => include[view] && !categories.some((category) => CATEGORY_VIEW[category] === view),
      )
      const stray = categories.find((category) => !include[CATEGORY_VIEW[category]])
      if (orphan !== undefined) errors.categories = error('viewWithoutCategory', { view: orphan })
      else if (stray !== undefined) errors.categories = error('categoryWithoutView', { category: stray })
    }
  }
  if (include.entity && draft.render.cameras.length === 0) errors.cameras = error('camerasNone')
  if (!draft.languages.includes(BASE_LANGUAGE)) errors.languages = error('languageBase')
  return errors
}

export function renderStepErrors(draft: WizardDraft): StepErrors {
  const errors: Partial<Record<WizardField, Line>> = {}
  const { size } = draft.render
  if (!Number.isInteger(size) || size < MIN_CANVAS_SIZE || size > MAX_CANVAS_SIZE) {
    errors.size = error('sizeRange', { min: MIN_CANVAS_SIZE, max: MAX_CANVAS_SIZE })
  }
  const padding = parsePercent(draft.paddingText)
  if (padding === null || padding > MAX_PADDING_PERCENT)
    errors.padding = error('paddingRange', { max: MAX_PADDING_PERCENT })
  return errors
}

export function stepErrors(step: WizardStepId, draft: WizardDraft, context: VersionContext): StepErrors {
  switch (step) {
    case 'version':
      return versionStepErrors(draft, context)
    case 'content':
      return contentStepErrors(draft)
    case 'render':
      return renderStepErrors(draft)
    case 'recap':
      return {}
  }
}

export function hasErrors(errors: StepErrors): boolean {
  return Object.keys(errors).length > 0
}

/** The first step that is not valid, or null when the draft can be created. */
export function firstInvalidStep(draft: WizardDraft, context: VersionContext): WizardStepId | null {
  return WIZARD_STEPS.find((step) => hasErrors(stepErrors(step, draft, context))) ?? null
}

// ---- creation

export type CreatePayload = IpcPayload<'collections.create'>

/** The payload of `collections.create`; null when a step is not valid or the profile would be refused. */
export function buildCreatePayload(draft: WizardDraft, context: VersionContext): CreatePayload | null {
  if (firstInvalidStep(draft, context) !== null || draft.version === null) return null
  const paddingPercent = parsePercent(draft.paddingText)
  if (paddingPercent === null) return null
  const profile: CollectionProfile = {
    render: { ...draft.render, paddingPercent },
    include: draft.include,
    languages: [...draft.languages],
    compare: { ...DEFAULT_COLLECTION_PROFILE.compare },
    resourcePacks: [],
  }
  if (!CollectionProfileSchema.safeParse(profile).success) return null
  return { id: draft.id, name: draft.name.trim(), kind: draft.kind, minecraftVersion: draft.version, profile }
}
