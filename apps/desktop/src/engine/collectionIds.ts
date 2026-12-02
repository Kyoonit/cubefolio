// The id of a new collection when the window gives only its name (wave 07, section 6.3): lower case
// letters, digits and dashes, accents dropped, then `-2`, `-3`… when the id or its folder is taken.
import { MAX_COLLECTION_ID_LENGTH } from '@mas/contracts'
import type { CollectionListing } from '@mas/core'

/** `Vanilla 26.3 — Été` → `vanilla-26-3-ete`; `collection` when nothing usable is left. */
export function slugOf(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, MAX_COLLECTION_ID_LENGTH)
    .replace(/-+$/, '')
  return slug === '' ? 'collection' : slug
}

/** Ids and folder names already used in the library, lower case (ids and folders are unique, case aside). */
export function takenIds(listing: CollectionListing): Set<string> {
  const taken = new Set<string>()
  for (const collection of listing.collections) {
    taken.add(collection.id.toLowerCase())
    taken.add(lastSegment(collection.path).toLowerCase())
  }
  for (const orphan of listing.orphans) taken.add(lastSegment(orphan).toLowerCase())
  return taken
}

function lastSegment(relative: string): string {
  const parts = relative.split('/')
  return parts[parts.length - 1] ?? relative
}

/** The id derived from `name`, with the first free suffix. */
export function deriveCollectionId(name: string, taken: ReadonlySet<string>): string {
  const base = slugOf(name)
  if (!taken.has(base)) return base
  for (let suffix = 2; ; suffix++) {
    const tail = `-${suffix}`
    const id = `${base.slice(0, MAX_COLLECTION_ID_LENGTH - tail.length).replace(/-+$/, '')}${tail}`
    if (!taken.has(id)) return id
  }
}
