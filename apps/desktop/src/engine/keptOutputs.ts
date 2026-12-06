// Kept outputs (wave U3, D-155): exports of a whole collection kept in step with it. They live in
// settings.json (`exports.keptOutputs`), per machine, keyed by library, collection and destination
// (keptOutputKey, case ignored). Every write goes through updateSettings and changes only that list:
// the personal profiles, the preferences, the update settings and any unknown field stay as they
// are. The exported files are never touched here.
//
// A kept output is exported again with `replace: true`, which replaces any previous export. So a
// destination is kept for one collection only, and never inside or around another kept destination
// (destinationRefusal); and before each refresh the previous export found there must be one of that
// collection (previousExportCollection), else the run fails and nothing is replaced.
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { EXPORT_FILES, keptOutputKey, MAX_KEPT_OUTPUTS, type KeptOutput, type Settings } from '@mas/contracts'
import { readArchiveEntry, readSettings, realPathOf, updateSettings } from '@mas/core'
import { EngineError } from './errors.ts'

/** What identifies the library of a kept output: the real path of its root (a link or `subst` drive resolved). */
export function libraryKeyOf(root: string): Promise<string> {
  return realPathOf(root)
}

/** An absolute destination written the same way each time (no trailing separator, `..` resolved). */
export function normalDestination(destination: string): string {
  return path.resolve(destination)
}

const sameText = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** Every kept output of settings.json, all libraries. */
export function allKeptOutputs(settings: Settings): readonly KeptOutput[] {
  return settings.exports?.keptOutputs ?? []
}

/** The kept outputs of one library: one collection's, or all of them when `collectionId` is null. */
export function keptOutputsOf(settings: Settings, library: string, collectionId: string | null): KeptOutput[] {
  return allKeptOutputs(settings).filter(
    (output) =>
      sameText(output.library, library) && (collectionId === null || sameText(output.collectionId, collectionId)),
  )
}

/** True when the collection has kept outputs in the library at `root` (the studio's `export` stage). */
export async function collectionHasKeptOutputs(
  settings: Settings,
  root: string,
  collectionId: string,
): Promise<boolean> {
  if (allKeptOutputs(settings).length === 0) return false
  return keptOutputsOf(settings, await libraryKeyOf(root), collectionId).length > 0
}

/** settings.json with that list of kept outputs; the key goes when the list is empty. */
function withKeptOutputs(settings: Settings, outputs: readonly KeptOutput[]): Settings {
  const exports = { ...settings.exports }
  if (outputs.length === 0) delete exports.keptOutputs
  else exports.keptOutputs = [...outputs]
  return { ...settings, exports }
}

/** Why one more kept output cannot be recorded (the bound of settings.json), or null. */
export function keepRefusal(settings: Settings, output: KeptOutput): string | null {
  const key = keptOutputKey(output)
  const outputs = allKeptOutputs(settings)
  if (outputs.some((existing) => keptOutputKey(existing) === key)) return null
  if (outputs.length >= MAX_KEPT_OUTPUTS) {
    return `at most ${String(MAX_KEPT_OUTPUTS)} exports can be kept in step: stop keeping one before keeping another`
  }
  return null
}

/** True when `child` is strictly inside the folder `parent`, case ignored (Windows). */
function isInside(child: string, parent: string): boolean {
  const relative = path.relative(parent.toLowerCase(), child.toLowerCase())
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

/**
 * Why this destination cannot be kept in step (code `kept-destination-taken`), or null: it is kept
 * already for another collection or another library, or it is inside another kept destination or
 * holds one. Each refresh replaces the export it finds, so either would replace the other's.
 */
export function destinationRefusal(settings: Settings, output: KeptOutput): string | null {
  for (const existing of allKeptOutputs(settings)) {
    const owner = sameText(existing.library, output.library)
      ? `the collection "${existing.collectionId}"`
      : `the collection "${existing.collectionId}" of the library ${existing.library}`
    if (sameText(existing.destination, output.destination)) {
      if (keptOutputKey(existing) === keptOutputKey(output)) continue
      return `${output.destination} is already kept in step with ${owner}: each would replace the other's export; choose another folder`
    }
    if (isInside(output.destination, existing.destination) || isInside(existing.destination, output.destination)) {
      return `${output.destination} and ${existing.destination}, kept in step with ${owner}, are one inside the other: choose a folder apart from it`
    }
  }
  return null
}

/** Bound of an export.json read to recognise its collection (the same bound as core's check). */
const MAX_MANIFEST_BYTES = 16 * 1024 * 1024

/**
 * The collection of the previous export at a kept output's destination: its id, null when there is
 * no export there (absent, empty, or not readable as one: core then decides), read from its
 * export.json (in the folder or in the ZIP file).
 */
export async function previousExportCollection(destination: string, zip: boolean): Promise<string | null> {
  let text: string
  try {
    if (zip) {
      text = (await readArchiveEntry(destination, EXPORT_FILES.manifest, { maxBytes: MAX_MANIFEST_BYTES })).toString(
        'utf8',
      )
    } else {
      const manifest = path.join(destination, EXPORT_FILES.manifest)
      if ((await stat(manifest)).size > MAX_MANIFEST_BYTES) return null
      text = await readFile(manifest, 'utf8')
    }
  } catch {
    return null
  }
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value !== 'object' || value === null || !('collection' in value)) return null
    const collection: unknown = value.collection
    if (typeof collection !== 'object' || collection === null || !('id' in collection)) return null
    return typeof collection.id === 'string' ? collection.id : null
  } catch {
    return null
  }
}

/**
 * Records a kept output once its export succeeded. A second keep of the same destination updates
 * the line (profile, sizes, ZIP) and keeps when it was first asked for and its last run.
 */
export async function recordKeptOutput(settingsFile: string, output: KeptOutput): Promise<KeptOutput> {
  let recorded = output
  await updateSettings(settingsFile, (settings) => {
    const taken = destinationRefusal(settings, output)
    if (taken !== null) throw new EngineError('kept-destination-taken', taken)
    const refusal = keepRefusal(settings, output)
    if (refusal !== null) throw new EngineError('too-many-kept-outputs', refusal)
    const key = keptOutputKey(output)
    const outputs = [...allKeptOutputs(settings)]
    const at = outputs.findIndex((existing) => keptOutputKey(existing) === key)
    if (at < 0) {
      outputs.push(output)
    } else {
      const previous = outputs[at] as KeptOutput
      const { sizes, ...rest } = output
      recorded = {
        ...rest,
        ...(sizes === undefined ? {} : { sizes }),
        since: previous.since,
        lastRun: previous.lastRun,
      }
      outputs[at] = recorded
    }
    return withKeptOutputs(settings, outputs)
  })
  return recorded
}

/**
 * Stops keeping an export in step: only its line goes. `not-found` when that library, collection
 * and destination are not kept. Answers the settings written.
 */
export async function forgetKeptOutput(
  settingsFile: string,
  target: Pick<KeptOutput, 'library' | 'collectionId' | 'destination'>,
): Promise<Settings> {
  const keys = new Set([
    keptOutputKey(target),
    keptOutputKey({ ...target, destination: normalDestination(target.destination) }),
  ])
  return updateSettings(settingsFile, (settings) => {
    const outputs = allKeptOutputs(settings)
    const kept = outputs.filter((output) => !keys.has(keptOutputKey(output)))
    if (kept.length === outputs.length) {
      throw new EngineError(
        'not-found',
        `the export to ${target.destination} is not kept in step with the collection "${target.collectionId}"`,
      )
    }
    return withKeptOutputs(settings, kept)
  })
}

/**
 * D-243: a deleted collection keeps no export in step: every line of that library and collection goes
 * (a later collection given the same id must not inherit them). The exported files stay where they
 * are. Answers how many lines went; nothing is written when there is none.
 */
export async function forgetCollectionKeptOutputs(
  settingsFile: string,
  library: string,
  collectionId: string,
): Promise<number> {
  if (keptOutputsOf(await readSettings(settingsFile), library, collectionId).length === 0) return 0
  let forgotten = 0
  await updateSettings(settingsFile, (settings) => {
    const gone = new Set(keptOutputsOf(settings, library, collectionId))
    forgotten = gone.size
    return withKeptOutputs(
      settings,
      allKeptOutputs(settings).filter((output) => !gone.has(output)),
    )
  })
  return forgotten
}

/**
 * Records how the last export after an integration went. A line forgotten meanwhile stays
 * forgotten: nothing is written then.
 */
export async function recordLastRun(
  settingsFile: string,
  target: Pick<KeptOutput, 'library' | 'collectionId' | 'destination'>,
  lastRun: NonNullable<KeptOutput['lastRun']>,
): Promise<void> {
  const key = keptOutputKey(target)
  await updateSettings(settingsFile, (settings) => {
    const outputs = allKeptOutputs(settings)
    if (!outputs.some((output) => keptOutputKey(output) === key)) return settings
    return withKeptOutputs(
      settings,
      outputs.map((output) => (keptOutputKey(output) === key ? { ...output, lastRun } : output)),
    )
  })
}
