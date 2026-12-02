// Where the window finds the images it shows (wave 08). The real window reads them through the
// mas-asset:// protocol of the main process (src/shared/assetUrls.ts): thumbnails in the grids,
// full images in the inspector and the comparator, renders of the running game session in the
// studio. The development pages give synthetic images instead (src/renderer/testing/), never a
// texture or a render of the game. Each address is null when the protocol would refuse it.
import { collectionImageUrl, sessionImageUrl, thumbnailUrl } from '../../shared/assetUrls.ts'

export interface ImageUrls {
  /** An image of a collection: `area` is LIBRARY, NEW, UPDATED or ARCHIVE, `path` relative to it. */
  collectionImage(collectionId: string, area: string, path: string): string | null
  /** The 128 px thumbnail of an image of a collection, by the SHA-256 of the image. */
  thumbnail(collectionId: string, sha256: string): string | null
  /** A render written by a game session (studio), by its path inside the session folder. */
  sessionImage(sessionId: string, file: string): string | null
}

/** The images of the real window, served by the main process. */
export const MAS_ASSET_IMAGES: ImageUrls = {
  collectionImage: collectionImageUrl,
  thumbnail: thumbnailUrl,
  sessionImage: sessionImageUrl,
}
