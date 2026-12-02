// Visual expectations of the witness renders (tests/visual/expectations/<version>.json,
// docs/TEST_PLAN.md, section 4.2): each witness's measures and relations, checked against the
// images of a session. Measures and thresholds come from imaging/ (imageStats, compareImages).
import { readFile } from 'node:fs/promises'
import {
  VISUAL_EXPECTATIONS_SCHEMA,
  VisualExpectationsSchema,
  targetKey,
  type CameraPreset,
  type RenderType,
  type VisualExpectation,
  type VisualExpectations,
} from '@mas/contracts'
import { z } from 'zod'
import {
  compareImages,
  DIFFERS,
  imageStats,
  SAME_SILHOUETTE_MIN_IOU,
  silhouetteIoU,
  type ImageStats,
  type RgbaImage,
} from '../imaging/index.ts'
import { errorCode } from '../platform/atomicWrite.ts'

/**
 * `<render>:<id>#<variant>[@<camera>]`, the key of a witness's image: the target key of contracts
 * (targetKey), the camera written only when it is not `default`.
 */
export const expectationKey: (render: RenderType, id: string, variant: string | null, camera?: CameraPreset) => string =
  targetKey

/** The key of a witness, its camera included. */
export function witnessKey(
  w: Pick<VisualExpectation, 'render' | 'id' | 'variant'> & { camera?: CameraPreset },
): string {
  return expectationKey(w.render, w.id, w.variant, w.camera ?? 'default')
}

export interface ExpectationResult {
  /** Label of the witness in the expectations file. */
  readonly witness: string
  /** expectationKey of the witness. */
  readonly target: string
  readonly passed: boolean
  /** One English sentence per expectation the image misses; empty when passed. */
  readonly failures: readonly string[]
}

export interface ExpectationReport {
  readonly version: string
  readonly passed: number
  readonly failed: number
  /** In the order of the file's witnesses. */
  readonly results: readonly ExpectationResult[]
}

/** An expectations file that cannot be read, is not JSON, or does not match the format. */
export class VisualExpectationsError extends Error {
  readonly path: string
  constructor(message: string, path: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'VisualExpectationsError'
    this.path = path
  }
}

/**
 * Reads and validates an expectations file: the zod schema, then what the schema cannot say (unique
 * labels, min ≤ max, relations naming other witnesses of the file). Any problem is a
 * VisualExpectationsError naming the file.
 */
export async function loadExpectations(path: string): Promise<VisualExpectations> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    const missing = errorCode(error) === 'ENOENT'
    throw new VisualExpectationsError(
      missing ? `no visual expectations at ${path}` : `could not read the visual expectations ${path}`,
      path,
      { cause: error },
    )
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new VisualExpectationsError(`the visual expectations ${path} are not valid JSON`, path, { cause: error })
  }
  const parsed = VisualExpectationsSchema.safeParse(raw)
  if (!parsed.success) {
    throw new VisualExpectationsError(
      `the visual expectations ${path} do not match ${VISUAL_EXPECTATIONS_SCHEMA}: ${z.prettifyError(parsed.error)}`,
      path,
      { cause: parsed.error },
    )
  }
  const problems = findExpectationProblems(parsed.data)
  if (problems.length > 0) {
    throw new VisualExpectationsError(`the visual expectations ${path} are inconsistent: ${problems.join('; ')}`, path)
  }
  return parsed.data
}

/** What the schema cannot check: duplicate labels, empty ranges, relations to unknown witnesses or to oneself. */
export function findExpectationProblems(expectations: VisualExpectations): string[] {
  const problems: string[] = []
  const labels = new Set<string>()
  for (const w of expectations.witnesses) {
    if (labels.has(w.witness)) problems.push(`witness ${w.witness} appears twice`)
    labels.add(w.witness)
  }
  for (const w of expectations.witnesses) {
    for (const [name, range] of [
      ['contentCoverage', w.contentCoverage],
      ['aspect', w.aspect],
      ['meanAlphaOfContent', w.meanAlphaOfContent],
    ] as const) {
      if (range !== undefined && range.min > range.max) {
        problems.push(`witness ${w.witness}: ${name} min ${range.min} is above max ${range.max}`)
      }
    }
    for (const [relation, others] of [
      ['differsFrom', w.differsFrom],
      ['sameSilhouetteAs', w.sameSilhouetteAs],
    ] as const) {
      for (const other of others ?? []) {
        if (other === w.witness) problems.push(`witness ${w.witness}: ${relation} names the witness itself`)
        else if (!labels.has(other)) problems.push(`witness ${w.witness}: ${relation} names unknown witness ${other}`)
      }
    }
  }
  return problems
}

/**
 * Checks each witness's image (images is keyed by expectationKey) against its measures and
 * relations. A witness without image fails with "missing image"; a relation to a witness without
 * image, or to a label the file does not hold, fails too. `notInSession` holds the labels of the
 * witnesses the session does not render (another kind, another entity camera: wave 04): they get
 * no result, and the relations to them are not measured; the caller lists them apart, so nothing is
 * skipped silently.
 */
export function evaluateExpectations(
  expectations: VisualExpectations,
  images: ReadonlyMap<string, RgbaImage>,
  notInSession: ReadonlySet<string> = new Set(),
): ExpectationReport {
  const byLabel = new Map<string, VisualExpectation>()
  for (const w of expectations.witnesses) if (!byLabel.has(w.witness)) byLabel.set(w.witness, w)
  const stats = new Map<string, ImageStats>()
  const statsOf = (key: string, image: RgbaImage): ImageStats => {
    let s = stats.get(key)
    if (s === undefined) {
      s = imageStats(image)
      stats.set(key, s)
    }
    return s
  }

  const evaluated = expectations.witnesses.filter((w) => !notInSession.has(w.witness))
  const results = evaluated.map((w): ExpectationResult => {
    const target = witnessKey(w)
    const image = images.get(target)
    if (image === undefined) return { witness: w.witness, target, passed: false, failures: ['missing image'] }
    const failures = [
      ...measureFailures(w, statsOf(target, image)),
      ...relationFailures(w, image, byLabel, images, notInSession),
    ]
    return { witness: w.witness, target, passed: failures.length === 0, failures }
  })
  const passed = results.filter((r) => r.passed).length
  return { version: expectations.version, passed, failed: results.length - passed, results }
}

function measureFailures(w: VisualExpectation, s: ImageStats): string[] {
  const failures: string[] = []
  const inRange = (
    name: string,
    value: number | null,
    range: { min: number; max: number } | undefined,
    digits: number,
  ) => {
    if (range === undefined) return
    const bounds = `[${range.min}, ${range.max}]`
    if (value === null) failures.push(`${name} has no value (empty image) where ${bounds} is expected`)
    else if (value < range.min || value > range.max) failures.push(`${name} ${value.toFixed(digits)} outside ${bounds}`)
  }
  inRange('contentCoverage', s.contentCoverage, w.contentCoverage, 4)
  inRange('aspect', s.aspect, w.aspect, 4)
  inRange('meanAlphaOfContent', s.meanAlphaOfContent, w.meanAlphaOfContent, 4)

  const hue = w.dominantHue
  if (hue === null) {
    if (s.dominantHue !== null)
      failures.push(`dominantHue ${s.dominantHue.toFixed(1)}° where no dominant hue is expected`)
  } else if (hue !== undefined) {
    const expected = `${hue.degrees}° ± ${hue.tolerance}°`
    if (s.dominantHue === null) failures.push(`no dominant hue where ${expected} is expected`)
    else if (hueDistance(s.dominantHue, hue.degrees) > hue.tolerance) {
      failures.push(`dominantHue ${s.dominantHue.toFixed(1)}° outside ${expected}`)
    }
  }
  return failures
}

function relationFailures(
  w: VisualExpectation,
  image: RgbaImage,
  byLabel: ReadonlyMap<string, VisualExpectation>,
  images: ReadonlyMap<string, RgbaImage>,
  notInSession: ReadonlySet<string>,
): string[] {
  const failures: string[] = []
  /** The other witness's image, or why there is none (pushed as a failure). */
  const other = (relation: string, label: string): RgbaImage | null => {
    const o = byLabel.get(label)
    if (o === undefined) {
      failures.push(`${relation} names unknown witness ${label}`)
      return null
    }
    const img = images.get(witnessKey(o))
    if (img === undefined) failures.push(`${relation} ${label}: its image is missing`)
    return img ?? null
  }

  const inSession = (label: string) => !notInSession.has(label)
  for (const label of (w.differsFrom ?? []).filter(inSession)) {
    const img = other('differsFrom', label)
    if (img === null) continue
    const d = compareImages(image, img, DIFFERS.threshold)
    if (d.comparable && d.ratio < DIFFERS.minRatio) {
      failures.push(
        `same image as ${label}: ${percent(d.ratio)} of the pixels differ by more than ${DIFFERS.threshold}, ` +
          `at least ${percent(DIFFERS.minRatio)} expected`,
      )
    }
  }
  for (const label of (w.sameSilhouetteAs ?? []).filter(inSession)) {
    const img = other('sameSilhouetteAs', label)
    if (img === null) continue
    if (img.width !== image.width || img.height !== image.height) {
      failures.push(
        `silhouette not comparable with ${label}: ${image.width}×${image.height} and ${img.width}×${img.height} images`,
      )
      continue
    }
    const iou = silhouetteIoU(image, img)
    if (iou < SAME_SILHOUETTE_MIN_IOU) {
      failures.push(
        `silhouette differs from ${label}: intersection over union ${iou.toFixed(4)}, at least ${SAME_SILHOUETTE_MIN_IOU} expected`,
      )
    }
  }
  return failures
}

/** Distance between two hues in degrees, around the circle: 0 to 180. */
function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

function percent(ratio: number): string {
  return `${(ratio * 100).toFixed(2)} %`
}
