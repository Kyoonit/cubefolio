// METADATA/journal.json: the journal of the transaction in progress on a collection (decision D-12),
// moved to METADATA/journals/<id>.json once committed or rolled back. Every write into a collection
// is listed here before it is made, so that a cut at any moment is replayed or undone at the next
// start (wave 06, section 6.7). Internal to the studio (docs/ASSET_FORMAT.md, A.6).
import { z } from 'zod'
import { FILE_FORMATS, formatVersionSchema, IsoDateSchema, Sha256Schema } from './assetFormat.ts'
import { OperationIdSchema, RelativePathSchema } from './collectionLayout.ts'
import { CollectionIdSchema } from './library.ts'

/** What the transaction does. */
export const JOURNAL_OPERATIONS = [
  'integration',
  'create',
  'rename',
  'duplicate',
  'metadata',
  'report',
  'category-override',
  'discard',
] as const
export type JournalOperation = (typeof JOURNAL_OPERATIONS)[number]

/** open: in progress or cut; committed: every step done; rolled-back: undone. */
export const JOURNAL_STATES = ['open', 'committed', 'rolled-back'] as const
export type JournalState = (typeof JOURNAL_STATES)[number]

/**
 * Steps. mkdir: create the folder `to`. copy: copy `from` to `to` (an image into ARCHIVE/). move:
 * rename `from` to `to` (a staged image into LIBRARY/). write: replace `to` atomically by `from`, a
 * file prepared under TEMP/ (index.json, metadata). Nothing is ever deleted: there is no such step.
 */
export const JOURNAL_STEPS = ['mkdir', 'copy', 'move', 'write'] as const
export type JournalStep = (typeof JOURNAL_STEPS)[number]

export const JournalEntrySchema = z
  .object({
    /** 1, 2, 3… in the order of execution. */
    seq: z.int().min(1),
    op: z.enum(JOURNAL_STEPS),
    /** Relative to the collection folder; null for mkdir. */
    from: RelativePathSchema.nullable(),
    /** Relative to the collection folder. */
    to: RelativePathSchema,
    /** SHA-256 of the file copied, moved or written; null for mkdir. Checked when the step is replayed. */
    sha256: Sha256Schema.nullable(),
    done: z.boolean(),
  })
  .superRefine((entry, ctx) => {
    const isDir = entry.op === 'mkdir'
    if (isDir !== (entry.from === null)) {
      ctx.addIssue({ code: 'custom', message: `${entry.op}: from is ${isDir ? 'null' : 'required'}`, path: ['from'] })
    }
    if (isDir !== (entry.sha256 === null)) {
      ctx.addIssue({
        code: 'custom',
        message: `${entry.op}: sha256 is ${isDir ? 'null' : 'required'}`,
        path: ['sha256'],
      })
    }
    if (entry.from !== null && entry.from === entry.to) {
      ctx.addIssue({ code: 'custom', message: 'from and to are the same path', path: ['to'] })
    }
  })
export type JournalEntry = z.infer<typeof JournalEntrySchema>

export const JournalSchema = z
  .object({
    format: z.literal(FILE_FORMATS.journal.format),
    formatVersion: formatVersionSchema(1),
    id: OperationIdSchema,
    collection: CollectionIdSchema,
    operation: z.enum(JOURNAL_OPERATIONS),
    state: z.enum(JOURNAL_STATES),
    createdAt: IsoDateSchema,
    updatedAt: IsoDateSchema,
    /** null while open. */
    closedAt: IsoDateSchema.nullable(),
    /** Revision of the collection before, and after the commit. */
    fromRevision: z.int().min(0),
    toRevision: z.int().min(0),
    operations: z.array(JournalEntrySchema),
  })
  .superRefine((journal, ctx) => {
    const issue = (message: string, path: (string | number)[]) => ctx.addIssue({ code: 'custom', message, path })
    if ((journal.state === 'open') !== (journal.closedAt === null))
      issue('closedAt is null exactly while open', ['closedAt'])
    if (journal.toRevision !== journal.fromRevision && journal.toRevision !== journal.fromRevision + 1) {
      issue('toRevision is fromRevision or fromRevision + 1', ['toRevision'])
    }
    journal.operations.forEach((entry, index) => {
      if (entry.seq !== index + 1) issue(`seq is ${index + 1}`, ['operations', index, 'seq'])
    })
    if (journal.state !== 'rolled-back') {
      // Steps run in order: the done ones are a prefix of the list.
      const firstUndone = journal.operations.findIndex((entry) => !entry.done)
      if (firstUndone >= 0 && journal.operations.slice(firstUndone).some((entry) => entry.done)) {
        issue('steps are done in order', ['operations'])
      }
      if (journal.state === 'committed' && firstUndone >= 0)
        issue('a committed journal has every step done', ['operations'])
    }
  })
  .meta({ title: 'MAS transaction journal', description: 'METADATA/journal.json of a collection (mas.journal 1.x).' })
export type Journal = z.infer<typeof JournalSchema>
