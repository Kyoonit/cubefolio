// Paths of the images of a collection (docs/ASSET_FORMAT.md, A.2):
// `<category>/<name>[__<variant>][@<camera>].png`, relative to LIBRARY/ (and to the staging areas,
// which keep the same tree). Collisions, case-insensitive, are found before anything is written and
// name every key involved: never a silent rename. Pure functions.
import {
  type AssetCategory,
  AssetPathSchema,
  assetFileName,
  assetKey,
  type CameraPreset,
  isWindowsReservedName,
  type RenderType,
} from '@mas/contracts'

/** What decides the path of one element. */
export interface PathTarget {
  readonly render: RenderType
  readonly id: string
  readonly variant: string | null
  /** `default` when absent; another camera for entity portraits only. */
  readonly camera?: CameraPreset
  readonly category: AssetCategory
}

/** An element whose path cannot be built (the message says why). */
export class AssetPathError extends RangeError {
  constructor(message: string) {
    super(message)
    this.name = 'AssetPathError'
  }
}

/**
 * `<category>/<name>[__<variant>][@<camera>].png` (A.2), built by assetFileName (assetNaming.ts):
 * the identifier's path with `/` turned into `.`, a sub-folder for a namespace other than
 * `minecraft`, a final `_` after a Windows device name, the camera only when it is not `default`,
 * all in lower case. Throws an AssetPathError when no safe path exists: a camera other than
 * `default` outside entity portraits, a namespace folder that is a Windows device name (`con:x`),
 * a path longer than the format allows.
 */
export function assetPathFor(target: PathTarget): string {
  const camera = target.camera ?? 'default'
  if (camera !== 'default' && target.render !== 'entity') {
    throw new AssetPathError(`a camera (${camera}) is for entity portraits only: ${target.render}/${target.id}`)
  }
  let file: string
  try {
    file = assetFileName(target.id, target.variant, camera)
  } catch (error) {
    throw new AssetPathError(error instanceof Error ? error.message : String(error))
  }
  const path = `${target.category}/${file}`
  const folders = path.split('/').slice(0, -1)
  const device = folders.find((folder) => isWindowsReservedName(folder))
  if (device !== undefined) {
    throw new AssetPathError(`the namespace folder "${device}" of ${target.id} is a Windows device name`)
  }
  if (!AssetPathSchema.safeParse(path).success) {
    throw new AssetPathError(`no valid image path for ${target.id}: ${JSON.stringify(path)}`)
  }
  return path
}

/** One element to place: its key (B.2) is computed from the target. */
export type PathItem = PathTarget

/** Two elements or more that would share a file, regardless of case. */
export interface PathCollision {
  /** The shared path, in lower case. */
  readonly path: string
  /** Every key that gets it, sorted. */
  readonly keys: readonly string[]
}

export interface PathAssignment {
  /** key → path, for every item that got a path (collisions included), in the order of the items. */
  readonly paths: ReadonlyMap<string, string>
  /** Empty when no two elements share a path; sorted by path. */
  readonly collisions: readonly PathCollision[]
  /** Items without a valid path, with the reason, in the order of the items. */
  readonly invalid: readonly { readonly key: string; readonly message: string }[]
  /** Keys given twice in the items, sorted. */
  readonly duplicateKeys: readonly string[]
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function keyOf(item: PathItem): string {
  return assetKey(item.render, item.id, item.variant, item.camera ?? 'default')
}

/**
 * The paths of a set of elements, checked before anything is written (wave 06, section 6.3). An
 * element already in the collection keeps the path the index gives it (`existing`, key → path):
 * images never move. The others get assetPathFor. Two keys whose paths differ only by case collide,
 * the existing elements included (a removed element keeps its image and its path). Nothing is
 * renamed: the caller refuses the whole set when `collisions`, `invalid` or `duplicateKeys` is
 * non-empty (assertPathsAssigned).
 */
export function assignPaths(
  items: Iterable<PathItem>,
  existing: ReadonlyMap<string, string> = new Map(),
): PathAssignment {
  const paths = new Map<string, string>()
  const invalid: { key: string; message: string }[] = []
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const item of items) {
    let key: string
    try {
      key = keyOf(item)
    } catch (error) {
      const label = `${item.render}/${item.id}${item.variant === null ? '' : `#${item.variant}`}`
      invalid.push({ key: label, message: error instanceof Error ? error.message : String(error) })
      continue
    }
    if (seen.has(key)) {
      duplicates.add(key)
      continue
    }
    seen.add(key)
    const kept = existing.get(key)
    if (kept !== undefined) {
      paths.set(key, kept)
      continue
    }
    try {
      paths.set(key, assetPathFor(item))
    } catch (error) {
      invalid.push({ key, message: error instanceof Error ? error.message : String(error) })
    }
  }

  const byPath = new Map<string, Set<string>>()
  const claim = (key: string, path: string) => {
    const lower = path.toLowerCase()
    const keys = byPath.get(lower)
    if (keys === undefined) byPath.set(lower, new Set([key]))
    else keys.add(key)
  }
  for (const [key, path] of existing) if (!paths.has(key)) claim(key, path)
  for (const [key, path] of paths) claim(key, path)
  const collisions = [...byPath]
    .filter(([, keys]) => keys.size > 1)
    .map(([path, keys]) => ({ path, keys: [...keys].sort(compareText) }))
    .sort((a, b) => compareText(a.path, b.path))

  return { paths, collisions, invalid, duplicateKeys: [...duplicates].sort(compareText) }
}

/** Refusal of a set of paths: collisions, invalid paths or keys given twice, every key named. */
export class PathCollisionError extends Error {
  readonly collisions: readonly PathCollision[]
  readonly invalid: PathAssignment['invalid']
  readonly duplicateKeys: readonly string[]

  constructor(assignment: PathAssignment) {
    const lines = [
      ...assignment.collisions.map((collision) => `${collision.path} is shared by ${collision.keys.join(', ')}`),
      ...assignment.invalid.map((item) => `${item.key}: ${item.message}`),
      ...assignment.duplicateKeys.map((key) => `${key} is given twice`),
    ]
    super(`Image paths refused, nothing was written:\n${lines.join('\n')}`)
    this.name = 'PathCollisionError'
    this.collisions = assignment.collisions
    this.invalid = assignment.invalid
    this.duplicateKeys = assignment.duplicateKeys
  }
}

/** The paths, or a PathCollisionError when any element has no path of its own. */
export function assertPathsAssigned(assignment: PathAssignment): ReadonlyMap<string, string> {
  if (assignment.collisions.length > 0 || assignment.invalid.length > 0 || assignment.duplicateKeys.length > 0) {
    throw new PathCollisionError(assignment)
  }
  return assignment.paths
}
