// Synthetic images of the simulated engine (wave 08): the ImageUrls of the development pages and of
// the development pages (MAS_DEV_PAGE). Each address is a deterministic `data:image/svg+xml` drawing of abstract
// shapes, never a texture or a render of the game: the shape follows the element (its variants
// look alike), the colours follow the SHA-256 of the image (a modified element shows two different
// images, current and pending). An image the simulated disk does not hold gets an address that
// fails to load, as a missing file would.
import { type ImageUrls } from '../ipc/imageUrls.ts'
import { fnv } from './simulatedCatalog.ts'

/** What a simulated image looks like: `shape` picks the drawing, `colour` its colours. */
export interface SimImageSeed {
  readonly shape: string
  readonly colour: string
  /** A difference image (UPDATED/<version>/DIFF/): drawn as a mask of changed areas. */
  readonly diff?: boolean
}

/** Finds the image an address names in the simulated world; null when the disk does not hold it. */
export interface SimImageResolver {
  collectionImage(collectionId: string, area: string, path: string): SimImageSeed | null
  thumbnail(collectionId: string, sha256: string): SimImageSeed | null
  sessionImage(sessionId: string, file: string): SimImageSeed | null
}

/** Not a PNG: the image element fails to load it, like a file missing from the disk. */
export const MISSING_IMAGE_URL = 'data:image/png;base64,bWlzc2luZw=='

const CACHE_SIZE = 2_000

function hueOf(colour: string, offset: number): number {
  const hex = /^[0-9a-f]{4}/i.test(colour) ? Number.parseInt(colour.slice(0, 4), 16) : fnv(colour)
  return (hex + offset) % 360
}

function shapeOf(kind: number, fill: string, accent: string): string {
  switch (kind) {
    case 0:
      return `<circle cx="32" cy="32" r="24" fill="${fill}"/><circle cx="32" cy="32" r="10" fill="${accent}"/>`
    case 1:
      return `<rect x="9" y="9" width="46" height="46" rx="9" fill="${fill}"/><rect x="21" y="21" width="22" height="22" rx="4" fill="${accent}"/>`
    case 2:
      return `<path d="M32 5 59 32 32 59 5 32Z" fill="${fill}"/><path d="M32 19 45 32 32 45 19 32Z" fill="${accent}"/>`
    case 3:
      return `<path d="M32 6 58 56H6Z" fill="${fill}"/><circle cx="32" cy="40" r="8" fill="${accent}"/>`
    case 4:
      return `<circle cx="32" cy="32" r="25" fill="none" stroke="${fill}" stroke-width="8"/><circle cx="32" cy="32" r="11" fill="none" stroke="${accent}" stroke-width="6"/>`
    default:
      return (
        `<rect x="8" y="8" width="22" height="22" rx="4" fill="${fill}"/><rect x="34" y="8" width="22" height="22" rx="4" fill="${accent}"/>` +
        `<rect x="8" y="34" width="22" height="22" rx="4" fill="${accent}"/><rect x="34" y="34" width="22" height="22" rx="4" fill="${fill}"/>`
      )
  }
}

/** The SVG text of a seed: 64 × 64, transparent background, like a render of the studio. */
export function simulatedSvg(seed: SimImageSeed): string {
  const fill = `hsl(${hueOf(seed.colour, 0)} 62% 52%)`
  const accent = `hsl(${hueOf(seed.colour, 137)} 70% 66%)`
  const body =
    seed.diff === true
      ? `<rect x="4" y="4" width="56" height="56" fill="hsl(0 0% 50% / 0.25)"/><path d="M14 14h${8 + (fnv(seed.colour) % 24)}v12H14Z" fill="hsl(330 90% 55%)"/>` +
        `<circle cx="${30 + (fnv(seed.shape) % 20)}" cy="42" r="7" fill="hsl(330 90% 55%)"/>`
      : shapeOf(fnv(seed.shape) % 6, fill, accent)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">${body}</svg>`
}

/** The ImageUrls of the simulated world: synthetic drawings, and failing addresses for missing images. */
export function createSimulatedImages(resolver: SimImageResolver): ImageUrls {
  const cache = new Map<string, string>()
  const urlOf = (seed: SimImageSeed | null): string => {
    if (seed === null) return MISSING_IMAGE_URL
    const key = `${seed.diff === true ? 'd' : 'i'}|${seed.shape}|${seed.colour}`
    const cached = cache.get(key)
    if (cached !== undefined) return cached
    const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(simulatedSvg(seed))}`
    if (cache.size >= CACHE_SIZE) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
    cache.set(key, url)
    return url
  }
  return {
    collectionImage: (collectionId, area, path) => urlOf(resolver.collectionImage(collectionId, area, path)),
    thumbnail: (collectionId, sha256) => urlOf(resolver.thumbnail(collectionId, sha256)),
    sessionImage: (sessionId, file) => urlOf(resolver.sessionImage(sessionId, file)),
  }
}
