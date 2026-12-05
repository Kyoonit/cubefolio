// The engine's checks of every image an agent announced as rendered (docs/RENDERING_GUIDE.md,
// section 11; wave 03, section 6.5). A failed check makes the job `failed` with source `quality`;
// the session moves the image to rejected/ for diagnosis, never into a collection.
import { readFile } from 'node:fs/promises'
import {
  MISSING_TEXTURE_LIMIT,
  OPAQUE_SPRITE_HINT,
  QUALITY_CHECKS,
  paddingPixels,
  type InventoryEntry,
  type JobRecord,
  type QualityCheck,
  type RenderSettings,
  type RenderType,
  type SessionManifest,
} from '@mas/contracts'
import { decodePng, imageStats, pixelHash, PngError, type ImageStats, type RgbaImage } from '../imaging/index.ts'
import { ENTRY_KIND_FOR_RENDER } from './renderPlan.ts'

export interface QualityInput {
  readonly render: RenderType
  /** The requested canvas size: the image must be size × size. */
  readonly size: number
  /** What the agent's `rendered` answer announced, or null to check the file alone. */
  readonly announced: { readonly width: number; readonly height: number; readonly pixelHash: string } | null
  /**
   * Entity portraits: the requested padding in pixels. The content must stay inside it
   * (`outside_margin`), one pixel of tolerance for the antialiased edge. Absent: not checked.
   */
  readonly padding?: number
  /**
   * Inventory icons whose entry has the hint `opaqueSprite: true` (OPAQUE_SPRITE_HINT): an icon
   * without transparency is right, so `no_transparency` does not run. Absent: checked as always.
   */
  readonly opaqueSprite?: true
  /**
   * Versions before 1.6 (drawsPaperMissingTexture): their missing texture is white paper with black
   * text, which `missing_texture` also looks for. Absent: only the checkerboard of later versions.
   */
  readonly paperMissingTexture?: true
}

/** What is known of the image beyond its settings; each part is optional. */
export interface QualityContext {
  /** The entry the image renders, for its render hints. */
  readonly entry?: Pick<InventoryEntry, 'renderHints'> | null
  /** The Minecraft version of the session, for the look of its missing texture. */
  readonly version?: string
}

/**
 * Whether a version draws its missing texture as white paper with black text rather than the
 * magenta and black checkerboard: releases 1.0 to 1.5.x (RenderEngine of 1.0–1.4 writes
 * "missingtex" once on a white 64×64 image, TextureManager of 1.5 repeats "missing" and "texture"
 * lines on it), and the alphas and betas before them. 1.6 drew the checkerboard (TextureUtil), as
 * every later version does. A snapshot id (13w16a) is not recognised: checked as a later version.
 */
export function drawsPaperMissingTexture(version: string): boolean {
  return /^1\.[0-5](\.\d+)?$/.test(version) || /^[ab]1\.\d/.test(version)
}

/** Pixels the content of a portrait may reach into its margin: the antialiased edge. */
export const MARGIN_TOLERANCE = 1

/**
 * The checks of one image of a session with its settings: the size, what the agent announced, for
 * an entity portrait the padding in final pixels (so that `outside_margin` runs), and from the
 * context (wave U5B) an inventory icon's `opaqueSprite` hint and the old missing texture.
 */
export function qualityInputFor(
  render: RenderType,
  settings: Pick<RenderSettings, 'size' | 'padding'>,
  announced: QualityInput['announced'],
  context: QualityContext = {},
): QualityInput {
  return {
    render,
    size: settings.size,
    announced,
    ...(render === 'entity' ? { padding: paddingPixels(settings.size, settings.padding.entity) } : {}),
    ...(render === 'inventory' && context.entry?.renderHints[OPAQUE_SPRITE_HINT] === true
      ? { opaqueSprite: true as const }
      : {}),
    ...(context.version !== undefined && drawsPaperMissingTexture(context.version)
      ? { paperMissingTexture: true as const }
      : {}),
  }
}

/** The entries of an enumeration by render key, built once per entries array. */
const entriesByKey = new WeakMap<readonly InventoryEntry[], ReadonlyMap<string, InventoryEntry>>()

const entryKey = (kind: string, id: string, variant: string | null): string => JSON.stringify([kind, id, variant])

function entryOf(
  job: Pick<JobRecord, 'render' | 'id' | 'variant'>,
  enumeration: SessionManifest['enumeration'],
): InventoryEntry | null {
  if (enumeration === null) return null
  let byKey = entriesByKey.get(enumeration.entries)
  if (byKey === undefined) {
    byKey = new Map(enumeration.entries.map((entry) => [entryKey(entry.kind, entry.id, entry.variant), entry]))
    entriesByKey.set(enumeration.entries, byKey)
  }
  return byKey.get(entryKey(ENTRY_KIND_FOR_RENDER[job.render], job.id, job.variant)) ?? null
}

/**
 * The checks of a job of a session manifest, when its entry is not at hand (`render check`, a
 * resumed session): the entry comes from the manifest's enumeration, the version from its request,
 * what was announced from the job's result (null when the job has none).
 */
export function qualityInputForJob(
  job: Pick<JobRecord, 'render' | 'id' | 'variant' | 'result'>,
  manifest: Pick<SessionManifest, 'settings' | 'enumeration' | 'request'>,
): QualityInput {
  const announced =
    job.result === null ? null : { width: job.result.width, height: job.result.height, pixelHash: job.result.pixelHash }
  return qualityInputFor(job.render, manifest.settings, announced, {
    entry: entryOf(job, manifest.enumeration),
    version: manifest.request.version,
  })
}

export interface QualityResult {
  /** Failed checks, in the order of QUALITY_CHECKS; empty when the image passed. */
  readonly failed: readonly QualityCheck[]
  /** Measures of the image, or null when it could not be read. */
  readonly stats: ImageStats | null
  /** The pixel hash recomputed from the file, or null when it could not be read. */
  readonly pixelHash: string | null
  /** One English sentence per problem found. */
  readonly messages: readonly string[]
}

/** Checks a rendered PNG file's bytes; null means the file does not exist (`missing_file`). */
export function checkRenderedImage(bytes: Uint8Array | null, input: QualityInput): QualityResult {
  if (bytes === null) {
    return { failed: ['missing_file'], stats: null, pixelHash: null, messages: ['The rendered file does not exist.'] }
  }
  let image: RgbaImage
  try {
    image = decodePng(bytes)
  } catch (error) {
    if (!(error instanceof PngError)) throw error
    return {
      failed: ['unreadable_png'],
      stats: null,
      pixelHash: null,
      messages: [`The rendered file is not a readable PNG: ${error.message}`],
    }
  }

  const hash = pixelHash(image)
  const stats = imageStats(image)
  const found = new Set<QualityCheck>()
  const messages: string[] = []
  const fail = (check: QualityCheck, message: string): void => {
    found.add(check)
    messages.push(message)
  }

  const { width, height } = image
  const { size, announced } = input
  if (width !== size || height !== size) {
    fail('dimensions', `The image is ${width}×${height} pixels, the request asked for ${size}×${size}.`)
  }
  if (announced !== null && (announced.width !== width || announced.height !== height)) {
    fail(
      'dimensions',
      `The image is ${width}×${height} pixels, the agent announced ${announced.width}×${announced.height}.`,
    )
  }
  if (announced !== null && announced.pixelHash !== hash) {
    fail('pixel_hash_mismatch', `The pixel hash of the file is ${hash}, the agent announced ${announced.pixelHash}.`)
  }
  if (stats.contentPixels === 0) {
    fail('empty', 'The image is fully transparent.')
  }
  if (input.render !== 'inventory' && stats.touchesBorder) {
    fail('clipped', 'The content touches the edge of the image, so the view is probably cut off.')
  }
  const box = stats.contentBox
  if (input.render === 'entity' && input.padding !== undefined && box !== null && !stats.touchesBorder) {
    const inner = input.padding - MARGIN_TOLERANCE
    const outer = size - input.padding + MARGIN_TOLERANCE
    if (box.x < inner || box.y < inner || box.x + box.w > outer || box.y + box.h > outer) {
      fail(
        'outside_margin',
        `The content (${box.x}, ${box.y}, ${box.w}×${box.h}) reaches into the margin of ${input.padding} pixels.`,
      )
    }
  }
  if (stats.missingTextureRatio > MISSING_TEXTURE_LIMIT) {
    fail(
      'missing_texture',
      `${percent(stats.missingTextureRatio)} of the content is the missing-texture checkerboard ` +
        `(limit ${percent(MISSING_TEXTURE_LIMIT)}).`,
    )
  }
  const paper = input.paperMissingTexture === true ? paperAndInk(image) : null
  if (paper !== null) {
    fail(
      'missing_texture',
      `The image looks like the missing texture of Minecraft before 1.6: flat white paper with ` +
        `${percent(paper.ink)} of black text, and no colour.`,
    )
  }
  // Lost transparency shows as a fully opaque canvas. A translucent sprite that fills its slot
  // (a stained glass pane icon) has no alpha-0 pixel yet is right, so only an image where every
  // pixel is opaque fails. An icon the agent hinted as drawn opaque by the game (D-189) is not.
  if (input.opaqueSprite !== true && stats.transparentPixels === 0 && fullyOpaque(image)) {
    fail('no_transparency', 'Every pixel of the image is opaque: the transparency was lost.')
  }

  return { failed: QUALITY_CHECKS.filter((check) => found.has(check)), stats, pixelHash: hash, messages }
}

/**
 * The look of the missing texture before 1.6 (drawsPaperMissingTexture), measured on the pixels of
 * at least half alpha: no colour (each pixel's channels within 2), some pure black (the text, at
 * most 16), and the rest a bright paper of a few flat tones (a white texture lit face by face, as
 * the game shades a block or an item). Each bound has a wide margin on both sides: the lockedchest
 * of 1.5.2 (block 95, no texture) measures 100% neutral, 7.5% ink, a paper of 166 on average whose
 * 4 main tones cover 93%; the closest right images rendered by 1.7.10 to 26.3 (about 20,500
 * distinct) are dark (flint, black glass: paper under 100) or shaded in many tones (skeleton horse,
 * rabbit: 4 main tones under 82%).
 */
export const PAPER_MISSING_TEXTURE = {
  /** Share of pixels with no colour, at least. */
  neutral: 0.995,
  /** Share of black text pixels, in this range. */
  ink: { min: 0.005, max: 0.3 },
  /** Mean brightness of the paper (the other pixels), at least. */
  paperBrightness: 140,
  /** Share of the paper covered by its 4 most frequent tones, at least. */
  flatPaper: 0.85,
} as const

/** The measures of an image with the look of the old missing texture, or null when it has not. */
export function paperAndInk(image: RgbaImage): { readonly ink: number } | null {
  const { data } = image
  let content = 0
  let colored = 0
  let ink = 0
  let brightness = 0
  const tones = new Map<number, number>()
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] as number
    if (a < 128) continue
    const r = data[i] as number
    const g = data[i + 1] as number
    const b = data[i + 2] as number
    content++
    const max = Math.max(r, g, b)
    if (max - Math.min(r, g, b) > 2) colored++
    if (max <= 16) {
      ink++
      continue
    }
    brightness += max
    const tone = ((r << 24) | (g << 16) | (b << 8) | a) >>> 0
    tones.set(tone, (tones.get(tone) ?? 0) + 1)
  }
  const paper = content - ink
  if (content === 0 || paper === 0) return null
  const limits = PAPER_MISSING_TEXTURE
  const inkShare = ink / content
  const flat =
    [...tones.values()]
      .sort((x, y) => y - x)
      .slice(0, 4)
      .reduce((sum, n) => sum + n, 0) / paper
  const looksLikePaper =
    1 - colored / content >= limits.neutral &&
    inkShare >= limits.ink.min &&
    inkShare <= limits.ink.max &&
    brightness / paper >= limits.paperBrightness &&
    flat >= limits.flatPaper
  return looksLikePaper ? { ink: inkShare } : null
}

function fullyOpaque(image: RgbaImage): boolean {
  const { data } = image
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) return false
  }
  return true
}

/**
 * Reads and checks a rendered PNG file. A path where no file exists (absent, or a folder) gives
 * `missing_file`; any other read error (permissions, disk) is thrown, as it is not the image's fault.
 */
export async function checkRenderedFile(path: string, input: QualityInput): Promise<QualityResult> {
  let bytes: Uint8Array | null
  try {
    bytes = await readFile(path)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'ENOTDIR' && code !== 'EISDIR') throw error
    bytes = null
  }
  const result = checkRenderedImage(bytes, input)
  if (bytes !== null) return result
  return { ...result, messages: [`No rendered file at ${path}.`] }
}

function percent(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`
}
