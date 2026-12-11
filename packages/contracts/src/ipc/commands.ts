// Commands of the window (wave 07, section 6.3). Each one has its request and result schemas and
// its owner: `main` commands touch the window or the system (dialogs, opening a folder), `engine`
// commands run in the engine process over @mas/core. A command that may take long answers with an
// operation id (operations.ts) and reports through `operation.updated` events. A command that
// changes or removes something asks `confirm: true`, which the window sends only after a
// confirmation dialog that says what will and will not be touched (docs/UI_DESIGN.md, section 5).
import { z } from 'zod'
import { ErrorCodeSchema, GameIdSchema, RENDER_TYPES, VariantKeySchema } from '../agentProtocol.ts'
import { IsoDateSchema, MinecraftVersionSchema, Sha256Schema } from '../assetFormat.ts'
import { ASSET_CATEGORIES, AssetKeySchema } from '../assetIndex.ts'
import { AssetSourceIdSchema } from '../assetSources.ts'
import { CACHE_PARTS, CacheStatusSchema, VersionStatusSchema, VersionsListSchema } from '../cliOutput.ts'
import { CollectionProfileSchema, ProfileRenderSchema } from '../collection.ts'
import { PACK_ORIGINS, ResourcePackListSchema } from '../environment.ts'
import { ExpectedFailureSchema } from '../expectedFailures.ts'
import {
  AssetSourcesViewSchema,
  EnvironmentDiagnosticsSchema,
  EnvironmentElementsSchema,
  EnvironmentOverridesSchema,
  EnvironmentViewSchema,
  GameNamespaceSchema,
  PacksListSchema,
} from '../environmentViews.ts'
import { ELEMENT_ORIGINS, MAX_MOD_IMPORT_FILES, ModChecksSchema, ModListSchema, ModsListSchema } from '../mods.ts'
import { OperationIdSchema, RelativePathSchema } from '../collectionLayout.ts'
import { COLLECTION_KINDS, CollectionIdSchema, CollectionPathSchema } from '../library.ts'
import {
  CollectionCreateSchema,
  CollectionDeleteSchema,
  CollectionDuplicateSchema,
  CollectionListSchema,
  CollectionRenameSchema,
  CollectionShowSchema,
  WatchCheckSchema,
} from '../libraryCliOutput.ts'
import { ExportPlanSchema, ExportProfilesListSchema } from '../exportCliOutput.ts'
import { ExportProfileNameSchema, ExportProfileSchema, ExportScopeSchema, ExportSizeSchema } from '../exportProfile.ts'
import {
  DesktopPreferencesSchema,
  GameSettingsSchema,
  KeptOutputSchema,
  LicenseOwnershipSchema,
  SettingsSchema,
  UpdateSettingsSchema,
} from '../settings.ts'
import { MAX_SIZES } from '../sizes.ts'
import { UpdateIntegrateSchema, UpdateShowSchema } from '../updateCliOutput.ts'
import { PLAN_DECISIONS } from '../updatePlan.ts'
import { RenderCacheSummarySchema } from '../renderCache.ts'
import { AgentsPackActionResultSchema, AgentsPackStateSchema } from './agentPacks.ts'
import { IpcOperationIdSchema, OperationSnapshotSchema, OperationStartedSchema } from './operations.ts'
import {
  UPDATE_INSTALL_WHEN,
  UpdateInstallResultSchema,
  UpdateOpenRequestSchema,
  UpdateStateSchema,
} from './updates.ts'
import {
  AcrossVersionsSchema,
  DecisionSelectionSchema,
  ExplorerAssetSchema,
  ExplorerFiltersSchema,
  ExplorerSearchRequestSchema,
  ExplorerSearchSchema,
  IMAGE_AREAS,
  NAME_LANGUAGES,
  ReportDetailSchema,
  ReportFilesSchema,
  ReportsListRequestSchema,
  ReportsListSchema,
  StudioLogPageSchema,
  StudioSnapshotSchema,
  ThumbnailEnsureSchema,
  UpdateDecisionSchema,
} from './workflows.ts'

const nonEmpty = z.string().min(1)
const count = z.int().min(0)
const empty = z.object({})
const confirm = z.literal(true)
/** An absolute folder of this computer, as the engine resolved it. */
const folder = z.string().min(1).max(1024)

export const COMMAND_OWNERS = ['main', 'engine'] as const
export type CommandOwner = (typeof COMMAND_OWNERS)[number]

// ---------------------------------------------------------------------------------------------
// Results shared by several commands

export const AppInfoSchema = z.object({
  /** From apps/desktop/src/shared/product.ts (D-14: the name is provisional). */
  productName: nonEmpty,
  version: nonEmpty,
  versions: z.object({ electron: nonEmpty, chrome: nonEmpty, node: nonEmpty }),
  platform: nonEmpty,
  /** A development build (npm run dev), not a packaged application. */
  dev: z.boolean(),
})
export type AppInfo = z.infer<typeof AppInfoSchema>

export const ENGINE_STATES = ['starting', 'ready', 'restarting', 'crashed', 'stopped'] as const
export type EngineState = (typeof ENGINE_STATES)[number]

export const EngineStatusSchema = z.object({
  state: z.enum(ENGINE_STATES),
  /** Restarts since the window opened. */
  restarts: count,
  since: IsoDateSchema,
  /** Why the engine stopped, when it did. */
  lastError: z.object({ code: nonEmpty, message: nonEmpty, detail: z.string().optional() }).nullable(),
})
export type EngineStatus = z.infer<typeof EngineStatusSchema>

/** Settings and the folders they lead to. */
export const SettingsViewSchema = z.object({
  settings: SettingsSchema,
  paths: z.object({
    configDir: folder,
    dataDir: folder,
    libraryDir: folder,
    logsDir: folder,
    settingsFile: folder,
  }),
  /** Folders fixed by an environment variable (MAS_CONFIG_DIR, MAS_DATA_DIR, MAS_LIBRARY_DIR). */
  overridden: z.object({ configDir: z.boolean(), dataDir: z.boolean(), libraryDir: z.boolean() }),
  defaults: z.object({ libraryDir: folder, gameMemoryMb: z.int().min(1) }),
})
export type SettingsView = z.infer<typeof SettingsViewSchema>

export const LIBRARY_STATES = [
  'ready',
  /** The folder does not exist (removed, disconnected drive): dedicated screen, retry or choose. */
  'missing',
  /** The folder exists without library.json: it can be initialized there. */
  'not-initialized',
  /** library.json cannot be read: see problem. */
  'unreadable',
] as const
export type LibraryState = (typeof LIBRARY_STATES)[number]

export const LibraryStatusSchema = z.object({
  state: z.enum(LIBRARY_STATES),
  path: folder,
  problem: nonEmpty.nullable(),
  /** Collections listed by library.json; null unless ready. */
  collections: count.nullable(),
})
export type LibraryStatus = z.infer<typeof LibraryStatusSchema>

/** What the window says of a collection, derived from its state (precedence in this order). */
export const COLLECTION_STATUSES = [
  /** Cannot be used as listed: see problem. */
  'problem',
  /** A transaction was cut: the engine replays or undoes it at the next opening. */
  'recovering',
  /** Images wait in the staging area: integrate or discard them. */
  'staged',
  /** Never generated (revision 0). */
  'empty',
  /** Read and verify only. */
  'frozen',
  'ready',
] as const
export type CollectionStatus = (typeof COLLECTION_STATUSES)[number]

const CollectionFactsSchema = z.object({
  id: CollectionIdSchema,
  status: z.enum(COLLECTION_STATUSES),
  /** Active elements of LIBRARY/index.json; null before the first integration or when unreadable. */
  elements: count.nullable(),
  createdAt: IsoDateSchema.nullable(),
  /** Finish time of the last integration; null before the first one. */
  lastGeneratedAt: IsoDateSchema.nullable(),
})

export const CollectionListViewSchema = z.object({
  listing: CollectionListSchema,
  /** One per collection of the listing, in the same order. */
  facts: z.array(CollectionFactsSchema),
})
export type CollectionListView = z.infer<typeof CollectionListViewSchema>

/** The keys `counts.behind` lists at most (D-246). */
export const BEHIND_KEYS = 50

/** D-246: the active elements of an index whose image was not verified with `version`. */
export function elementsBehind(
  assets: readonly { readonly key: string; readonly status: string; readonly verifiedWith: string }[],
  version: string,
): { count: number; keys: string[] } {
  const keys = assets
    .filter((asset) => asset.status === 'active' && asset.verifiedWith !== version)
    .map((asset) => asset.key)
    .sort()
  return { count: keys.length, keys: keys.slice(0, BEHIND_KEYS) }
}

export const CollectionDetailSchema = z.object({
  show: CollectionShowSchema,
  facts: CollectionFactsSchema,
  /** Counts of LIBRARY/index.json; null before the first integration. */
  counts: z
    .object({
      total: count,
      byType: z.record(z.string(), count),
      byCategory: z.record(z.string(), count),
      /**
       * D-246: the active elements whose image was last verified with another version than the
       * collection's (left undecided or rejected at an update): how many, and the first keys, sorted.
       */
      behind: z.object({ count, keys: z.array(AssetKeySchema).max(BEHIND_KEYS) }),
    })
    .nullable(),
  /** The waiting preview (same as `mas update show --json`); null when nothing is staged. */
  staged: UpdateShowSchema.nullable(),
  /**
   * D-248: the failures the collection acknowledged as expected (METADATA/expected-failures.json), in the
   * order they were made; empty when none. Every screen splits this collection's failures with them.
   */
  expectedFailures: z.array(ExpectedFailureSchema),
  /** Why an action is not offered: frozen, staged, unsupported version… keyed by action; an action
   * missing from the record is offered (partial record: zod 4 records over an enum need every key). */
  unavailable: z.partialRecord(
    z.enum(['generate', 'rename', 'duplicate', 'verify', 'integrate', 'discard', 'delete']),
    nonEmpty,
  ),
})
export type CollectionDetail = z.infer<typeof CollectionDetailSchema>

/** D-248: the most failures one command marks as expected, or takes back. */
export const MAX_EXPECTED_FAILURES_CHANGE = 50_000

/** D-248: a failure to acknowledge, as the window lists it: the element and the code it failed with. */
export const FailureRefSchema = z.object({ key: AssetKeySchema, code: ErrorCodeSchema })

/** D-248: the acknowledgements of a collection after a change, and how many the change added, replaced or removed. */
export const ExpectedFailuresChangeSchema = z.object({
  collectionId: CollectionIdSchema,
  changed: count,
  failures: z.array(ExpectedFailureSchema),
})
export type ExpectedFailuresChange = z.infer<typeof ExpectedFailuresChangeSchema>

/**
 * The folder a display name gives a collection (D-139), checked before a creation, a duplication
 * or a rename: the rename dialog shows it and offers the suggestion when the folder is taken.
 */
export const CollectionNameCheckSchema = z.object({
  /** The name as it will be stored (trimmed). */
  name: nonEmpty,
  /** `collections/<folder>` the collection would have. */
  path: CollectionPathSchema,
  /** The collection renamed keeps its current folder (already named after this name). */
  unchanged: z.boolean(),
  /** No other collection, nor any other folder of collections/, has this folder (case ignored). */
  free: z.boolean(),
  /** When not free: a display name close to the one asked whose folder is free (`Name (2)`); null otherwise. */
  suggestion: nonEmpty.nullable(),
})
export type CollectionNameCheck = z.infer<typeof CollectionNameCheckSchema>

/**
 * D-243: what `collections.delete` did, as `mas collection delete --yes --json` says it, plus the
 * exports that were kept in step with the collection: they are no longer refreshed (their files stay
 * where they are), and a warning when that list could not be updated.
 */
export const CollectionDeletedSchema = CollectionDeleteSchema.extend({
  keptOutputsStopped: count,
  warnings: z.array(nonEmpty),
})
export type CollectionDeleted = z.infer<typeof CollectionDeletedSchema>

export const CacheDetailSchema = z.object({
  /** The parts of the data folder; the render cache detail is `renders` below, not repeated here. */
  status: CacheStatusSchema.omit({ renders: true }),
  /** Versions of the store (vanilla and loader profiles), each removable on its own. */
  versions: z.array(z.object({ id: nonEmpty, bytes: count })),
  /** Java runtimes (Mojang components). */
  runtimes: z.array(z.object({ component: nonEmpty, bytes: count })),
  /** Game instances; `locked` while a session uses one (cleaning is refused then). */
  instances: z.array(z.object({ id: nonEmpty, bytes: count, locked: z.boolean() })),
  /**
   * Wave U7 (D-235): the render cache shared across collections; `locked` while an operation renders
   * or reads from it (cleaning `renders` is refused then).
   */
  renders: RenderCacheSummarySchema.extend({ locked: z.boolean() }),
})
export type CacheDetail = z.infer<typeof CacheDetailSchema>

export const CacheSelectionSchema = z
  .object({
    versions: z.array(MinecraftVersionSchema).max(500).optional(),
    parts: z.array(z.enum(CACHE_PARTS)).max(CACHE_PARTS.length).optional(),
  })
  .refine((selection) => (selection.versions?.length ?? 0) + (selection.parts?.length ?? 0) > 0, {
    message: 'nothing is selected',
  })
export type CacheSelection = z.infer<typeof CacheSelectionSchema>

/** Folders the window may ask the system to open; the engine resolves them, never the window. */
/**
 * `environment-logs` (wave U6B, D-227): the game's `logs/` folder of the instance a collection's
 * environment launches (latest.log, where Fabric Loader writes), created by its first launch.
 */
export const FOLDER_TARGETS = ['library', 'collection', 'logs', 'data', 'config', 'environment-logs'] as const
export type FolderTarget = (typeof FOLDER_TARGETS)[number]

/** Folder targets that name a collection. */
const COLLECTION_FOLDER_TARGETS: ReadonlySet<FolderTarget> = new Set(['collection', 'environment-logs'])

const FolderRequestSchema = z
  .object({ target: z.enum(FOLDER_TARGETS), collectionId: CollectionIdSchema.optional() })
  .refine((request) => COLLECTION_FOLDER_TARGETS.has(request.target) === (request.collectionId !== undefined), {
    message: 'collectionId is given exactly for the collection and environment-logs targets',
  })

/** Links the window may open in the system browser (apps/desktop/src/shared/product.ts). */
export const EXTERNAL_LINKS = ['minecraft-eula', 'minecraft-usage-guidelines'] as const
export type ExternalLink = (typeof EXTERNAL_LINKS)[number]

/** An image of a collection: its folder (LIBRARY, NEW, UPDATED, ARCHIVE) and its path inside it. */
const ImageRefSchema = z.object({
  collectionId: CollectionIdSchema,
  area: z.enum(IMAGE_AREAS),
  /** Relative to the area folder, with `/`, ending in `.png`. */
  path: RelativePathSchema.refine((value) => value.endsWith('.png'), { message: 'not a PNG image' }),
})

const ReportRefSchema = z.object({ collectionId: CollectionIdSchema, reportId: OperationIdSchema })

/** Elements to render again: keys, categories or render types (at least one). */
const RegenerateRequestSchema = z
  .object({
    id: CollectionIdSchema,
    keys: z.array(AssetKeySchema).min(1).max(50_000).optional(),
    categories: z.array(z.enum(ASSET_CATEGORIES)).min(1).max(ASSET_CATEGORIES.length).optional(),
    renders: z.array(z.enum(RENDER_TYPES)).min(1).max(RENDER_TYPES.length).optional(),
  })
  .refine(
    (request) => request.keys !== undefined || request.categories !== undefined || request.renders !== undefined,
    {
      message: 'nothing is selected',
    },
  )

/**
 * What the window exports (wave 09): a scope of an export (C.2), or every element matching the
 * explorer's current search, which the engine turns into keys before exporting.
 */
export const ExportRequestScopeSchema = z.discriminatedUnion('kind', [
  ...ExportScopeSchema.options,
  z.object({
    kind: z.literal('explorer'),
    text: z.string().max(200),
    language: z.enum(NAME_LANGUAGES),
    filters: ExplorerFiltersSchema,
  }),
])
export type ExportRequestScope = z.infer<typeof ExportRequestScopeSchema>

export const ExportRequestSchema = z.object({
  collectionId: CollectionIdSchema,
  /** A built-in or personal profile, by name. */
  profile: ExportProfileNameSchema,
  scope: ExportRequestScopeSchema,
  /** Absolute folder; for a ZIP export, the .zip file (".zip" is added when missing). */
  destination: folder,
  /** Overrides the profile's `zip` (the `--zip` option). */
  zip: z.boolean().optional(),
  /**
   * Wave U3 (D-154): replaces the profile's size or sizes (withExportSizes, the `--sizes` option):
   * one size, or several, each written to its folder `<N>px/`.
   */
  sizes: z.array(ExportSizeSchema).min(1).max(MAX_SIZES).optional(),
})
export type ExportRequest = z.infer<typeof ExportRequestSchema>

/** Wave U3 (D-155): the kept outputs of the open library, one collection's or all. */
export const KeptOutputsListSchema = z.object({ outputs: z.array(KeptOutputSchema) })
export type KeptOutputsList = z.infer<typeof KeptOutputsListSchema>

export const CLOSE_ANSWERS = [
  /** Keep the window open and the operations running. */
  'keep-running',
  /** Stop the operations cleanly (engine and game sessions), then close. */
  'stop-and-close',
] as const

// ---------------------------------------------------------------------------------------------
// The commands

interface CommandSpec {
  readonly owner: CommandOwner
  readonly request: z.ZodType
  readonly result: z.ZodType
  /** Starts an operation: the result is OperationStarted and the work goes on in the engine. */
  readonly operation?: true
}

const main = <Q extends z.ZodType, R extends z.ZodType>(request: Q, result: R) =>
  ({ owner: 'main', request, result }) as const
const engine = <Q extends z.ZodType, R extends z.ZodType>(request: Q, result: R) =>
  ({ owner: 'engine', request, result }) as const
const operation = <Q extends z.ZodType>(request: Q) =>
  ({ owner: 'engine', request, result: OperationStartedSchema, operation: true }) as const

export const IPC_COMMANDS = {
  // ---- main process
  'app.info': main(empty, AppInfoSchema),
  'engine.status': main(empty, EngineStatusSchema),
  /** Restarts the engine after a crash, on the user's request. */
  'engine.restart': main(empty, EngineStatusSchema),
  'dialog.chooseFolder': main(
    z.object({ purpose: z.enum(['library', 'export']) }),
    z.object({ path: folder.nullable() }),
  ),
  /**
   * Wave U6A: chooses a resource pack to import: a .zip file (`zip`) or a folder (`folder`). Null when
   * the dialog was cancelled.
   */
  'dialog.choosePack': main(z.object({ origin: z.enum(PACK_ORIGINS) }), z.object({ path: folder.nullable() })),
  /** Wave U6B: chooses one or several mod jars to import (.jar); an empty list when cancelled. */
  'dialog.chooseMods': main(empty, z.object({ paths: z.array(folder).max(MAX_MOD_IMPORT_FILES) })),
  'shell.openFolder': main(FolderRequestSchema, z.object({ opened: z.boolean() })),
  'shell.openExternal': main(z.object({ link: z.enum(EXTERNAL_LINKS) }), z.object({ opened: z.boolean() })),
  /** Colours of the title bar buttons follow the theme (Windows title bar overlay). */
  'window.setTheme': main(z.object({ theme: z.enum(['dark', 'light']) }), empty),
  /** The answer to `app.closeRequested`. */
  'app.answerClose': main(z.object({ answer: z.enum(CLOSE_ANSWERS) }), empty),
  /** Wave 08: opens an image with the system (`open`) or shows it in its folder (`reveal`). */
  'shell.openImage': main(
    ImageRefSchema.extend({ action: z.enum(['open', 'reveal']) }),
    z.object({ opened: z.boolean() }),
  ),
  /** Wave 08: opens the standalone HTML page of a report in the system browser. */
  'shell.openReport': main(ReportRefSchema, z.object({ opened: z.boolean() })),
  /**
   * Wave 09: opens a finished export: the folder, or the .zip file shown in its folder. Refused
   * (opened false) unless the path is a folder holding export.json, or a .zip file.
   */
  'shell.openExport': main(z.object({ path: folder }), z.object({ opened: z.boolean() })),
  /** Wave 10: the update state of the application itself (not of a collection), as the main process keeps it. */
  'appUpdate.status': main(empty, UpdateStateSchema),
  /** Wave 10: checks now; the result is always shown, even when there is nothing new. */
  'appUpdate.check': main(empty, UpdateStateSchema),
  /** Wave 10: downloads the available version (its signature is already checked). */
  'appUpdate.download': main(empty, UpdateStateSchema),
  /**
   * Wave 10: installs the downloaded version now (the application restarts) or when it closes.
   * Refused while a long operation or a game client runs: `refused` says what keeps it.
   */
  'appUpdate.install': main(z.object({ when: z.enum(UPDATE_INSTALL_WHEN) }), UpdateInstallResultSchema),
  /**
   * Wave U2: opens the release page, a link of the release notes (by its number) or the installer's
   * log. The main process holds the addresses; `opened` is false when the target is unknown or gone.
   */
  'appUpdate.open': main(UpdateOpenRequestSchema, z.object({ opened: z.boolean() })),
  /** Wave U2: the user read the failed installation notice: it goes (the marker file is removed). */
  'appUpdate.dismissFailure': main(empty, UpdateStateSchema),
  /** D-247: the capture agents in use and the agents pack of this version, checked with the updates (appUpdate.check). */
  'agentsPack.status': main(empty, AgentsPackStateSchema),
  /**
   * D-247: installs the pack offered (its jars downloaded or copied, each checked), then restarts the
   * engine on it when nothing runs. Refused while a long operation or a game client runs.
   */
  'agentsPack.install': main(z.object({ confirm }), AgentsPackActionResultSchema),
  /** D-247: restarts the engine on the installed pack; refused while a long operation or a game client runs. */
  'agentsPack.restartEngine': main(empty, AgentsPackActionResultSchema),

  // ---- engine: settings, licence, folders
  'settings.get': engine(empty, SettingsViewSchema),
  'settings.update': engine(
    z.object({
      desktop: DesktopPreferencesSchema.optional(),
      game: GameSettingsSchema.optional(),
      renderDefaults: ProfileRenderSchema.nullable().optional(),
      /** Wave 10: merged into the update settings, field by field. */
      updates: UpdateSettingsSchema.optional(),
    }),
    SettingsViewSchema,
  ),
  /** The user ticked the attestation of the first-run wizard or of Settings (D-06). */
  'license.attest': engine(z.object({ accept: confirm }), z.object({ licenseOwnership: LicenseOwnershipSchema })),
  'paths.folder': engine(FolderRequestSchema, z.object({ path: folder })),
  /** Wave 08: the file of an image, for shell.openImage; resolved inside the collection folder. */
  'paths.image': engine(ImageRefSchema, z.object({ path: folder, exists: z.boolean() })),
  /** Wave 08: the files of a report, for shell.openReport. */
  'paths.report': engine(ReportRefSchema, ReportFilesSchema),
  /** Wave 08: the folder of a render session, for the studio's latest renders (mas-asset://session/…). */
  'paths.session': engine(
    z.object({ sessionId: z.string().regex(/^[A-Za-z0-9._-]{1,128}$/) }),
    z.object({ path: folder.nullable() }),
  ),

  // ---- engine: library
  'library.status': engine(empty, LibraryStatusSchema),
  /** Creates the library at the current folder (created if missing). */
  'library.init': engine(empty, LibraryStatusSchema),
  /** Chooses another library folder (settings.json); the old folder is left as it is. */
  'library.setFolder': engine(z.object({ path: folder, confirm }), LibraryStatusSchema),
  'library.verify': operation(empty),

  // ---- engine: collections
  'collections.list': engine(empty, CollectionListViewSchema),
  'collections.get': engine(z.object({ id: CollectionIdSchema }), CollectionDetailSchema),
  'collections.create': engine(
    z.object({
      /** Derived from the name when absent (lower case, digits, dashes; a suffix if taken). */
      id: CollectionIdSchema.optional(),
      name: z.string().trim().min(1).max(200),
      kind: z.enum(COLLECTION_KINDS),
      minecraftVersion: MinecraftVersionSchema,
      profile: CollectionProfileSchema,
    }),
    CollectionCreateSchema,
  ),
  /** The folder a name gives: `id` is the collection renamed, absent for a new collection or a copy. */
  'collections.checkName': engine(
    z.object({ id: CollectionIdSchema.optional(), name: z.string().trim().min(1).max(200) }),
    CollectionNameCheckSchema,
  ),
  'collections.rename': engine(
    z.object({ id: CollectionIdSchema, name: z.string().trim().min(1).max(200) }),
    CollectionRenameSchema,
  ),
  'collections.duplicate': engine(
    z.object({
      id: CollectionIdSchema,
      newId: CollectionIdSchema.optional(),
      name: z.string().trim().min(1).max(200),
    }),
    CollectionDuplicateSchema,
  ),
  /**
   * D-243: sends the folder of the collection to the Windows Recycle Bin, then removes it from
   * library.json (a frozen collection too). Sent only from the window's confirmation dialog.
   */
  'collections.delete': engine(z.object({ id: CollectionIdSchema, confirm }), CollectionDeletedSchema),
  /** First generation: prepares the version, previews everything as new and accepts it all. */
  'collections.generate': operation(z.object({ id: CollectionIdSchema })),
  /**
   * Integrates the accepted elements of the waiting preview. With `acceptPending` (the collection
   * page's "Integrate all", D-245) the new and updated elements still pending are accepted first; a
   * rejected element stays rejected. Without it (the Updates screen) only what was decided goes in.
   */
  'collections.integrate': operation(
    z.object({ id: CollectionIdSchema, confirm, acceptPending: z.literal(true).optional() }),
  ),
  'collections.discard': operation(z.object({ id: CollectionIdSchema, confirm })),
  'collections.verify': operation(z.object({ id: CollectionIdSchema })),
  /** Wave 08: renders chosen elements again in the collection's version; staged, then decided and integrated like a preview. */
  'collections.regenerate': operation(RegenerateRequestSchema),
  /**
   * D-248: acknowledges failures as expected, each for its element and its code; an element acknowledged
   * with another code gets this one. Each failure must be one the collection shows (its waiting preview or
   * its last integration). No image is produced or replaced: only how these failures are classified
   * changes. Refused for a frozen collection and while an operation runs on it. Sent only after a
   * confirmation.
   */
  'collections.expectFailures': engine(
    z.object({
      id: CollectionIdSchema,
      failures: z.array(FailureRefSchema).min(1).max(MAX_EXPECTED_FAILURES_CHANGE),
      confirm,
    }),
    ExpectedFailuresChangeSchema,
  ),
  /** D-248: "No longer expected": takes acknowledgements back, by element key; the same refusals. */
  'collections.unexpectFailures': engine(
    z.object({
      id: CollectionIdSchema,
      keys: z.array(AssetKeySchema).min(1).max(MAX_EXPECTED_FAILURES_CHANGE),
      confirm,
    }),
    ExpectedFailuresChangeSchema,
  ),

  // ---- engine: environments (wave U6A)
  /** The resource packs kept under <data>/environments/, newest import first. */
  'packs.list': engine(empty, PacksListSchema),
  /** Checks a pack (ZIP or folder) as untrusted input and keeps it by its SHA-256; the result is PackImport. */
  'packs.import': operation(z.object({ path: folder, origin: z.enum(PACK_ORIGINS) })),
  /** A collection's environment: its version, its packs and their compatibility, the packs kept, its instance. */
  'environment.get': engine(z.object({ collectionId: CollectionIdSchema }), EnvironmentViewSchema),
  /**
   * Sets the packs of a collection, top first (I-6: sent only after a confirmation that says the next
   * generation or update renders every element again). Refused when frozen, staged or busy, for a pack
   * not kept or incompatible, for a partial pack not accepted, and beyond the version's limit.
   */
  'environment.set': engine(
    z.object({
      collectionId: CollectionIdSchema,
      resourcePacks: ResourcePackListSchema,
      /**
       * Wave U6B: the mods, a set (D-219); absent: the collection's mods are kept as they are. Sent only
       * after a confirmation that also gives the warning before the first launch of a mod (D-225): the
       * mods never accepted before are accepted by this command.
       */
      mods: ModListSchema.optional(),
      confirm,
    }),
    EnvironmentViewSchema,
  ),
  /** Elements of the last generation whose files a pack holds (`source` null: every pack), one page. */
  'environment.overrides': engine(
    z.object({
      collectionId: CollectionIdSchema,
      source: AssetSourceIdSchema.nullable(),
      offset: count,
      limit: z.int().min(1).max(500),
    }),
    EnvironmentOverridesSchema,
  ),
  /** The conflict view of one element: base and overriding sources, winner, final image, vanilla image. */
  'environment.asset': engine(
    z.object({ collectionId: CollectionIdSchema, key: AssetKeySchema }),
    AssetSourcesViewSchema,
  ),

  // ---- engine: mods (wave U6B)
  /** The Fabric mods kept under <data>/environments/mods/, newest import first. */
  'mods.list': engine(empty, ModsListSchema),
  /**
   * Checks one or several jars as untrusted input and keeps each Fabric mod by its SHA-256; a jar
   * refused does not stop the others. The result is ModImport (operation kind `mod-import`).
   */
  'mods.import': operation(z.object({ paths: z.array(folder).min(1).max(MAX_MOD_IMPORT_FILES) })),
  /**
   * The checks of a list of mods for a collection's version before it is saved (D-222): what the
   * confirmation shows, with the same rules as the launch. Changes nothing.
   */
  'environment.modChecks': engine(z.object({ collectionId: CollectionIdSchema, mods: ModListSchema }), ModChecksSchema),
  /** The elements of the last generation with their class (D-226), filtered by namespace and origin, one page. */
  'environment.elements': engine(
    z.object({
      collectionId: CollectionIdSchema,
      namespace: GameNamespaceSchema.nullable(),
      origin: z.enum(ELEMENT_ORIGINS).nullable(),
      offset: count,
      limit: z.int().min(1).max(500),
    }),
    EnvironmentElementsSchema,
  ),
  /** The plain-text report of "Copy diagnostics" (D-227), and the instance's logs folder. */
  'environment.diagnostics': engine(z.object({ collectionId: CollectionIdSchema }), EnvironmentDiagnosticsSchema),

  // ---- engine: explorer (wave 08)
  /** Search, filters and one page of the grid, over the index the engine keeps in memory. */
  'explorer.search': engine(ExplorerSearchRequestSchema, ExplorerSearchSchema),
  'explorer.asset': engine(
    z.object({ collectionId: CollectionIdSchema, key: AssetKeySchema, language: z.enum(NAME_LANGUAGES) }),
    ExplorerAssetSchema,
  ),
  /** The same identifier in every collection, or its absence, and the known mappings. */
  'explorer.across': engine(
    z.object({ id: GameIdSchema, variant: VariantKeySchema.nullable(), language: z.enum(NAME_LANGUAGES) }),
    AcrossVersionsSchema,
  ),
  /** The 128 px thumbnail of an image, made if missing (asked by the main process for mas-asset://thumbnail/…). */
  'thumbnails.ensure': engine(
    z.object({ collectionId: CollectionIdSchema, sha256: Sha256Schema }),
    ThumbnailEnsureSchema,
  ),

  // ---- engine: updates (wave 08)
  /** Previews the update of a generated collection: the latest release for a current collection when `version` is absent. */
  'updates.preview': operation(
    z.object({ id: CollectionIdSchema, version: MinecraftVersionSchema.optional(), full: z.boolean().optional() }),
  ),
  /** Accepts, rejects or takes back (`pending`) a decision on staged elements; LIBRARY/ is not touched. */
  'updates.decide': engine(
    z.object({ id: CollectionIdSchema, selection: DecisionSelectionSchema, decision: z.enum(PLAN_DECISIONS) }),
    UpdateDecisionSchema,
  ),
  /** What an integration would add, replace, archive and mark removed; changes nothing (confirmed is false). */
  /**
   * What integrating the waiting preview would do, nothing written. With `acceptPending` (D-246):
   * as if its new and updated elements still pending were accepted, as `collections.integrate` with
   * `acceptPending` does them.
   */
  'updates.integrationSummary': engine(
    z.object({ id: CollectionIdSchema, acceptPending: z.literal(true).optional() }),
    UpdateIntegrateSchema,
  ),

  // ---- engine: rendering studio (wave 08)
  'studio.status': engine(empty, StudioSnapshotSchema),
  /** One page of a session journal; the latest session when sessionId is null. */
  'studio.log': engine(
    z.object({
      sessionId: z
        .string()
        .regex(/^[A-Za-z0-9._-]{1,128}$/)
        .nullable(),
      offset: count,
      limit: z.int().min(1).max(500),
    }),
    StudioLogPageSchema,
  ),

  // ---- engine: reports (wave 08)
  'reports.list': engine(ReportsListRequestSchema, ReportsListSchema),
  'reports.get': engine(ReportRefSchema, ReportDetailSchema),

  // ---- engine: exports (wave 09)
  /** Built-in profiles (C.1) then the personal ones of settings.json, as `mas export profiles list --json`. */
  'exports.profiles': engine(empty, ExportProfilesListSchema),
  /**
   * Creates a personal profile (`replaces` null) or changes one (`replaces` is its current name, so a
   * profile can be renamed). A built-in name, or a name already taken by another profile, is refused.
   */
  'exports.saveProfile': engine(
    z.object({ profile: ExportProfileSchema, replaces: ExportProfileNameSchema.nullable() }),
    ExportProfilesListSchema,
  ),
  /** Removes a personal profile from settings.json; a built-in profile cannot be removed. */
  'exports.deleteProfile': engine(z.object({ name: ExportProfileNameSchema, confirm }), ExportProfilesListSchema),
  /** What an export would write (files, estimated size, destination state, problems); writes nothing. */
  'exports.plan': engine(ExportRequestSchema, ExportPlanSchema),
  /**
   * Exports to a standalone folder or ZIP. `replace` is sent only after a confirmation that says the
   * previous export is moved aside, never deleted; anything that is not a previous export is refused.
   */
  'exports.run': operation(
    ExportRequestSchema.extend({
      replace: z.boolean(),
      /**
       * Wave U3 (D-155): keep this export in step with the collection (the scope must be the whole
       * collection). Recorded in settings.json once the export succeeded, never before.
       */
      keepInStep: z.boolean().optional(),
    }),
  ),
  /** Wave U3 (D-155): the kept outputs of the open library; `collectionId` null lists them all. */
  'exports.kept': engine(z.object({ collectionId: CollectionIdSchema.nullable() }), KeptOutputsListSchema),
  /**
   * Wave U3 (D-155): stops keeping an export in step. The exported files are left as they are; only
   * the line of settings.json goes. Answers the kept outputs of that collection.
   */
  'exports.forget': engine(
    z.object({ collectionId: CollectionIdSchema, destination: folder, confirm }),
    KeptOutputsListSchema,
  ),

  // ---- engine: versions, watch, cache
  /** The version catalog with, for each version, its family, its agent and its install state. */
  'versions.list': engine(z.object({ refresh: z.boolean().optional() }), VersionsListSchema),
  /** Wave 08: downloads and checks a version, its loader, its agent and its Java (after the attestation). */
  'versions.install': operation(z.object({ version: MinecraftVersionSchema })),
  /** Wave 08: what of a version is in the data folder (same as `mas versions status --json`). */
  'versions.verify': engine(z.object({ version: MinecraftVersionSchema }), VersionStatusSchema),
  /**
   * Wave U4 (D-159): compares the assets of each named version with the version before it (client jar
   * and asset index, from Mojang, only what is missing; after the attestation). The result is kept
   * and shown by `versions.list`.
   */
  'versions.scan': operation(
    z.object({ versions: z.array(MinecraftVersionSchema).min(1).max(100), series: z.string().min(1).nullable() }),
  ),
  /**
   * Wave U7 (D-236): compares the assets of any two versions or snapshots, file by file, with the
   * dimensions and transparency of each PNG (same files and rules as `versions.scan`, D-159; after the
   * attestation). Keeps nothing. `older` is the version compared against.
   */
  'versions.compare': operation(z.object({ older: MinecraftVersionSchema, newer: MinecraftVersionSchema })),
  'watch.check': engine(empty, WatchCheckSchema),
  'cache.status': engine(empty, CacheDetailSchema),
  'cache.clean': operation(z.object({ selection: CacheSelectionSchema, confirm })),

  // ---- engine: operations
  'operations.list': engine(empty, z.object({ operations: z.array(OperationSnapshotSchema) })),
  'operations.cancel': engine(z.object({ operationId: IpcOperationIdSchema }), z.object({ cancelled: z.boolean() })),
} as const satisfies Record<string, CommandSpec>

export type IpcCommandName = keyof typeof IPC_COMMANDS
export const IPC_COMMAND_NAMES = Object.keys(IPC_COMMANDS) as IpcCommandName[]

/** What the window sends for a command. */
export type IpcPayload<C extends IpcCommandName> = z.input<(typeof IPC_COMMANDS)[C]['request']>
/** What a command gives back once validated. */
export type IpcResult<C extends IpcCommandName> = z.output<(typeof IPC_COMMANDS)[C]['result']>

export function isIpcCommand(name: string): name is IpcCommandName {
  return Object.hasOwn(IPC_COMMANDS, name)
}

export function commandOwner(command: IpcCommandName): CommandOwner {
  return IPC_COMMANDS[command].owner
}

/** Validates a payload against its command; throws a ZodError. */
export function parseIpcPayload<C extends IpcCommandName>(command: C, payload: unknown): IpcPayload<C> {
  return IPC_COMMANDS[command].request.parse(payload) as IpcPayload<C>
}

/** Validates a result against its command; throws a ZodError. */
export function parseIpcResult<C extends IpcCommandName>(command: C, result: unknown): IpcResult<C> {
  return IPC_COMMANDS[command].result.parse(result) as IpcResult<C>
}
