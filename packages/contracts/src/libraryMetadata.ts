// Files of METADATA/ (docs/ASSET_FORMAT.md, A.3 and A.6): source fingerprints and resource graph of
// the last generation (decision D-11), category corrections, identifier mappings, history. Internal
// to the studio; written only through a transaction.
import { z } from 'zod'
import { GameIdSchema, VariantKeySchema } from './agentProtocol.ts'
import {
  FILE_FORMATS,
  formatVersionSchema,
  IsoDateSchema,
  MinecraftVersionSchema,
  Sha256Schema,
} from './assetFormat.ts'
import { ASSET_CATEGORIES, AssetKeySchema } from './assetIndex.ts'
import { AssetSourceIdSchema, AssetSourcesSchema } from './assetSources.ts'
import { ReportPathSchema } from './collectionLayout.ts'
import { REPORT_KINDS } from './libraryReport.ts'
import { AgentRevisionSchema } from './updatePlan.ts'

const nonEmpty = z.string().min(1)

/**
 * A path inside the version's jar, as the archive names it: `assets/minecraft/models/item/stone.json`.
 * `/` separators, no leading `/`, no empty, `.` or `..` segment, no backslash.
 */
export const JarPathSchema = z
  .string()
  .max(1024)
  .refine(
    (path) =>
      !path.includes('\\') &&
      path.split('/').every((segment) => segment.length > 0 && segment !== '.' && segment !== '..'),
    { message: 'not a path inside a jar' },
  )

/** codeDriven: the files do not describe the image; `reason` then says why, and is null otherwise. */
function codeDrivenProblem(entry: { codeDriven: boolean; reason: string | null }): string | null {
  return entry.codeDriven === (entry.reason !== null) ? null : 'reason is given exactly for a code-driven element'
}

export const FingerprintEntrySchema = z
  .object({
    /** SHA-256 of what decides the image: dependencies, entry data, settings, agent. */
    fingerprint: Sha256Schema,
    codeDriven: z.boolean(),
    reason: nonEmpty.nullable(),
  })
  .superRefine((entry, ctx) => {
    const problem = codeDrivenProblem(entry)
    if (problem !== null) ctx.addIssue({ code: 'custom', message: problem, path: ['reason'] })
  })
export type FingerprintEntry = z.infer<typeof FingerprintEntrySchema>

/** METADATA/fingerprints.json: the source fingerprint of each element at the last generation. */
export const FingerprintsSchema = z
  .object({
    format: z.literal(FILE_FORMATS.fingerprints.format),
    formatVersion: formatVersionSchema(1),
    minecraftVersion: MinecraftVersionSchema,
    agent: AgentRevisionSchema,
    /** Fingerprint of the render settings that change the image. */
    settingsFingerprint: Sha256Schema,
    entries: z.record(AssetKeySchema, FingerprintEntrySchema),
  })
  .meta({ title: 'MAS source fingerprints', description: 'METADATA/fingerprints.json (mas.fingerprints 1.x).' })
export type Fingerprints = z.infer<typeof FingerprintsSchema>

/**
 * Formats of resources, one analyser each: `textures` before 1.8 (no model files: the game picks
 * its textures in code; the dependencies are sprite files, or whole atlases before 1.5, wave U5B),
 * `legacy` from 1.8 to 1.12.2 (numeric ids), `flattened` from 1.13, `item-definitions` from 1.21.4
 * (assets/<namespace>/items/*.json).
 */
export const RESOURCE_EPOCHS = ['textures', 'legacy', 'flattened', 'item-definitions'] as const
export type ResourceEpoch = (typeof RESOURCE_EPOCHS)[number]

export const ResourceGraphEntrySchema = z
  .object({
    /** Closure of the jar files the image depends on; each one is in `resources`. */
    deps: z
      .array(JarPathSchema)
      .refine((deps) => new Set(deps).size === deps.length, { message: 'a dependency is listed twice' }),
    codeDriven: z.boolean(),
    reason: nonEmpty.nullable(),
  })
  .superRefine((entry, ctx) => {
    const problem = codeDrivenProblem(entry)
    if (problem !== null) ctx.addIssue({ code: 'custom', message: problem, path: ['reason'] })
  })
export type ResourceGraphEntry = z.infer<typeof ResourceGraphEntrySchema>

/** METADATA/resource-graph.json: the dependencies of each element at the last generation. */
export const ResourceGraphSchema = z
  .object({
    format: z.literal(FILE_FORMATS.resourceGraph.format),
    formatVersion: formatVersionSchema(1),
    minecraftVersion: MinecraftVersionSchema,
    epoch: z.enum(RESOURCE_EPOCHS),
    /** SHA-256 of every jar file some element depends on (with packs: of the file that wins). */
    resources: z.record(JarPathSchema, Sha256Schema),
    entries: z.record(AssetKeySchema, ResourceGraphEntrySchema),
    /**
     * 1.1 (D-211), only with resource packs: the sources, highest priority first, the game last (the
     * same list as the index's `sources`).
     */
    sources: AssetSourcesSchema.optional(),
    /**
     * 1.1, with `sources`: for each path of `resources` that a pack holds, every source holding it,
     * highest priority first; the first is the one whose bytes `resources` hashes. A path absent from
     * `providers` comes from the game alone.
     */
    providers: z.record(JarPathSchema, z.array(AssetSourceIdSchema).min(1)).optional(),
  })
  .superRefine((graph, ctx) => {
    if ((graph.sources === undefined) !== (graph.providers === undefined)) {
      ctx.addIssue({ code: 'custom', message: 'sources and providers are given together', path: ['providers'] })
    }
    const ids = new Set((graph.sources ?? []).map((source) => source.id))
    for (const [path, providers] of Object.entries(graph.providers ?? {})) {
      if (!(path in graph.resources)) {
        ctx.addIssue({ code: 'custom', message: `${path} is not in resources`, path: ['providers', path] })
      }
      if (new Set(providers).size !== providers.length || providers.some((id) => !ids.has(id))) {
        ctx.addIssue({
          code: 'custom',
          message: `providers of ${path}: unknown or repeated source`,
          path: ['providers', path],
        })
      }
    }
    for (const [key, entry] of Object.entries(graph.entries)) {
      for (const dep of entry.deps) {
        if (!(dep in graph.resources)) {
          ctx.addIssue({ code: 'custom', message: `${dep} is not in resources`, path: ['entries', key, 'deps'] })
        }
      }
    }
  })
  .meta({ title: 'MAS resource graph', description: 'METADATA/resource-graph.json (mas.resource-graph 1.x).' })
export type ResourceGraph = z.infer<typeof ResourceGraphSchema>

/** The `formatVersion` a resource graph is written with: 1.1 with `sources`, 1.0 otherwise (D-211). */
export function resourceGraphFormatVersion(graph: { readonly sources?: unknown }): '1.0' | '1.1' {
  return graph.sources === undefined ? '1.0' : '1.1'
}

export const CategoryOverrideSchema = z.object({
  category: z.enum(ASSET_CATEGORIES),
  /** Why the category was corrected. */
  note: nonEmpty.nullable(),
  /** When the correction was written. */
  at: IsoDateSchema,
})
export type CategoryOverride = z.infer<typeof CategoryOverrideSchema>

/** METADATA/category-overrides.json (A.3): manual corrections of the sticky categories, by key. */
export const CategoryOverridesSchema = z
  .object({
    format: z.literal(FILE_FORMATS.categoryOverrides.format),
    formatVersion: formatVersionSchema(1),
    overrides: z.record(AssetKeySchema, CategoryOverrideSchema),
  })
  .meta({
    title: 'MAS category overrides',
    description: 'METADATA/category-overrides.json (mas.category-overrides 1.x).',
  })
export type CategoryOverrides = z.infer<typeof CategoryOverridesSchema>

/** Where a mapping comes from: the 1.13 flattening, a rename by Mojang, or a line written by hand. */
export const ID_MAPPING_SOURCES = ['flattening', 'rename', 'manual'] as const
export type IdMappingSource = (typeof ID_MAPPING_SOURCES)[number]

/** An identifier, with a variant when one is meant: `minecraft:wool#meta-14`, `minecraft:red_wool`. */
export const ElementRefSchema = z
  .string()
  .max(200)
  .refine(
    (ref) => {
      const hash = ref.indexOf('#')
      const id = hash < 0 ? ref : ref.slice(0, hash)
      return (
        GameIdSchema.safeParse(id).success &&
        (hash < 0 || VariantKeySchema.min(1).safeParse(ref.slice(hash + 1)).success)
      )
    },
    { message: 'not an identifier: <namespace>:<path>[#<variant>]' },
  )

export const IdMappingSchema = z.object({
  /** The older identifier. */
  from: ElementRefSchema,
  /** The newer one. */
  to: ElementRefSchema,
  source: z.enum(ID_MAPPING_SOURCES),
  note: nonEmpty.nullable(),
})
export type IdMapping = z.infer<typeof IdMappingSchema>

/**
 * METADATA/id-mappings.json: known correspondences between identifiers of two versions, used by
 * `mas find`. None is invented: without a line, there is no known correspondence.
 */
export const IdMappingsSchema = z
  .object({
    format: z.literal(FILE_FORMATS.idMappings.format),
    formatVersion: formatVersionSchema(1),
    mappings: z.array(IdMappingSchema),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>()
    file.mappings.forEach((mapping, index) => {
      if (mapping.from === mapping.to) {
        ctx.addIssue({ code: 'custom', message: 'a mapping goes to another identifier', path: ['mappings', index] })
      }
      const pair = `${mapping.from}\u0000${mapping.to}`
      if (seen.has(pair)) {
        ctx.addIssue({
          code: 'custom',
          message: `mapping listed twice: ${mapping.from} → ${mapping.to}`,
          path: ['mappings', index],
        })
      }
      seen.add(pair)
    })
  })
  .meta({ title: 'MAS identifier mappings', description: 'METADATA/id-mappings.json (mas.id-mappings 1.x).' })
export type IdMappings = z.infer<typeof IdMappingsSchema>

/** Operations written in the history: those that have a report, and those that only change the manifest. */
/**
 * `environment` (wave U6A, D-216): the resource packs of the collection changed; wave U6B, its mods
 * too. An application older than U6A cannot read a history that holds one.
 */
export const HISTORY_OPERATIONS = [...REPORT_KINDS, 'create', 'rename', 'duplicate', 'mappings', 'environment'] as const
export type HistoryOperation = (typeof HISTORY_OPERATIONS)[number]

/**
 * Codes of `summaryCode` this version writes (mas.history 1.1): what `summary` says, as a code and
 * its values, so that the window says it in the user's language. The list is open: a reader that
 * does not know a code (or finds none, in a 1.0 line) shows `summary`, which stays the reference.
 * - `generation`, `preview`, `regeneration`: version, new, updated, removed, failed;
 * - `integration`: mode (an UPDATE_MODES value), version, added, replaced, removed, failed,
 *   rejected, pending, frozen (true when this integration froze the collection);
 * - `discard`: version, files;
 * - `verification`: elements, files, findings;
 * - `mapping-added`, `mapping-removed`: from, to, source (an ID_MAPPING_SOURCES value), note (absent
 *   without a note);
 * - `environment` (wave U6A): packs (how many the collection now renders with), added, removed, moved
 *   (counts against the previous list); wave U6B adds mods (how many), modsAdded, modsRemoved, given
 *   only when the collection has or had mods, so that a line about packs alone stays as before.
 */
export const HISTORY_SUMMARY_CODES = [
  'generation',
  'preview',
  'regeneration',
  'integration',
  'discard',
  'verification',
  'mapping-added',
  'mapping-removed',
  'environment',
] as const
export type HistorySummaryCode = (typeof HISTORY_SUMMARY_CODES)[number]

/**
 * The values of a summary code: counts, versions, identifiers, flags. The engine never puts a
 * sentence of its own here; the one free text is the note a person typed on a mapping (mapping-*).
 */
export const HistorySummaryParamsSchema = z.record(
  z.string().regex(/^[a-z][a-zA-Z0-9]*$/),
  z.union([z.string(), z.number(), z.boolean()]),
)
export type HistorySummaryParams = z.infer<typeof HistorySummaryParamsSchema>

export const HistoryEntrySchema = z.object({
  at: IsoDateSchema,
  operation: z.enum(HISTORY_OPERATIONS),
  /** Revision of the collection after the operation. */
  revision: z.int().min(0),
  minecraftVersion: MinecraftVersionSchema,
  report: ReportPathSchema.nullable(),
  /** One line, in English: what changed. The reference, shown as it is for an unknown code. */
  summary: nonEmpty,
  /** 1.1: what `summary` says, as a code (HISTORY_SUMMARY_CODES, an open list); absent in 1.0. */
  summaryCode: z
    .string()
    .regex(/^[a-z][a-z0-9-]*$/)
    .optional(),
  /** 1.1: the values of `summaryCode`; read only with it. */
  summaryParams: HistorySummaryParamsSchema.optional(),
})
export type HistoryEntry = z.infer<typeof HistoryEntrySchema>

/** METADATA/history.json: every operation on the collection, oldest first (1.1: summaryCode, summaryParams). */
export const HistorySchema = z
  .object({
    format: z.literal(FILE_FORMATS.history.format),
    formatVersion: formatVersionSchema(1),
    operations: z.array(HistoryEntrySchema),
  })
  .meta({ title: 'MAS collection history', description: 'METADATA/history.json (mas.history 1.x).' })
export type History = z.infer<typeof HistorySchema>
