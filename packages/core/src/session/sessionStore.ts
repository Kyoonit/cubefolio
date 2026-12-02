// session.json, the manifest of a render session (packages/contracts/src/sessionManifest.ts): read
// and validated, written atomically (platform/atomicWrite.ts), and, while a session renders,
// rewritten at most every MANIFEST_WRITE_INTERVAL_MS by a ManifestWriter.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
  SESSION_MANIFEST_FILE,
  SESSION_MANIFEST_SCHEMA,
  SessionManifestSchema,
  targetKey,
  type JobRecord,
  type SessionManifest,
} from '@mas/contracts'
import { atomicWriteFile, errorCode, type AtomicWriteOptions } from '../platform/atomicWrite.ts'
import { MANIFEST_WRITE_INTERVAL_MS } from './timeouts.ts'

export function sessionManifestPath(sessionDir: string): string {
  return join(sessionDir, SESSION_MANIFEST_FILE)
}

export class SessionManifestError extends Error {
  readonly path: string

  constructor(message: string, path: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'SessionManifestError'
    this.path = path
  }
}

/** Reads and validates session.json; a missing, unreadable or invalid file is a SessionManifestError. */
export async function readSessionManifest(sessionDir: string): Promise<SessionManifest> {
  const path = sessionManifestPath(sessionDir)
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    const missing = errorCode(error) === 'ENOENT'
    throw new SessionManifestError(
      missing ? `no session manifest at ${path}` : `could not read the session manifest ${path}`,
      path,
      { cause: error },
    )
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new SessionManifestError(`the session manifest ${path} is not valid JSON`, path, { cause: error })
  }
  const parsed = SessionManifestSchema.safeParse(raw)
  if (!parsed.success) {
    throw new SessionManifestError(
      `the session manifest ${path} does not match ${SESSION_MANIFEST_SCHEMA}: ${z.prettifyError(parsed.error)}`,
      path,
      { cause: parsed.error },
    )
  }
  return parsed.data
}

/**
 * Validates the manifest, then replaces session.json atomically: a reader sees the previous
 * manifest or the new one, never a mix. Compact JSON (the file can hold thousands of entries).
 */
export async function writeSessionManifest(
  sessionDir: string,
  manifest: SessionManifest,
  options: AtomicWriteOptions = {},
): Promise<void> {
  const valid = SessionManifestSchema.parse(manifest)
  await atomicWriteFile(sessionManifestPath(sessionDir), `${JSON.stringify(valid)}\n`, options)
}

/** The stats block of a manifest, counted from its jobs. */
export function manifestStats(jobs: readonly JobRecord[]): SessionManifest['stats'] {
  let pending = 0
  let rendered = 0
  let failed = 0
  let noVisual = 0
  let quarantined = 0
  for (const job of jobs) {
    if (job.status === 'pending') pending++
    else if (job.status === 'rendered') rendered++
    else if (job.status === 'quarantined') quarantined++
    else {
      failed++
      if (isNoVisual(job)) noVisual++
    }
  }
  return { total: jobs.length, pending, rendered, failed, noVisual, quarantined }
}

/** A failure of the agent with code empty_render: the element has no visual (wave 03, section 8). */
export function isNoVisual(job: JobRecord): boolean {
  return job.status === 'failed' && job.failure?.source === 'agent' && job.failure.code === 'empty_render'
}

/** Rendered portraits of one entity and one camera that are the same image at the same scale. */
export interface IdenticalVariants {
  readonly id: string
  readonly camera: JobRecord['camera']
  readonly pixelHash: string
  readonly pixelsPerBlock: number
  /** Job keys, in session order; two or more. */
  readonly keys: readonly string[]
}

/**
 * Entity variants that gave the same image (wave 04, section 6.2): rendered jobs of the same id and
 * camera with the same pixelHash and the same scale.pixelsPerBlock. A sign that the variant catalog
 * does not fit the version; not an error. Same pixels at another scale (slimes of several sizes, each
 * fitted to the image) are different elements and are not reported.
 */
export function findIdenticalVariants(jobs: readonly JobRecord[]): IdenticalVariants[] {
  const groups = new Map<string, { group: Omit<IdenticalVariants, 'keys'>; keys: string[] }>()
  for (const job of jobs) {
    if (job.render !== 'entity' || job.status !== 'rendered' || job.result === null) continue
    const { pixelHash, scale } = job.result
    const name = JSON.stringify([job.id, job.camera, pixelHash, scale.pixelsPerBlock])
    const key = targetKey(job.render, job.id, job.variant, job.camera)
    const found = groups.get(name)
    if (found === undefined) {
      groups.set(name, {
        group: { id: job.id, camera: job.camera, pixelHash, pixelsPerBlock: scale.pixelsPerBlock },
        keys: [key],
      })
    } else found.keys.push(key)
  }
  return [...groups.values()].filter(({ keys }) => keys.length > 1).map(({ group, keys }) => ({ ...group, keys }))
}

export interface ManifestWriterOptions {
  readonly sessionDir: string
  /** Builds the manifest to write, with up-to-date stats and dates. */
  readonly snapshot: () => SessionManifest
  /** Default: MANIFEST_WRITE_INTERVAL_MS. */
  readonly intervalMs?: number
  readonly write?: (sessionDir: string, manifest: SessionManifest) => Promise<void>
  /** A periodic write failed; it is tried again one interval later (flush() throws if its own write fails). */
  readonly onError?: (error: unknown) => void
}

export interface ManifestWriter {
  /** Something changed: write soon, at most once per interval, one write at a time. */
  touch(): void
  /** Writes now (after a write in progress); resolves with what it wrote, throws if it fails. */
  flush(): Promise<SessionManifest>
  /** Cancels a pending periodic write (after the last flush). */
  close(): void
  /** Writes done so far. */
  readonly writes: number
}

/** Throttled, serialized writes of session.json. */
export function createManifestWriter(options: ManifestWriterOptions): ManifestWriter {
  const intervalMs = options.intervalMs ?? MANIFEST_WRITE_INTERVAL_MS
  const write = options.write ?? writeSessionManifest
  let lastWriteAt = Number.NEGATIVE_INFINITY
  let timer: NodeJS.Timeout | undefined
  let inFlight: Promise<void> | null = null
  let dirty = false
  let closed = false
  let writes = 0

  const writeNow = async (): Promise<SessionManifest> => {
    while (inFlight !== null) await inFlight.catch(() => undefined)
    dirty = false
    lastWriteAt = performance.now()
    const manifest = options.snapshot()
    const current = write(options.sessionDir, manifest).then(() => {
      writes++
    })
    inFlight = current
    try {
      await current
    } finally {
      inFlight = null
    }
    return manifest
  }

  const schedule = () => {
    if (closed || timer !== undefined) return
    const wait = Math.max(0, lastWriteAt + intervalMs - performance.now())
    timer = setTimeout(() => {
      timer = undefined
      if (!dirty || closed) return
      writeNow().then(
        () => {
          if (dirty) schedule()
        },
        (error: unknown) => {
          dirty = true
          options.onError?.(error)
          schedule()
        },
      )
    }, wait)
    timer.unref()
  }

  return {
    touch() {
      dirty = true
      schedule()
    },
    async flush() {
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
      return writeNow()
    },
    close() {
      closed = true
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
    },
    get writes() {
      return writes
    },
  }
}
