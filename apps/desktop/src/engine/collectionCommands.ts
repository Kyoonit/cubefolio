// The collections (wave 07, section 6.3): list, detail, creation, renaming and copy. Results have
// the schemas of `mas collection … --json` (workflows/outputs.ts builds both), plus what the window
// derives: the status of each collection and why an action is not offered.
import { CLI_OUTPUT_SCHEMA_VERSION, type CollectionManifest } from '@mas/contracts'
import type { CollectionDetail, OperationSnapshot } from '@mas/contracts/ipc'
import {
  collectionFolder,
  collectionListOutput,
  collectionShowOutput,
  createCollection,
  duplicateCollection,
  openLibrary,
  profileErrors,
  readCollectionIndex,
  readCollectionManifest,
  readShownPreview,
  renameCollection,
  updateShowOutput,
  validateProfile,
  type CollectionSummary,
  type ShownPreview,
} from '@mas/core'
import { deriveCollectionId, takenIds } from './collectionIds.ts'
import type { CommandHandlers, EngineContext } from './context.ts'
import { EngineError } from './errors.ts'
import { warmSearchIndex } from './explorerCommands.ts'
import { collectionDir, collectionFacts, openReadyLibrary, summaryOf, type CollectionFacts } from './libraryAccess.ts'

type Action = keyof CollectionDetail['unavailable']
export type Unavailable = Partial<Record<Action, string>>

const WRITE_ACTIONS: readonly Action[] = ['generate', 'rename', 'duplicate', 'integrate', 'discard']
const ALL_ACTIONS: readonly Action[] = ['generate', 'rename', 'duplicate', 'verify', 'integrate', 'discard']

export interface AvailabilityInput {
  readonly summary: CollectionSummary
  readonly manifest: CollectionManifest | null
  /** The preview waiting in the staging area, when one does. */
  readonly shown: ShownPreview | null
  readonly supportedVersions: readonly string[]
  readonly licensed: boolean
  /** The operation running on this collection (or on the whole library). */
  readonly running: OperationSnapshot | undefined
}

/** The preview that waits, as `mas update show` reads it; null when none does or it cannot be read. */
export async function waitingPreview(ctx: EngineContext, dir: string, summary: CollectionSummary) {
  if (summary.staged.length === 0) return null
  try {
    return await readShownPreview(dir, summary.id, summary.staged.length === 1 ? (summary.staged[0] ?? null) : null)
  } catch (error) {
    ctx.log(`the staging area of "${summary.id}" cannot be read`, error)
    return null
  }
}

/** A preview whose images are all rendered and staged, made at the current revision: ready to integrate. */
export function isIntegrable(shown: ShownPreview | null, manifest: CollectionManifest | null): boolean {
  return (
    shown !== null &&
    manifest !== null &&
    shown.plan !== null &&
    shown.plan.status === 'staged' &&
    shown.plan.collection.revision === manifest.revision
  )
}

/** Why each action is not offered (an action absent from the map is offered), by precedence. */
export function unavailableActions(input: AvailabilityInput): Unavailable {
  const unavailable: Unavailable = {}
  const { summary, manifest, shown } = input
  const blockWrites = (reason: string) => {
    for (const action of WRITE_ACTIONS) unavailable[action] ??= reason
  }
  if (summary.problem !== null || manifest === null) {
    blockWrites(summary.problem ?? 'collection.json cannot be read')
  } else if (summary.transactionOpen) {
    blockWrites('a transaction was cut: it is replayed or undone when the collection is next opened')
  } else {
    const nothingStaged = 'nothing waits in the staging area'
    if (manifest.frozen) {
      const reason = `the collection is frozen (${manifest.kind}, revision ${manifest.revision}): it can only be read, verified and duplicated`
      unavailable.generate = reason
      unavailable.rename = reason
      unavailable.integrate = reason
      unavailable.discard = reason
    } else if (isIntegrable(shown, manifest)) {
      unavailable.generate = 'images wait in the staging area: integrate or discard them first'
    } else if (manifest.revision > 0) {
      unavailable.generate =
        `the collection was generated already (revision ${manifest.revision}): update it from the Updates screen ` +
        `(preview of an update, review, integration)`
    } else if (!input.supportedVersions.includes(manifest.minecraftVersion)) {
      unavailable.generate = `no capture agent is built for Minecraft ${manifest.minecraftVersion} yet`
    } else if (!input.licensed) {
      unavailable.generate = 'nothing is downloaded nor launched before the licence attestation'
    }
    if (summary.staged.length === 0) {
      unavailable.integrate ??= nothingStaged
      unavailable.discard ??= nothingStaged
    } else if (!isIntegrable(shown, manifest)) {
      unavailable.integrate ??=
        shown?.plan === null || shown === null
          ? 'the preview that waits cannot be read: discard it'
          : shown.plan.status === 'staged'
            ? 'the preview was made at another revision: discard it and generate again'
            : shown.plan.status === 'integrated'
              ? 'this preview was integrated already: the elements it left out come back with the next update (discarding frees the staging area)'
              : 'the preview was interrupted: generate again to finish it, or discard it'
    }
  }
  if (input.running !== undefined) {
    const reason =
      input.running.collectionId === null
        ? 'the library is being verified'
        : `an operation (${input.running.kind}) runs on this collection`
    for (const action of ALL_ACTIONS) unavailable[action] ??= reason
  }
  return unavailable
}

/**
 * The operation that keeps a collection busy: its own, or a verification of the whole library. An
 * export only reads the latest integrated revision (wave 09): it keeps nothing busy.
 */
export function runningOn(ctx: EngineContext, id: string): OperationSnapshot | undefined {
  return ctx.operations
    .running()
    .find(
      (operation) =>
        operation.kind !== 'export' &&
        (operation.collectionId === id || (operation.kind === 'verify' && operation.collectionId === null)),
    )
}

function assertIdle(ctx: EngineContext, id: string): void {
  const running = runningOn(ctx, id)
  if (running !== undefined) {
    throw new EngineError(
      'busy',
      `an operation (${running.kind}) runs on the collection "${id}": wait for it or cancel it`,
    )
  }
}

type IndexCounts = NonNullable<CollectionDetail['counts']>

function definedCounts(record: Readonly<Partial<Record<string, number>>>): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const [key, value] of Object.entries(record)) if (value !== undefined) counts[key] = value
  return counts
}

/** The counts of index.json; null before the first integration, or logged and null when unreadable (I-8). */
async function indexCounts(ctx: EngineContext, id: string, dir: string): Promise<IndexCounts | null> {
  try {
    const index = await readCollectionIndex(dir)
    if (index === null) return null
    const { total, byType, byCategory } = index.counts
    return { total, byType: definedCounts(byType), byCategory: definedCounts(byCategory) }
  } catch (error) {
    // CollectionDetail has no field for it: logged, and the counts stay unknown.
    ctx.log(`the index.json of the collection "${id}" could not be read: its counts are unknown`, error)
    return null
  }
}

const onWarning = (ctx: EngineContext) => (warning: string) => ctx.log(warning)
const logTo = (ctx: EngineContext) => (message: string, detail?: unknown) => ctx.log(message, detail)

export const collectionCommands = {
  'collections.list': async (ctx) => {
    const { root, listing } = await openReadyLibrary(ctx)
    const facts: CollectionFacts[] = []
    for (const summary of listing.collections) facts.push(await collectionFacts(root, summary, logTo(ctx)))
    // The collection the explorer opens on when nothing names one has its search index made now, in
    // the background, so that the first search does not wait for index.json (D-90, wave 11). That
    // one only: the engine keeps few indexes (MAX_SEARCH_INDEXES, AUD-C-05).
    const opened = listing.collections.find(
      (summary, at) => summary.kind === 'current' && facts[at]?.status !== 'problem',
    )
    if (opened !== undefined && (opened.revision ?? 0) > 0 && opened.problem === null) {
      void warmSearchIndex(ctx, opened.id)
    }
    return { listing: collectionListOutput(root, listing), facts }
  },

  'collections.get': async (ctx, { id }) => {
    const { root, listing } = await openReadyLibrary(ctx)
    const summary = summaryOf(listing, id)
    const dir = collectionDir(root, summary)
    const show = await collectionShowOutput(root, dir, summary)
    const manifest = show.collection
    const shown = await waitingPreview(ctx, dir, summary)
    const latest = manifest.kind === 'current' ? ctx.latestRelease : null
    const { paths, settings } = await ctx.locations()
    const services = await ctx.backend.services(paths.dataDir.path)
    const detail: CollectionDetail = {
      show,
      facts: await collectionFacts(root, summary, logTo(ctx)),
      counts: await indexCounts(ctx, id, dir),
      staged: shown === null || shown.selected === null ? null : await updateShowOutput(root, id, dir, shown, latest),
      unavailable: unavailableActions({
        summary,
        manifest,
        shown,
        supportedVersions: services.agents.supportedVersions(),
        licensed: settings.licenseOwnership !== undefined,
        running: runningOn(ctx, id),
      }),
    }
    return detail
  },

  'collections.create': async (ctx, payload) => {
    const { root, listing } = await openReadyLibrary(ctx)
    const { paths } = await ctx.locations()
    const services = await ctx.backend.services(paths.dataDir.path)
    const problems = validateProfile(payload.profile, {
      minecraftVersion: payload.minecraftVersion,
      supportedVersions: services.agents.supportedVersions(),
    })
    const errors = profileErrors(problems)
    if (errors.length > 0) {
      throw new EngineError(
        'invalid-profile',
        `the profile of the collection is not valid: nothing was created`,
        errors.map((problem) => `${problem.field}: ${problem.message}`).join('\n'),
      )
    }
    const warnings = problems
      .filter((problem) => problem.severity === 'warning')
      .map((problem) => ({ field: problem.field, message: problem.message }))
    const id = payload.id ?? deriveCollectionId(payload.name, takenIds(listing))
    const manifest = await createCollection(
      root,
      {
        id,
        name: payload.name,
        kind: payload.kind,
        minecraftVersion: payload.minecraftVersion,
        profile: payload.profile,
      },
      { now: () => ctx.now(), onWarning: onWarning(ctx) },
    )
    ctx.emit('library.changed', { collectionIds: [id] })
    return {
      schema: CLI_OUTPUT_SCHEMA_VERSION,
      library: root,
      dir: collectionFolder(await openLibrary(root), id),
      collection: manifest,
      warnings,
    }
  },

  'collections.rename': async (ctx, { id, name }) => {
    const { root, listing } = await openReadyLibrary(ctx)
    const before = await readCollectionManifest(collectionDir(root, summaryOf(listing, id)))
    assertIdle(ctx, id)
    const manifest = await renameCollection(root, id, name, { now: () => ctx.now(), onWarning: onWarning(ctx) })
    ctx.emit('library.changed', { collectionIds: [id] })
    return { schema: CLI_OUTPUT_SCHEMA_VERSION, library: root, previousName: before.name, collection: manifest }
  },

  'collections.duplicate': async (ctx, { id, newId, name }) => {
    const { root, listing } = await openReadyLibrary(ctx)
    summaryOf(listing, id)
    assertIdle(ctx, id)
    const target = newId ?? deriveCollectionId(name, takenIds(listing))
    const manifest = await duplicateCollection(
      root,
      id,
      { id: target, name },
      { now: () => ctx.now(), onWarning: onWarning(ctx) },
    )
    ctx.emit('library.changed', { collectionIds: [target] })
    return {
      schema: CLI_OUTPUT_SCHEMA_VERSION,
      library: root,
      source: id,
      dir: collectionFolder(await openLibrary(root), target),
      collection: manifest,
    }
  },
} satisfies Pick<
  CommandHandlers,
  'collections.list' | 'collections.get' | 'collections.create' | 'collections.rename' | 'collections.duplicate'
>
