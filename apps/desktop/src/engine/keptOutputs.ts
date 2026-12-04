// Kept outputs (wave U3, D-155): exports of a whole collection kept in step with it. They live in
// settings.json (`exports.keptOutputs`), per machine, keyed by library, collection and destination
// (keptOutputKey, case ignored). Every write goes through updateSettings and changes only that list:
// the personal profiles, the preferences, the update settings and any unknown field stay as they
// are. The exported files are never touched here.
import path from 'node:path'
import { keptOutputKey, MAX_KEPT_OUTPUTS, type KeptOutput, type Settings } from '@mas/contracts'
import { realPathOf, updateSettings } from '@mas/core'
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

/**
 * Records a kept output once its export succeeded. A second keep of the same destination updates
 * the line (profile, sizes, ZIP) and keeps when it was first asked for and its last run.
 */
export async function recordKeptOutput(settingsFile: string, output: KeptOutput): Promise<KeptOutput> {
  let recorded = output
  await updateSettings(settingsFile, (settings) => {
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
