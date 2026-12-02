// Paths of the images in an export (D-96). `category`: the path of the library as it is
// (`<category>/<file>`); `type`: `blocks/` (icons of blocks), `blockstates/` (block views), `items/`,
// `entities/`, then the library path without its category folder (a namespace sub-folder stays);
// `flat`: the library path with every `/` turned into `.`. Paths that would be shared regardless of
// case are a collision: nothing is renamed.
import type { AssetRecord, ExportLayout } from '@mas/contracts'

/** Folder of an element in the `type` layout. */
export function typeFolder(record: Pick<AssetRecord, 'type' | 'render'>): string {
  if (record.render === 'blockstate') return 'blockstates'
  if (record.render === 'entity') return 'entities'
  return record.type === 'block' ? 'blocks' : 'items'
}

/** The path of an element in an export of that layout, relative to its root with `/`. */
export function exportPath(record: Pick<AssetRecord, 'path' | 'type' | 'render'>, layout: ExportLayout): string {
  if (layout === 'category') return record.path
  if (layout === 'flat') return record.path.split('/').join('.')
  const slash = record.path.indexOf('/')
  const rest = slash < 0 ? record.path : record.path.slice(slash + 1)
  return `${typeFolder(record)}/${rest}`
}

/**
 * The elements whose path is shared with another, regardless of case, in the order given: every key
 * of each shared path (empty when there is no collision).
 */
export function pathCollisions(entries: readonly { readonly key: string; readonly path: string }[]): string[] {
  const byPath = new Map<string, string[]>()
  for (const entry of entries) {
    const folded = entry.path.toLowerCase()
    const keys = byPath.get(folded)
    if (keys === undefined) byPath.set(folded, [entry.key])
    else keys.push(entry.key)
  }
  return [...byPath.values()].filter((keys) => keys.length > 1).flat()
}
