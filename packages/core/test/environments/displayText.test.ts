// Text a mod jar gives, shown to the user (U6B review P3): bidirectional controls such as U+202E and
// invisible characters removed from names, escaped in values kept as the jar gives them.
import { describe, expect, it } from 'vitest'
import { showInvisible, stripInvisible } from '../../src/environments/displayText.ts'

describe('the text of a mod shown to the user', () => {
  it('removes bidirectional and invisible characters from a name, replaces control characters', () => {
    expect(stripInvisible('Gems\u202Egpj.exe')).toBe('Gemsgpj.exe')
    expect(stripInvisible('a\u200Bb\u2066c\u2069d\uFEFF\u061C')).toBe('abcd')
    expect(stripInvisible('a\tb\u0085c\u2028d')).toBe('a b cd')
    expect(stripInvisible('a\nb\tc', ['\n'])).toBe('a\nb c')
    expect(stripInvisible('Ünïcödé 名前 ✓')).toBe('Ünïcödé 名前 ✓')
  })

  it('escapes them in a value shown as the jar gives it', () => {
    expect(showInvisible('1.0\u202E')).toBe('1.0<U+202E>')
    expect(showInvisible('>=1.0\u0000 \u200F')).toBe('>=1.0<U+0000> <U+200F>')
    expect(showInvisible('1.21.4+build.7')).toBe('1.21.4+build.7')
  })
})
