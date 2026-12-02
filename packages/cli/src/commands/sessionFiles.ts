// What the render commands read from a session folder (plan of wave 03, section 2.1): where the
// folder is, its session.json, the keys and names of its jobs, and the filter of the request.
import { isAbsolute, resolve } from 'node:path'
import type { CameraPreset, EntryKind, InventoryEntry, JobRecord, RenderType, SessionManifest } from '@mas/contracts'
import {
  compileRenderFilter,
  dataFolders,
  ENTRY_KIND_FOR_RENDER,
  jobKey,
  readSessionManifest,
  safeJoin,
} from '@mas/core'
import { locations, type CommandContext } from './shared.ts'

/**
 * `<render>:<id>#<variant>[@<camera>]`, the key of a job's target (renderPlan.ts, as findNameCollisions
 * writes it); the camera only when it is not `default`.
 */
export const targetKey: (render: RenderType, id: string, variant: string | null, camera?: CameraPreset) => string =
  jobKey

export function jobKeyOf(
  job: Pick<JobRecord, 'render' | 'id' | 'variant'> & { readonly camera?: CameraPreset },
): string {
  return targetKey(job.render, job.id, job.variant, job.camera ?? 'default')
}

export interface SessionFolder {
  readonly sessionDir: string
  readonly manifest: SessionManifest
}

/**
 * A session named on the command line: a session identifier (a folder of <dataDir>/sessions), or
 * a path to a session folder (it holds a `/` or a `\`, or is absolute).
 */
export async function sessionDirOf(ctx: CommandContext, session: string): Promise<string> {
  if (isAbsolute(session) || /[\\/]/.test(session)) return resolve(ctx.deps.pathContext().cwd, session)
  const { dataDir } = await locations(ctx.deps)
  return safeJoin(dataFolders(dataDir).sessions, session)
}

/** Reads and validates session.json (the engine's reader); an explicit error when it is missing, unreadable or invalid. */
export const readManifest: (sessionDir: string) => Promise<SessionManifest> = readSessionManifest

/** The first problems of a failed validation, one clause each. */
export function issues(list: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[]): string {
  const shown = list.slice(0, 5).map((issue) => `${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`)
  return `${shown.join('; ')}${list.length > 5 ? `; and ${list.length - 5} more` : ''}`
}

export async function openSessionFolder(ctx: CommandContext, session: string): Promise<SessionFolder> {
  const sessionDir = await sessionDirOf(ctx, session)
  return { sessionDir, manifest: await readManifest(sessionDir) }
}

/** The enumerated entry of each job key, for its display name. */
export function entriesByKey(manifest: SessionManifest): ReadonlyMap<string, InventoryEntry> {
  const byKey = new Map<string, InventoryEntry>()
  const kinds = new Map<EntryKind, RenderType[]>()
  for (const render of manifest.request.kinds)
    kinds.set(ENTRY_KIND_FOR_RENDER[render], [...(kinds.get(ENTRY_KIND_FOR_RENDER[render]) ?? []), render])
  for (const entry of manifest.enumeration?.entries ?? []) {
    for (const render of kinds.get(entry.kind) ?? []) byKey.set(targetKey(render, entry.id, entry.variant), entry)
  }
  return byKey
}

/**
 * The filter syntax of a render request, compiled by the engine (renderPlan.ts): comma-separated
 * patterns, `*` and `?`, compared with the full identifier, its path and `<path>__<variant>`.
 * null keeps everything; a filter without any pattern is a RangeError.
 */
export const compileFilter: (filter: string | null) => (id: string, variant: string | null) => boolean =
  compileRenderFilter

/** Failed jobs grouped by source and code, most frequent first. */
export function failureGroups(
  jobs: readonly JobRecord[],
): { source: 'agent' | 'quality' | 'session'; code: string; count: number }[] {
  const groups = new Map<string, { source: 'agent' | 'quality' | 'session'; code: string; count: number }>()
  for (const job of jobs) {
    if (job.status !== 'failed' || job.failure === null) continue
    const name = `${job.failure.source} ${job.failure.code}`
    const group = groups.get(name)
    if (group === undefined) groups.set(name, { source: job.failure.source, code: job.failure.code, count: 1 })
    else group.count++
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
}
