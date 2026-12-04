// library.json, the manifest at the root of a library (docs/ASSET_FORMAT.md, A.4).
import { z } from 'zod'
import { FILE_FORMATS, formatVersionSchema } from './assetFormat.ts'
import {
  collectionFolderKey,
  COLLECTIONS_DIR,
  isCollectionFolderName,
  isWindowsReservedName,
} from './collectionLayout.ts'

/** Kinds of collection and their rules: docs/ASSET_FORMAT.md, A.5. */
export const COLLECTION_KINDS = ['current', 'historical', 'snapshot', 'custom'] as const
export type CollectionKind = (typeof COLLECTION_KINDS)[number]

export const MAX_COLLECTION_ID_LENGTH = 64

/**
 * A collection id, also the name of its folder: lower-case letters, digits, `.`, `-` and `_`, 1 to
 * 64 characters, starting with a letter or a digit, not ending with a dot, never a Windows device
 * name (`con`, `nul.x`, `lpt1`…). Examples: `vanilla-current`, `vanilla-1.8`.
 */
export const CollectionIdSchema = z
  .string()
  .min(1)
  .max(MAX_COLLECTION_ID_LENGTH)
  .regex(/^[a-z0-9][a-z0-9._-]*$/, {
    message: 'a collection id holds a-z, 0-9, ".", "-", "_" and starts with a-z or 0-9',
  })
  .refine((id) => !id.endsWith('.'), { message: 'a collection id cannot end with a dot' })
  .refine((id) => !isWindowsReservedName(id), { message: 'a collection id cannot be a Windows device name' })

/**
 * Folder of a collection relative to the library root: `collections/<folder>`, one safe Windows
 * name of 1 to 64 code units (isCollectionFolderName). Format 1.0 wrote `collections/<id>`; since
 * 1.1 the folder is named after the display name (D-139). Both stay valid.
 */
export const CollectionPathSchema = z
  .string()
  .refine(
    (value) =>
      value.startsWith(`${COLLECTIONS_DIR}/`) && isCollectionFolderName(value.slice(COLLECTIONS_DIR.length + 1)),
    { message: `a collection path is ${COLLECTIONS_DIR}/<folder>, a safe Windows name of 1 to 64 characters` },
  )

export const LibraryCollectionSchema = z.object({
  id: CollectionIdSchema,
  /**
   * `collections/<folder>`. The id never changes; the folder follows the display name: chosen from
   * it at creation, moved when the collection is renamed (D-139). A 1.0 library keeps its
   * `collections/<id>` folders until their next rename.
   */
  path: CollectionPathSchema,
  kind: z.enum(COLLECTION_KINDS),
})
export type LibraryCollection = z.infer<typeof LibraryCollectionSchema>

export const LibraryManifestSchema = z
  .object({
    format: z.literal(FILE_FORMATS.library.format),
    formatVersion: formatVersionSchema(1),
    collections: z.array(LibraryCollectionSchema),
  })
  .superRefine((manifest, ctx) => {
    // Two collections never share a file: ids and folders are unique, regardless of case.
    const ids = new Set<string>()
    const paths = new Set<string>()
    manifest.collections.forEach((collection, index) => {
      if (ids.has(collection.id)) {
        ctx.addIssue({
          code: 'custom',
          message: `collection id listed twice: ${collection.id}`,
          path: ['collections', index, 'id'],
        })
      }
      const folder = collectionFolderKey(collection.path)
      if (paths.has(folder)) {
        ctx.addIssue({
          code: 'custom',
          message: `collection folder shared: ${collection.path}`,
          path: ['collections', index, 'path'],
        })
      }
      ids.add(collection.id)
      paths.add(folder)
    })
  })
  .meta({
    title: 'MAS library manifest',
    description: 'library.json at the root of a library (mas.library 1.x; 1.1: folders named after the collections).',
  })
export type LibraryManifest = z.infer<typeof LibraryManifestSchema>
