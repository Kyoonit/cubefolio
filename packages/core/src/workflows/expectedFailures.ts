// Failures acknowledged as expected (D-248): METADATA/expected-failures.json of a collection. The owner
// acknowledges a failure the collection shows (its waiting preview or its last integration) for its
// element key and its failure code; every report, `mas update show` and the window then list it apart
// from the new failures, still as a failure (I-8). Nothing here touches an image (I-1): a change opens
// the collection for writing (the recovery of an open journal runs first), is refused on a frozen
// collection as its other metadata are, and is written by one `metadata` transaction. An
// acknowledgement whose element renders is never removed automatically (I-5): only "No longer
// expected" removes one. No history line is written: an operation an older Cubefolio does not know
// would make its whole history unreadable there; each acknowledgement carries its date and version.
import { readFile } from 'node:fs/promises'
import {
  ExpectedFailuresSchema,
  FILE_FORMATS,
  isNewerMinor,
  LibraryReportSchema,
  metadataFilePath,
  parseLibraryFile,
  type ExpectedFailure,
  type ExpectedFailures,
  type FailureRef,
} from '@mas/contracts'
import { openCollection, readCollectionManifest, type OpenCollectionOptions } from '../library/collection.ts'
import { isoSecond } from '../library/indexBuilder.ts'
import type { LibraryHandle } from '../library/library.ts'
import { listStagedVersions, readUpdatePlan } from '../library/staging.ts'
import { assertNotFrozen, type DiskEnvironment, LibraryError, runTransaction } from '../library/transaction.ts'
import { safeJoin } from '../platform/safePath.ts'
import { isPendingStaging, jsonText } from './context.ts'
import { readCollectionMetadataJson } from './find.ts'

export interface ExpectedFailuresOptions {
  readonly now?: () => Date
  readonly disk?: DiskEnvironment
  readonly onWarning?: (message: string) => void
}

export interface ExpectedFailuresResult {
  readonly collectionId: string
  /** Acknowledgements added, given another code, or removed; 0 when nothing was written. */
  readonly changed: number
  /** Every acknowledgement after the change, in the order they were made. */
  readonly failures: readonly ExpectedFailure[]
  /** Id of the transaction (METADATA/journals/<id>.json); null when nothing was written. */
  readonly journal: string | null
}

/** A failure the collection shows, with the version whose render failed so. */
export interface ShownFailure extends FailureRef {
  readonly message: string
  readonly minecraftVersion: string
}

/**
 * METADATA/expected-failures.json of a collection folder, or null when it has none. Throws a SyntaxError,
 * a FormatVersionError or a ZodError for a file that is not a valid mas.expected-failures 1.x.
 */
export async function readExpectedFailures(collectionDir: string): Promise<ExpectedFailures | null> {
  const value = await readCollectionMetadataJson(collectionDir, metadataFilePath('expectedFailures'))
  return value === undefined ? null : parseLibraryFile(ExpectedFailuresSchema, value, 'expectedFailures')
}

/** The acknowledgements of a collection folder; none when it has no file. */
export async function expectedFailuresOf(collectionDir: string): Promise<readonly ExpectedFailure[]> {
  return (await readExpectedFailures(collectionDir))?.failures ?? []
}

/**
 * The failures a collection shows: those of its waiting preview (planned, rendering or staged), then
 * those of its last integration report that the preview does not list. Read only.
 */
export async function knownFailures(collectionDir: string): Promise<ShownFailure[]> {
  const shown: ShownFailure[] = []
  const seen = new Set<string>()
  for (const staged of await listStagedVersions(collectionDir)) {
    if (!isPendingStaging(staged) || staged.planProblem !== null || staged.plan === null) continue
    const plan = await readUpdatePlan(collectionDir, staged.minecraftVersion)
    for (const entry of plan?.entries ?? []) {
      if (entry.class !== 'failed' || entry.failure === null || seen.has(entry.key)) continue
      seen.add(entry.key)
      shown.push({ key: entry.key, ...entry.failure, minecraftVersion: plan?.toVersion ?? staged.minecraftVersion })
    }
  }
  const reportPath = (await readCollectionManifest(collectionDir)).lastGeneration?.report
  if (reportPath !== undefined) {
    let parsed: ReturnType<typeof LibraryReportSchema.safeParse> | null = null
    try {
      const text = await readFile(safeJoin(collectionDir, ...reportPath.split('/')), 'utf8')
      parsed = LibraryReportSchema.safeParse(JSON.parse(text))
    } catch {
      // A report gone or unreadable shows no failure; the verification of the library says why.
    }
    if (parsed?.success === true) {
      for (const failure of parsed.data.lists.failed) {
        if (seen.has(failure.key)) continue
        seen.add(failure.key)
        shown.push({
          key: failure.key,
          code: failure.code,
          message: failure.message,
          minecraftVersion: parsed.data.versions.to,
        })
      }
    }
  }
  return shown
}

/**
 * Opens the collection for writing (recovery first), refuses a frozen one and a file of a later minor,
 * then gives the current acknowledgements to `change`, which returns the next ones and how many
 * changed; writes them by one `metadata` transaction when something changed.
 */
async function changeExpectedFailures(
  library: LibraryHandle | string,
  collectionId: string,
  attempted: string,
  options: ExpectedFailuresOptions,
  change: (current: readonly ExpectedFailure[], dir: string) => Promise<{ next: ExpectedFailure[]; changed: number }>,
): Promise<ExpectedFailuresResult> {
  const now = options.now ?? (() => new Date())
  const openOptions: OpenCollectionOptions = {
    write: true,
    now,
    ...(options.disk === undefined ? {} : { disk: options.disk }),
    ...(options.onWarning === undefined ? {} : { onWarning: options.onWarning }),
  }
  const collection = await openCollection(library, collectionId, openOptions)
  try {
    const manifest = collection.manifest
    assertNotFrozen(manifest, `${attempted} of "${collectionId}"`)
    const file = await readExpectedFailures(collection.dir)
    if (file !== null && isNewerMinor(file.formatVersion, 'expectedFailures')) {
      throw new LibraryError(
        'newer-format',
        `METADATA/expected-failures.json of "${collectionId}" is mas.expected-failures ${file.formatVersion}, newer than the ${FILE_FORMATS.expectedFailures.version} this version writes: it can be read, not changed. Update Cubefolio.`,
      )
    }
    const current = file?.failures ?? []
    const { next, changed } = await change(current, collection.dir)
    if (changed === 0) return { collectionId, changed: 0, failures: current, journal: null }
    const nextFile: ExpectedFailures = ExpectedFailuresSchema.parse({
      format: FILE_FORMATS.expectedFailures.format,
      formatVersion: FILE_FORMATS.expectedFailures.version,
      failures: next,
    })
    const result = await runTransaction(
      collection,
      {
        operation: 'metadata',
        minecraftVersion: manifest.minecraftVersion,
        steps: [{ op: 'write', to: metadataFilePath('expectedFailures'), data: jsonText(nextFile) }],
      },
      { now, ...(options.disk === undefined ? {} : { disk: options.disk }) },
    )
    return { collectionId, changed, failures: nextFile.failures, journal: result.journalId }
  } finally {
    await collection.close()
  }
}

const describeRef = (failure: FailureRef) => `${failure.key} (${failure.code})`

/**
 * Acknowledges failures the collection shows (knownFailures) as expected, each for its key and its
 * code; an element acknowledged with another code gets this one, in place. The same acknowledgement
 * again writes nothing. LibraryError `not-found` for a failure the collection does not show (nothing
 * is written); FrozenCollectionError for a frozen collection.
 */
export async function expectFailures(
  library: LibraryHandle | string,
  collectionId: string,
  failures: readonly FailureRef[],
  options: ExpectedFailuresOptions = {},
): Promise<ExpectedFailuresResult> {
  const now = options.now ?? (() => new Date())
  return changeExpectedFailures(
    library,
    collectionId,
    'acknowledge failures as expected',
    { ...options, now },
    async (current, dir) => {
      const shown = new Map((await knownFailures(dir)).map((failure) => [failure.key, failure]))
      const unknown = failures.filter((failure) => shown.get(failure.key)?.code !== failure.code)
      if (unknown.length > 0) {
        const named = unknown.slice(0, 5).map(describeRef).join(', ')
        throw new LibraryError(
          'not-found',
          `"${collectionId}" shows no failure ${named}${unknown.length > 5 ? ` and ${unknown.length - 5} more` : ''}: ` +
            'only a failure of its waiting preview or of its last integration can be acknowledged, with its code',
        )
      }
      const at = isoSecond(now())
      const next = [...current]
      let changed = 0
      for (const failure of failures) {
        const found = shown.get(failure.key)
        if (found === undefined) continue
        const line: ExpectedFailure = {
          key: failure.key,
          code: failure.code,
          minecraftVersion: found.minecraftVersion,
          at,
        }
        const index = next.findIndex((item) => item.key === failure.key)
        if (index < 0) {
          next.push(line)
          changed += 1
        } else if (next[index]?.code !== failure.code) {
          next[index] = line
          changed += 1
        }
      }
      return { next, changed }
    },
  )
}

/**
 * "No longer expected": removes the acknowledgements of these element keys. LibraryError `not-found`
 * when a key has none (nothing is written); FrozenCollectionError for a frozen collection.
 */
export async function unexpectFailures(
  library: LibraryHandle | string,
  collectionId: string,
  keys: readonly string[],
  options: ExpectedFailuresOptions = {},
): Promise<ExpectedFailuresResult> {
  return changeExpectedFailures(library, collectionId, 'take back expected failures', options, (current) => {
    const wanted = new Set(keys)
    const known = new Set(current.map((failure) => failure.key))
    const missing = [...wanted].filter((key) => !known.has(key))
    if (missing.length > 0) {
      throw new LibraryError(
        'not-found',
        `"${collectionId}" has no expected failure for ${missing.slice(0, 5).join(', ')}` +
          `${missing.length > 5 ? ` and ${missing.length - 5} more` : ''}`,
      )
    }
    const next = current.filter((failure) => !wanted.has(failure.key))
    return Promise.resolve({ next, changed: current.length - next.length })
  })
}
