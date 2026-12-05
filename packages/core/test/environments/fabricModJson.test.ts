// fabric.mod.json as Cubefolio keeps it (wave U6B, D-220). Every "loader:" case below was run through
// Fabric Loader 0.20.1 itself (ModMetadataParser.parseMetadata on the same bytes, 2026-12-05): a file the
// loader accepts is read with the same values, a file it refuses is refused. Where Cubefolio is
// stricter (the record cannot hold the file exactly), the test says so.
import { FabricModMetadataSchema } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import {
  FabricModJsonError,
  MAX_FABRIC_MOD_JSON_BYTES,
  parseFabricModJson,
} from '../../src/environments/fabricModJson.ts'

const bytes = (text: string) => new TextEncoder().encode(text)
const parse = (text: string | Uint8Array) => parseFabricModJson(typeof text === 'string' ? bytes(text) : text)
const refusal = (text: string | Uint8Array) => {
  try {
    parse(text)
  } catch (error) {
    if (error instanceof FabricModJsonError) return { code: error.code, field: error.field }
    throw error
  }
  throw new Error('fabric.mod.json was accepted')
}
const mod = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ schemaVersion: 1, id: 'demo', version: '1.0.0', ...extra })
const base = (extra = '') => `{"schemaVersion":1,"id":"demo","version":"1.0.0"${extra}}`

describe('fabric.mod.json', () => {
  it('reads a minimal file with the defaults of the contract', () => {
    const read = parse(mod())
    expect(read).toEqual({
      id: 'demo',
      version: '1.0.0',
      name: null,
      description: '',
      environment: '*',
      depends: {},
      recommends: {},
      suggests: {},
      breaks: {},
      conflicts: {},
      provides: [],
      jars: [],
      entrypoints: [],
      mixins: 0,
    })
    expect(FabricModMetadataSchema.safeParse(read).success).toBe(true)
  })

  it('reads a Fabric API-like file: every dependency kind, provides, jars, entrypoints, mixins', () => {
    const read = parse(
      mod({
        id: 'fabric-api',
        version: '0.92.2+1.20.1',
        name: 'Fabric API',
        description: 'Core API module.\r\nSecond line.',
        environment: 'CLIENT',
        depends: { fabricloader: '>=0.14.22', minecraft: ['>=1.20 <1.21', '1.21.x'], java: '>=17' },
        recommends: { modmenu: '*' },
        suggests: { sodium: '*' },
        breaks: { optifabric: '<1.13.0' },
        conflicts: { other: '*' },
        provides: ['fabric'],
        jars: [
          { file: 'META-INF/jars/fabric-api-base.jar' },
          { file: 'META-INF/jars/readme.txt' },
          { file: 'META-INF/jars/fabric-api-base.jar' },
        ],
        entrypoints: { main: ['a.B'], client: [{ value: 'a.C', adapter: 'kotlin' }], 'fabric-datagen': [] },
        mixins: ['a.mixins.json', { config: 'b.mixins.json', environment: 'client' }, 5],
        authors: ['FabricMC', { name: 'Someone', contact: { homepage: 'https://example.org' } }],
        contact: { sources: 'https://example.org' },
        license: ['Apache-2.0'],
        icon: { 16: 'a.png', 32: 'b.png' },
        custom: { 'fabric-api:module-lifecycle': 'stable', n: 1.5 },
        $schema: 'https://example.org/schema.json',
      }),
    )
    expect(read).toEqual({
      id: 'fabric-api',
      version: '0.92.2+1.20.1',
      name: 'Fabric API',
      description: 'Core API module.\nSecond line.',
      environment: 'client',
      depends: { fabricloader: ['>=0.14.22'], minecraft: ['>=1.20 <1.21', '1.21.x'], java: ['>=17'] },
      recommends: { modmenu: ['*'] },
      suggests: { sodium: ['*'] },
      breaks: { optifabric: ['<1.13.0'] },
      conflicts: { other: ['*'] },
      provides: ['fabric'],
      // ModDiscoverer.isValidNestedJarEntry: an entry that is not a .jar is never loaded; the same jar twice is one.
      jars: ['META-INF/jars/fabric-api-base.jar'],
      entrypoints: ['client', 'fabric-datagen', 'main'],
      // The number is a warning in the loader ("Invalid mixin entry type"), skipped.
      mixins: 2,
    })
  })

  describe('reads JSON as the loader does (its strict JsonReader)', () => {
    it('loader: accepts a leading byte order mark, keywords in any case, raw control characters, escapes, trailing content', () => {
      expect(parse('﻿' + base()).id).toBe('demo')
      expect(parse(base(',"custom":{"a":TRUE,"b":Null,"c":fAlSe}')).id).toBe('demo')
      expect(parse(base(',"name":"a\tb"')).name).toBe('a b')
      expect(parse(base(`,"name":"a\\'b\\u0041"`)).name).toBe("a'bA")
      expect(parse(base() + ' garbage ][').id).toBe('demo')
    })

    it('loader: refuses comments, single quotes, unquoted keys, trailing commas, leading zeros, infinities, an empty file, a root that is no object', () => {
      for (const text of [
        '{"schemaVersion":1, /* c */ "id":"demo","version":"1.0.0"}',
        `{'schemaVersion':1,"id":"demo","version":"1.0.0"}`,
        '{schemaVersion:1,"id":"demo","version":"1.0.0"}',
        '{"schemaVersion":1,"id":"demo","version":"1.0.0",}',
        base(',"custom":{"a":01}'),
        '',
        '[1]',
      ]) {
        expect(refusal(text).code).toBe('not-json')
      }
      expect(refusal(base(',"custom":{"a":1e999}'))).toEqual({ code: 'invalid-field', field: 'custom.a' })
    })

    it('refuses a file too large or nested too deep, which no real mod writes', () => {
      expect(refusal(new Uint8Array(MAX_FABRIC_MOD_JSON_BYTES + 1)).code).toBe('too-large')
      expect(refusal(base(`,"custom":{"a":${'['.repeat(300)}${']'.repeat(300)}}`)).code).toBe('not-json')
    })
  })

  describe('schemaVersion (ModMetadataParser.readModMetadata)', () => {
    it('loader: reads it first or anywhere, as a number', () => {
      expect(parse('{"id":"demo","version":"1.0.0","schemaVersion":1}').id).toBe('demo')
      expect(parse('{"schemaVersion":1.0,"id":"demo","version":"1.0.0"}').id).toBe('demo')
      expect(refusal('{"schemaVersion":"1","id":"demo","version":"1.0.0"}')).toEqual({
        code: 'invalid-field',
        field: 'schemaVersion',
      })
      expect(refusal('{"schemaVersion":2,"id":"demo","version":"1.0.0"}').code).toBe('schema-version')
    })

    it('loader: fails when a late schemaVersion lies past its 8,192-character rewind buffer', () => {
      const long = 'x'.repeat(9000)
      expect(parse(`{"schemaVersion":1,"id":"demo","version":"1.0.0","description":"${long}"}`).id).toBe('demo')
      expect(parse(`{"id":"demo","version":"1.0.0","description":"${'x'.repeat(7000)}","schemaVersion":1}`).id).toBe(
        'demo',
      )
      expect(refusal(`{"id":"demo","version":"1.0.0","description":"${long}","schemaVersion":1}`)).toEqual({
        code: 'invalid-field',
        field: 'schemaVersion',
      })
    })

    it('refuses schemaVersion 0 (the loader reads it with its V0 parser; no Fabric family needs it)', () => {
      expect(refusal('{"id":"demo","version":"1.0.0","requires":{"a":"*"}}').code).toBe('schema-version')
    })

    it('loader: refuses a second schemaVersion that is not 1', () => {
      expect(refusal(base(',"schemaVersion":2'))).toEqual({ code: 'invalid-field', field: 'schemaVersion' })
      expect(parse(base(',"schemaVersion":1')).id).toBe('demo')
    })
  })

  describe('id, version, provides (MetadataVerifier)', () => {
    it('loader: refuses ids that are not [a-z][a-z0-9-_]{1,63}', () => {
      for (const id of ['Demo', 'de:mo', 'd', '1demo', `a${'b'.repeat(64)}`]) {
        expect(refusal(mod({ id }))).toEqual({ code: 'invalid-field', field: 'id' })
      }
      expect(parse(mod({ id: `a${'b'.repeat(63)}` })).id).toHaveLength(64)
      expect(parse(mod({ id: 'de_mo-x' })).id).toBe('de_mo-x')
      expect(refusal(mod({ provides: ['Bad'] }))).toEqual({ code: 'invalid-field', field: 'provides' })
    })

    it('loader: refuses a missing id or version, an empty version; keeps a version that is not semantic', () => {
      expect(refusal('{"schemaVersion":1,"version":"1.0.0"}')).toEqual({ code: 'invalid-field', field: 'id' })
      expect(refusal('{"schemaVersion":1,"id":"demo"}')).toEqual({ code: 'invalid-field', field: 'version' })
      expect(refusal(mod({ version: '' }))).toEqual({ code: 'invalid-field', field: 'version' })
      expect(parse(mod({ version: 'abc' })).version).toBe('abc')
    })

    it('loader: a later scalar replaces an earlier one, lists add up', () => {
      expect(parse('{"schemaVersion":1,"id":"demo","version":"1.0.0","version":"2.0.0"}').version).toBe('2.0.0')
      expect(parse(base(',"depends":{"a":"*"},"depends":{"b":">=1"}')).depends).toEqual({ a: ['*'], b: ['>=1'] })
      expect(parse(base(',"provides":["x1"],"provides":["y1"]')).provides).toEqual(['x1', 'y1'])
    })

    it('loader: a wrong type on a known key refuses the file; an unknown key does not', () => {
      expect(refusal(mod({ name: 5 }))).toEqual({ code: 'invalid-field', field: 'name' })
      expect(refusal(mod({ jars: ['a.jar'] }))).toEqual({ code: 'invalid-field', field: 'jars[0]' })
      expect(parse(mod({ whatever: [1, 2] })).id).toBe('demo')
    })
  })

  describe('environment', () => {
    it('loader: any letter case; "" and "*" are both sides; anything else is refused', () => {
      expect(parse(mod({ environment: 'CLIENT' })).environment).toBe('client')
      expect(parse(mod({ environment: 'Server' })).environment).toBe('server')
      expect(parse(mod({ environment: '' })).environment).toBe('*')
      expect(parse(mod({ environment: '*' })).environment).toBe('*')
      expect(refusal(mod({ environment: 'both' }))).toEqual({ code: 'invalid-field', field: 'environment' })
    })
  })

  describe('dependencies (ModDependencyImpl)', () => {
    it('loader: refuses a predicate it cannot parse and a range that is no string', () => {
      expect(refusal(mod({ depends: { a: '>=1.x' } }))).toEqual({ code: 'invalid-field', field: 'depends.a' })
      expect(refusal(mod({ depends: { a: 1 } }))).toEqual({ code: 'invalid-field', field: 'depends.a' })
      expect(refusal(mod({ recommends: { a: [1] } }))).toEqual({ code: 'invalid-field', field: 'recommends.a' })
    })

    it('loader: does not check dependency ids; Cubefolio keeps those a record can hold', () => {
      expect(parse(mod({ depends: { 'Fabric-API': '*' } })).depends).toEqual({ 'Fabric-API': ['*'] })
      expect(refusal(mod({ depends: { 'a b': '*' } })).field).toBe('depends.a b')
      expect(refusal(base(',"depends":{"__proto__":"*"}')).field).toBe('depends.__proto__')
    })

    it('an empty list matches nothing: dropped for breaks and conflicts, refused for depends (stricter than the loader)', () => {
      expect(parse(mod({ breaks: { a: [] }, conflicts: { b: [] } }))).toMatchObject({ breaks: {}, conflicts: {} })
      expect(refusal(mod({ depends: { a: [] } }))).toEqual({ code: 'invalid-field', field: 'depends.a' })
    })

    it('one id twice in a kind is refused (the loader would require both; a record holds one)', () => {
      expect(refusal(base(',"depends":{"a":"*","a":">=1"}'))).toEqual({ code: 'invalid-field', field: 'depends.a' })
    })
  })

  describe('nested jars', () => {
    it('refuses a path that could leave the jar', () => {
      for (const file of ['../a.jar', 'META-INF/../../a.jar', 'META-INF\\a.jar', '/a.jar', 'a//b.jar']) {
        expect(refusal(mod({ jars: [{ file }] }))).toEqual({ code: 'invalid-field', field: 'jars[0].file' })
      }
      expect(refusal(mod({ jars: [{}] }))).toEqual({ code: 'invalid-field', field: 'jars[0].file' })
    })
  })

  describe('text kept for the window', () => {
    it('keeps the name on one line and bounded, the description as plain text', () => {
      expect(parse(mod({ name: '  A\u0007mod\n ' })).name).toBe('A mod')
      expect(parse(mod({ name: '   ' })).name).toBeNull()
      expect(parse(mod({ name: 'n'.repeat(500) })).name).toHaveLength(200)
      expect(parse(mod({ description: 'd'.repeat(5000) })).description).toHaveLength(1000)
      expect(parse(mod({ description: 'a\r\nb\tc\u0000d' })).description).toBe('a\nb\tc d')
    })
  })
})
