// Wave U6C (D-233): a NeoForge instance. game/mods/ follows FancyModLoader's rule
// (ModsFolderLocator.findCandidates, FML 3.0.45 to 12.0.17): the entries of mods/ itself whose lower-cased
// name ends with ".jar" (hidden and dot files included), loaded when they are regular files once links are
// followed, any other such entry only reported. config/fml.toml and config/neoforge-client.toml hold the
// text FML and NeoForge accept as it is, per version (no "Correcting", no .bak). A Fabric instance is
// unchanged. Every file is made by the test (I-4).
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createInstanceManager,
  isNeoForgeModFileName,
  NEOFORGE_CONFIG_FILES,
  neoforgeConfigFiles,
  OPTIONS_PRESETS,
  optionsForInstance,
  withModResources,
} from '../../src/minecraft/instanceManager.ts'
import { InstanceError } from '../../src/minecraft/types.ts'
import { createLogger, memorySink } from '../../src/platform/logger.ts'
import { AGENT, copyName, ENV_ID, instanceFixture as fixture, modCopyName } from './instanceFixture.ts'

const NEOFORGE = { gameVersion: '1.21.1', family: 'neoforge-1.20.5-1.21.1', loader: 'neoforge' } as const
const FOLDER = '1.21.1__neoforge-1.20.5-1.21.1'
const sorted = async (dir: string) => (await readdir(dir)).sort()

describe("FancyModLoader's rule for a file of mods/", () => {
  it('takes any name whose lower-cased form ends with ".jar"', () => {
    expect(isNeoForgeModFileName('mod.jar')).toBe(true)
    expect(isNeoForgeModFileName('MOD.JAR')).toBe(true)
    expect(isNeoForgeModFileName('.hidden.jar')).toBe(true)
    expect(isNeoForgeModFileName('mod.jar.disabled')).toBe(false)
    expect(isNeoForgeModFileName('mod.zip')).toBe(false)
  })
})

describe('a NeoForge instance', () => {
  it('keeps the agent and the mods, removes what FML would load besides them, leaves the rest', async () => {
    const f = await fixture({ '1.21.1': 3955 })
    const mod = await f.mod('a NeoForge mod')
    const modsDir = path.join(f.dataDir, 'instances', `${FOLDER}__${ENV_ID}`, 'game', 'mods')
    await mkdir(path.join(modsDir, 'folder.jar'), { recursive: true })
    for (const name of ['OTHER.JAR', '.hidden.jar', 'old.jar', 'mod.jar.disabled', 'notes.txt']) {
      await writeFile(path.join(modsDir, name), name)
    }
    const sink = memorySink()
    const instances = createInstanceManager({
      dataDir: f.dataDir,
      env: {},
      logger: createLogger({ scope: 'test', sink }),
    })
    const environment = { id: ENV_ID, resourcePacks: [], mods: [mod] }
    const prepared = await instances.prepare({ ...NEOFORGE, agentJar: f.agentJar, environment })
    await prepared.release()
    expect(await sorted(prepared.modsDir)).toEqual(
      [AGENT, modCopyName(mod), 'folder.jar', 'mod.jar.disabled', 'notes.txt'].sort(),
    )
    const left = sink.records.find((r) => r.message === 'mods/ holds entries FancyModLoader never loads: left in place')
    expect(left?.['entries']).toEqual(['folder.jar', 'mod.jar.disabled', 'notes.txt'])
    const done = sink.records.find((r) => r.message === 'instance prepared')
    expect([...((done?.['modsRemoved'] as string[] | undefined) ?? [])].sort()).toEqual(
      ['.hidden.jar', 'OTHER.JAR', 'old.jar'].sort(),
    )
  })

  it("writes FML's and NeoForge's settings whole, and keeps a copy NeoForge saved with the same text", async () => {
    const f = await fixture({ '1.21.1': 3955 })
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    const first = await instances.prepare({ ...NEOFORGE, agentJar: f.agentJar })
    await first.release()
    const configDir = path.join(first.gameDir, 'config')
    const files = neoforgeConfigFiles('1.21.1')
    expect(await sorted(configDir)).toEqual(['fml.toml', 'neoforge-client.toml'])
    for (const name of ['fml.toml', 'neoforge-client.toml']) {
      expect(await readFile(path.join(configDir, name), 'utf8')).toBe(files[name])
    }
    // NeoForge saves the same text with the system's line ends (CRLF on Windows): the file is left as it is.
    const saved = files['fml.toml']!.replaceAll('\n', '\r\n')
    await writeFile(path.join(configDir, 'fml.toml'), saved)
    // A dependency override must never survive to a launch (D-231): that file is rewritten.
    await writeFile(
      path.join(configDir, 'neoforge-client.toml'),
      'showLoadWarnings = false\n[dependencyOverrides]\nmas_t_a = ["-mas_t_b"]\n',
    )
    const second = await instances.prepare({ ...NEOFORGE, agentJar: f.agentJar })
    await second.release()
    expect(await readFile(path.join(configDir, 'fml.toml'), 'utf8')).toBe(saved)
    expect(await readFile(path.join(configDir, 'neoforge-client.toml'), 'utf8')).toBe(files['neoforge-client.toml'])
    await writeFile(path.join(configDir, 'fml.toml'), 'earlyWindowControl = true\n[dependencyOverrides]\na = ["-b"]\n')
    const third = await instances.prepare({ ...NEOFORGE, agentJar: f.agentJar })
    await third.release()
    expect(await readFile(path.join(configDir, 'fml.toml'), 'utf8')).toBe(files['fml.toml'])
    expect(await sorted(configDir)).toEqual(['fml.toml', 'neoforge-client.toml'])
  })

  it('refuses a NeoForge version whose settings it does not know, before writing anything', async () => {
    const f = await fixture({ '1.21.2': 4080 })
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    await expect(
      instances.prepare({
        gameVersion: '1.21.2',
        family: 'neoforge-1.21.2-1.21.4',
        loader: 'neoforge',
        agentJar: f.agentJar,
      }),
    ).rejects.toThrow(/no known FML and NeoForge settings for Minecraft 1\.21\.2/)
    expect(await stat(path.join(f.dataDir, 'instances')).catch(() => null)).toBeNull()
  })

  it('refuses a loader that does not match the family', async () => {
    const f = await fixture({ '1.21.1': 3955 })
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    await expect(
      instances.prepare({ gameVersion: '1.21.1', family: 'neoforge-1.20.5-1.21.1', agentJar: f.agentJar }),
    ).rejects.toThrow(InstanceError)
    await expect(
      instances.prepare({
        gameVersion: '1.21.1',
        family: 'fabric-1.20.5-1.21.1',
        loader: 'neoforge',
        agentJar: f.agentJar,
      }),
    ).rejects.toThrow(InstanceError)
  })

  it('lists mod_resources between vanilla and the packs, so the packs win over the mods (D-234)', async () => {
    const f = await fixture({ '1.21.1': 3955 })
    const top = await f.pack('pack top')
    const accepted = await f.pack('pack made for another version', true)
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    const prepared = await instances.prepare({
      ...NEOFORGE,
      agentJar: f.agentJar,
      environment: { id: ENV_ID, resourcePacks: [top, accepted] },
    })
    await prepared.release()
    const lines = (await readFile(path.join(prepared.gameDir, 'options.txt'), 'utf8')).split('\n')
    expect(lines).toContain(
      `resourcePacks:["vanilla","mod_resources","file/${copyName(accepted)}","file/${copyName(top)}"]`,
    )
    expect(lines).toContain(`incompatibleResourcePacks:["file/${copyName(accepted)}"]`)

    // Mods only: no pack line, as before; NeoForge puts mod_resources above vanilla itself.
    const modsOnly = await instances.prepare({
      ...NEOFORGE,
      agentJar: f.agentJar,
      environment: { id: 'env-abcdefabcdef', resourcePacks: [], mods: [await f.mod('a mod')] },
    })
    await modsOnly.release()
    expect(await readFile(path.join(modsOnly.gameDir, 'options.txt'), 'utf8')).not.toContain('resourcePacks')
  })

  it('refuses to add mod_resources to a list it does not expect', () => {
    expect(withModResources({ lang: 'en_us' })).toEqual({ lang: 'en_us' })
    expect(() => withModResources({ resourcePacks: '["file/a.zip"]' })).toThrow(InstanceError)
    expect(() => withModResources({ resourcePacks: '["vanilla","mod_resources"]' })).toThrow(InstanceError)
  })

  it('leaves a Fabric instance without config/', async () => {
    const f = await fixture({ '1.21.1': 3955 })
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    const fabric = await instances.prepare({
      gameVersion: '1.21.1',
      family: 'fabric-1.20.5-1.21.1',
      agentJar: f.agentJar,
    })
    await fabric.release()
    expect(await stat(path.join(fabric.gameDir, 'config')).catch(() => null)).toBeNull()
  })
})

// The keys FML and NeoForge saved after correcting the trial's files (lot R, 5 December 2026), checked
// against the spec classes (FMLConfig$ConfigValue, NeoForgeConfig$Client) of each installed version.
const FML_3_TO_5 = [
  'earlyWindowControl = false',
  'versionCheck = false',
  'disableConfigWatcher = false',
  'maxThreads = -1',
  'defaultConfigPath = "defaultconfigs"',
  'disableOptimizedDFU = true',
  'earlyWindowProvider = "fmlearlywindow"',
  'earlyWindowWidth = 854',
  'earlyWindowHeight = 480',
  'earlyWindowFBScale = 1',
  'earlyWindowMaximized = false',
  'earlyWindowSkipGLVersions = []',
  'earlyWindowSquir = false',
]
// FML 4.0.45 on: `dependencyOverrides` is in the spec with a null default, so a file without it is never
// correct, FML's own copy included (seen in lot FX2's launches); FML saves an empty one as `{}`.
const OVERRIDES = 'dependencyOverrides = {}'
const FML_4_0_45_TO_5 = [...FML_3_TO_5, OVERRIDES]
const FML_6 = [...FML_3_TO_5.slice(0, 4), 'debugOpenGl = false', ...FML_3_TO_5.slice(4), OVERRIDES]
const FML_7 = FML_6.filter((line) => !line.startsWith('earlyWindowSkipGLVersions'))
const FML_9_TO_12 = [
  ...FML_7.filter((line) => !/^(earlyWindow(FBScale|Squir)|dependencyOverrides) /.test(line)),
  'earlyLoadingScreenTheme = ""',
  OVERRIDES,
]
const CLIENT_21_0 = [
  'showLoadWarnings = false',
  'experimentalForgeLightPipelineEnabled = false',
  'useCombinedDepthStencilAttachment = false',
  'logUntranslatedConfigurationWarnings = true',
]
const CLIENT_21_3 = CLIENT_21_0.filter((line) => !line.startsWith('useCombined'))
const CLIENT_21_4 = [...CLIENT_21_3, 'reducedDepthStencilFormat = false']
const CLIENT_21_5 = [
  'showLoadWarnings = false',
  'enhancedLighting = true',
  'logUntranslatedConfigurationWarnings = true',
  'reducedDepthStencilFormat = false',
  'handleAmbientOcclusionPerPart = true',
]
const CLIENT_21_8 = [...CLIENT_21_5, 'enableB3DValidationLayer = false']
const CLIENT_26 = [
  ...CLIENT_21_8.slice(0, 3),
  'logUntranslatedItemTagWarnings = "SILENCED"',
  ...CLIENT_21_8.slice(3),
  'skipModdedSplashesIfVanillaModified = true',
]
const EXPECTED: Record<string, readonly [readonly string[], readonly string[]]> = {
  '1.20.6': [FML_3_TO_5, []],
  '1.21': [FML_3_TO_5, CLIENT_21_0],
  '1.21.1': [FML_4_0_45_TO_5, CLIENT_21_0],
  '1.21.3': [FML_4_0_45_TO_5, CLIENT_21_3],
  '1.21.4': [FML_6, CLIENT_21_4],
  '1.21.5': [FML_7, CLIENT_21_5],
  '1.21.8': [FML_9_TO_12, CLIENT_21_8],
  '1.21.10': [FML_9_TO_12, CLIENT_21_8],
  '1.21.11': [FML_9_TO_12, CLIENT_21_8],
  '26.2': [FML_9_TO_12, CLIENT_26],
  '26.3': [FML_9_TO_12, CLIENT_26],
}
const settingLines = (text: string) => text.split('\n').filter((line) => line !== '' && !line.startsWith('#'))

describe('the settings files of a NeoForge instance (NeoForge accepts them as they are, D-233)', () => {
  it('cover every version of D-228 and nothing else', () => {
    expect(Object.keys(NEOFORGE_CONFIG_FILES).sort()).toEqual(Object.keys(EXPECTED).sort())
    expect(() => neoforgeConfigFiles('1.20.4')).toThrow(InstanceError)
  })

  for (const [version, [fml, client]] of Object.entries(EXPECTED)) {
    it(`hold exactly the keys FML and NeoForge expect for ${version}, each under its comment`, () => {
      const files = neoforgeConfigFiles(version)
      expect(Object.keys(files).sort()).toEqual(['fml.toml', 'neoforge-client.toml'])
      expect(settingLines(files['fml.toml']!)).toEqual(fml)
      if (version !== '1.20.6') expect(settingLines(files['neoforge-client.toml']!)).toEqual(client)
      for (const text of Object.values(files)) {
        const lines = text.split('\n')
        expect(text.endsWith('\n') && !text.includes('\r')).toBe(true)
        // ModConfigSpec.isCorrect compares each comment too (FML 4+): a key without its comment is corrected.
        lines.forEach((line, i) => {
          if (/^\s*\w+ = /.test(line)) expect(lines[i - 1]).toMatch(/^\s*#\S/)
        })
      }
    })
  }

  it('put showLoadWarnings in the [client] table of NeoForge 20.6, where its spec defines it', () => {
    expect(neoforgeConfigFiles('1.20.6')['neoforge-client.toml']).toBe(
      [
        '#Client only settings, mostly things related to rendering',
        '[client]',
        '\t#EXPERIMENTAL: Enable the NeoForge block rendering pipeline - fixes the lighting of custom models.',
        '\texperimentalForgeLightPipelineEnabled = false',
        '\t#When enabled, NeoForge will show any warnings that occurred during loading.',
        '\tshowLoadWarnings = false',
        '\t#Set to true to use a combined DEPTH_STENCIL attachment instead of two separate ones.',
        '\tuseCombinedDepthStencilAttachment = false',
        '',
      ].join('\n'),
    )
  })
})

describe('the options of the NeoForge families', () => {
  it('are those of the Fabric family of the same versions', () => {
    expect(OPTIONS_PRESETS['neoforge-1.20.5-1.21.1']).toEqual(OPTIONS_PRESETS['fabric-1.20.5-1.21.1'])
    expect(OPTIONS_PRESETS['neoforge-1.21.2-1.21.4']).toEqual(OPTIONS_PRESETS['fabric-1.21.2-1.21.4'])
    expect(OPTIONS_PRESETS['neoforge-1.21.5-1.21.11']).toEqual(OPTIONS_PRESETS['fabric-1.21.5-1.21.11'])
    expect(OPTIONS_PRESETS['neoforge-26']).toEqual(OPTIONS_PRESETS['fabric-26'])
    expect(optionsForInstance('neoforge-26', '26.3', { MAS_GRAPHICS_BACKEND: 'vulkan' })).toEqual(
      optionsForInstance('fabric-26', '26.3', { MAS_GRAPHICS_BACKEND: 'vulkan' }),
    )
  })
})
