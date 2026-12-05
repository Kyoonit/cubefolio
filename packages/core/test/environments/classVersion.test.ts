// The Java release a mod's classes need (wave U6B, D-221): class file headers (JVM specification 4.1).
import { describe, expect, it } from 'vitest'
import { classFileMajor, highestClassVersion } from '../../src/environments/classVersion.ts'

const header = (major: number, minor = 0) =>
  Uint8Array.from([0xca, 0xfe, 0xba, 0xbe, minor >> 8, minor & 0xff, major >> 8, major & 0xff, 0, 1])

describe('classFileMajor', () => {
  it('reads the major version after the magic number', () => {
    expect(classFileMajor(header(52))).toBe(52)
    expect(classFileMajor(header(65, 0xffff))).toBe(65)
    expect(classFileMajor(header(69).subarray(0, 8))).toBe(69)
  })

  it('reads it at the start of a view into a larger buffer', () => {
    const buffer = new Uint8Array(20)
    buffer.set(header(61), 7)
    expect(classFileMajor(buffer.subarray(7))).toBe(61)
  })

  it('returns null for bytes that are not a class file', () => {
    expect(classFileMajor(new Uint8Array())).toBeNull()
    expect(classFileMajor(header(52).subarray(0, 7))).toBeNull()
    expect(classFileMajor(Uint8Array.from([0x50, 0x4b, 3, 4, 0, 0, 0, 52]))).toBeNull()
  })
})

describe('highestClassVersion', () => {
  it('names the class with the highest major and its Java release', () => {
    expect(
      highestClassVersion([
        { name: 'a/A.class', major: 52 },
        { name: 'b/B.class', major: 65 },
        { name: 'c/C.class', major: 61 },
      ]),
    ).toEqual({ classMajor: 65, java: 21, file: 'b/B.class' })
  })

  it('counts the classes of nested jars, named after their jar', () => {
    expect(
      highestClassVersion([
        { name: 'a/A.class', major: 61 },
        { name: 'META-INF/jars/lib.jar!/x/Y.class', major: 69 },
      ]),
    ).toEqual({ classMajor: 69, java: 25, file: 'META-INF/jars/lib.jar!/x/Y.class' })
  })

  it('ignores module-info.class and multi-release classes, at the root or in a nested jar', () => {
    expect(
      highestClassVersion([
        { name: 'a/A.class', major: 52 },
        { name: 'module-info.class', major: 53 },
        { name: 'META-INF/versions/9/module-info.class', major: 53 },
        { name: 'META-INF/versions/17/a/A.class', major: 61 },
        { name: 'META-INF/jars/lib.jar!/module-info.class', major: 65 },
        { name: 'META-INF/jars/lib.jar!/META-INF/versions/21/x/Y.class', major: 65 },
        { name: 'META-INF/jars/lib.jar!/x/Y.class', major: 52 },
      ]),
    ).toEqual({ classMajor: 52, java: 8, file: 'META-INF/jars/lib.jar!/x/Y.class' })
  })

  it('breaks ties by the first path in code-unit order, whatever the order of the entries', () => {
    const entries = [
      { name: 'z/Z.class', major: 61 },
      { name: 'a/A.class', major: 61 },
      { name: 'm/M.class', major: 61 },
    ]
    expect(highestClassVersion(entries)?.file).toBe('a/A.class')
    expect(highestClassVersion([...entries].reverse())?.file).toBe('a/A.class')
  })

  it('skips what is no class: unread headers, other files, majors below 45; caps majors above 255', () => {
    expect(highestClassVersion([])).toBeNull()
    expect(
      highestClassVersion([
        { name: 'a/A.class', major: null },
        { name: 'b/B.txt', major: 70 },
        { name: 'c/C.class', major: 44 },
      ]),
    ).toBeNull()
    expect(highestClassVersion([{ name: 'a/A.class', major: 0xffff }])).toEqual({
      classMajor: 255,
      java: 211,
      file: 'a/A.class',
    })
  })
})
