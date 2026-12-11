// Schemas of the wave 08 screens (docs/PRODUCT_SPEC.md and docs/UI_DESIGN.md):
// Explorer (search over an in-memory index built in the engine, thumbnails, asset detail, the
// same element across collections), Updates (decisions, integration summary), Rendering Studio
// (live state of the game client), Reports (history of operations) and Versions. The window only
// receives what a screen shows: grid items carry the fields of a thumbnail, never a full record.
import { z } from 'zod'
import {
  ENTITY_GROUPS,
  GameIdSchema,
  GPU_BACKENDS,
  HelloBodySchema,
  RENDER_TYPES,
  VariantKeySchema,
} from '../agentProtocol.ts'
import { IsoDateSchema, MinecraftVersionSchema, Sha256Schema } from '../assetFormat.ts'
import { ASSET_CATEGORIES, ASSET_STATUSES, ASSET_TYPES, AssetKeySchema, AssetRecordSchema } from '../assetIndex.ts'
import {
  ARCHIVE_DIR,
  AssetPathSchema,
  LIBRARY_DIR,
  NEW_DIR,
  OperationIdSchema,
  RelativePathSchema,
  UPDATED_DIR,
} from '../collectionLayout.ts'
import { ASSET_SOURCE_KINDS, AssetSourceIdSchema, AssetSourceSchema } from '../assetSources.ts'
import { GameNamespaceSchema } from '../environmentViews.ts'
import { COLLECTION_KINDS, CollectionIdSchema } from '../library.ts'
import { ELEMENT_ORIGINS } from '../mods.ts'
import { FindSchema } from '../libraryCliOutput.ts'
import { LibraryReportSchema, REPORT_KINDS, ReportCountsSchema } from '../libraryReport.ts'
import { PLAN_DECISIONS, PlanCountsSchema } from '../updatePlan.ts'
import { IpcOperationIdSchema } from './operations.ts'

const nonEmpty = z.string().min(1)
const count = z.int().min(0)

/** Language of the names the window shows: English only (D-134); other languages stay as data. */
export const NAME_LANGUAGES = ['en'] as const
export type NameLanguage = (typeof NAME_LANGUAGES)[number]

/** Folders of a collection whose images the window may show or open (mas-asset://collection/…). */
export const IMAGE_AREAS = [LIBRARY_DIR, NEW_DIR, UPDATED_DIR, ARCHIVE_DIR] as const
export type ImageArea = (typeof IMAGE_AREAS)[number]

/** Side of a precomputed thumbnail, in pixels (stored outside LIBRARY/, in the data folder). */
export const THUMBNAIL_SIZE = 128

// ---------------------------------------------------------------------------------------------
// Explorer

/** `game`: the order of index.json (render, creative order, key); `name`: by the name shown. */
export const EXPLORER_SORTS = ['game', 'name', 'id'] as const
export type ExplorerSort = (typeof EXPLORER_SORTS)[number]

/** New or modified by the latest integration (addedIn or updatedIn is the collection's version). */
export const LAST_UPDATE_MARKS = ['new', 'updated'] as const
export type LastUpdateMark = (typeof LAST_UPDATE_MARKS)[number]

export const VARIANT_FILTERS = ['with', 'without'] as const

/**
 * Wave U7 (D-240): where an element's image comes from, for the explorer's Source filter: the kind of
 * its winning source (index 1.1 `source`, D-211), or `code` when the resource graph names no file for it
 * (drawn by code: entity portraits, special renderers). An index 1.0 names no source: an element of it is
 * `game` when its graph names files for it, else `code`.
 */
export const EXPLORER_SOURCE_KINDS = [...ASSET_SOURCE_KINDS, 'code'] as const
export type ExplorerSourceKind = (typeof EXPLORER_SOURCE_KINDS)[number]

/**
 * Filters of the explorer: a value list matches an element having one of the values (OR); the
 * filters combine (AND). An absent filter does not constrain; a list is never empty.
 */
export const ExplorerFiltersSchema = z.object({
  types: z.array(z.enum(ASSET_TYPES)).min(1).max(ASSET_TYPES.length).optional(),
  renders: z.array(z.enum(RENDER_TYPES)).min(1).max(RENDER_TYPES.length).optional(),
  categories: z.array(z.enum(ASSET_CATEGORIES)).min(1).max(ASSET_CATEGORIES.length).optional(),
  /** Creative tabs, as the game names them (`creative.tabs`). */
  tabs: z.array(nonEmpty.max(100)).min(1).max(64).optional(),
  /** Version of addition (`addedIn`). */
  addedIn: z.array(MinecraftVersionSchema).min(1).max(64).optional(),
  /** Date of addition: the end of the integration of `addedIn` (history.json), inclusive bounds. */
  addedFrom: IsoDateSchema.optional(),
  addedTo: IsoDateSchema.optional(),
  lastUpdate: z.array(z.enum(LAST_UPDATE_MARKS)).min(1).max(LAST_UPDATE_MARKS.length).optional(),
  statuses: z.array(z.enum(ASSET_STATUSES)).min(1).max(ASSET_STATUSES.length).optional(),
  /** `with`: elements of a group of two or more variants; `without`: alone in their group. */
  variants: z.enum(VARIANT_FILTERS).optional(),
  entityGroups: z.array(z.enum(ENTITY_GROUPS)).min(1).max(ENTITY_GROUPS.length).optional(),
  /** Wave U7 (D-240): the namespace of the identifier (`minecraft`, a mod's). */
  namespaces: z.array(GameNamespaceSchema).min(1).max(256).optional(),
  /** Wave U7 (D-240): the kind of the winning source (EXPLORER_SOURCE_KINDS). */
  sourceKinds: z.array(z.enum(EXPLORER_SOURCE_KINDS)).min(1).max(EXPLORER_SOURCE_KINDS.length).optional(),
  /** Wave U7 (D-240): the winning source itself (`minecraft`, `pack-…`, `mod-…`): the Pack filter. */
  sources: z.array(AssetSourceIdSchema).min(1).max(256).optional(),
  /**
   * Wave U7 (D-240): a mod, by the SHA-256 of its jar: the elements of the namespaces it owns (D-226)
   * and those its files win.
   */
  mods: z.array(Sha256Schema).min(1).max(256).optional(),
  /** Wave U7 (D-240): the version the image was rendered with (`renderedWith`). */
  renderedWith: z.array(MinecraftVersionSchema).min(1).max(64).optional(),
})
export type ExplorerFilters = z.infer<typeof ExplorerFiltersSchema>

/** One cell of the grid: what a thumbnail and its caption need, nothing more. */
export const ExplorerItemSchema = z.object({
  key: AssetKeySchema,
  id: GameIdSchema,
  type: z.enum(ASSET_TYPES),
  render: z.enum(RENDER_TYPES),
  category: z.enum(ASSET_CATEGORIES),
  variant: VariantKeySchema.nullable(),
  /** In the language asked: English (en_us), the only one (D-134). */
  name: nonEmpty,
  /** English (en_us). */
  nameEn: nonEmpty,
  status: z.enum(ASSET_STATUSES),
  width: z.int().min(1),
  height: z.int().min(1),
  /** Relative to LIBRARY/. */
  path: AssetPathSchema,
  /** SHA-256 of the PNG: the name of its thumbnail (a changed image gets a new thumbnail). */
  sha256: Sha256Schema,
  lastUpdate: z.enum(LAST_UPDATE_MARKS).nullable(),
  entityGroup: z.enum(ENTITY_GROUPS).nullable(),
  /** The key without its `#variant`: shared by the variants of one element. */
  group: nonEmpty,
  /** Elements of the group, this one included (1: no variant). */
  groupSize: z.int().min(1),
})
export type ExplorerItem = z.infer<typeof ExplorerItemSchema>

const FacetSchema = z.array(z.object({ value: nonEmpty, count }))

/** Counts over every element of the collection (filters not applied), for the filter choices. */
export const ExplorerFacetsSchema = z.object({
  total: count,
  types: FacetSchema,
  renders: FacetSchema,
  categories: FacetSchema,
  tabs: FacetSchema,
  addedIn: FacetSchema,
  statuses: FacetSchema,
  entityGroups: FacetSchema,
  lastUpdate: FacetSchema,
  /** Elements in a group of two or more variants, and alone in their group. */
  variants: z.object({ with: count, without: count }),
  /** Dates of addition known (history.json), earliest and latest; null when none is known. */
  addedDates: z.object({ first: IsoDateSchema, last: IsoDateSchema }).nullable(),
  /** Wave U7 (D-240): the filters of the same names, values as the filters take them. */
  namespaces: FacetSchema,
  sourceKinds: FacetSchema,
  sources: FacetSchema,
  /** Value: the SHA-256 of the mod's jar. */
  mods: FacetSchema,
  renderedWith: FacetSchema,
})
export type ExplorerFacets = z.infer<typeof ExplorerFacetsSchema>

export const ExplorerSearchRequestSchema = z.object({
  collectionId: CollectionIdSchema,
  /** Name (English) or identifier; one simple typo per word is tolerated. */
  text: z.string().max(200),
  language: z.enum(NAME_LANGUAGES),
  filters: ExplorerFiltersSchema,
  /** One item per group (its first element in index order), with `groupSize`. */
  group: z.boolean(),
  /** Only the elements of that group (`ExplorerItem.group`), each variant listed. */
  groupOf: nonEmpty.max(300).optional(),
  sort: z.enum(EXPLORER_SORTS),
  offset: count,
  limit: z.int().min(1).max(1000),
})

export const ExplorerSearchSchema = z.object({
  collectionId: CollectionIdSchema,
  /** Revision of the index searched: a new revision means the window reads again. */
  revision: count,
  /** `not-generated`: the collection has no index yet (no item, empty facets). */
  state: z.enum(['ready', 'not-generated']),
  /** Items (or groups) matching, over every page. */
  total: count,
  offset: count,
  items: z.array(ExplorerItemSchema),
  facets: ExplorerFacetsSchema,
  /** Words of the text matched through one corrected typo. */
  corrected: z.array(z.object({ typed: nonEmpty, matched: nonEmpty })),
  /** Time of the search in the engine, for the measures of the explorer. */
  tookMs: z.number().min(0),
  /**
   * Wave U7 (D-240): what the Source and Pack filters name: the index's sources (empty for an index 1.0,
   * the game alone), and the mods the Mod filter offers (the profile's and the index's mod sources).
   */
  sources: z.array(AssetSourceSchema),
  mods: z.array(z.object({ sha256: Sha256Schema, name: nonEmpty })),
})
export type ExplorerSearch = z.infer<typeof ExplorerSearchSchema>

const CollectionBriefSchema = z.object({
  id: CollectionIdSchema,
  name: nonEmpty,
  kind: z.enum(COLLECTION_KINDS),
  minecraftVersion: MinecraftVersionSchema,
  revision: count,
  frozen: z.boolean(),
})

/**
 * Wave U7 (D-237): the provenance of an element's image, from wave U6's records (D-211, D-226):
 * - `namespace`: of its identifier;
 * - `sourceKind` and `source`: the winning source among the files its image depends on (`source` null
 *   for `code`, and for `game` in an index 1.0, which lists no source);
 * - `mod`: the mod that owns the namespace (D-226), null for `minecraft` and an unowned namespace;
 * - `pack`: the resource pack whose file wins, null unless `sourceKind` is `resource-pack`;
 * - `origin` and `originReason`: the class of D-226 and the reason the resource graph or the report
 *   gives, from the last integrated generation; null when that generation left no report to read;
 * - `imageDate`: the end of the integration that brought the current image (`updatedIn`, else
 *   `addedIn`, history.json); null when unknown.
 */
export const ExplorerProvenanceSchema = z.object({
  namespace: GameNamespaceSchema,
  /** null: a source kind of a later format; `source.kind` names it. */
  sourceKind: z.enum(EXPLORER_SOURCE_KINDS).nullable(),
  source: AssetSourceSchema.nullable(),
  mod: z.object({ sha256: Sha256Schema, name: nonEmpty, modId: nonEmpty.nullable() }).nullable(),
  pack: z.object({ sha256: Sha256Schema, name: nonEmpty }).nullable(),
  origin: z.enum(ELEMENT_ORIGINS).nullable(),
  originReason: nonEmpty.nullable(),
  imageDate: IsoDateSchema.nullable(),
})
export type ExplorerProvenance = z.infer<typeof ExplorerProvenanceSchema>

/** The inspector's card of one element. */
export const ExplorerAssetSchema = z.object({
  collection: CollectionBriefSchema,
  record: AssetRecordSchema,
  /** In the language asked: English (en_us), the only one (D-134). */
  name: nonEmpty,
  /** The image file, absolute. */
  file: nonEmpty,
  /** False: the file is missing from the disk (suggest verifying the library). */
  fileExists: z.boolean(),
  /** Source fingerprint (METADATA/fingerprints.json); null when none is recorded. */
  fingerprint: Sha256Schema.nullable(),
  /** End of the integration of `addedIn` (history.json); null when unknown. */
  addedAt: IsoDateSchema.nullable(),
  /** Earlier images kept by integrations, newest first; paths relative to the collection folder. */
  archived: z.array(z.object({ version: MinecraftVersionSchema, path: RelativePathSchema })),
  /** Every element of its group (its variants), this one included, in index order. */
  variants: z.array(ExplorerItemSchema),
  /** Why "regenerate this element" is not offered (frozen, staged, unsupported…); null when it is. */
  regenerateUnavailable: nonEmpty.nullable(),
  /** Wave U7 (D-237): where the image comes from (ExplorerProvenanceSchema). */
  provenance: ExplorerProvenanceSchema,
})
export type ExplorerAsset = z.infer<typeof ExplorerAssetSchema>

const FindCollectionShape = FindSchema.shape.collections.element.shape
const FindElementShape = FindCollectionShape.elements.element.shape

/** The same element in every collection (F-306, F-514, K7), collections ordered by version. */
export const AcrossVersionsSchema = z.object({
  id: GameIdSchema,
  variant: VariantKeySchema.nullable(),
  /** Oldest version first (release dates of the catalog; collections without a version last). */
  collections: z.array(
    z.object({
      ...FindCollectionShape,
      elements: z.array(
        z.object({
          ...FindElementShape,
          /** In the language asked: English (en_us), the only one (D-134). */
          name: nonEmpty,
          sha256: Sha256Schema,
          width: z.int().min(1),
          height: z.int().min(1),
        }),
      ),
    }),
  ),
  mappings: FindSchema.shape.mappings,
  mappingsMessage: nonEmpty.nullable(),
})
export type AcrossVersions = z.infer<typeof AcrossVersionsSchema>

export const ThumbnailEnsureSchema = z.object({
  /** `missing-source`: the image is not on the disk; `stale`: no element has this SHA-256 any more. */
  state: z.enum(['ready', 'missing-source', 'stale']),
  /** The thumbnail file, absolute, inside `<data>/thumbnails/`; null unless ready. */
  path: nonEmpty.nullable(),
})
export type ThumbnailEnsure = z.infer<typeof ThumbnailEnsureSchema>

// ---------------------------------------------------------------------------------------------
// Updates

/** What a decision applies to: keys (one element, a filter of the window), or whole classes. */
export const DecisionSelectionSchema = z
  .object({
    keys: z.array(AssetKeySchema).min(1).max(50_000).optional(),
    allNew: z.literal(true).optional(),
    allUpdated: z.literal(true).optional(),
  })
  .refine((selection) => selection.keys !== undefined || selection.allNew === true || selection.allUpdated === true, {
    message: 'nothing is selected',
  })
export type DecisionSelection = z.infer<typeof DecisionSelectionSchema>

export const UpdateDecisionSchema = z.object({
  collectionId: CollectionIdSchema,
  version: MinecraftVersionSchema,
  /** `pending` takes a decision back (undo). */
  decision: z.enum(PLAN_DECISIONS),
  /** Keys the decision was applied to, sorted. */
  selected: z.array(AssetKeySchema),
  counts: PlanCountsSchema,
})
export type UpdateDecision = z.infer<typeof UpdateDecisionSchema>

// ---------------------------------------------------------------------------------------------
// Rendering Studio

/** The game client as the studio shows it. */
export const CLIENT_STATES = ['stopped', 'preparing', 'starting', 'ready', 'rendering', 'stopping', 'error'] as const
export type ClientState = (typeof CLIENT_STATES)[number]

export const STUDIO_LOG_SOURCES = ['agent', 'game', 'engine'] as const
export const STUDIO_LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const

export const StudioLogLineSchema = z.object({
  at: IsoDateSchema.nullable(),
  level: z.enum(STUDIO_LOG_LEVELS),
  source: z.enum(STUDIO_LOG_SOURCES),
  message: z.string(),
})
export type StudioLogLine = z.infer<typeof StudioLogLineSchema>

/** Operations that run the game. */
export const GAME_OPERATION_KINDS = ['generate', 'preview', 'regenerate'] as const

const ProgressPartSchema = z.object({ done: count, total: count.nullable() })

/**
 * Wave U3 (D-157): where an image comes from: `vanilla`, the game's own resources alone;
 * `resource-packs` (wave U6A, D-211), the game with the collection's resource packs over its jar
 * (which file each image takes from which pack is in index.json 1.1 once integrated). The mods of
 * wave U6B add their value here.
 */
export const IMAGE_SOURCES = ['vanilla', 'resource-packs'] as const
export type ImageSource = (typeof IMAGE_SOURCES)[number]

/**
 * Wave U3 (D-157): the stages of a game operation and what follows it, as the studio shows them.
 * `render`: the game renders (enumeration included); `check`: quality checks, comparison with the
 * collection, staging and report; `integrate`: the staged images go into the collection (an
 * operation of its own, after the user's decision); `export`: the kept outputs of the collection
 * exported again after that integration (D-155).
 */
export const STUDIO_STAGES = ['render', 'check', 'integrate', 'export'] as const
export type StudioStage = (typeof STUDIO_STAGES)[number]

/**
 * `pending`: may still come; `running`; `done`; `failed`; `none`: does not happen for this run
 * (nothing to integrate, no kept output, a run stopped before it). Set only from what the engine
 * reports, never guessed from time.
 */
export const STUDIO_STAGE_STATES = ['pending', 'running', 'done', 'failed', 'none'] as const
export type StudioStageState = (typeof STUDIO_STAGE_STATES)[number]

export const StudioStagesSchema = z.object({
  render: z.enum(STUDIO_STAGE_STATES),
  check: z.enum(STUDIO_STAGE_STATES),
  integrate: z.enum(STUDIO_STAGE_STATES),
  export: z.enum(STUDIO_STAGE_STATES),
})
export type StudioStages = z.infer<typeof StudioStagesSchema>

/** Latest images rendered, at most this many in the snapshot (the feed's bounded number of tiles). */
export const STUDIO_RECENT_MAX = 24

export const StudioSnapshotSchema = z.object({
  state: z.enum(CLIENT_STATES),
  /** The operation running the game, or the last one; null when none ran since the engine started. */
  operation: z
    .object({
      id: IpcOperationIdSchema,
      kind: z.enum(GAME_OPERATION_KINDS),
      collectionId: CollectionIdSchema,
    })
    .nullable(),
  sessionId: nonEmpty.nullable(),
  version: MinecraftVersionSchema.nullable(),
  /** From the agent's `hello` (docs/AGENT_PROTOCOL.md); null before it. */
  agent: z.object({ family: nonEmpty, version: nonEmpty, renderRevision: count }).nullable(),
  gpu: z.object({ backend: z.enum(GPU_BACKENDS), vendor: z.string(), renderer: z.string() }).nullable(),
  capabilities: HelloBodySchema.shape.capabilities.nullable(),
  startedAt: IsoDateSchema.nullable(),
  updatedAt: IsoDateSchema,
  progress: z
    .object({
      /** Jobs of the render; null until the enumeration listed them. */
      total: count.nullable(),
      done: count,
      rendered: count,
      failed: count,
      /** Jobs answered per second over the last seconds; null before enough answers. */
      ratePerSecond: z.number().min(0).nullable(),
      /** From the rate and the jobs left; null when unknown. */
      etaSeconds: count.nullable(),
      byRender: z.array(ProgressPartSchema.extend({ render: z.enum(RENDER_TYPES) })),
      byCategory: z.array(ProgressPartSchema.extend({ category: z.enum(ASSET_CATEGORIES) })),
    })
    .nullable(),
  /**
   * Wave U3 (D-157): the stages of the operation shown and of what followed it; null when no game
   * operation ran since the engine started.
   */
  stages: StudioStagesSchema.nullable(),
  /**
   * Latest images rendered, newest first: `mas-asset://session/<sessionId>/<file>`. Wave U3 (D-157):
   * `seq` numbers the answers of the agent in the run from 1 (a tile is new when its seq is larger
   * than any seen), `render` and `category` (null when not known yet) say what it is, `source` where
   * its resources come from.
   */
  recent: z
    .array(
      z.object({
        key: AssetKeySchema,
        sessionId: nonEmpty,
        file: RelativePathSchema,
        at: IsoDateSchema,
        seq: z.int().min(1),
        render: z.enum(RENDER_TYPES),
        category: z.enum(ASSET_CATEGORIES).nullable(),
        source: z.enum(IMAGE_SOURCES),
      }),
    )
    .max(STUDIO_RECENT_MAX),
  /**
   * Failures grouped by cause (the agent's error code), largest group first. D-248: the failures the
   * collection acknowledged as expected (same key, same code) are grouped apart (`expected`), after the
   * new ones.
   */
  errors: z.array(
    z.object({
      code: nonEmpty,
      expected: z.boolean(),
      count: z.int().min(1),
      items: z.array(z.object({ key: AssetKeySchema, message: nonEmpty })).max(20),
    }),
  ),
  /** Latest lines of the session journal, oldest first. */
  logTail: z.array(StudioLogLineSchema).max(20),
  /** Why the client stopped in error (closed by hand, crash…); null otherwise. */
  lastError: z.object({ code: nonEmpty, message: nonEmpty }).nullable(),
  /** The last game operation was interrupted: running it again resumes it. */
  resumable: z.object({ collectionId: CollectionIdSchema, kind: z.enum(GAME_OPERATION_KINDS) }).nullable(),
})
export type StudioSnapshot = z.infer<typeof StudioSnapshotSchema>

export const StudioLogPageSchema = z.object({
  /** The session read; null when no session ran yet. */
  sessionId: nonEmpty.nullable(),
  total: count,
  offset: count,
  lines: z.array(StudioLogLineSchema),
})
export type StudioLogPage = z.infer<typeof StudioLogPageSchema>

// ---------------------------------------------------------------------------------------------
// Reports

/**
 * `failures`: elements failed to render; `expected` (D-248): every failure was acknowledged as expected when
 * the report was written; `findings`: a verification found anomalies.
 */
export const REPORT_RESULTS = ['ok', 'failures', 'expected', 'findings'] as const
export type ReportResult = (typeof REPORT_RESULTS)[number]

export const ReportEntrySchema = z.object({
  collectionId: CollectionIdSchema,
  collectionName: nonEmpty,
  reportId: OperationIdSchema,
  kind: z.enum(REPORT_KINDS),
  startedAt: IsoDateSchema,
  finishedAt: IsoDateSchema,
  versions: z.object({ from: MinecraftVersionSchema.nullable(), to: MinecraftVersionSchema }),
  result: z.enum(REPORT_RESULTS),
  counts: ReportCountsSchema.nullable(),
  /** D-248: the failures of `counts.failed` the report marks expected (0 for a report of 1.0). */
  expectedFailures: count,
  /** Anomalies of a verification; null for other kinds. */
  findings: count.nullable(),
})
export type ReportEntry = z.infer<typeof ReportEntrySchema>

export const ReportsListRequestSchema = z.object({
  collectionId: CollectionIdSchema.optional(),
  kinds: z.array(z.enum(REPORT_KINDS)).min(1).max(REPORT_KINDS.length).optional(),
  /** Finish time, inclusive bounds. */
  from: IsoDateSchema.optional(),
  to: IsoDateSchema.optional(),
  results: z.array(z.enum(REPORT_RESULTS)).min(1).max(REPORT_RESULTS.length).optional(),
  offset: count,
  limit: z.int().min(1).max(200),
})

export const ReportsListSchema = z.object({
  /** Newest first. */
  entries: z.array(ReportEntrySchema),
  total: count,
  offset: count,
  /** Collections or reports that could not be read, with the reason. */
  unreadable: z.array(
    z.object({ collectionId: CollectionIdSchema, reportId: OperationIdSchema.nullable(), message: nonEmpty }),
  ),
})
export type ReportsList = z.infer<typeof ReportsListSchema>

export const ReportFilesSchema = z.object({
  /** REPORTS/<id>.json and .html, absolute. */
  json: nonEmpty,
  html: nonEmpty,
  htmlExists: z.boolean(),
})

export const ReportDetailSchema = z.object({
  collectionId: CollectionIdSchema,
  report: LibraryReportSchema,
  files: ReportFilesSchema,
})
export type ReportDetail = z.infer<typeof ReportDetailSchema>
