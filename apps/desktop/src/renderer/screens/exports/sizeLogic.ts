// Image sizes in the window (wave U3, D-153, D-154): the one list of presets the wizard, Settings and
// the exports offer, the sizes a collection or an export is wanted at, and how the window says them.
// The game renders the largest size (the master image); every smaller one is derived from it by the
// exports, never enlarged. Pure: tested without a window.
import { MAX_SIZES, SIZE_PRESETS, sizeFolder, sortedSizes, type ExportSize } from '@mas/contracts'
import { formatList } from '../collections/format.ts'

/** The presets, plus the values a file holds outside them (a size set by the command line), ascending. */
export function sizeOptions(current: readonly number[] = []): number[] {
  return sortedSizes([...SIZE_PRESETS, ...current])
}

/** `chosen` with `size` turned on or off: ascending, each size once. */
export function toggleSize(chosen: readonly number[], size: number, on: boolean): number[] {
  return on ? sortedSizes([...chosen, size]) : chosen.filter((item) => item !== size)
}

/** The largest size, the one the game renders; null when none is chosen. */
export function masterSize(sizes: readonly number[]): number | null {
  return sizes.length === 0 ? null : Math.max(...sizes)
}

/**
 * The derived sizes whose ratio to the master is not a whole number (512 → 48 is ÷10.67): allowed,
 * but the reduction mixes neighbouring pixels unevenly, so the window warns.
 */
export function unevenSizes(sizes: readonly number[]): number[] {
  const master = masterSize(sizes)
  if (master === null) return []
  return sortedSizes(sizes).filter((size) => size < master && master % size !== 0)
}

/** master ÷ size, rounded to two decimals (10.67). */
export function sizeRatio(master: number, size: number): number {
  return Math.round((master / size) * 100) / 100
}

/** The sizes of an export as the engine takes them: `source` first, then the pixels ascending, each once. */
export function orderedExportSizes(sizes: readonly ExportSize[]): ExportSize[] {
  const pixels = sortedSizes(sizes.filter((size): size is number => size !== 'source'))
  return sizes.includes('source') ? ['source', ...pixels] : pixels
}

/** `chosen` with one export size turned on or off, in the engine's order. */
export function toggleExportSize(chosen: readonly ExportSize[], size: ExportSize, on: boolean): ExportSize[] {
  return orderedExportSizes(on ? [...chosen, size] : chosen.filter((item) => item !== size))
}

/** How the export panel picks its sizes: the profile's, the collection's own sizes, or a choice. */
export const EXPORT_SIZE_MODES = ['profile', 'collection', 'choose'] as const
export type ExportSizeMode = (typeof EXPORT_SIZE_MODES)[number]

export interface ExportSizeOption {
  readonly value: ExportSize
  /** Larger than the collection's images: an export never enlarges them. */
  readonly disabled: boolean
  /** The collection's own size. */
  readonly source: boolean
}

/**
 * The sizes offered when the user chooses: `source` and the presets while the collection's size is
 * unknown; otherwise the presets and the collection's size, those larger than its images disabled.
 */
export function exportSizeOptions(sourceSize: number | null): ExportSizeOption[] {
  if (sourceSize === null) {
    return [
      { value: 'source', disabled: false, source: true },
      ...SIZE_PRESETS.map((size) => ({ value: size, disabled: false, source: false })),
    ]
  }
  return sizeOptions([sourceSize]).map((size) => ({
    value: size,
    disabled: size > sourceSize,
    source: size === sourceSize,
  }))
}

/** What the user starts from when choosing sizes: the profile's own, kept when offered. */
export function initialExportChoice(
  profileSizes: readonly ExportSize[],
  options: readonly ExportSizeOption[],
): ExportSize[] {
  const source = options.find((option) => option.source)?.value
  const resolved = profileSizes.map((size) => (size === 'source' && source !== undefined ? source : size))
  return orderedExportSizes(
    resolved.filter((size) => options.some((option) => option.value === size && !option.disabled)),
  )
}

/**
 * The sizes the export request sends (ExportRequest.sizes): undefined keeps the profile's; null while
 * the choice cannot be sent (nothing chosen, too many, or a collection without sizes of its own).
 */
export function exportSizesOverride(
  mode: ExportSizeMode,
  chosen: readonly ExportSize[],
  collectionSizes: readonly number[] | null,
): ExportSize[] | undefined | null {
  if (mode === 'profile') return undefined
  if (mode === 'collection') {
    return collectionSizes === null || collectionSizes.length < 2 ? null : sortedSizes(collectionSizes)
  }
  if (chosen.length === 0 || chosen.length > MAX_SIZES) return null
  return orderedExportSizes(chosen)
}

/** Sizes in words: "64 px, 128 px and 512 px", `label` naming each one (and `source`). */
export function sizesText(language: string, sizes: readonly ExportSize[], label: (size: ExportSize) => string): string {
  return formatList(language, orderedExportSizes(sizes).map(label))
}

/** The folders of an export of several sizes: `64px/`, `128px/`. */
export function sizeFolders(sizes: readonly number[]): string[] {
  return sortedSizes(sizes).map((size) => `${sizeFolder(size)}/`)
}
