// Image sizes (wave U3, D-153): the one list of sizes the window offers, for a new collection, for
// Settings and for exports, and the rules of a list of several sizes. The game renders each element
// once, at the largest size of the list (the master image of LIBRARY/); every smaller size is derived
// from it by the area averaging of D-92, never enlarged (C-3 of docs/MAJOR_UPDATE_PLAN.md).
import { z } from 'zod'
import { MAX_CANVAS_SIZE, MIN_CANVAS_SIZE } from './agentProtocol.ts'

/** The sizes offered everywhere in the window, in pixels, ascending. Other sizes stay valid (16 to 2048). */
export const SIZE_PRESETS = [16, 32, 48, 64, 128, 256, 512, 1024, 2048] as const
export type SizePreset = (typeof SIZE_PRESETS)[number]

/** Largest number of sizes in one list (a collection's or an export's). */
export const MAX_SIZES = SIZE_PRESETS.length

/** One side in pixels, within the bounds of a render canvas. */
export const ImageSideSchema = z.int().min(MIN_CANVAS_SIZE).max(MAX_CANVAS_SIZE)

/** The folder of one size in an export of several sizes: `16px`, `128px`. */
export function sizeFolder(size: number): string {
  return `${String(size)}px`
}

/** A folder name made by sizeFolder. */
export const SIZE_FOLDER_PATTERN = /^[1-9][0-9]{0,3}px$/

/** True when every value is larger than the one before it (ascending, no duplicate). */
export function isAscending(values: readonly number[]): boolean {
  return values.every((value, i) => i === 0 || value > (values[i - 1] ?? Number.NEGATIVE_INFINITY))
}

/** The sizes sorted ascending, duplicates removed. */
export function sortedSizes(values: readonly number[]): number[] {
  return [...new Set(values)].sort((a, b) => a - b)
}

/**
 * Several sizes, ascending, without duplicates: what a collection profile (`sizes`) and export.json
 * (`sizes`) hold. Two at least: one size is written as a single size, never as a list.
 */
export const SizeListSchema = z
  .array(ImageSideSchema)
  .min(2)
  .max(MAX_SIZES)
  .refine(isAscending, { message: 'sizes are listed ascending, each once' })
