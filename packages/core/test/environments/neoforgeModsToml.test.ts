// neoforge.mods.toml as FancyModLoader reads it (wave U6C, D-230, D-231). Every expectation below is what
// FML's own reader (JarModsDotTomlModFileReader.createModFile) gave on the same file in the M1 harness,
// for FML 3.0.45, 4.0.45, 6.0.18 and 12.0.17: "accepted" means all four accept, "refused" that at least
// one refuses (Cubefolio keeps a file valid for every FML, because a jar is imported before a version is
// chosen). The few forms Cubefolio refuses although every FML accepts them are listed at the end.
import { describe, expect, it } from 'vitest'
import {
  forgeModsTomlModId,
  MAX_NEOFORGE_MODS_TOML_BYTES,
  NeoForgeModsTomlError,
  parseNeoForgeModsToml,
} from '../../src/environments/neoforgeModsToml.ts'

const HEAD = 'modLoader="javafml"\nloaderVersion="[1,)"\nlicense="MIT"\n'
const MOD = '[[mods]]\nmodId="example"\nversion="1.0.0"\n'
const base = (extra = '', mod = '') => `${HEAD}${extra}${MOD}${mod}`
const dep = (fields: string) => `[[dependencies.example]]\nmodId="other"\n${fields}\n`
const bytes = (text: string) => new TextEncoder().encode(text)
const parse = (text: string, implementationVersion: string | null = null) =>
  parseNeoForgeModsToml(bytes(text), { implementationVersion })
const refusal = (text: string) => {
  try {
    parse(text)
  } catch (error) {
    if (error instanceof NeoForgeModsTomlError) return { code: error.code, field: error.field, line: error.line }
    throw error
  }
  throw new Error('accepted')
}

describe('parseNeoForgeModsToml: what FML reads', () => {
  it('reads the file and mod fields with their defaults', () => {
    const metadata = parse(base())
    expect(metadata).toEqual({
      modLoader: 'javafml',
      loaderVersion: '[1,)',
      license: 'MIT',
      mods: [{ modId: 'example', version: '1.0.0', name: null, description: '', dependencies: [] }],
      mixins: 0,
      accessTransformers: 0,
    })
  })

  it('reads a dependency with every field, and FML defaults for the others', () => {
    const full = parse(
      base('', dep('type="required"\nversionRange="[1,)"\nordering="AFTER"\nside="CLIENT"\nreason="needs it"')),
    )
    expect(full.mods[0]!.dependencies).toEqual([
      { modId: 'other', type: 'required', versionRange: '[1,)', ordering: 'AFTER', side: 'CLIENT', reason: 'needs it' },
    ])
    // ModVersion: type defaults to REQUIRED, an absent range is FML's UNBOUNDED (" "), NONE, BOTH.
    expect(parse(base('', dep(''))).mods[0]!.dependencies[0]).toEqual({
      modId: 'other',
      type: 'required',
      versionRange: ' ',
      ordering: 'NONE',
      side: 'BOTH',
      reason: null,
    })
  })

  it('ignores `mandatory` (gone from FML 2 on) and reads `type` in any case', () => {
    expect(parse(base('', dep('mandatory=false'))).mods[0]!.dependencies[0]!.type).toBe('required')
    expect(parse(base('', dep('type="Optional"'))).mods[0]!.dependencies[0]!.type).toBe('optional')
    expect(parse(base('', dep('type="discouraged"'))).mods[0]!.dependencies[0]!.type).toBe('discouraged')
  })

  it('reads ordering and side in their exact case only (Enum.valueOf)', () => {
    expect(refusal(base('', dep('ordering="after"'))).field).toBe('dependencies.example[0].ordering')
    expect(refusal(base('', dep('side="client"'))).field).toBe('dependencies.example[0].side')
  })

  it('replaces ${file.jarVersion} with the manifest Implementation-Version, else 0.0NONE', () => {
    const text = HEAD + '[[mods]]\nmodId="example"\nversion="${file.jarVersion}"\n'
    expect(parse(text, '2.3.4').mods[0]!.version).toBe('2.3.4')
    expect(parse(text).mods[0]!.version).toBe('0.0NONE')
    // An absent version is "1".
    expect(parse(HEAD + '[[mods]]\nmodId="example"\n').mods[0]!.version).toBe('1')
  })

  it('counts mixins and access transformers without failing on them', () => {
    const metadata = parse(
      base('[[mixins]]\nconfig="a.json"\n[[mixins]]\nconfig="b.json"\n[[accessTransformers]]\nfile="x"\n'),
    )
    expect([metadata.mixins, metadata.accessTransformers]).toEqual([2, 1])
  })

  it('accepts what every FML accepts: dotted ranges, root [[dependencies]], mixed services', () => {
    expect(() => parse(base('services=["a", 5]\n'))).not.toThrow()
    expect(() => parse(base('[[dependencies]]\nmodId="x"\n'))).not.toThrow()
    expect(() => parse(base('', "description='a\tb'\n"))).not.toThrow() // a tab in a literal string
  })
})

describe('parseNeoForgeModsToml: what FML refuses', () => {
  it.each([
    ['modLoader', HEAD.replace('modLoader="javafml"\n', '') + MOD],
    ['loaderVersion', HEAD.replace('loaderVersion="[1,)"\n', '') + MOD],
    ['license', HEAD.replace('license="MIT"\n', '') + MOD],
    ['license', HEAD.replace('license="MIT"', 'license="  "') + MOD],
    ['loaderVersion', HEAD.replace('[1,)', '[1,') + MOD],
    ['mods[0].modId', HEAD + '[[mods]]\nmodId="Example"\n'],
    ['mods[0].modId', HEAD + '[[mods]]\nmodId="my.mod"\n'], // FML 3 and 4 (FML 5 on accept a dot)
    ['mods[0].version', HEAD + '[[mods]]\nmodId="example"\nversion="v1"\n'],
    ['mods[0].logoFile', base('', 'logoFile=5\n')],
    ['logoBlur', base('logoBlur="yes"\n')],
    ['services', base('services="x"\n')],
    ['dependencies.example[0].versionRange', base('', dep('versionRange="(,)"'))], // maven-artifact 3.8
    ['dependencies.example[0].versionRange', base('', dep('versionRange="(1.0,1)"'))], // maven-artifact 3.9
  ])('refuses a bad %s', (field, text) => {
    expect(refusal(text)).toMatchObject({ code: 'invalid-field', field })
  })

  it('refuses a file without [[mods]]', () => {
    expect(refusal(HEAD).code).toBe('no-mods')
  })

  it('refuses the TOML night-config 3.6.4 (FML 3) refuses, with its line', () => {
    expect(refusal(base('', 'description="a\tb"\n'))).toMatchObject({ code: 'syntax', line: 7 })
    expect(refusal(base('', 'description="""a""""\n')).code).toBe('syntax')
    expect(refusal(base('', "description='''a''''\n")).code).toBe('syntax')
  })

  it('refuses a byte order mark, bytes that are not UTF-8, and a file over 1 MiB', () => {
    expect(refusal('﻿' + base()).code).toBe('syntax')
    const notUtf8 = new Uint8Array([...bytes(HEAD), 0x23, 0xff, 0x0a, ...bytes(MOD)])
    expect(() => parseNeoForgeModsToml(notUtf8)).toThrow(expect.objectContaining({ code: 'not-utf8' }))
    const large = new Uint8Array(MAX_NEOFORGE_MODS_TOML_BYTES + 1).fill(0x20)
    expect(() => parseNeoForgeModsToml(large)).toThrow(expect.objectContaining({ code: 'too-large' }))
  })

  it('refuses ${global.…}, which only FML 3 to 9 replace', () => {
    expect(refusal(HEAD + '[[mods]]\nmodId="example"\nversion="${global.mcVersion}"\n').field).toBe('version')
  })

  // Limits (M1 note): every FML accepts these, Cubefolio refuses them (TOML 1.0, or the contract).
  it.each([
    ['a lone carriage return', HEAD + 'showAsDataPack=false\r' + MOD],
    ['an integer beyond 64 bits', base('', '[modproperties.example]\na=9223372036854775808\n')],
    ['an ftp update URL', base('', 'updateJSONURL="ftp://example.com/u.json"\n')],
  ])('refuses %s although FML accepts it', (_what, text) => {
    expect(() => parse(text)).toThrow(NeoForgeModsTomlError)
  })
})

describe('forgeModsTomlModId', () => {
  it('names the first mod of a Forge mods.toml, or null', () => {
    expect(
      forgeModsTomlModId(bytes('modLoader="javafml"\n[[mods]]\nmodId="forgemod"\n[[mods]]\nmodId="second"\n')),
    ).toBe('forgemod')
    expect(forgeModsTomlModId(bytes('[[mods]]\nmodId="Not Valid"\n'))).toBeNull()
    expect(forgeModsTomlModId(bytes('this is = = not toml'))).toBeNull()
    expect(forgeModsTomlModId(bytes('modLoader="javafml"\n'))).toBeNull()
  })
})
