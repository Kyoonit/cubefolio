// Machine output of the library commands of wave 06 (`--json`): `mas library`, `mas collection`,
// `mas watch check`, `mas find` and `mas mappings`. Same conventions as cliOutput.ts: one schema per
// command, `schema` is CLI_OUTPUT_SCHEMA_VERSION, published in packages/contracts/schemas/. Paths
// are absolute unless a field says otherwise.
import { z } from 'zod'
import { GameIdSchema, RENDER_TYPES, VariantKeySchema } from './agentProtocol.ts'
import { IsoDateSchema, MinecraftVersionSchema } from './assetFormat.ts'
import { ASSET_CATEGORIES, ASSET_STATUSES, AssetKeySchema } from './assetIndex.ts'
import { CLI_OUTPUT_SCHEMA_VERSION } from './cliOutput.ts'
import { CollectionManifestSchema } from './collection.ts'
import { AssetPathSchema, OperationIdSchema } from './collectionLayout.ts'
import { COLLECTION_KINDS, CollectionIdSchema, CollectionPathSchema } from './library.ts'
import { ElementRefSchema, HistoryEntrySchema, ID_MAPPING_SOURCES, IdMappingSchema } from './libraryMetadata.ts'
import { VerificationFindingSchema } from './libraryReport.ts'

const nonEmpty = z.string().min(1)
const count = z.int().min(0)
const schemaVersion = z.literal(CLI_OUTPUT_SCHEMA_VERSION)
/** The library folder the command worked on. */
const libraryPath = nonEmpty

/**
 * Where a current collection stands against the latest release (watch/versionWatcher.ts):
 * `up-to-date`, `behind`, or `not-tracked` for the kinds that keep their version.
 */
export const WATCH_STATUSES = ['up-to-date', 'behind', 'not-tracked'] as const

/** What `mas find` says of one collection (workflows/find.ts). */
export const FIND_RESULT_STATES = ['found', 'absent', 'not-generated', 'unreadable'] as const

/** What the opening of a collection did with a journal left open by a cut (library/transaction.ts). */
export const RECOVERY_ACTIONS = ['none', 'closed', 'replayed', 'rolled-back'] as const

/** A collection as library.json and its collection.json describe it. */
const CollectionStateSchema = z.object({
  id: CollectionIdSchema,
  /** Relative to the library folder. */
  path: CollectionPathSchema,
  kind: z.enum(COLLECTION_KINDS),
  /** From collection.json; null when it cannot be read (see problem). */
  name: nonEmpty.nullable(),
  frozen: z.boolean().nullable(),
  minecraftVersion: MinecraftVersionSchema.nullable(),
  revision: count.nullable(),
  /** A transaction is still open: it is replayed or undone when the collection is next opened. */
  transactionOpen: z.boolean(),
  /** Versions waiting in the staging area (NEW/, UPDATED/). */
  staged: z.array(MinecraftVersionSchema),
  problem: nonEmpty.nullable(),
})

const RecoverySchema = z.object({
  action: z.enum(RECOVERY_ACTIONS),
  journalId: nonEmpty.nullable(),
  reason: nonEmpty.nullable(),
})

// ---------------------------------------------------------------------------------------------
// mas library

export const LibraryInitSchema = z
  .object({ schema: schemaVersion, library: libraryPath })
  .meta({ title: 'mas library init', description: 'Output of `mas library init --json`.' })
export type LibraryInitOutput = z.infer<typeof LibraryInitSchema>

export const LibraryVerifySchema = z
  .object({
    schema: schemaVersion,
    library: libraryPath,
    /** No finding, no orphan folder, every collection verified and its report written. */
    ok: z.boolean(),
    /** Findings of all the collections verified. */
    findings: count,
    /** In the order of library.json. */
    collections: z.array(
      z.object({
        collectionId: CollectionIdSchema,
        minecraftVersion: MinecraftVersionSchema.nullable(),
        frozen: z.boolean().nullable(),
        /** null when the verification could not run (see error). */
        checkedAssets: count.nullable(),
        checkedFiles: count.nullable(),
        findings: z.array(VerificationFindingSchema),
        /** Why the verification could not run (locked by another process, folder missing). */
        error: nonEmpty.nullable(),
        /** The report written in REPORTS/: its id and its two files. */
        report: z.object({ id: OperationIdSchema, json: nonEmpty, html: nonEmpty }).nullable(),
        reportError: nonEmpty.nullable(),
        /** What to do; nothing of it was done (the verification repairs nothing). */
        actions: z.array(nonEmpty),
      }),
    ),
    /** Folders of collections/ that library.json does not list, relative to the library: never verified nor deleted. */
    orphans: z.array(nonEmpty),
  })
  .meta({ title: 'mas library verify', description: 'Output of `mas library verify --json`.' })
export type LibraryVerifyOutput = z.infer<typeof LibraryVerifySchema>

// ---------------------------------------------------------------------------------------------
// mas collection

export const CollectionListSchema = z
  .object({
    schema: schemaVersion,
    library: libraryPath,
    collections: z.array(CollectionStateSchema),
    /** Folders of collections/ that library.json does not list, relative to the library. */
    orphans: z.array(nonEmpty),
  })
  .meta({ title: 'mas collection list', description: 'Output of `mas collection list --json`.' })
export type CollectionListOutput = z.infer<typeof CollectionListSchema>

export const CollectionShowSchema = z
  .object({
    schema: schemaVersion,
    library: libraryPath,
    /** The collection folder. */
    dir: nonEmpty,
    collection: CollectionManifestSchema,
    transactionOpen: z.boolean(),
    staged: z.array(MinecraftVersionSchema),
    /** Elements of LIBRARY/index.json; null before the first integration (no index). */
    elements: z.object({ active: count, removed: count }).nullable(),
    /** METADATA/history.json: how many operations, and the last ones (oldest first). */
    history: z.object({
      total: count,
      recent: z.array(HistoryEntrySchema),
      /**
       * Wave U7 (D-239): for each line of `recent` that rendered images (summary code `generation`,
       * `preview` or `regeneration`), the `environment` lines written since the previous such line of the
       * whole history (oldest first): what changed in the packs and mods since the previous generation.
       * A rendering line with no change is left out; `at` and `revision` name the rendering line.
       */
      environmentChanges: z.array(
        z.object({ at: IsoDateSchema, revision: count, changes: z.array(HistoryEntrySchema).min(1) }),
      ),
    }),
  })
  .meta({ title: 'mas collection show', description: 'Output of `mas collection show --json`.' })
export type CollectionShowOutput = z.infer<typeof CollectionShowSchema>

/** A problem of the profile that does not refuse it (library/profiles.ts, severity `warning`). */
const ProfileWarningSchema = z.object({ field: nonEmpty, message: nonEmpty })

export const CollectionCreateSchema = z
  .object({
    schema: schemaVersion,
    library: libraryPath,
    dir: nonEmpty,
    collection: CollectionManifestSchema,
    warnings: z.array(ProfileWarningSchema),
  })
  .meta({ title: 'mas collection create', description: 'Output of `mas collection create --json`.' })
export type CollectionCreateOutput = z.infer<typeof CollectionCreateSchema>

export const CollectionRenameSchema = z
  .object({
    schema: schemaVersion,
    library: libraryPath,
    previousName: nonEmpty,
    /** The folder before and after the rename (D-139); the same when the folder kept its name. */
    previousPath: CollectionPathSchema,
    path: CollectionPathSchema,
    collection: CollectionManifestSchema,
  })
  .meta({ title: 'mas collection rename', description: 'Output of `mas collection rename --json`.' })
export type CollectionRenameOutput = z.infer<typeof CollectionRenameSchema>

export const CollectionDuplicateSchema = z
  .object({
    schema: schemaVersion,
    library: libraryPath,
    source: CollectionIdSchema,
    /** The folder of the copy. */
    dir: nonEmpty,
    collection: CollectionManifestSchema,
  })
  .meta({ title: 'mas collection duplicate', description: 'Output of `mas collection duplicate --json`.' })
export type CollectionDuplicateOutput = z.infer<typeof CollectionDuplicateSchema>

/**
 * Where the folder of a deleted collection is (D-243): `present` before the deletion (without --yes),
 * `recycle-bin` once Windows sent it there, `missing` when it was already gone (only the line of
 * library.json is removed then).
 */
export const COLLECTION_DELETE_FOLDER_STATES = ['present', 'recycle-bin', 'missing'] as const

export const CollectionDeleteSchema = z
  .object({
    schema: schemaVersion,
    library: libraryPath,
    /** False: --yes was not given and nothing was changed (what would be deleted is described). */
    deleted: z.boolean(),
    collection: z.object({
      id: CollectionIdSchema,
      /** From collection.json; null when it cannot be read. */
      name: nonEmpty.nullable(),
      kind: z.enum(COLLECTION_KINDS),
      frozen: z.boolean().nullable(),
      minecraftVersion: MinecraftVersionSchema.nullable(),
      revision: count.nullable(),
      /** The folder, relative to the library, and its absolute path. */
      path: CollectionPathSchema,
      dir: nonEmpty,
      /** Active elements of LIBRARY/index.json; null before the first integration or when unreadable. */
      elements: count.nullable(),
    }),
    folder: z.enum(COLLECTION_DELETE_FOLDER_STATES),
  })
  .meta({ title: 'mas collection delete', description: 'Output of `mas collection delete --json`.' })
export type CollectionDeleteOutput = z.infer<typeof CollectionDeleteSchema>

// ---------------------------------------------------------------------------------------------
// mas watch check

export const WatchCheckSchema = z
  .object({
    schema: schemaVersion,
    library: libraryPath,
    latestRelease: MinecraftVersionSchema,
    checkedAt: IsoDateSchema,
    /** `cache`: Mojang could not be reached and the copy saved earlier was read (see warning). */
    source: z.enum(['network', 'cache']),
    manifestFetchedAt: IsoDateSchema,
    warning: nonEmpty.nullable(),
    /** The latest release has a capture agent. */
    latestSupported: z.boolean(),
    collections: z.array(
      z.object({
        id: CollectionIdSchema,
        kind: z.enum(COLLECTION_KINDS),
        minecraftVersion: MinecraftVersionSchema,
        revision: count.nullable(),
        status: z.enum(WATCH_STATUSES),
        supported: z.boolean(),
        staged: z.array(MinecraftVersionSchema),
        /** A preview of the latest release is already waiting. */
        previewPending: z.boolean(),
        /** What to do next, with the command; null when nothing is to be done. */
        action: nonEmpty.nullable(),
      }),
    ),
    behind: z.array(CollectionIdSchema),
    unreadable: z.array(z.object({ id: CollectionIdSchema, kind: z.enum(COLLECTION_KINDS), problem: nonEmpty })),
  })
  .meta({ title: 'mas watch check', description: 'Output of `mas watch check --json`.' })
export type WatchCheckOutput = z.infer<typeof WatchCheckSchema>

// ---------------------------------------------------------------------------------------------
// mas find

export const FindSchema = z
  .object({
    schema: schemaVersion,
    library: libraryPath,
    /** As given. */
    query: z.string(),
    id: GameIdSchema,
    variant: VariantKeySchema.nullable(),
    /** One per collection of library.json, in its order. */
    collections: z.array(
      z.object({
        collectionId: CollectionIdSchema,
        name: nonEmpty.nullable(),
        kind: z.enum(COLLECTION_KINDS),
        minecraftVersion: MinecraftVersionSchema.nullable(),
        revision: count.nullable(),
        state: z.enum(FIND_RESULT_STATES),
        /** `found in 26.3`, `absent from this version (1.8)`, or the problem. */
        message: nonEmpty,
        transactionOpen: z.boolean(),
        elements: z.array(
          z.object({
            key: AssetKeySchema,
            /** Relative to LIBRARY/. */
            path: AssetPathSchema,
            /** The image file. */
            file: nonEmpty,
            render: z.enum(RENDER_TYPES),
            category: z.enum(ASSET_CATEGORIES),
            variant: VariantKeySchema.nullable(),
            name: nonEmpty,
            status: z.enum(ASSET_STATUSES),
            renderedWith: MinecraftVersionSchema,
            verifiedWith: MinecraftVersionSchema,
            addedIn: MinecraftVersionSchema.nullable(),
            updatedIn: MinecraftVersionSchema.nullable(),
            removedIn: MinecraftVersionSchema.nullable(),
          }),
        ),
      }),
    ),
    /** Lines of METADATA/id-mappings.json that name the identifier. */
    mappings: z.array(
      z.object({
        from: ElementRefSchema,
        to: ElementRefSchema,
        source: z.enum(ID_MAPPING_SOURCES),
        note: nonEmpty.nullable(),
        matched: z.enum(['from', 'to']),
        other: ElementRefSchema,
        listedIn: z.array(CollectionIdSchema),
        otherFoundIn: z.array(
          z.object({
            collectionId: CollectionIdSchema,
            minecraftVersion: MinecraftVersionSchema.nullable(),
            keys: z.array(AssetKeySchema),
          }),
        ),
      }),
    ),
    /** `no known mapping` when no line names the identifier; null when one does. */
    mappingsMessage: nonEmpty.nullable(),
    mappingProblems: z.array(z.object({ collectionId: CollectionIdSchema, message: nonEmpty })),
  })
  .meta({ title: 'mas find', description: 'Output of `mas find --json`.' })
export type FindOutput = z.infer<typeof FindSchema>

// ---------------------------------------------------------------------------------------------
// mas mappings

export const MappingsListSchema = z
  .object({
    schema: schemaVersion,
    library: libraryPath,
    collectionId: CollectionIdSchema,
    /** In the order of the file. */
    mappings: z.array(IdMappingSchema),
  })
  .meta({ title: 'mas mappings list', description: 'Output of `mas mappings list --json`.' })
export type MappingsListOutput = z.infer<typeof MappingsListSchema>

export const MappingsChangeSchema = z
  .object({
    schema: schemaVersion,
    library: libraryPath,
    action: z.enum(['add', 'remove']),
    collectionId: CollectionIdSchema,
    /** False when the line was already there, identical: nothing was written. */
    changed: z.boolean(),
    /** The line added or removed. */
    mapping: IdMappingSchema,
    /** The table after the change. */
    mappings: z.array(IdMappingSchema),
    recovery: RecoverySchema,
    /** Id of the transaction (METADATA/journals/<id>.json); null when nothing was written. */
    journal: nonEmpty.nullable(),
  })
  .meta({ title: 'mas mappings add|remove', description: 'Output of `mas mappings add --json` and `remove --json`.' })
export type MappingsChangeOutput = z.infer<typeof MappingsChangeSchema>
