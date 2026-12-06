// The engine's checks of a rendered image (wave U5B). Synthetic images only.
// - Before 1.8 some inventory icons are opaque by nature: an automatic block item whose icon is the
//   flat sprite of an opaque texture filling the slot (lava, signs of 1.5.2). The agent says so with
//   the entry hint `opaqueSprite: true`, and `no_transparency` does not apply to that icon.
// - Before 1.6 the game's missing texture is not the magenta and black checkerboard but white paper
//   with black text (RenderEngine of 1.0–1.4: "missingtex"; TextureManager of 1.5: "missing" and
//   "texture" lines). `missing_texture` recognises it for those versions only: from 1.6 on, the
//   checks are the same as before.
import {
  DEFAULT_RENDER_SETTINGS,
  OPAQUE_SPRITE_HINT,
  type InventoryEntry,
  type JobRecord,
  type SessionManifest,
} from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { encodePng, pixelHash } from '../../src/imaging/index.ts'
import {
  checkRenderedImage,
  drawsPaperMissingTexture,
  qualityInputFor,
  qualityInputForJob,
} from '../../src/session/qualityChecks.ts'
import { fakeEntry } from '../../src/session/testing/index.ts'

const SIZE = 32
type Pixel = readonly [number, number, number, number]

/** An image of SIZE × SIZE filled by `pixel(x, y)` → [r, g, b, a]. */
function image(pixel: (x: number, y: number) => Pixel) {
  const data = new Uint8Array(SIZE * SIZE * 4)
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) data.set(pixel(x, y), (y * SIZE + x) * 4)
  }
  const decoded = { width: SIZE, height: SIZE, data }
  return { bytes: encodePng(decoded), announced: { width: SIZE, height: SIZE, pixelHash: pixelHash(decoded) } }
}

/** A flat sprite of an opaque texture filling the slot: orange noise, every pixel opaque (lava). */
const LAVA = image((x, y) => [200 + ((x * 7 + y * 3) % 40), 80 + ((x + y) % 30), 10, 255])

const settings = { ...DEFAULT_RENDER_SETTINGS, size: SIZE }
const hinted = (hints: InventoryEntry['renderHints']) => ({ entry: { renderHints: hints } })

describe('no_transparency', () => {
  it('fails an opaque icon without the hint, as before', () => {
    const result = checkRenderedImage(LAVA.bytes, qualityInputFor('inventory', settings, LAVA.announced))
    expect(result.failed).toEqual(['no_transparency'])
  })

  it('passes an opaque icon whose entry has the hint opaqueSprite: true', () => {
    const input = qualityInputFor('inventory', settings, LAVA.announced, hinted({ [OPAQUE_SPRITE_HINT]: true }))
    expect(input.opaqueSprite).toBe(true)
    expect(checkRenderedImage(LAVA.bytes, input).failed).toEqual([])
  })

  it('still applies to any other hint value and to block views and portraits', () => {
    for (const value of [false, 'true', 1, null]) {
      const input = qualityInputFor('inventory', settings, LAVA.announced, hinted({ [OPAQUE_SPRITE_HINT]: value }))
      expect(checkRenderedImage(LAVA.bytes, input).failed, String(value)).toContain('no_transparency')
    }
    for (const render of ['blockstate', 'entity'] as const) {
      const input = qualityInputFor(render, settings, LAVA.announced, hinted({ [OPAQUE_SPRITE_HINT]: true }))
      expect(input.opaqueSprite, render).toBeUndefined()
      expect(checkRenderedImage(LAVA.bytes, input).failed, render).toContain('no_transparency')
    }
  })

  it('keeps every other check of a hinted icon', () => {
    const input = qualityInputFor(
      'inventory',
      { ...settings, size: SIZE * 2 },
      { ...LAVA.announced, pixelHash: 'f'.repeat(64) },
      hinted({ [OPAQUE_SPRITE_HINT]: true }),
    )
    expect(checkRenderedImage(LAVA.bytes, input).failed).toEqual(['dimensions', 'pixel_hash_mismatch'])
  })
})

// ----- the missing texture before 1.6 ---------------------------------------------------------------

const CLEAR: Pixel = [0, 0, 0, 0]
const grey = (v: number): Pixel => [v, v, v, 255]
/** Planks lit face by face. */
const WOOD: readonly Pixel[] = [
  [190, 150, 90, 255],
  [150, 118, 70, 255],
  [110, 86, 50, 255],
]
/** Inside the drawn shape: a block icon seen from above, in three lit faces (top, left, right). */
const inShape = (x: number, y: number) => x >= 2 && x < 30 && y >= 2 && y < 30
const face = (x: number, y: number): number => (y < 12 ? 0 : x < 16 ? 1 : 2)
/** Black text lines of the 1.5 missing texture: every 6th row, broken into letters. */
const ink = (x: number, y: number) => y % 6 === 3 && x % 4 !== 0

/** The lockedchest of 1.5.2 (block 95, no texture): white paper lit in three faces, black text. */
const PAPER_BLOCK = image((x, y) =>
  !inShape(x, y) ? CLEAR : ink(x, y) ? grey(0) : grey([255, 162, 111][face(x, y)] ?? 0),
)

describe('missing_texture before 1.6', () => {
  const check = (picture: ReturnType<typeof image>, version: string | undefined) =>
    checkRenderedImage(
      picture.bytes,
      qualityInputFor('inventory', settings, picture.announced, version === undefined ? {} : { version }),
    )

  it('finds the white paper with black text of the old games', () => {
    const result = check(PAPER_BLOCK, '1.5.2')
    expect(result.failed).toEqual(['missing_texture'])
    expect(result.messages.join(' ')).toMatch(/missing texture of Minecraft before 1\.6/)
    expect(check(PAPER_BLOCK, '1.0').failed).toEqual(['missing_texture'])
  })

  it('is not looked for from 1.6 on, nor when the version is not known (the checks of before)', () => {
    for (const version of ['1.6.4', '1.7.10', '1.8', '1.21.11', '26.4-snapshot-1', undefined]) {
      expect(check(PAPER_BLOCK, version).failed, String(version)).toEqual([])
    }
  })

  it('leaves the right images of an old version alone', () => {
    const noise = (x: number, y: number) => (x * 13 + y * 7 + ((x * y) % 5) * 11) % 48
    const pictures = {
      // stone: grey noise, no black
      stone: image((x, y) => (inShape(x, y) ? grey(100 + noise(x, y)) : CLEAR)),
      // coal ore: grey noise with black specks (the paper is not flat)
      coal: image((x, y) => (!inShape(x, y) ? CLEAR : (x + y) % 9 === 0 ? grey(8) : grey(110 + noise(x, y)))),
      // flint: dark flat greys with black
      flint: image((x, y) => (!inShape(x, y) ? CLEAR : ink(x, y) ? grey(0) : grey([70, 55, 40][face(x, y)] ?? 0))),
      // snow: flat white faces, no black at all
      snow: image((x, y) => (inShape(x, y) ? grey([255, 204, 153][face(x, y)] ?? 0) : CLEAR)),
      // a coloured sign with black text
      sign: image((x, y) => (!inShape(x, y) ? CLEAR : ink(x, y) ? grey(0) : (WOOD[face(x, y)] ?? CLEAR))),
      // obsidian: mostly black
      obsidian: image((x, y) => (!inShape(x, y) ? CLEAR : (x * y) % 7 === 0 ? grey(60) : grey(10))),
    }
    for (const [name, picture] of Object.entries(pictures)) {
      expect(check(picture, '1.5.2').failed, name).toEqual([])
    }
  })

  it('keeps the checkerboard of the later games', () => {
    const board = image((x, y) => (((x >> 3) + (y >> 3)) % 2 === 0 ? [248, 0, 248, 255] : [0, 0, 0, 255]))
    expect(check(board, '1.5.2').failed).toContain('missing_texture')
    expect(check(board, '1.8').failed).toContain('missing_texture')
  })

  it('knows which versions draw the paper', () => {
    for (const version of ['1.0', '1.2.5', '1.4.7', '1.5', '1.5.2', 'b1.7.3', 'a1.2.6']) {
      expect(drawsPaperMissingTexture(version), version).toBe(true)
    }
    for (const version of ['1.6', '1.6.4', '1.7.2', '1.10.2', '1.21.11', '26.4-snapshot-1', '13w16a', '']) {
      expect(drawsPaperMissingTexture(version), version).toBe(false)
    }
  })
})

describe('qualityInputForJob', () => {
  const lava = fakeEntry({ kind: 'item', id: 'minecraft:lava', renderHints: { [OPAQUE_SPRITE_HINT]: true } })
  const lavaBlock = fakeEntry({ kind: 'block', id: 'minecraft:lava', renderHints: { [OPAQUE_SPRITE_HINT]: true } })
  const stone = fakeEntry({ kind: 'item', id: 'minecraft:stone' })
  const manifestOf = (version: string): Pick<SessionManifest, 'settings' | 'enumeration' | 'request'> => ({
    settings,
    request: { version, kinds: ['inventory', 'blockstate'], filter: null, settings },
    enumeration: { kinds: ['item', 'block'], includeVariants: true, entries: [stone, lavaBlock, lava] },
  })
  const manifest = manifestOf('1.5.2')
  const job = (render: JobRecord['render'], id: string): Pick<JobRecord, 'render' | 'id' | 'variant' | 'result'> => ({
    render,
    id,
    variant: null,
    result: {
      width: SIZE,
      height: SIZE,
      pixelHash: LAVA.announced.pixelHash,
      scale: { pixelsPerBlock: 16 },
      contentBox: { x: 0, y: 0, w: SIZE, h: SIZE },
      durationMs: 1,
      warnings: [],
    },
  })

  it('reads the hint of the entry a job of the manifest renders, its version and what was announced', () => {
    const input = qualityInputForJob(job('inventory', 'minecraft:lava'), manifest)
    expect(input).toMatchObject({ render: 'inventory', size: SIZE, opaqueSprite: true, paperMissingTexture: true })
    expect(input.announced).toEqual({ width: SIZE, height: SIZE, pixelHash: LAVA.announced.pixelHash })
    expect(checkRenderedImage(LAVA.bytes, input).failed).toEqual([])
    expect(qualityInputForJob(job('inventory', 'minecraft:lava'), manifestOf('1.8.9')).paperMissingTexture).toBe(
      undefined,
    )
  })

  it('gives no hint to another entry, a block view, or a manifest without enumeration', () => {
    expect(qualityInputForJob(job('inventory', 'minecraft:stone'), manifest).opaqueSprite).toBeUndefined()
    expect(qualityInputForJob(job('blockstate', 'minecraft:lava'), manifest).opaqueSprite).toBeUndefined()
    const none = qualityInputForJob(job('inventory', 'minecraft:lava'), { ...manifest, enumeration: null })
    expect(none.opaqueSprite).toBeUndefined()
    expect(checkRenderedImage(LAVA.bytes, none).failed).toEqual(['no_transparency'])
  })
})
