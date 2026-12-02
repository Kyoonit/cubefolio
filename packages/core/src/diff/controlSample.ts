// The control sample of an update (decision D-11, wave 06 section 6.5): a share of the elements
// found unchanged by their source fingerprint is rendered and compared all the same, so that a
// fingerprint that misses a change is caught. The draw is reproducible: the same keys, share and
// seed always give the same sample, whatever the order of the keys.
import { createHash } from 'node:crypto'

/** Tolerance on the exact share: 7 % of 300 elements is 21, even when 300 × 7 / 100 is 21.000000000000004. */
const SHARE_EPSILON = 1e-9

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function checkPercent(percent: number): void {
  if (!(percent >= 0 && percent <= 100)) {
    throw new RangeError(`the control sample share must lie between 0 and 100 %, not ${percent}`)
  }
}

/**
 * How many of `total` elements a share of `percent` draws: rounded up, at least one when there is
 * an element and the share is above 0, never more than `total`.
 */
export function controlSampleSize(total: number, percent: number): number {
  checkPercent(percent)
  if (!Number.isInteger(total) || total < 0) throw new RangeError(`not a number of elements: ${total}`)
  if (total === 0 || percent === 0) return 0
  return Math.min(total, Math.max(1, Math.ceil((total * percent) / 100 - SHARE_EPSILON)))
}

/** The rank of a key in the draw: SHA-256 of the seed, a line feed and the key, in hexadecimal. */
export function controlSampleRank(seed: string, key: string): string {
  return createHash('sha256').update(`${seed}\n${key}`, 'utf8').digest('hex')
}

/**
 * Draws the control sample among `keys`: the keys are ordered by controlSampleRank(seed, key) (then
 * by key), and the first controlSampleSize(keys, percent) are kept. Duplicates count once. Returns
 * the drawn keys sorted by key (UTF-16 code units). An empty seed or a share outside 0 to 100 %
 * throws a RangeError.
 */
export function selectControlSample(keys: readonly string[], percent: number, seed: string): string[] {
  if (seed.length === 0) throw new RangeError('the control sample needs a seed')
  const unique = [...new Set(keys)]
  const size = controlSampleSize(unique.length, percent)
  if (size === 0) return []
  const ranked = unique.map((key) => ({ key, rank: controlSampleRank(seed, key) }))
  ranked.sort((a, b) => compareText(a.rank, b.rank) || compareText(a.key, b.key))
  return ranked
    .slice(0, size)
    .map((entry) => entry.key)
    .sort(compareText)
}
