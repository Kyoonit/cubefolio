// The sources an image of a collection is drawn from (wave U6A, D-211): the game's client jar, then
// the resource packs of the collection's environment (mods join with wave U6B). Written in the
// public index (docs/ASSET_FORMAT.md, B.1 and B.2, mas.asset-index 1.1) and in the resource graph of
// METADATA/ (A.6, mas.resource-graph 1.1). A collection without resource packs writes neither, so
// its files stay exactly those of format 1.0.
import { z } from 'zod'
import { Sha256Schema } from './assetFormat.ts'

/**
 * Kinds of source, an open list: `mod` since wave U6B (D-224), a Fabric mod jar as imported. A reader
 * shows an unknown kind as a source.
 */
export const ASSET_SOURCE_KINDS = ['game', 'resource-pack', 'mod'] as const
export type AssetSourceKind = (typeof ASSET_SOURCE_KINDS)[number]

/** Id of the game's own source (the client jar of the collection's version). */
export const GAME_SOURCE_ID = 'minecraft'

/** Id of a source: lower case, digits, `-`, `_`, `.`; `minecraft` for the game, `pack-<12 hex>` for a pack. */
export const AssetSourceIdSchema = z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,63}$/, {
  message: 'not a source id: lower case letters, digits, "-", "_" and "." (64 at most)',
})

/** The id of a resource pack as a source: `pack-` and the first 12 hexadecimal digits of its SHA-256. */
export function packSourceId(sha256: string): string {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new RangeError(`not a SHA-256: ${JSON.stringify(sha256)}`)
  return `pack-${sha256.slice(0, 12)}`
}

/**
 * The id of a mod jar as a source (wave U6B, D-224): `mod-` and the first 12 hexadecimal digits of the
 * SHA-256 of the jar as imported. A nested jar's files are named by the jar the user imported.
 */
export function modSourceId(sha256: string): string {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new RangeError(`not a SHA-256: ${JSON.stringify(sha256)}`)
  return `mod-${sha256.slice(0, 12)}`
}

/** A name a person gave or a file had: 1 to 200 characters, no control character. */
export const SourceNameSchema = z
  .string()
  .min(1)
  .max(200)
  .refine((name) => ![...name].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127), {
    message: 'a name has no control character',
  })

export const AssetSourceSchema = z.object({
  id: AssetSourceIdSchema,
  kind: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  /** The game: `Minecraft <version>`; a pack: the name it was imported under; a mod: its name. */
  name: SourceNameSchema,
  /** SHA-256 of the pack or mod file as Cubefolio keeps it; null for the game (its version names it). */
  sha256: Sha256Schema.nullable(),
})
export type AssetSource = z.infer<typeof AssetSourceSchema>

/**
 * Problems of a list of sources, in priority order (the first wins, the game last): ids listed
 * twice, no game source or more than one, the game not last, a pack without its SHA-256.
 */
export function assetSourcesProblems(sources: readonly AssetSource[]): string[] {
  const problems: string[] = []
  const ids = new Set<string>()
  for (const source of sources) {
    if (ids.has(source.id)) problems.push(`source listed twice: ${source.id}`)
    ids.add(source.id)
    if (source.kind === 'resource-pack' && source.sha256 === null) problems.push(`pack ${source.id} has no sha256`)
    if (source.kind === 'resource-pack' && source.sha256 !== null && source.id !== packSourceId(source.sha256)) {
      problems.push(`pack ${source.id} is not named after its sha256 (${packSourceId(source.sha256)})`)
    }
    if (source.kind === 'mod' && source.sha256 === null) problems.push(`mod ${source.id} has no sha256`)
    if (source.kind === 'mod' && source.sha256 !== null && source.id !== modSourceId(source.sha256)) {
      problems.push(`mod ${source.id} is not named after its sha256 (${modSourceId(source.sha256)})`)
    }
  }
  const games = sources.filter((source) => source.kind === 'game')
  if (games.length !== 1) problems.push(`exactly one game source is listed (found ${games.length})`)
  else if (sources.at(-1)?.kind !== 'game') problems.push('the game is the last source: every other source is above it')
  if (games.length === 1 && games[0]?.id !== GAME_SOURCE_ID) problems.push(`the game source is ${GAME_SOURCE_ID}`)
  return problems
}

/**
 * The most sources a list holds: an index lists the packs of the environment and every older pack a
 * kept image still names (a render that failed keeps its image, D-211), so the bound is far above
 * the 32 packs of one environment.
 */
export const MAX_ASSET_SOURCES = 1024

/** Sources, highest priority first, the game last (assetSourcesProblems). */
export const AssetSourcesSchema = z
  .array(AssetSourceSchema)
  .min(2)
  .max(MAX_ASSET_SOURCES)
  .superRefine((sources, ctx) => {
    for (const message of assetSourcesProblems(sources)) ctx.addIssue({ code: 'custom', message })
  })
