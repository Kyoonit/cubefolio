// Wave U6C (D-233): the command line of a NeoForge profile, against what the official launcher builds from
// the same version files: the parent's JVM and game arguments then the profile's, `${library_directory}`,
// `${classpath_separator}` and `${version_name}` replaced, every library of both files once on the
// classpath with the client jar, the profile's main class. One difference, on purpose: the official
// launcher copies the client jar to versions/<profile>/<profile>.jar and `${version_name}` is the profile
// id; xmcl keeps versions/<mc>/<mc>.jar and gives `${version_name}` the value <mc>, so `-DignoreList` still
// names the jar on the classpath (BootstrapLauncher compares file names with startsWith). The profiles are
// the real version.json of 21.1.268 (BootstrapLauncher) and 26.3.0.119 (FML's startup.Client), read from
// the installers when present, else their arguments as they are; the vanilla parents are made here (I-4).
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkIgnoredGameJar, createMinecraftRuntime } from '../../src/minecraft/minecraftRuntime.ts'
import type { Downloader, InstalledGame, JavaRuntime } from '../../src/minecraft/types.ts'

/** The window size every launch gets after the game arguments (xmcl, as for vanilla and Fabric). */
const WINDOW = ['--height', '480', '--width', '854']
const REAL = 'C:/Users/vales/AppData/Local/Temp/claude/s/260280953040/scratchpad/nf'

interface Profile {
  id: string
  inheritsFrom: string
  mainClass: string
  arguments: { jvm: string[]; game: string[] }
  libraries: { name: string; downloads: { artifact: { path: string; url: string; sha1: string; size: number } } }[]
}

const lib = (name: string, p: string) => ({
  name,
  downloads: { artifact: { path: p, url: `https://maven.neoforged.net/releases/${p}`, sha1: '0'.repeat(40), size: 1 } },
})

/** The arguments of neoforge-21.1.268's version.json as the installer ships them. */
const FALLBACK_21_1: Profile = {
  id: 'neoforge-21.1.268',
  inheritsFrom: '1.21.1',
  mainClass: 'cpw.mods.bootstraplauncher.BootstrapLauncher',
  arguments: {
    game: [
      '--fml.neoForgeVersion',
      '21.1.268',
      '--fml.fmlVersion',
      '4.0.45',
      '--fml.mcVersion',
      '1.21.1',
      '--fml.neoFormVersion',
      '20240808.144430',
      '--launchTarget',
      'forgeclient',
    ],
    jvm: [
      '-Djava.net.preferIPv6Addresses=system',
      '-DignoreList=client-extra,${version_name}.jar',
      '-DlibraryDirectory=${library_directory}',
      '-p',
      '${library_directory}/cpw/mods/bootstraplauncher/2.0.2/bootstraplauncher-2.0.2.jar${classpath_separator}${library_directory}/cpw/mods/securejarhandler/3.0.8/securejarhandler-3.0.8.jar',
      '--add-modules',
      'ALL-MODULE-PATH',
      '--add-opens',
      'java.base/java.util.jar=cpw.mods.securejarhandler',
      '--add-opens',
      'java.base/java.lang.invoke=cpw.mods.securejarhandler',
      '--add-exports',
      'java.base/sun.security.util=cpw.mods.securejarhandler',
      '--add-exports',
      'jdk.naming.dns/com.sun.jndi.dns=java.naming',
    ],
  },
  libraries: [
    lib('cpw.mods:bootstraplauncher:2.0.2', 'cpw/mods/bootstraplauncher/2.0.2/bootstraplauncher-2.0.2.jar'),
    lib('cpw.mods:securejarhandler:3.0.8', 'cpw/mods/securejarhandler/3.0.8/securejarhandler-3.0.8.jar'),
    lib('net.neoforged.fancymodloader:loader:4.0.45', 'net/neoforged/fancymodloader/loader/4.0.45/loader-4.0.45.jar'),
  ],
}

const FALLBACK_26_3: Profile = {
  id: 'neoforge-26.3.0.119',
  inheritsFrom: '26.3',
  mainClass: 'net.neoforged.fml.startup.Client',
  arguments: {
    game: ['--fml.neoForgeVersion', '26.3.0.119', '--fml.mcVersion', '26.3', '--fml.neoFormVersion', '1'],
    jvm: [
      '-Djava.net.preferIPv6Addresses=system',
      '-DlibraryDirectory=${library_directory}',
      '--add-opens',
      'java.base/java.lang.invoke=ALL-UNNAMED',
      '--add-exports',
      'jdk.naming.dns/com.sun.jndi.dns=java.naming',
    ],
  },
  libraries: [
    lib(
      'net.neoforged.fancymodloader:loader:12.0.17',
      'net/neoforged/fancymodloader/loader/12.0.17/loader-12.0.17.jar',
    ),
  ],
}

function profile(version: string, fallback: Profile): { profile: Profile; real: boolean } {
  const file = `${REAL}/i-${version}/version.json`
  if (!existsSync(file)) return { profile: fallback, real: false }
  return { profile: JSON.parse(readFileSync(file, 'utf8')) as Profile, real: true }
}

/** A vanilla parent as Mojang's version files are laid out, with one library the profile also lists. */
function vanilla(id: string) {
  return {
    id,
    type: 'release',
    mainClass: 'net.minecraft.client.main.Main',
    assets: '17',
    assetIndex: {
      id: '17',
      url: 'https://piston-meta.mojang.com/x/17.json',
      sha1: '1'.repeat(40),
      size: 1,
      totalSize: 1,
    },
    downloads: { client: { url: 'https://piston-data.mojang.com/x/client.jar', sha1: '2'.repeat(40), size: 1 } },
    javaVersion: { component: 'java-runtime-delta', majorVersion: 21 },
    arguments: {
      game: ['--username', '${auth_player_name}', '--version', '${version_name}', '--gameDir', '${game_directory}'],
      jvm: ['-Djava.library.path=${natives_directory}', '-cp', '${classpath}'],
    },
    libraries: [
      {
        name: 'com.google.code.gson:gson:2.10.1',
        downloads: {
          artifact: {
            path: 'com/google/code/gson/gson/2.10.1/gson-2.10.1.jar',
            url: 'https://libraries.minecraft.net/com/google/code/gson/gson/2.10.1/gson-2.10.1.jar',
            sha1: '3'.repeat(40),
            size: 1,
          },
        },
      },
    ],
  }
}

async function launchOf(mc: string, nf: Profile) {
  const root = await mkdtemp(path.join(tmpdir(), 'cubefolio-neoforge-launch-'))
  const store = path.join(root, 'minecraft')
  for (const [id, json] of [
    [mc, vanilla(mc)],
    [nf.id, nf],
  ] as const) {
    await mkdir(path.join(store, 'versions', id), { recursive: true })
    await writeFile(path.join(store, 'versions', id, `${id}.json`), JSON.stringify(json))
  }
  const runtime = createMinecraftRuntime({
    storeDir: store,
    downloader: {} as Downloader,
    resolveVersion: () => Promise.reject(new Error('unused')),
  })
  const launch = await runtime.buildLaunch({
    game: { gameVersion: mc, profileId: nf.id } as unknown as InstalledGame,
    java: { executable: 'java' } as unknown as JavaRuntime,
    gameDir: path.join(root, 'game'),
    nativesDir: path.join(root, 'natives'),
    player: { name: 'Cubefolio', uuid: '0'.repeat(32) },
    memoryMb: 2048,
    extraJvmArgs: ['-Dmas.port=1'],
    window: { width: 854, height: 480 },
  })
  return { launch, store }
}

/** What the official launcher puts for the profile's own JVM arguments, `${version_name}` aside. */
function officialJvm(nf: Profile, store: string, versionName: string): string[] {
  const libraries = `${store.replaceAll('\\', '/')}/libraries`
  return nf.arguments.jvm.map((arg) =>
    arg
      .replaceAll('${library_directory}', libraries)
      .replaceAll('${classpath_separator}', path.delimiter)
      .replaceAll('${version_name}', versionName),
  )
}

describe('the command line of a NeoForge profile', () => {
  it('21.1.268: the parent then the profile, the module path, the client jar ignored by its name', async () => {
    const { profile: nf, real } = profile('21.1.268', FALLBACK_21_1)
    const { launch, store } = await launchOf('1.21.1', nf)
    const args = launch.args
    const main = args.indexOf(nf.mainClass)
    expect(main).toBeGreaterThan(0)
    // JVM: -Xmx, the parent's arguments, the profile's (in its order), then the engine's properties.
    const cp = args[args.indexOf('-cp') + 1] ?? ''
    expect(args.slice(0, 4)).toEqual([
      '-Xmx2048M',
      `-Djava.library.path=${path.join(launch.cwd, '..', 'natives').replaceAll('\\', '/')}`,
      '-cp',
      cp,
    ])
    expect(args.slice(4, 4 + nf.arguments.jvm.length)).toEqual(officialJvm(nf, store, '1.21.1'))
    expect(args.slice(main - 1, main)).toEqual(['-Dmas.port=1'])
    // Game: the parent's then the profile's, verbatim; `${version_name}` there is the profile id.
    expect(args.slice(main + 1, main + 3)).toEqual(['--username', 'Cubefolio'])
    expect(args.slice(main + 3, main + 5)).toEqual(['--version', nf.id])
    expect(args.slice(args.length - nf.arguments.game.length - 4)).toEqual([...nf.arguments.game, ...WINDOW])
    // Classpath: every library once, then the client jar, which -DignoreList names.
    const entries = cp.split(path.delimiter)
    expect(new Set(entries).size).toBe(entries.length)
    for (const library of nf.libraries) {
      expect(entries).toContain(`${store}/libraries/${library.downloads.artifact.path}`.replaceAll('\\', '/'))
    }
    expect(entries.at(-1)).toBe(path.join(store, 'versions', '1.21.1', '1.21.1.jar').replaceAll('\\', '/'))
    expect(args).toContain('-DignoreList=client-extra,1.21.1.jar')
    expect(args.filter((arg) => arg.startsWith('-DlibraryDirectory='))).toHaveLength(1)
    const modulePath = args[args.indexOf('-p') + 1] ?? ''
    expect(modulePath.split(path.delimiter).every((jar) => entries.includes(jar))).toBe(true)
    if (!real) expect(modulePath.split(path.delimiter)).toHaveLength(2)
  })

  it("26.3.0.119: FML's own main class on a plain classpath, the client jar on it (GameLocator claims it)", async () => {
    const { profile: nf } = profile('26.3.0.119', FALLBACK_26_3)
    const { launch, store } = await launchOf('26.3', nf)
    const args = launch.args
    const main = args.indexOf('net.neoforged.fml.startup.Client')
    expect(main).toBeGreaterThan(0)
    expect(args).not.toContain('-p')
    expect(args.slice(4, 4 + nf.arguments.jvm.length)).toEqual(officialJvm(nf, store, '26.3'))
    expect(args.slice(args.length - nf.arguments.game.length - 4)).toEqual([...nf.arguments.game, ...WINDOW])
    const cp = (args[args.indexOf('-cp') + 1] ?? '').split(path.delimiter)
    expect(cp.at(-1)).toBe(path.join(store, 'versions', '26.3', '26.3.jar').replaceAll('\\', '/'))
  })
})

describe('checkIgnoredGameJar', () => {
  const BSL = 'cpw.mods.bootstraplauncher.BootstrapLauncher'
  const cp = ['C:/s/libraries/a.jar', 'C:/s/versions/1.21.1/1.21.1.jar'].join(path.delimiter)

  it('accepts a client jar the ignore list names, refuses one it does not', () => {
    expect(() => checkIgnoredGameJar(BSL, ['-DignoreList=client-extra,1.21.1.jar', '-cp', cp])).not.toThrow()
    expect(() => checkIgnoredGameJar(BSL, ['-DignoreList=client-extra,neoforge-21.1.268.jar', '-cp', cp])).toThrow(
      /not in -DignoreList/,
    )
    expect(() => checkIgnoredGameJar(BSL, ['-cp', cp])).toThrow()
  })

  it('leaves every other main class alone', () => {
    expect(() => checkIgnoredGameJar('net.neoforged.fml.startup.Client', ['-cp', cp])).not.toThrow()
    expect(() => checkIgnoredGameJar('net.fabricmc.loader.impl.launch.knot.KnotClient', [])).not.toThrow()
  })
})
