// Wave U6A: what the engine says of the errors of environments, and what it launches. Each refusal
// of a pack import (15 codes of the store), each problem of an environment, and the errors of the
// pack layers, of a version's pack format and of a pack record reach the window with a code it
// translates (errors.json), never a generic `environment` or `internal`; the detail names the pack and
// the reason. The instance of an environment loads a pack as accepted only when the game itself
// would ask (lot C: from 1.13 the game skips a compatible pack listed as incompatible). The
// production backend finds the client jar of an installed version in the store, null otherwise.
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  dataFolders,
  ENVIRONMENT_PROBLEMS,
  EnvironmentError,
  PACK_IMPORT_ERROR_CODES,
  PackImportError,
  PackLayerError,
  PackPatternError,
  PackRecordError,
  ModImportError,
  ModLayerError,
  ModRecordError,
  storePaths,
  VersionPackFormatError,
  type ResolvedEnvironment,
  type ResolvedMod,
  type ResolvedPack,
} from '@mas/core'
import { MOD_IMPORT_REFUSALS, type ModChecks } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { createSystemBackend, instanceEnvironmentOf } from '../../../src/engine/backend.ts'
import { ipcErrorOf, launchRefusals } from '../../../src/engine/errors.ts'

const ERRORS_JSON = new URL('../../../src/renderer/i18n/locales/en/errors.json', import.meta.url)

async function translatedCodes(): Promise<Record<string, unknown>> {
  return (JSON.parse(await readFile(ERRORS_JSON, 'utf8')) as { codes: Record<string, unknown> }).codes
}

const SHA = 'a'.repeat(64)
const REF = { sha256: SHA, name: 'Faithful', allowIncompatible: false }

function pack(sha256: string, verdict: 'compatible' | 'partial', allowIncompatible: boolean): ResolvedPack {
  return {
    ref: { sha256, name: `pack ${sha256.slice(0, 4)}`, allowIncompatible },
    record: { sha256, name: `pack ${sha256.slice(0, 4)}` } as ResolvedPack['record'],
    zipPath: `C:\\data\\environments\\packs\\${sha256}.zip`,
    compatibility: {
      verdict,
      reason: verdict === 'compatible' ? 'same-format' : 'older-format',
      versionFormat: { major: 88, minor: 0 },
      packFormats: null,
    },
    sourceId: `pack-${sha256.slice(0, 12)}`,
  }
}

describe('errors of environments', () => {
  it('give each environment problem as its own code, with the pack and the reason in the detail', async () => {
    const codes = await translatedCodes()
    for (const problem of ENVIRONMENT_PROBLEMS) {
      const error = ipcErrorOf(new EnvironmentError(problem, '26.2', `refused: ${problem}`, REF))
      expect(error.code, problem).toBe(problem)
      expect(typeof codes[problem], problem).toBe('string')
    }
    const partial = pack(SHA, 'partial', false).compatibility
    const detailed = ipcErrorOf(
      new EnvironmentError('pack-not-accepted', '26.2', 'the pack Faithful was not accepted', REF, partial),
    )
    expect(detailed.message).toBe('the pack Faithful was not accepted')
    expect(detailed.detail).toContain(`pack: Faithful (${SHA})`)
    expect(detailed.detail).toContain('compatibility: partial, older-format')
    expect(detailed.detail).toContain('version: 26.2')
  })

  it('give each refusal of a pack import its own code, with the input and the entry in the detail', async () => {
    const codes = await translatedCodes()
    expect(PACK_IMPORT_ERROR_CODES).toHaveLength(15)
    for (const code of PACK_IMPORT_ERROR_CODES) {
      const error = ipcErrorOf(new PackImportError(code, 'C:\\packs\\x.zip', 'assets/a.png', `refused: ${code}`))
      expect(error.code, code).toBe(code)
      expect(typeof codes[code], code).toBe('string')
    }
    const detail = ipcErrorOf(new PackImportError('unsafe-entry', 'C:\\packs\\x.zip', '../evil.png', 'unsafe')).detail
    expect(detail).toContain('input: C:\\packs\\x.zip')
    expect(detail).toContain('entry: ../evil.png')
  })

  it('give the errors of pack layers, pack formats and pack records the codes the command line prints', async () => {
    const codes = await translatedCodes()
    const layer = ipcErrorOf(
      new PackLayerError(pack(SHA, 'compatible', false), 'the pack cannot be read', {
        cause: new PackPatternError('(?x)a', 'pattern cannot be read'),
      }),
    )
    // One set of codes for the window and `mas` (packages/cli environmentShared.ts environmentErrorCode).
    expect(layer.code).toBe('pack-unreadable')
    expect(layer.detail).toContain(`pack: pack aaaa (${SHA})`)
    expect(layer.detail).toContain('PackPatternError')
    const pattern = ipcErrorOf(new PackPatternError('(?x)a', 'pattern "(?x)a" cannot be read'))
    expect(pattern.code).toBe('pack-pattern')
    expect(pattern.detail).toContain('pattern: (?x)a')
    const format = ipcErrorOf(new VersionPackFormatError('26.2', 'C:\\store\\26.2.jar', 'no pack_version'))
    expect(format.code).toBe('version-format-unreadable')
    expect(format.detail).toContain('client jar: C:\\store\\26.2.jar')
    const record = ipcErrorOf(new PackRecordError(SHA, 'not JSON'))
    expect(record.code).toBe('pack-record-unreadable')
    for (const code of [layer.code, pattern.code, format.code, record.code]) {
      expect(typeof codes[code], code).toBe('string')
    }
    // The names the engine gave before the codes were unified are gone from the translations.
    for (const old of ['pack-layer', 'version-pack-format', 'pack-record']) expect(codes[old], old).toBeUndefined()
  })

  it('say where a pack made for another version is accepted, the pack and the version in the detail', async () => {
    const codes = await translatedCodes()
    expect(codes['pack-not-accepted']).toMatch(/Environment/)
    expect(codes['pack-not-accepted']).toMatch(/details name the pack and the version/)
    const partial = pack(SHA, 'partial', false).compatibility
    const error = ipcErrorOf(
      new EnvironmentError(
        'pack-not-accepted',
        '1.21.5',
        'the pack Faithful was made for another version (older-format) and was not accepted for 1.21.5',
        REF,
        partial,
      ),
    )
    expect(error.detail).toContain('version: 1.21.5')
    expect(error.detail).toContain(`pack: Faithful (${SHA})`)
    expect(error.detail).toContain('accept it: Environment of the collection, Resource packs')
  })
})

describe('errors of mods (wave U6B)', () => {
  const MOD = { sha256: 'd'.repeat(64), name: 'Copper Pipes' }

  it('give each refusal of a mod import its own translated code, with the loader and the mod id', async () => {
    const codes = await translatedCodes()
    for (const code of MOD_IMPORT_REFUSALS) {
      const error = ipcErrorOf(new ModImportError(code, 'C:\\mods\\x.jar', `refused: ${code}`, { detail: 'a/b' }))
      expect(error.code, code).toBe(code)
      expect(typeof codes[code], code).toBe('string')
    }
    const neoforge = ipcErrorOf(
      new ModImportError('loader-not-supported', 'C:\\mods\\b.jar', 'a NeoForge mod', {
        loader: 'neoforge',
        modId: 'backpacks',
      }),
    )
    expect(neoforge.detail).toContain('loader: neoforge')
    expect(neoforge.detail).toContain('mod id: backpacks')
    expect(neoforge.detail).toContain('file: C:\\mods\\b.jar')
    // The window's own refusal of a drop beyond 64 jars (lot D) is translated too.
    expect(typeof codes['too-many-files']).toBe('string')
  })

  it('name the mod and every failing check of an environment that cannot launch', () => {
    const checks: ModChecks = {
      launchable: false,
      checks: [
        {
          code: 'missing-dependency',
          level: 'error',
          effect: 'no-launch',
          mod: { sha256: MOD.sha256, id: 'copper_pipes', name: MOD.name, version: '1.0.0' },
          file: 'pipes.jar',
          subject: 'fabric-api',
          expected: '*',
          found: null,
        },
        {
          code: 'missing-suggested',
          level: 'info',
          effect: 'none',
          mod: { sha256: MOD.sha256, id: 'copper_pipes', name: MOD.name, version: '1.0.0' },
          file: 'pipes.jar',
          subject: 'modmenu',
          expected: '*',
          found: null,
        },
      ],
    }
    const error = ipcErrorOf(
      new EnvironmentError('mod-checks', '26.2', 'Copper Pipes needs fabric-api', null, null, {
        mod: MOD,
        modChecks: checks,
      }),
    )
    expect(error.code).toBe('mod-checks')
    expect(error.detail).toContain(`mod: Copper Pipes (${MOD.sha256})`)
    expect(error.detail).toContain('check missing-dependency: The mod "Copper Pipes"')
    expect(error.detail).not.toContain('check missing-suggested')
    const notApproved = ipcErrorOf(
      new EnvironmentError('mod-not-approved', '26.2', 'never accepted', null, null, { mod: MOD }),
    )
    expect(notApproved.detail).toContain('approve it: Environment of the collection, Mods')
  })

  it('give a mod that cannot be read its own codes, never a pack error', async () => {
    const codes = await translatedCodes()
    const resolved = {
      ref: MOD,
      record: { sha256: MOD.sha256, name: MOD.name },
      jarPath: 'C:\\data\\environments\\mods\\x.jar',
      nestedJarPaths: {},
      sourceId: `mod-${MOD.sha256.slice(0, 12)}`,
    } as unknown as ResolvedMod
    const layer = ipcErrorOf(new ModLayerError(resolved, 'the mod Copper Pipes cannot be read: import it again'))
    expect(layer.code).toBe('mod-unreadable')
    expect(layer.detail).toContain(`mod: Copper Pipes (${MOD.sha256})`)
    const record = ipcErrorOf(new ModRecordError(MOD.sha256, 'not JSON'))
    expect(record.code).toBe('mod-record-unreadable')
    for (const code of [layer.code, record.code, 'fabric-launch-refused', 'environment-not-launched']) {
      expect(typeof codes[code], code).toBe('string')
    }
  })

  it('say the loader sentence of a launch Fabric Loader refused, and only then', () => {
    const failure = new Error('the session s1 failed (game_crashed)')
    const quiet = launchRefusals('26.2')
    expect(quiet.explain(failure)).toBe(failure)
    const refusals = launchRefusals('26.2')
    refusals.onLaunchRefused({
      kind: 'fabric-loader',
      file: 'C:\\i\\game\\logs\\latest.log',
      summary: 'Incompatible mods found!',
    })
    const explained = ipcErrorOf(refusals.explain(failure))
    expect(explained.code).toBe('fabric-launch-refused')
    expect(explained.message).toContain('Incompatible mods found!')
    expect(explained.detail).toContain('log: C:\\i\\game\\logs\\latest.log')
    const aborted = Object.assign(new Error('cancelled'), { name: 'AbortError' })
    expect(refusals.explain(aborted)).toBe(aborted)
  })
})

describe('the instance of an environment', () => {
  it('lists the kept packs top first, accepted only when the game says they are for another version', () => {
    const environment: ResolvedEnvironment = {
      id: 'env-0123456789ab',
      version: '26.2',
      packs: [pack('b'.repeat(64), 'compatible', true), pack('c'.repeat(64), 'partial', true)],
    }
    expect(instanceEnvironmentOf(environment)).toEqual({
      id: 'env-0123456789ab',
      resourcePacks: [
        {
          path: `C:\\data\\environments\\packs\\${'b'.repeat(64)}.zip`,
          sha256: 'b'.repeat(64),
          acceptIncompatible: false,
        },
        {
          path: `C:\\data\\environments\\packs\\${'c'.repeat(64)}.zip`,
          sha256: 'c'.repeat(64),
          acceptIncompatible: true,
        },
      ],
    })
  })
})

describe('the production backend', () => {
  it('gives the client jar of a version only once the store holds it', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'cubefolio-backend-test-'))
    // Nothing is read from the agents: the folder does not even exist.
    const backend = createSystemBackend(path.join(dataDir, 'no-agents'), undefined)
    expect(await backend.installedClientJar(dataDir, '1.21.4')).toBeNull()
    expect(await backend.installedClientJar(dataDir, '../escape')).toBeNull()
    const jar = storePaths(dataFolders(dataDir).store).clientJar('1.21.4')
    await mkdir(path.dirname(jar), { recursive: true })
    await writeFile(jar, 'not a real jar: only its presence counts here')
    expect(await backend.installedClientJar(dataDir, '1.21.4')).toBe(jar)
  })

  it('refuses an agents.json that is not the one the main process checked (D-247)', async () => {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'cubefolio-backend-test-'))
    const agentsDir = path.join(dataDir, 'agents')
    await mkdir(agentsDir, { recursive: true })
    await writeFile(
      path.join(agentsDir, 'agents.json'),
      JSON.stringify({ schema: 1, generatedAt: '2026-12-05T00:00:00Z', agents: [] }),
    )
    const backend = createSystemBackend(agentsDir, '0'.repeat(64))
    await expect(backend.services(dataDir)).rejects.toThrow(/not the one Cubefolio checked/)
  })
})
