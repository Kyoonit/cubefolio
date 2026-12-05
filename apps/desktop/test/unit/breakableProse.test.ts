// Prose that holds paths or ids (U6B R-3): the words stay whole, the paths are marked so that a line may
// break after their separators, never inside a word.
import { describe, expect, it } from 'vitest'
import { prosePieces } from '../../src/renderer/components/breakableProse.ts'

describe('prosePieces (U6B R-3)', () => {
  it('marks the tokens with a path or id separator, keeps the other words as text', () => {
    expect(
      prosePieces(
        'missing model rubytools:item/lens; missing texture assets/minecraft/textures/trims/items/leggings_trim_quartz.png',
      ),
    ).toEqual([
      { text: 'missing model ', path: false },
      { text: 'rubytools:item/lens;', path: true },
      { text: ' missing texture ', path: false },
      { text: 'assets/minecraft/textures/trims/items/leggings_trim_quartz.png', path: true },
    ])
  })

  it('leaves plain prose, hyphenated words and sentence dots alone', () => {
    expect(prosePieces('Drawn by the game code: a well-known image.')).toEqual([
      { text: 'Drawn by the game code: a well-known image.', path: false },
    ])
  })

  it('marks Windows paths and keeps the spaces between pieces', () => {
    expect(prosePieces('kept in <data>\\mods\\a.jar  now')).toEqual([
      { text: 'kept in ', path: false },
      { text: '<data>\\mods\\a.jar', path: true },
      { text: '  now', path: false },
    ])
  })

  it('gives nothing for an empty text', () => {
    expect(prosePieces('')).toEqual([])
  })
})
