// What the export screens compute without a window (wave 09): the destination made of a folder and
// a name, the name proposed for a profile, how a profile is named and summed up, and the profile
// form: its draft (text fields as typed), its checks in the user's words, and the profile it
// becomes, checked at last by ExportProfileSchema (the contract decides, the window explains).
import {
  ASSET_CATEGORIES,
  ASSET_STATUSES,
  ASSET_TYPES,
  BUILT_IN_EXPORT_PROFILE_NAMES,
  EXPORT_FORMATS,
  EXPORT_MAX_SIZE,
  EXPORT_MIN_SIZE,
  ExportProfileNameSchema,
  ExportProfileSchema,
  exportProfileSizes,
  isBuiltInExportProfileName,
  MAX_SIZES,
  isWindowsDeviceName,
  LanguageCodeSchema,
  MAX_SPRITE_SHEET_SIZE,
  RENDER_TYPES,
  type AssetCategory,
  type AssetStatus,
  type AssetType,
  type ExportFormat,
  type ExportLayout,
  type ExportPlan,
  type ExportProblem,
  type ExportProfile,
  type ExportProfilesListOutput,
  type ExportSize,
  type RenderType,
  type SpriteGrouping,
} from '@mas/contracts'
import { APP_LANGUAGE } from '../../i18n/resources.ts'
import { formatList } from '../collections/format.ts'
import { orderedExportSizes } from './sizeLogic.ts'

export type ListedProfile = ExportProfilesListOutput['profiles'][number]

/** A key of the exports namespace and its values. */
export interface TextOf {
  readonly key: string
  readonly values: Readonly<Record<string, string | number>>
}

const text = (key: string, values: Record<string, string | number> = {}): TextOf => ({ key, values })

// ---- destination

/** A Windows path (`D:\…`, `\\server\…`) or a POSIX one (`/…`): the engine refuses a relative one. */
export function isAbsolutePath(value: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(value) || /^\\\\[^\\]/.test(value) || value.startsWith('/')
}

/** The folder and the name joined with the folder's own separator. */
export function joinPath(folder: string, name: string): string {
  const parent = folder.trim()
  const separator = parent.includes('\\') || /^[A-Za-z]:/.test(parent) ? '\\' : '/'
  return /[\\/]$/.test(parent) ? `${parent}${name}` : `${parent}${separator}${name}`
}

/** The name proposed for an export: `<collection>-<profile>` (the brief of wave 09). */
export function defaultExportName(collectionId: string, profileName: string): string {
  return `${collectionId}-${profileName}`
}

/** Why a folder or file name cannot be used on Windows; null when it can. */
export function exportNameProblem(name: string): TextOf | null {
  const value = name.trim()
  if (value === '') return text('panel.folderName.missing')
  if (/[\\/:*?"<>|]/.test(value) || [...value].some((char) => char.charCodeAt(0) < 32)) {
    return text('panel.folderName.invalid')
  }
  if (value === '.' || value === '..' || /[. ]$/.test(value) || isWindowsDeviceName(value)) {
    return text('panel.folderName.invalid')
  }
  if (value.length > 200) return text('panel.folderName.tooLong')
  return null
}

/** Why the destination folder cannot be used; null when it can. */
export function exportFolderProblem(folder: string): TextOf | null {
  const value = folder.trim()
  if (value === '') return text('panel.parent.missing')
  if (!isAbsolutePath(value)) return text('panel.parent.relative')
  return null
}

/** The destination sent to the engine, or null while the folder or the name is not usable. */
export function exportDestinationOf(folder: string, name: string): string | null {
  if (exportFolderProblem(folder) !== null || exportNameProblem(name) !== null) return null
  return joinPath(folder.trim(), name.trim())
}

// ---- naming and summing up a profile

/** The name shown for a profile: a translation for a built-in one, its label (or name) otherwise. */
export function profileTitle(listed: ListedProfile): TextOf {
  const { profile } = listed
  if (listed.builtIn && isBuiltInExportProfileName(profile.name)) return text(`profiles.builtIn.${profile.name}.label`)
  return profile.label === null || profile.label === profile.name
    ? text('profiles.personal', { name: profile.name })
    : text('profiles.personalLabelled', { label: profile.label, name: profile.name })
}

/**
 * The words of the sizes of a profile or of an export: "Source size", "256 px", or for several
 * sizes "16, 64, and 256 px", or "Source size and 16, 64 px" when the source size is one of them
 * (the lists are the locale's, never a separator written here).
 */
export function sizesFact(sizes: readonly ExportSize[]): TextOf {
  const ordered = orderedExportSizes(sizes)
  const pixels = ordered.filter((size): size is number => size !== 'source').map((size) => String(size))
  if (ordered.length === 1) {
    return ordered[0] === 'source' ? text('describe.sizeSource') : text('describe.size', { size: Number(pixels[0]) })
  }
  return ordered.includes('source')
    ? text('describe.sizesWithSource', {
        sizes: new Intl.ListFormat(APP_LANGUAGE, { style: 'short', type: 'unit' }).format(pixels),
      })
    : text('describe.sizes', { sizes: formatList(APP_LANGUAGE, pixels) })
}

/** One line that says what a profile writes: size or sizes, formats, folder or ZIP. */
export function profileFacts(profile: ExportProfile): TextOf[] {
  return [
    sizesFact(exportProfileSizes(profile)),
    ...profile.formats.map((format) => text(`describe.formats.${format}`)),
    text(profile.zip ? 'describe.zip' : 'describe.folder'),
  ]
}

/**
 * The profile proposed first: the first one that does not enlarge the collection's images (an export
 * never does: the plan would refuse it), the first one when none fits or the size is unknown.
 */
export function preferredProfile(
  profiles: readonly ListedProfile[],
  sourceSize: number | null,
): ListedProfile | undefined {
  if (sourceSize === null) return profiles[0]
  const fits = ({ profile }: ListedProfile) =>
    exportProfileSizes(profile).every((size) => size === 'source' || size <= sourceSize) &&
    (profile.sprites === null || profile.sprites.tile <= sourceSize)
  return profiles.find(fits) ?? profiles[0]
}

/**
 * Why the sizes chosen at export cannot go with this profile; null when they can. A profile with
 * sprite sheets keeps one size (its tiles have a size of their own): the contract refuses several.
 */
export function sizesConflict(profile: ExportProfile, sizes: readonly ExportSize[] | undefined): TextOf | null {
  if (sizes === undefined || sizes.length < 2 || profile.sprites === null) return null
  return text('panel.sizes.spritesOne')
}

/** The built-in description of a profile; null for a personal one. */
export function profileDescription(listed: ListedProfile): TextOf | null {
  return listed.builtIn && isBuiltInExportProfileName(listed.profile.name)
    ? text(`profiles.builtIn.${listed.profile.name}.description`)
    : null
}

/** A free name for a copy: `<name>-copy`, then `<name>-copy-2`…, at most 48 characters. */
export function copyName(name: string, taken: ReadonlySet<string>): string {
  for (let index = 1; index < 1000; index += 1) {
    const suffix = index === 1 ? '-copy' : `-copy-${String(index)}`
    const candidate = `${name.slice(0, 48 - suffix.length).replace(/-+$/, '')}${suffix}`
    if (!taken.has(candidate) && !isBuiltInExportProfileName(candidate)) return candidate
  }
  return `${name.slice(0, 40)}-${String(Date.now() % 100_000)}`
}

/** The names already used, built-in and personal. */
export function takenProfileNames(profiles: readonly ListedProfile[]): Set<string> {
  return new Set([...BUILT_IN_EXPORT_PROFILE_NAMES, ...profiles.map((item) => item.profile.name)])
}

// ---- the plan

/** Whether the export can start at once, needs the confirmation of a replacement, or is blocked. */
export function planReadiness(plan: ExportPlan): 'ready' | 'replace' | 'blocked' {
  if (plan.problems.length > 0) return 'blocked'
  return plan.destination.state === 'previous-export' ? 'replace' : 'ready'
}

/** The words of a problem of the plan, then the elements concerned (at most `shown` of them). */
export function problemText(
  problem: ExportProblem,
  shown = 5,
): { readonly reason: TextOf; readonly keys: TextOf | null } {
  const reason = text(`problem.${problem.code}`)
  if (problem.count === 0 || problem.keys.length === 0) return { reason, keys: null }
  const listed = problem.keys.slice(0, shown).join(', ')
  const more = problem.count - Math.min(shown, problem.keys.length)
  return {
    reason,
    keys:
      more > 0
        ? text('summary.keysMore', { count: problem.count, keys: listed, more })
        : text('summary.keys', { count: problem.count, keys: listed }),
  }
}

// ---- the profile form

export interface ProfileDraft {
  readonly name: string
  readonly label: string
  /**
   * The sizes ticked, each `source` or a number of pixels (wave U3): one gives a profile of one size,
   * several a profile that writes one folder `<N>px/` per size.
   */
  readonly sizes: readonly string[]
  readonly layout: ExportLayout
  readonly formats: readonly ExportFormat[]
  readonly zip: boolean
  readonly tile: string
  readonly columns: string
  readonly maxSheetSize: string
  readonly groupBy: SpriteGrouping
  readonly types: readonly AssetType[]
  readonly renders: readonly RenderType[]
  readonly categories: readonly AssetCategory[]
  readonly statuses: readonly AssetStatus[]
  readonly variants: boolean
  /** Comma or space separated codes; empty keeps the collection's languages. */
  readonly languages: string
}

export type DraftField =
  | 'name'
  | 'label'
  | 'sizes'
  | 'formats'
  | 'tile'
  | 'columns'
  | 'maxSheetSize'
  | 'types'
  | 'renders'
  | 'categories'
  | 'statuses'
  | 'languages'
  | 'profile'

export type DraftProblems = Partial<Record<DraftField, TextOf>>

const DEFAULT_SPRITES = { tile: 64, columns: 32, maxSheetSize: 4096, groupBy: 'render' } as const

/** The draft of an existing profile (to edit it, or to copy it under `name`). */
export function draftOf(profile: ExportProfile, name = profile.name, label = profile.label): ProfileDraft {
  const sprites = profile.sprites ?? DEFAULT_SPRITES
  return {
    name,
    label: label ?? '',
    sizes: orderedExportSizes(exportProfileSizes(profile)).map(String),
    layout: profile.layout,
    formats: [...profile.formats],
    zip: profile.zip,
    tile: String(sprites.tile),
    columns: String(sprites.columns),
    maxSheetSize: String(sprites.maxSheetSize),
    groupBy: sprites.groupBy,
    types: profile.include.types ?? [...ASSET_TYPES],
    renders: profile.include.renders ?? [...RENDER_TYPES],
    categories: profile.include.categories ?? [...ASSET_CATEGORIES],
    statuses: [...profile.include.statuses],
    variants: profile.include.variants,
    languages: (profile.languages ?? []).join(', '),
  }
}

/** A new profile: the defaults of the contract (source size, PNG and JSON, a folder). */
export function newDraft(taken: ReadonlySet<string>): ProfileDraft {
  let name = 'my-profile'
  for (let index = 2; taken.has(name); index += 1) name = `my-profile-${String(index)}`
  return draftOf(ExportProfileSchema.parse({ name }), name, null)
}

/** Every value chosen: null (the profile keeps them all, even values added later). */
const allOrList = <T>(chosen: readonly T[], all: readonly T[]): T[] | null =>
  all.every((value) => chosen.includes(value)) ? null : all.filter((value) => chosen.includes(value))

function whole(value: string, min: number, max: number): number | null {
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const number = Number(trimmed)
  return number >= min && number <= max ? number : null
}

export function languagesOf(value: string): string[] {
  return value
    .split(/[\s,;]+/)
    .map((code) => code.trim().toLowerCase())
    .filter((code) => code !== '')
}

/** The sizes of a draft as the profile holds them (`source` first, pixels ascending); null when one is not a size. */
export function draftSizes(values: readonly string[]): ExportSize[] | null {
  const sizes: ExportSize[] = []
  for (const value of values) {
    if (value === 'source') sizes.push('source')
    else {
      const size = whole(value, EXPORT_MIN_SIZE, EXPORT_MAX_SIZE)
      if (size === null) return null
      sizes.push(size)
    }
  }
  return orderedExportSizes(sizes)
}

export type DraftOutcome =
  { readonly ok: true; readonly profile: ExportProfile } | { readonly ok: false; readonly problems: DraftProblems }

/**
 * The profile a draft makes, or why it cannot be one, field by field. `replaces` is the name of the
 * profile edited (null for a new one): it may keep its name.
 */
export function profileOfDraft(draft: ProfileDraft, taken: ReadonlySet<string>, replaces: string | null): DraftOutcome {
  const problems: DraftProblems = {}
  const name = draft.name.trim()
  if (name === '') problems.name = text('form.errors.nameMissing')
  else if (!ExportProfileNameSchema.safeParse(name).success) problems.name = text('form.errors.nameFormat')
  else if (isBuiltInExportProfileName(name)) problems.name = text('form.errors.nameBuiltIn', { name })
  else if (name !== replaces && taken.has(name)) problems.name = text('form.errors.nameTaken', { name })

  const label = draft.label.trim()
  if (label.length > 80) problems.label = text('form.errors.labelLength')

  const sizes = draftSizes(draft.sizes)
  if (sizes === null) problems.sizes = text('form.errors.sizeInvalid', { min: EXPORT_MIN_SIZE, max: EXPORT_MAX_SIZE })
  else if (sizes.length === 0) problems.sizes = text('form.errors.sizesMissing')
  else if (sizes.length > MAX_SIZES) problems.sizes = text('form.errors.sizesTooMany', { max: MAX_SIZES })

  const formats = EXPORT_FORMATS.filter((format) => draft.formats.includes(format))
  if (formats.length === 0) problems.formats = text('form.errors.formatsMissing')
  else {
    const listing = formats.filter((format) => format === 'json' || format === 'csv' || format === 'catalogue')
    if (listing.length > 0 && !formats.includes('png')) {
      problems.formats = text('form.errors.needsPng', { formats: listing.join(', ') })
    }
  }

  const wantsSprites = formats.includes('sprites')
  const tile = whole(draft.tile, 8, 512)
  const columns = whole(draft.columns, 1, 1024)
  const maxSheetSize = whole(draft.maxSheetSize, 64, MAX_SPRITE_SHEET_SIZE)
  if (wantsSprites) {
    if (sizes !== null && sizes.length > 1) problems.sizes = text('form.errors.spritesOneSize')
    if (tile === null) problems.tile = text('form.errors.wholeNumber', { min: 8, max: 512 })
    if (columns === null) problems.columns = text('form.errors.wholeNumber', { min: 1, max: 1024 })
    if (maxSheetSize === null) {
      problems.maxSheetSize = text('form.errors.wholeNumber', { min: 64, max: MAX_SPRITE_SHEET_SIZE })
    }
    if (tile !== null && columns !== null && maxSheetSize !== null && tile * columns > maxSheetSize) {
      problems.columns = text('form.errors.spritesTooWide', { columns, tile, max: maxSheetSize })
    }
  }

  for (const [field, chosen] of [
    ['types', draft.types],
    ['renders', draft.renders],
    ['categories', draft.categories],
    ['statuses', draft.statuses],
  ] as const) {
    if (chosen.length === 0) problems[field] = text('form.errors.includeMissing')
  }

  const languages = languagesOf(draft.languages)
  const wrong = languages.find((code) => !LanguageCodeSchema.safeParse(code).success)
  const twice = languages.find((code, index) => languages.indexOf(code) !== index)
  if (wrong !== undefined) problems.languages = text('form.errors.languageFormat', { code: wrong })
  else if (twice !== undefined) problems.languages = text('form.errors.languageTwice', { code: twice })

  if (Object.keys(problems).length > 0 || sizes === null) return { ok: false, problems }

  const parsed = ExportProfileSchema.safeParse({
    name,
    label: label === '' ? null : label,
    ...(sizes.length === 1 ? { size: sizes[0] } : { size: 'source', sizes }),
    layout: draft.layout,
    include: {
      types: allOrList(draft.types, ASSET_TYPES),
      renders: allOrList(draft.renders, RENDER_TYPES),
      categories: allOrList(draft.categories, ASSET_CATEGORIES),
      statuses: ASSET_STATUSES.filter((status) => draft.statuses.includes(status)),
      variants: draft.variants,
    },
    formats,
    zip: draft.zip,
    sprites:
      wantsSprites && tile !== null && columns !== null && maxSheetSize !== null
        ? { tile, columns, maxSheetSize, groupBy: draft.groupBy }
        : null,
    languages: languages.length === 0 ? null : languages,
  })
  if (!parsed.success) {
    const message = parsed.error.issues.map((issue) => issue.message).join('; ')
    return { ok: false, problems: { profile: text('form.errors.schema', { message }) } }
  }
  return { ok: true, profile: parsed.data }
}

/** Toggles one value of a list of choices, in the order of `all`. */
export function toggled<T>(chosen: readonly T[], value: T, on: boolean, all: readonly T[]): T[] {
  return all.filter((item) => (item === value ? on : chosen.includes(item)))
}
