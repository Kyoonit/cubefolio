// METADATA/expected-failures.json (D-248): the failures the owner acknowledged as expected in one
// collection, such as an element the game draws nothing for (`empty_render`, `minecraft:air`) or a
// render the version does not offer (`unsupported`). An acknowledgement holds for one element key and
// one failure code: the element failing with another code is a new failure again, and an element that
// renders no longer uses its acknowledgement, which stays until the owner takes it back (I-5). Nothing
// here produces or replaces an image (I-1): only how a failure is classified changes, and an expected
// failure is still listed everywhere and in every report (I-8). Internal to the studio
// (docs/ASSET_FORMAT.md, A.6); written only through a transaction.
import { z } from 'zod'
import { ErrorCodeSchema } from './agentProtocol.ts'
import { FILE_FORMATS, formatVersionSchema, IsoDateSchema, MinecraftVersionSchema } from './assetFormat.ts'
import { AssetKeySchema } from './assetIndex.ts'

/** One acknowledgement: the element, the failure code it is expected with, when and in which version. */
export const ExpectedFailureSchema = z.object({
  key: AssetKeySchema,
  /** The code of the failure acknowledged: the agent's (`empty_render`, `unsupported`…) or the engine's. */
  code: ErrorCodeSchema,
  /** The version whose render failed so when the owner acknowledged it. */
  minecraftVersion: MinecraftVersionSchema,
  /** When it was acknowledged. */
  at: IsoDateSchema,
})
export type ExpectedFailure = z.infer<typeof ExpectedFailureSchema>

/** METADATA/expected-failures.json: one acknowledgement per element key, in the order they were made. */
export const ExpectedFailuresSchema = z
  .object({
    format: z.literal(FILE_FORMATS.expectedFailures.format),
    formatVersion: formatVersionSchema(1),
    failures: z.array(ExpectedFailureSchema),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>()
    file.failures.forEach((failure, index) => {
      if (seen.has(failure.key)) {
        ctx.addIssue({ code: 'custom', message: `${failure.key} is acknowledged twice`, path: ['failures', index] })
      }
      seen.add(failure.key)
    })
  })
  .meta({
    title: 'MAS expected failures',
    description: 'METADATA/expected-failures.json (mas.expected-failures 1.x).',
  })
export type ExpectedFailures = z.infer<typeof ExpectedFailuresSchema>

/** A failure as every list gives it: the element and the code it failed with. */
export interface FailureRef {
  readonly key: string
  readonly code: string
}

/** The acknowledgements of a collection, by element key: the code each one is expected with. */
export type ExpectedFailureLookup = ReadonlyMap<string, string>

export function expectedFailureLookup(failures: readonly FailureRef[]): ExpectedFailureLookup {
  return new Map(failures.map((failure) => [failure.key, failure.code]))
}

function lookupOf(expected: ExpectedFailureLookup | readonly FailureRef[]): ExpectedFailureLookup {
  return expected instanceof Map ? expected : expectedFailureLookup(expected as readonly FailureRef[])
}

/** True when the failure is acknowledged: the same element key with the same failure code. */
export function isExpectedFailure(
  expected: ExpectedFailureLookup | readonly FailureRef[],
  failure: FailureRef,
): boolean {
  return lookupOf(expected).get(failure.key) === failure.code
}

/**
 * The failures split into new ones (`fresh`, still counted and shown as failures) and the expected
 * ones, each list in the order given.
 */
export function splitFailures<T extends FailureRef>(
  failures: readonly T[],
  expected: ExpectedFailureLookup | readonly FailureRef[],
): { readonly fresh: T[]; readonly expected: T[] } {
  const lookup = lookupOf(expected)
  const fresh: T[] = []
  const acknowledged: T[] = []
  for (const failure of failures) (lookup.get(failure.key) === failure.code ? acknowledged : fresh).push(failure)
  return { fresh, expected: acknowledged }
}

/**
 * The keys of the acknowledgements whose element was rendered in a plan without failing (new,
 * updated, or rendered and found unchanged): they are no longer used, and stay until the owner takes
 * them back. In the order of the acknowledgements.
 */
export function noLongerExpected(
  failures: readonly FailureRef[],
  entries: readonly { readonly key: string; readonly class: string; readonly toRender: boolean }[],
): string[] {
  const rendered = new Set(
    entries
      .filter((entry) => entry.toRender && entry.class !== 'failed' && entry.class !== 'candidate')
      .map((entry) => entry.key),
  )
  return failures.filter((failure) => rendered.has(failure.key)).map((failure) => failure.key)
}
