// library-journal.json at the root of a library (D-139): the one library-level operation in
// progress, today the move of a collection folder when the collection is renamed. It is written
// before the folder moves, updated after each stage, and closed (committed or rolled back) at the
// end, then moved to the collection's METADATA/journals/<id>.json as a record. When a library is
// opened with this file present, the operation is finished or undone first (docs/ASSET_FORMAT.md,
// A.4 and A.6). Internal to the studio.
import { z } from 'zod'
import { FILE_FORMATS, formatVersionSchema, IsoDateSchema } from './assetFormat.ts'
import { OperationIdSchema } from './collectionLayout.ts'
import { JOURNAL_STATES } from './journal.ts'
import { CollectionIdSchema, CollectionPathSchema } from './library.ts'

/** What the library-level operation does. */
export const LIBRARY_JOURNAL_OPERATIONS = ['rename'] as const
export type LibraryJournalOperation = (typeof LIBRARY_JOURNAL_OPERATIONS)[number]

/**
 * How far a rename went, each stage written once it is true on the disk.
 * prepared: the journal is written, the folder still has its old name.
 * moved: the folder has its new name; library.json may still list the old one.
 * listed: library.json lists the new folder; collection.json may still hold the old name.
 * named: collection.json (and the index header) hold the new name; only the closing is left.
 */
export const LIBRARY_JOURNAL_STAGES = ['prepared', 'moved', 'listed', 'named'] as const
export type LibraryJournalStage = (typeof LIBRARY_JOURNAL_STAGES)[number]

const CollectionNameSchema = z.string().min(1).max(200)

export const LibraryJournalSchema = z
  .object({
    format: z.literal(FILE_FORMATS.libraryJournal.format),
    formatVersion: formatVersionSchema(1),
    /** `<yyyymmdd>-<hhmmss>-folder-rename`, as operationId writes it. */
    id: OperationIdSchema,
    operation: z.enum(LIBRARY_JOURNAL_OPERATIONS),
    collection: CollectionIdSchema,
    previousName: CollectionNameSchema,
    name: CollectionNameSchema,
    /** The folder before (`collections/<folder>`) and after; they differ, if only by case. */
    fromPath: CollectionPathSchema,
    toPath: CollectionPathSchema,
    stage: z.enum(LIBRARY_JOURNAL_STAGES),
    state: z.enum(JOURNAL_STATES),
    createdAt: IsoDateSchema,
    updatedAt: IsoDateSchema,
    /** null while open. */
    closedAt: IsoDateSchema.nullable(),
  })
  .superRefine((journal, ctx) => {
    if ((journal.state === 'open') !== (journal.closedAt === null)) {
      ctx.addIssue({ code: 'custom', message: 'closedAt is null exactly while open', path: ['closedAt'] })
    }
    if (journal.fromPath === journal.toPath) {
      ctx.addIssue({ code: 'custom', message: 'fromPath and toPath are the same folder', path: ['toPath'] })
    }
  })
  .meta({
    title: 'MAS library journal',
    description: 'library-journal.json at the root of a library (mas.library-journal 1.x).',
  })
export type LibraryJournal = z.infer<typeof LibraryJournalSchema>
