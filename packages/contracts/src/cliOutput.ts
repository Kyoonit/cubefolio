// Machine output of the `mas` commands added by waves 02 and 03 (`--json`). One schema per command,
// each with its own version number, published in packages/contracts/schemas/. Also the one file the
// command line writes itself: the index of a local reference gallery (references.json).
import { z } from 'zod'
import {
  CAMERA_PRESETS,
  ErrorCodeSchema,
  GameIdSchema,
  HelloBodySchema,
  PixelHashSchema,
  ReadyBodySchema,
  RENDER_TYPES,
  SessionFileSchema,
  VariantKeySchema,
} from './agentProtocol.ts'
import { AgentFamilySchema } from './agentsManifest.ts'
import { AssetChangeSummarySchema } from './assetChanges.ts'
import { RenderCacheSummarySchema } from './renderCache.ts'
import { RenderRequestSchema, RenderSettingsSchema } from './renderSettings.ts'
import { FAILURE_SOURCES, QUALITY_CHECKS, SESSION_STATUSES, SessionManifestSchema } from './sessionManifest.ts'
import { VersionSupportSchema } from './versionSupport.ts'

export const CLI_OUTPUT_SCHEMA_VERSION = 1

const nonEmpty = z.string().min(1)
const count = z.int().min(0)
const isoDate = z.iso.datetime({ offset: true })
const present = z.object({ present: count, total: count })

/** Version types of Mojang's version_manifest_v2.json. */
export const MINECRAFT_VERSION_TYPES = ['release', 'snapshot', 'old_beta', 'old_alpha'] as const

/** Where a version stands in the shared store: nothing, some files, everything verified. */
export const INSTALL_STATES = ['absent', 'partial', 'complete'] as const

const CatalogInfoSchema = z.object({
  source: z.enum(['network', 'cache']),
  fetchedAt: isoDate,
  /** Set when the network failed and the saved copy was used: says how old it is. */
  warning: z.string().nullable(),
  latest: z.object({ release: nonEmpty, snapshot: nonEmpty }),
})

const AgentSummarySchema = z.object({
  family: AgentFamilySchema,
  agentVersion: nonEmpty,
  renderRevision: count,
  loader: z.object({ kind: nonEmpty, version: nonEmpty }),
})

export const VersionsListSchema = z
  .object({
    schema: z.literal(CLI_OUTPUT_SCHEMA_VERSION),
    catalog: CatalogInfoSchema,
    versions: z.array(
      z.object({
        id: nonEmpty,
        type: z.enum(MINECRAFT_VERSION_TYPES),
        releaseTime: isoDate,
        /** Family of docs/VERSION_COMPATIBILITY.md that covers it, or null (before 1.8). */
        family: AgentFamilySchema.nullable(),
        /** True when the support status is `supported` or `partial`: an agent can render this version. */
        supported: z.boolean(),
        /** Wave U4: the series the version belongs to, "26.4" for 26.4-pre-1 and 26.4 itself. */
        series: nonEmpty,
        /** Wave U4 (D-158): status and reason; `supported` is true for supported and partial. */
        support: VersionSupportSchema,
        /**
         * Wave U4 (D-159): the version a check of asset changes compares this one with (the engine's
         * rule, so that the window never computes it again), or null when nothing is earlier.
         */
        previous: nonEmpty.nullable(),
        /** Wave U4 (D-159): the last asset comparison of this version, or null when never made. */
        changes: AssetChangeSummarySchema.nullable(),
        /** Mojang Java component, known once the version file is in the store. */
        javaComponent: nonEmpty.nullable(),
        install: z.enum(INSTALL_STATES),
      }),
    ),
  })
  .meta({ title: 'mas versions list', description: 'Output of `mas versions list --json`.' })
export type VersionsList = z.infer<typeof VersionsListSchema>

export const VersionStatusSchema = z
  .object({
    schema: z.literal(CLI_OUTPUT_SCHEMA_VERSION),
    version: nonEmpty,
    type: z.enum(MINECRAFT_VERSION_TYPES).nullable(),
    family: AgentFamilySchema.nullable(),
    agent: AgentSummarySchema.extend({ jar: nonEmpty }).nullable(),
    install: z.object({
      state: z.enum(INSTALL_STATES),
      versionFile: z.boolean(),
      clientJar: z.boolean(),
      loaderProfile: z.boolean(),
      libraries: present.nullable(),
      assets: present.nullable(),
    }),
    java: z.object({
      component: nonEmpty.nullable(),
      installed: z.boolean(),
      version: nonEmpty.nullable(),
    }),
    instance: z.object({ dir: nonEmpty, exists: z.boolean() }).nullable(),
  })
  .meta({ title: 'mas versions status', description: 'Output of `mas versions status <version> --json`.' })
export type VersionStatus = z.infer<typeof VersionStatusSchema>

export const VersionInstallSchema = z
  .object({
    schema: z.literal(CLI_OUTPUT_SCHEMA_VERSION),
    version: nonEmpty,
    agent: AgentSummarySchema,
    profileId: nonEmpty,
    java: z.object({ component: nonEmpty, version: nonEmpty }),
    durationMs: count,
    downloadedFiles: count,
    downloadedBytes: count,
    keptFiles: count,
  })
  .meta({ title: 'mas versions install', description: 'Output of `mas versions install <version> --json`.' })
export type VersionInstall = z.infer<typeof VersionInstallSchema>

export const JavaListSchema = z
  .object({
    schema: z.literal(CLI_OUTPUT_SCHEMA_VERSION),
    runtimes: z.array(z.object({ component: nonEmpty, version: nonEmpty, home: nonEmpty, executable: nonEmpty })),
  })
  .meta({ title: 'mas java list', description: 'Output of `mas java list --json`.' })
export type JavaList = z.infer<typeof JavaListSchema>

export const SessionSmokeSchema = z
  .object({
    schema: z.literal(CLI_OUTPUT_SCHEMA_VERSION),
    version: nonEmpty,
    sessionId: nonEmpty,
    protocol: z.int().min(1),
    /** What the agent announced, without its token. */
    hello: HelloBodySchema.omit({ token: true }),
    ready: ReadyBodySchema,
    durations: z.object({
      /** Install check (and downloads, when something was missing). */
      prepareMs: count,
      launchToHelloMs: count,
      helloToReadyMs: count,
      /** start() called → ready. */
      readyMs: count,
      stopMs: count,
    }),
    stop: z.object({ clean: z.boolean(), byeReason: nonEmpty.nullable(), exitCode: z.int().nullable() }),
    sessionLog: nonEmpty,
  })
  .meta({ title: 'mas session smoke', description: 'Output of `mas session smoke --version <v> --json`.' })
export type SessionSmoke = z.infer<typeof SessionSmokeSchema>

/**
 * Parts of the data folder that `mas cache` measures and may clean. `renders` (wave U7, D-235): the
 * render cache shared across collections, `<data>/render-cache/`; cleaning it never touches a library.
 */
export const CACHE_PARTS = ['store', 'runtimes', 'instances', 'sessions', 'catalog', 'renders'] as const

export const CacheStatusSchema = z
  .object({
    schema: z.literal(CLI_OUTPUT_SCHEMA_VERSION),
    dataDir: nonEmpty,
    parts: z.array(z.object({ part: z.enum(CACHE_PARTS), path: nonEmpty, bytes: count, files: count })),
    totalBytes: count,
    /** The shared render cache (D-235): contexts, entries and images; locked while a preview uses it. */
    renders: RenderCacheSummarySchema.extend({ locked: z.boolean() }),
  })
  .meta({ title: 'mas cache status', description: 'Output of `mas cache status --json`.' })
export type CacheStatus = z.infer<typeof CacheStatusSchema>

export const CacheCleanSchema = z
  .object({
    schema: z.literal(CLI_OUTPUT_SCHEMA_VERSION),
    /** False when the user did not confirm: nothing was removed. */
    confirmed: z.boolean(),
    removed: z.array(z.object({ path: nonEmpty, bytes: count })),
    freedBytes: count,
  })
  .meta({ title: 'mas cache clean', description: 'Output of `mas cache clean --json`.' })
export type CacheClean = z.infer<typeof CacheCleanSchema>

// ---- Render commands (wave 03) ----

/**
 * `<render>:<id>#<variant>[@<camera>]`, the key of one rendered element (assetNaming.ts, targetKey);
 * `@<camera>` only for an entity portrait seen by a camera other than `default` (wave 04).
 */
const TargetKeySchema = z
  .string()
  .regex(/^(inventory|blockstate|entity):[a-z0-9_.-]+:[a-z0-9_./-]+#[a-z0-9_.-]*(@(front|side|back))?$/)

/** Entity variants of one camera that gave the same image at the same scale (wave 04, section 6.2). */
export const IdenticalVariantsSchema = z.object({
  id: GameIdSchema,
  camera: z.enum(CAMERA_PRESETS),
  pixelHash: PixelHashSchema,
  pixelsPerBlock: z.number().positive(),
  /** Keys of the jobs, in session order. */
  keys: z.array(TargetKeySchema).min(2),
})

export const RenderRunSchema = z
  .object({
    schema: z.literal(CLI_OUTPUT_SCHEMA_VERSION),
    version: nonEmpty,
    sessionId: nonEmpty,
    sessionDir: nonEmpty,
    /** Path of session.json. */
    manifest: nonEmpty,
    /** True with --resume: the jobs already rendered and verified were kept. */
    resumed: z.boolean(),
    status: z.enum(SESSION_STATUSES),
    request: RenderRequestSchema,
    /** Settings actually used (see adjustments). */
    settings: RenderSettingsSchema,
    adjustments: SessionManifestSchema.shape.adjustments,
    stats: SessionManifestSchema.shape.stats,
    /** Failed jobs grouped by source and code, most frequent first; `empty_render` (no visual) included. */
    failures: z.array(z.object({ source: z.enum(FAILURE_SOURCES), code: ErrorCodeSchema, count: z.int().min(1) })),
    quarantined: z.array(TargetKeySchema),
    /** Keys of the elements without visual (agent `empty_render`), in session order: not failures. */
    noVisual: z.array(TargetKeySchema),
    /**
     * rendered / (total − noVisual): the elements without visual are left out of the rate (wave 04,
     * E1). null when nothing is left to count.
     */
    successRate: z.number().min(0).max(1).nullable(),
    /** Entity variants that gave the same image (a sign of a variant catalog that does not fit the version). */
    identicalVariants: z.array(IdenticalVariantsSchema),
    /** The shared entity scale of the session (settings entity.scale "shared"), or null. */
    sharedScale: SessionManifestSchema.shape.sharedScale,
    /** Non-empty: two elements would get the same file name; nothing was rendered. */
    collisions: z.array(z.object({ file: nonEmpty, keys: z.array(nonEmpty).min(2) })),
    /** Game launches of the session, crashes included. */
    attempts: count,
    /** Why the run ended without completing (status `failed`), or null. */
    failure: z.object({ code: nonEmpty, message: z.string() }).nullable(),
    durations: z.object({ prepareMs: count, enumerationMs: count.nullable(), renderMs: count, totalMs: count }),
  })
  .meta({ title: 'mas render run', description: 'Output of `mas render run --json`.' })
export type RenderRun = z.infer<typeof RenderRunSchema>

export const RenderCheckSchema = z
  .object({
    schema: z.literal(CLI_OUTPUT_SCHEMA_VERSION),
    version: nonEmpty,
    sessionId: nonEmpty,
    sessionDir: nonEmpty,
    settings: z.object({ size: z.int().min(1), supersample: z.int().min(1) }),
    images: z.object({
      /** Jobs `rendered` in session.json whose file was checked again. */
      checked: count,
      passed: count,
      failed: count,
      /** Jobs that are not `rendered` (failed, quarantined, pending): no image to check. */
      notRendered: count,
    }),
    failures: z.array(
      z.object({
        key: TargetKeySchema,
        file: SessionFileSchema,
        checks: z.array(z.enum(QUALITY_CHECKS)).min(1),
        messages: z.array(z.string()),
      }),
    ),
    /** null: no expectations evaluated, `expectationsNote` says why. */
    expectations: z
      .object({
        file: nonEmpty,
        passed: count,
        failed: count,
        results: z.array(
          z.object({ witness: nonEmpty, target: nonEmpty, passed: z.boolean(), failures: z.array(z.string()) }),
        ),
        /**
         * Labels of the witnesses the session does not render (wave 04): a render outside its kinds,
         * or an entity camera outside its cameras. Not evaluated, not counted as missing.
         */
        notInSession: z.array(nonEmpty),
      })
      .nullable(),
    expectationsNote: z.string().nullable(),
    /** No image failed its checks and every witness met its expectations. */
    ok: z.boolean(),
  })
  .meta({ title: 'mas render check', description: 'Output of `mas render check <session> --json`.' })
export type RenderCheck = z.infer<typeof RenderCheckSchema>

export const ContactSheetSchema = z
  .object({
    schema: z.literal(CLI_OUTPUT_SCHEMA_VERSION),
    version: nonEmpty,
    sessionId: nonEmpty,
    /** The HTML page written. */
    file: nonEmpty,
    filter: nonEmpty.nullable(),
    /** Jobs shown (after the filter). */
    total: count,
    /** Cards with an image: rendered, or rejected by a check (labelled as such). */
    images: count,
    /** Cards without image: failed, quarantined, pending, or file missing. */
    withoutImage: count,
  })
  .meta({ title: 'mas contact-sheet', description: 'Output of `mas contact-sheet <session> --json`.' })
export type ContactSheet = z.infer<typeof ContactSheetSchema>

export const REFERENCE_GALLERY_SCHEMA = 'mas-references/1'
/** Index of a gallery, in <dataDir>/references/<version>/. */
export const REFERENCE_GALLERY_FILE = 'references.json'
/** Where `mas reference bless --replace` moves the references it replaces: <gallery>/superseded/<stamp>/. */
export const REFERENCE_SUPERSEDED_DIR = 'superseded'

export const ReferenceEntrySchema = z.object({
  key: TargetKeySchema,
  render: z.enum(RENDER_TYPES),
  id: GameIdSchema,
  variant: VariantKeySchema.nullable(),
  /** Camera of an entity portrait; `default` for the others, and in the galleries of wave 03. */
  camera: z.enum(CAMERA_PRESETS).default('default'),
  /** Relative to the gallery folder, the same path as in the session folder. */
  file: SessionFileSchema,
  pixelHash: PixelHashSchema,
  width: z.int().min(1),
  height: z.int().min(1),
  /** Session the image was blessed from. */
  session: nonEmpty,
  blessedAt: isoDate,
})
export type ReferenceEntry = z.infer<typeof ReferenceEntrySchema>

export const ReferenceGallerySchema = z
  .object({
    schema: z.literal(REFERENCE_GALLERY_SCHEMA),
    version: nonEmpty,
    /** Settings every reference was rendered with: a session with other settings is not comparable. */
    settings: RenderSettingsSchema,
    entries: z.array(ReferenceEntrySchema),
    history: z.array(
      z.object({
        at: isoDate,
        session: nonEmpty,
        added: count,
        replaced: count,
        unchanged: count,
        /** Folder (relative to the gallery) that keeps the replaced references, or null. */
        superseded: nonEmpty.nullable(),
      }),
    ),
  })
  .meta({ title: 'MAS reference gallery', description: 'references.json of a local reference gallery.' })
export type ReferenceGallery = z.infer<typeof ReferenceGallerySchema>

export const REFERENCE_CONFLICTS = ['changed', 'settings'] as const

export const ReferenceBlessSchema = z
  .object({
    schema: z.literal(CLI_OUTPUT_SCHEMA_VERSION),
    version: nonEmpty,
    sessionId: nonEmpty,
    gallery: nonEmpty,
    filter: nonEmpty.nullable(),
    /** False when refused: nothing was written. */
    blessed: z.boolean(),
    added: count,
    unchanged: count,
    /** References replaced by --replace (their old files kept in `superseded`). */
    replaced: count,
    /** References of the gallery absent from this session (or outside the filter): kept as they are. */
    kept: count,
    superseded: nonEmpty.nullable(),
    /** Why the bless was refused (empty when blessed). */
    conflicts: z.array(z.object({ key: z.string().min(1), reason: z.enum(REFERENCE_CONFLICTS) })),
  })
  .meta({ title: 'mas reference bless', description: 'Output of `mas reference bless <session> --json`.' })
export type ReferenceBless = z.infer<typeof ReferenceBlessSchema>

export const REFERENCE_OUTCOMES = ['within_tolerance', 'different', 'incomparable', 'missing', 'absent'] as const

export const ReferenceCompareSchema = z
  .object({
    schema: z.literal(CLI_OUTPUT_SCHEMA_VERSION),
    version: nonEmpty,
    sessionId: nonEmpty,
    gallery: nonEmpty,
    filter: nonEmpty.nullable(),
    /** A pixel differs when a channel moves by more than threshold; a pair is reproducible up to maxRatio. */
    tolerance: z.object({ threshold: count, maxRatio: z.number().min(0).max(1) }),
    counts: z.object({
      identical: count,
      withinTolerance: count,
      different: count,
      /** Not the same dimensions. */
      incomparable: count,
      /** In the session but not rendered (failed, quarantined, pending), or its file is missing. */
      missing: count,
      /** Referenced, but the session has no such element. */
      absent: count,
      /** Rendered by the session, without reference. */
      unreferenced: count,
    }),
    /** Every reference that is not identical, worst first. */
    differences: z.array(
      z.object({
        key: TargetKeySchema,
        file: SessionFileSchema,
        outcome: z.enum(REFERENCE_OUTCOMES),
        differingPixels: count.nullable(),
        ratio: z.number().min(0).max(1).nullable(),
        maxDelta: count.nullable(),
      }),
    ),
    unreferenced: z.array(TargetKeySchema),
    /** Nothing different, incomparable, missing or absent. */
    ok: z.boolean(),
  })
  .meta({ title: 'mas reference compare', description: 'Output of `mas reference compare <session> --json`.' })
export type ReferenceCompare = z.infer<typeof ReferenceCompareSchema>

/** Budget: inventory icons per second at 512 px, supersample 4. */
export const ICON_RATE_BUDGET = 15
/** Budget (wave 04, E8): entity portraits per second at 512 px, supersample 4. */
export const ENTITY_RATE_BUDGET = 5
/** What `mas bench render` can measure, and the budget of each, per second. */
export const BENCH_RENDERS = ['inventory', 'entity'] as const
export const RATE_BUDGETS: { readonly [R in (typeof BENCH_RENDERS)[number]]: number } = {
  inventory: ICON_RATE_BUDGET,
  entity: ENTITY_RATE_BUDGET,
}

const nullableNumber = z.number().min(0).nullable()

export const BenchRenderSchema = z
  .object({
    schema: z.literal(CLI_OUTPUT_SCHEMA_VERSION),
    version: nonEmpty,
    sessionId: nonEmpty,
    sessionDir: nonEmpty,
    /** Icons (`inventory`) or entity portraits (`entity`, fitted, camera `default`). */
    render: z.enum(BENCH_RENDERS),
    settings: z.object({ size: z.int().min(1), supersample: z.int().min(1) }),
    /** Jobs kept in flight without an answer. */
    inFlight: z.int().min(1),
    sample: z.object({
      requested: count,
      /** Elements the game listed: items (creative ones first, in the game's order) or entities. */
      enumerated: count,
      /** Jobs sent: requested, elements reused in turn when the game lists fewer. */
      jobs: count,
      distinctTargets: count,
    }),
    rendered: count,
    failures: z.array(z.object({ code: ErrorCodeSchema, count: z.int().min(1) })),
    durations: z.object({ prepareMs: count, readyMs: count, enumerationMs: count, renderMs: count, stopMs: count }),
    /** Answers per second: all jobs, and after the warm-up jobs. */
    rate: z.object({ overall: nullableNumber, steady: nullableNumber, warmupJobs: count }),
    /** Render durations the agent reported (`rendered.durationMs`). */
    jobMs: z.object({ mean: z.number().min(0), p50: count, p95: count, max: count }).nullable(),
    /** Agent memory from its heartbeats (heap in use, MB). */
    memory: z
      .object({
        samples: z.int().min(1),
        firstMb: count,
        lastMb: count,
        minMb: count,
        maxMb: count,
        /** Least-squares slope after the warm-up, in MB per 1000 jobs; null with fewer than 3 samples. */
        slopeMbPer1000Jobs: z.number().nullable(),
      })
      .nullable(),
    /** RATE_BUDGETS of the render; met is null at settings other than 512 px, supersample 4. */
    budget: z.object({ perSecond: z.number().positive(), met: z.boolean().nullable() }),
    stop: z.object({ clean: z.boolean(), exitCode: z.int().nullable() }),
  })
  .meta({ title: 'mas bench render', description: 'Output of `mas bench render --version <v> --json`.' })
export type BenchRender = z.infer<typeof BenchRenderSchema>
