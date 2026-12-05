// The rules of Settings (wave 07, section 6.7), without React: the render settings a new collection
// starts with, the memory of the game sessions, and the selection of what the cache cleaning
// removes. Tested without a window.
import {
  CACHE_PARTS,
  DEFAULT_COLLECTION_PROFILE,
  GAME_MEMORY_MB,
  type CollectionProfile,
  type Settings,
} from '@mas/contracts'
import { type CacheDetail, type CacheSelection } from '@mas/contracts/ipc'
import { sizeOptions } from '../exports/sizeLogic.ts'

export type ProfileRender = CollectionProfile['render']
export type CachePart = (typeof CACHE_PARTS)[number]

// ---- default rendering

export const SUPERSAMPLES = [1, 2, 4] as const

/** The render settings a new collection starts with: settings.json's, the profile of A.5 otherwise. */
export function renderDefaultsOf(settings: Settings): ProfileRender {
  return settings.renderDefaults ?? DEFAULT_COLLECTION_PROFILE.render
}

/** Whether settings.json holds render settings of its own (Reset is then offered). */
export function hasOwnRenderDefaults(settings: Settings): boolean {
  return settings.renderDefaults !== undefined
}

/**
 * The sizes to offer: SIZE_PRESETS, the one list of the window (wave U3), plus the current one if
 * the command line set another (the contract allows 16 to 2048 px).
 */
export function sizeChoices(current: number): number[] {
  return sizeOptions([current])
}

// ---- appearance

/** Whether the window reduces its animations by the user's choice (the system's setting is honoured besides). */
export function reduceMotionOf(settings: Settings): boolean {
  return settings.desktop?.reduceMotion === true
}

/** The render settings with one field changed (cameras and padding kept as they are). */
export function withRender<K extends keyof ProfileRender>(
  render: ProfileRender,
  field: K,
  value: ProfileRender[K],
): ProfileRender {
  return { ...render, [field]: value }
}

// ---- game sessions

export const MEMORY_STEP_MB = 512

/** The memory given to a game session: settings.json's, the engine's default otherwise. */
export function memoryOf(settings: Settings, defaultMb: number): number {
  return settings.game?.memoryMb ?? defaultMb
}

/** A value of the slider, kept within the bounds of the contract and rounded to a whole MiB. */
export function clampMemory(value: number): number {
  if (!Number.isFinite(value)) return GAME_MEMORY_MB.default
  return Math.min(GAME_MEMORY_MB.max, Math.max(GAME_MEMORY_MB.min, Math.round(value)))
}

// ---- cache cleaning

export interface CacheChoice {
  readonly versions: readonly string[]
  readonly parts: readonly CachePart[]
}

export const EMPTY_CHOICE: CacheChoice = { versions: [], parts: [] }

/** The parts in the order of the contract. */
export function orderedParts(parts: readonly CachePart[]): CachePart[] {
  return CACHE_PARTS.filter((part) => parts.includes(part))
}

export function togglePart(choice: CacheChoice, part: CachePart, on: boolean): CacheChoice {
  const parts = on ? orderedParts([...choice.parts, part]) : choice.parts.filter((item) => item !== part)
  return { ...choice, parts }
}

export function toggleVersion(choice: CacheChoice, id: string, on: boolean): CacheChoice {
  const versions = on
    ? choice.versions.includes(id)
      ? choice.versions
      : [...choice.versions, id]
    : choice.versions.filter((item) => item !== id)
  return { ...choice, versions }
}

/** The whole store chosen covers every version in it. */
export function versionsCovered(choice: CacheChoice): boolean {
  return choice.parts.includes('store')
}

/**
 * Drops what the cache no longer holds (after a cleaning or a new reading), and the render cache once
 * it is read locked: it cannot be cleaned meanwhile, and it must not block the cleaning of the rest.
 */
export function keepExisting(choice: CacheChoice, detail: CacheDetail): CacheChoice {
  const ids = new Set(detail.versions.map((version) => version.id))
  const parts = new Set(detail.status.parts.map((part) => part.part))
  return {
    versions: choice.versions.filter((id) => ids.has(id)),
    parts: choice.parts.filter((part) => parts.has(part) && !(part === 'renders' && rendersLocked(detail))),
  }
}

/** What cache.clean receives; null when nothing is chosen. */
export function selectionOf(choice: CacheChoice): CacheSelection | null {
  const parts = orderedParts(choice.parts)
  const versions = versionsCovered(choice) ? [] : [...choice.versions].sort()
  if (parts.length === 0 && versions.length === 0) return null
  return {
    ...(versions.length === 0 ? {} : { versions }),
    ...(parts.length === 0 ? {} : { parts }),
  }
}

/** About how much the selection frees (a version shared by a loader profile may count twice). */
export function selectedBytes(detail: CacheDetail, choice: CacheChoice): number {
  const parts = detail.status.parts
    .filter((part) => choice.parts.includes(part.part))
    .reduce((sum, part) => sum + part.bytes, 0)
  if (versionsCovered(choice)) return parts
  const versions = detail.versions
    .filter((version) => choice.versions.includes(version.id))
    .reduce((sum, version) => sum + version.bytes, 0)
  return parts + versions
}

/**
 * The words of the cleaning confirmation (finding R-4 of wave U7): what is downloaded comes back by a
 * download, the shared render cache by the game rendering again; a choice of both says both.
 */
export function cleanConfirmDescription(
  choice: CacheChoice,
): 'description' | 'descriptionRendered' | 'descriptionBoth' {
  const rendered = choice.parts.includes('renders')
  const downloaded = choice.versions.length > 0 || choice.parts.some((part) => part !== 'renders')
  return rendered ? (downloaded ? 'descriptionBoth' : 'descriptionRendered') : 'description'
}

/** A game session holds an instance: the engine refuses any cleaning until it ends. */
export function cleaningBlocked(detail: CacheDetail): boolean {
  return detail.instances.some((instance) => instance.locked)
}

/**
 * Wave U7 (D-235): an operation renders with the shared render cache (it reads or fills it); its part
 * cannot be chosen meanwhile, and the engine refuses a cleaning that includes it.
 */
export function rendersLocked(detail: CacheDetail): boolean {
  return detail.renders.locked
}

/** The selection includes the render cache while it is locked: the cleaning is not offered. */
export function selectionLocked(detail: CacheDetail, choice: CacheChoice): boolean {
  return choice.parts.includes('renders') && rendersLocked(detail)
}
