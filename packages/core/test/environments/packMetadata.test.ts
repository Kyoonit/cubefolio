// pack.mcmeta as Cubefolio keeps it (wave U6A, D-212): every form the game of some version reads —
// pack_format, supported_formats (an int, a pair, {min_inclusive, max_inclusive}), min_format and
// max_format (an int, [major], [major, minor]), overlays, filter — kept as declared; anything the
// record cannot hold exactly is refused with the field named.
import { describe, expect, it } from 'vitest'
import { ANY_MINOR, PackMetadataError, parsePackMetadata } from '../../src/environments/packMetadata.ts'
import { mcmeta } from './packFixtures.ts'

const parse = (text: string) => parsePackMetadata(Buffer.from(text, 'utf8'))
const refusal = (text: string | Uint8Array) => {
  try {
    parsePackMetadata(typeof text === 'string' ? Buffer.from(text, 'utf8') : text)
  } catch (error) {
    if (error instanceof PackMetadataError) return { code: error.code, field: error.field }
    throw error
  }
  throw new Error('pack.mcmeta was accepted')
}
const range = (min: number, max: number, minMinor = 0, maxMinor = 0) => ({
  min: { major: min, minor: minMinor },
  max: { major: max, minor: maxMinor },
})

describe('pack.mcmeta', () => {
  it('reads a pack of 1.20.1: pack_format alone, nothing else', () => {
    expect(parse(mcmeta({ pack_format: 15 }))).toEqual({
      description: 'A test pack',
      packFormat: 15,
      supportedFormats: null,
      formatRange: null,
      overlays: [],
      filter: [],
    })
  })

  it('reads supported_formats in its three forms', () => {
    expect(parse(mcmeta({ pack_format: 18, supported_formats: 22 })).supportedFormats).toEqual(range(22, 22))
    expect(parse(mcmeta({ pack_format: 18, supported_formats: [18, 34] })).supportedFormats).toEqual(range(18, 34))
    expect(
      parse(mcmeta({ pack_format: 18, supported_formats: { min_inclusive: 16, max_inclusive: 46 } })).supportedFormats,
    ).toEqual(range(16, 46))
    // "Every future version": kept within the contract's bound, same answer for every real format.
    expect(parse(mcmeta({ pack_format: 34, supported_formats: [34, 2147483647] })).supportedFormats).toEqual(
      range(34, 1_000_000),
    )
  })

  it('reads min_format and max_format of 1.21.9: a max without minor is any minor', () => {
    const metadata = parse(mcmeta({ min_format: 69, max_format: 75 }))
    expect(metadata.packFormat).toBeNull()
    expect(metadata.formatRange).toEqual(range(69, 75, 0, ANY_MINOR))
    expect(parse(mcmeta({ min_format: [69], max_format: [97, 1] })).formatRange).toEqual(range(69, 97, 0, 1))
    expect(parse(mcmeta({ min_format: [97, 1, 5], max_format: [97] })).formatRange).toEqual(range(97, 97, 1, ANY_MINOR))
  })

  it('reads overlays and filter patterns as declared', () => {
    const metadata = parse(
      mcmeta(
        { pack_format: 18, supported_formats: [18, 75] },
        {
          overlays: {
            entries: [
              { directory: 'ov_old', formats: [18, 34] },
              { directory: 'ov-new.1', formats: [34, 64], min_format: 34, max_format: [75, 0] },
              { directory: 'bare' },
            ],
          },
          filter: { block: [{ namespace: 'minecraft', path: 'textures/block/' }, { path: '\\.png$' }, {}] },
        },
      ),
    )
    expect(metadata.overlays).toEqual([
      { directory: 'ov_old', formats: range(18, 34), formatRange: null },
      { directory: 'ov-new.1', formats: range(34, 64), formatRange: range(34, 75) },
      { directory: 'bare', formats: null, formatRange: null },
    ])
    expect(metadata.filter).toEqual([
      { namespace: 'minecraft', path: 'textures/block/' },
      { namespace: null, path: '\\.png$' },
      { namespace: null, path: null },
    ])
  })

  it('keeps overlay folders in upper case, as the game reads them (OverlayMetadataSection.DIR_PATTERN)', () => {
    const overlays = { overlays: { entries: [{ directory: 'Upper_1.21-b', formats: 18 }] } }
    const metadata = parsePackMetadata(Buffer.from(mcmeta({ pack_format: 18 }, overlays), 'utf8'))
    expect(metadata.overlays[0]?.directory).toBe('Upper_1.21-b')
  })

  it('reads a text component description as plain text, bounded', () => {
    const component = { text: 'Faith', extra: [{ text: 'ful ' }, '32x', { extra: [{ text: '!', bold: true }] }] }
    expect(parse(mcmeta({ pack_format: 34, description: component })).description).toBe('Faithful 32x!')
    expect(parse(mcmeta({ pack_format: 34, description: [{ text: 'a' }, 'b', 7] })).description).toBe('ab7')
    expect(parse(mcmeta({ pack_format: 34, description: 'x'.repeat(5000) })).description).toHaveLength(1000)
    // Nested 50 000 levels deep: read without recursion, the text beyond 64 levels is not taken.
    const levels = 50_000
    const deep = `${'{"extra":['.repeat(levels)}{"text":"deep"}${']}'.repeat(levels)}`
    expect(parse(`{"pack":{"pack_format":34,"description":${deep}}}`).description).toBe('')
  })

  it('tolerates a byte order mark', () => {
    const text = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(mcmeta({ pack_format: 6 }), 'utf8')])
    expect(parsePackMetadata(text).packFormat).toBe(6)
  })

  it('refuses what it cannot keep as declared, naming the field', () => {
    expect(refusal('{ "pack": ')).toEqual({ code: 'not-json', field: null })
    expect(refusal('[1, 2]')).toEqual({ code: 'no-pack-section', field: null })
    expect(refusal('{ "overlays": {} }')).toEqual({ code: 'no-pack-section', field: 'pack' })
    expect(refusal(Buffer.alloc(1024 * 1024 + 1, 0x20))).toEqual({ code: 'too-large', field: null })
    expect(refusal(JSON.stringify({ pack: { pack_format: 15 } }))).toEqual({
      code: 'invalid-field',
      field: 'pack.description',
    })
    expect(refusal(mcmeta({ pack_format: -1 }))).toMatchObject({ field: 'pack.pack_format' })
    expect(refusal(mcmeta({ pack_format: 15.5 }))).toMatchObject({ field: 'pack.pack_format' })
    expect(refusal(mcmeta({ pack_format: '15' }))).toMatchObject({ field: 'pack.pack_format' })
    expect(refusal(mcmeta({ pack_format: 18, supported_formats: [34, 18] }))).toMatchObject({
      field: 'pack.supported_formats',
    })
    expect(refusal(mcmeta({ pack_format: 18, supported_formats: [18, 22, 34] }))).toMatchObject({
      field: 'pack.supported_formats',
    })
    expect(refusal(mcmeta({ min_format: 69 }))).toMatchObject({ field: 'pack.max_format' })
    expect(refusal(mcmeta({ min_format: 75, max_format: 69 }))).toMatchObject({ field: 'pack.min_format' })
    expect(refusal(mcmeta({ min_format: [], max_format: 69 }))).toMatchObject({ field: 'pack.min_format' })
    expect(refusal(mcmeta({ pack_format: 18 }, { overlays: { entries: [{ directory: '../up' }] } }))).toMatchObject({
      field: 'overlays.entries[0].directory',
    })
    expect(refusal(mcmeta({ pack_format: 18 }, { overlays: { entries: [{ directory: 'a b' }] } }))).toMatchObject({
      field: 'overlays.entries[0].directory',
    })
    expect(refusal(mcmeta({ pack_format: 18 }, { filter: { block: 'x' } }))).toMatchObject({ field: 'filter.block' })
    expect(refusal(mcmeta({ pack_format: 18 }, { filter: { block: [{ path: 5 }] } }))).toMatchObject({
      field: 'filter.block[0].path',
    })
  })
})
