// Wave U6C (D-233): NeoForge installed as its installer would install it for a client, through the
// engine's Downloader, against an imitation of the official hosts (a fetch that serves generated
// files by URL and records every request). The processors are not run: a fake runner writes the
// files a real tool would write, so the test proves what is run, with what, and what is recorded.
// Every file is made here: no game file, no NeoForge file (I-4).
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createDownloader } from '../../src/minecraft/download.ts'
import { installGame, readInstallStatus, type InstallerDeps } from '../../src/minecraft/installer.ts'
import { createInstallPlanner } from '../../src/minecraft/minecraftRuntime.ts'
import {
  artifactPath,
  installNeoForgeProfile,
  NEOFORGE_INSTALL_RECORD,
  NeoForgeInstallError,
  NeoForgeInstallRecordSchema,
  neoforgeInstallerUrl,
  readNeoForgeInstallState,
  replaceTokens,
  type NeoForgeProcessorRun,
} from '../../src/minecraft/neoforgeInstaller.ts'
import { OFFICIAL_HOSTS, assertOfficialUrl } from '../../src/minecraft/officialHosts.ts'
import type { CatalogVersion, JavaRuntimes, LoaderSpec } from '../../src/minecraft/types.ts'
import { createZipWriter } from '../../src/platform/zipWriter.ts'

const MC = '1.21.1'
const NF = '21.1.1'
const LOADER: LoaderSpec = { kind: 'neoforge', version: NF }
const MAVEN = 'https://maven.neoforged.net/releases/'
const sha1 = (bytes: Uint8Array) => createHash('sha1').update(bytes).digest('hex')
const text = (value: string) => new TextEncoder().encode(value)

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function zip(file: string, entries: Record<string, Uint8Array>): Promise<Uint8Array> {
  await mkdir(path.dirname(file), { recursive: true })
  const writer = await createZipWriter(file)
  for (const [name, data] of Object.entries(entries)) await writer.add(name, data)
  await writer.close()
  return readFile(file)
}

interface Hosts {
  readonly files: Map<string, Uint8Array>
  readonly requests: string[]
  readonly fetch: typeof globalThis.fetch
}

/** The official hosts, imitated: every URL must pass the allowlist, unknown URLs answer 404. */
function officialHosts(): Hosts {
  const files = new Map<string, Uint8Array>()
  const requests: string[] = []
  const fetch = ((input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input)
    assertOfficialUrl(url)
    requests.push(url)
    const body = files.get(url)
    if (body === undefined) return Promise.resolve(new Response('not found', { status: 404 }))
    return Promise.resolve(new Response(body, { status: 200, headers: { 'content-length': String(body.byteLength) } }))
  }) as typeof globalThis.fetch
  return { files, requests, fetch }
}

interface Library {
  readonly name: string
  readonly downloads: { readonly artifact: { path: string; url: string; sha1: string; size: number } }
}

function library(hosts: Hosts, name: string, bytes: Uint8Array, base = MAVEN): Library {
  const relative = artifactPath(name)
  const url = `${base}${relative}`
  hosts.files.set(url, bytes)
  return { name, downloads: { artifact: { path: relative, url, sha1: sha1(bytes), size: bytes.byteLength } } }
}

const TOOLS = 'net.neoforged.installertools:installertools:2.1.2'
const SPLITTER = 'net.neoforged.installertools:jarsplitter:2.1.2'
const PATCHER = 'net.neoforged.installertools:binarypatcher:2.1.2:fatjar'
const NEOFORM = `net.neoforged:neoform:${MC}-20240808.144430`

interface Fixture {
  readonly storeDir: string
  readonly hosts: Hosts
  readonly deps: InstallerDeps
  readonly runs: NeoForgeProcessorRun[]
  readonly javaAsked: string[]
  readonly mappings: Uint8Array
}

/** A store with Minecraft 1.21.1's version file, and the hosts serving a NeoForge 21.1.1 of era (a). */
async function fixture(
  options: {
    readonly processors?: readonly unknown[]
    readonly installerData?: Record<string, unknown>
  } = {},
): Promise<Fixture> {
  const root = await mkdtemp(path.join(tmpdir(), 'cubefolio-neoforge-test-'))
  dirs.push(root)
  const storeDir = path.join(root, 'minecraft')
  const scratch = path.join(root, 'scratch')
  const hosts = officialHosts()

  // Mojang: version file, client jar, client mappings, an asset index without objects.
  const client = await zip(path.join(scratch, 'client.jar'), { 'net/minecraft/client/main/Main.class': text('x') })
  const mappings = text('net.minecraft.client.Minecraft -> fhe:\n')
  const assetIndex = text(JSON.stringify({ objects: {} }))
  const mojang = 'https://piston-data.mojang.com/v1/objects/'
  hosts.files.set(`${mojang}${sha1(client)}/client.jar`, client)
  hosts.files.set(`${mojang}${sha1(mappings)}/client.txt`, mappings)
  hosts.files.set(`${mojang}${sha1(assetIndex)}/17.json`, assetIndex)
  const vanilla = text(
    JSON.stringify({
      id: MC,
      type: 'release',
      mainClass: 'net.minecraft.client.main.Main',
      assets: '17',
      assetIndex: {
        id: '17',
        sha1: sha1(assetIndex),
        size: assetIndex.byteLength,
        totalSize: 0,
        url: `${mojang}${sha1(assetIndex)}/17.json`,
      },
      downloads: {
        client: { sha1: sha1(client), size: client.byteLength, url: `${mojang}${sha1(client)}/client.jar` },
        client_mappings: {
          sha1: sha1(mappings),
          size: mappings.byteLength,
          url: `${mojang}${sha1(mappings)}/client.txt`,
        },
      },
      javaVersion: { component: 'java-runtime-delta', majorVersion: 21 },
      libraries: [],
      arguments: { game: [], jvm: [] },
      releaseTime: '2024-08-08T12:24:45+00:00',
      time: '2024-08-08T12:24:45+00:00',
    }),
  )
  const versionUrl = `https://piston-meta.mojang.com/v1/packages/${sha1(vanilla)}/${MC}.json`
  hosts.files.set(versionUrl, vanilla)

  // NeoForge: processor jars, NeoForm data, the universal jar, one runtime library.
  const manifest = (main: string) => ({
    'META-INF/MANIFEST.MF': text(`Manifest-Version: 1.0\r\nMain-Class: ${main}\r\n\r\n`),
  })
  const libraries = [
    library(hosts, TOOLS, await zip(path.join(scratch, 't.jar'), manifest('net.neoforged.installertools.ConsoleTool'))),
    library(hosts, SPLITTER, await zip(path.join(scratch, 's.jar'), manifest('net.neoforged.jarsplitter.ConsoleTool'))),
    library(
      hosts,
      PATCHER,
      await zip(path.join(scratch, 'p.jar'), manifest('net.neoforged.binarypatcher.ConsoleTool')),
    ),
    library(hosts, `${NEOFORM}@zip`, text('neoform zip')),
    library(hosts, `net.neoforged:neoforge:${NF}:universal`, text('universal jar')),
    library(hosts, 'net.sf.jopt-simple:jopt-simple:5.0.4', text('jopt'), 'https://libraries.minecraft.net/'),
  ]
  const runtimeLibrary = library(hosts, 'net.neoforged:bus:8.0.5', text('bus'))
  const versionJson = {
    id: `neoforge-${NF}`,
    inheritsFrom: MC,
    type: 'release',
    mainClass: 'cpw.mods.bootstraplauncher.BootstrapLauncher',
    arguments: { game: ['--fml.neoForgeVersion', NF], jvm: ['-DlibraryDirectory=${library_directory}'] },
    libraries: [runtimeLibrary],
  }
  const processors = options.processors ?? [
    {
      sides: ['server'],
      jar: TOOLS,
      classpath: [TOOLS],
      args: ['--task', 'BUNDLER_EXTRACT', '--input', '{MINECRAFT_JAR}', '--output', '{ROOT}/libraries/'],
    },
    {
      jar: TOOLS,
      classpath: [TOOLS, 'net.sf.jopt-simple:jopt-simple:5.0.4'],
      args: ['--task', 'MCP_DATA', '--input', `[${NEOFORM}@zip]`, '--output', '{MAPPINGS}', '--key', 'mappings'],
    },
    {
      jar: TOOLS,
      classpath: [TOOLS],
      args: ['--task', 'DOWNLOAD_MOJMAPS', '--version', MC, '--side', '{SIDE}', '--output', '{MOJMAPS}'],
    },
    {
      jar: TOOLS,
      classpath: [TOOLS],
      args: [
        '--task',
        'MERGE_MAPPING',
        '--left',
        '{MAPPINGS}',
        '--right',
        '{MOJMAPS}',
        '--output',
        '{MERGED_MAPPINGS}',
      ],
    },
    {
      sides: ['client'],
      jar: SPLITTER,
      classpath: [SPLITTER],
      args: [
        '--input',
        '{MINECRAFT_JAR}',
        '--slim',
        '{MC_SLIM}',
        '--extra',
        '{MC_EXTRA}',
        '--srg',
        '{MERGED_MAPPINGS}',
      ],
    },
    {
      jar: PATCHER,
      classpath: [PATCHER],
      args: ['--clean', '{MC_SLIM}', '--output', '{PATCHED}', '--apply', '{BINPATCH}'],
    },
  ]
  const both = (value: string) => ({ client: value, server: value })
  const install = {
    spec: 1,
    profile: 'NeoForge',
    version: `neoforge-${NF}`,
    minecraft: MC,
    json: '/version.json',
    data: {
      MAPPINGS: both(`[${NEOFORM}:mappings@txt]`),
      MOJMAPS: both(`[net.minecraft:client:${MC}-20240808.144430:mappings@txt]`),
      MERGED_MAPPINGS: both(`[${NEOFORM}:mappings-merged@txt]`),
      MC_SLIM: both(`[net.minecraft:client:${MC}-20240808.144430:slim]`),
      MC_EXTRA: both(`[net.minecraft:client:${MC}-20240808.144430:extra]`),
      PATCHED: both(`[net.neoforged:neoforge:${NF}:client]`),
      BINPATCH: { client: '/data/client.lzma', server: '/data/server.lzma' },
      MCP_VERSION: both("'1.21.1-20240808.144430'"),
      ...options.installerData,
    },
    processors,
    libraries,
  }
  const installer = await zip(path.join(scratch, 'installer.jar'), {
    'install_profile.json': text(JSON.stringify(install)),
    'version.json': text(JSON.stringify(versionJson)),
    'data/client.lzma': text('client patches'),
    'data/server.lzma': text('server patches'),
  })
  hosts.files.set(neoforgeInstallerUrl(NF), installer)
  hosts.files.set(`${neoforgeInstallerUrl(NF)}.sha1`, text(`${sha1(installer)}\n`))

  const runs: NeoForgeProcessorRun[] = []
  const javaAsked: string[] = []
  const javaRuntimes: JavaRuntimes = {
    list: () => Promise.resolve([]),
    ensure: (component) => {
      javaAsked.push(component)
      return Promise.resolve({ component, version: '21', home: root, executable: path.join(root, 'java.exe') })
    },
  }
  const catalogEntry: CatalogVersion = {
    id: MC,
    type: 'release',
    url: versionUrl,
    sha1: sha1(vanilla),
    releaseTime: '2024-08-08T12:24:45+00:00',
  }
  const deps: InstallerDeps = {
    storeDir,
    downloader: createDownloader({ fetch: hosts.fetch, retryDelayMs: 0, attemptsPerUrl: 1 }),
    resolveVersion: () => Promise.resolve(catalogEntry),
    planner: createInstallPlanner(storeDir),
    javaRuntimes,
    // A tool writes each file it names that is not there yet (its outputs), as the real tools do.
    runProcessor: async (run) => {
      runs.push(run)
      const main = run.args.indexOf('-cp') + 2
      for (const arg of run.args.slice(main + 1)) {
        if (!path.isAbsolute(arg) || arg.endsWith('/') || arg.endsWith(path.sep)) continue
        if ((await stat(arg).catch(() => null)) !== null) continue
        await mkdir(path.dirname(arg), { recursive: true })
        await writeFile(arg, `made by ${run.args[main]} for ${path.basename(arg)}`)
      }
      return { exitCode: 0 }
    },
  }
  return { storeDir, hosts, deps, runs, javaAsked, mappings }
}

const lib = (storeDir: string, descriptor: string) =>
  path.join(storeDir, 'libraries', ...artifactPath(descriptor).split('/'))

describe('NeoForge coordinates and tokens, as its installer reads them', () => {
  it('lays out Maven coordinates with classifier and extension', () => {
    expect(artifactPath('net.neoforged:neoforge:21.1.268:client')).toBe(
      'net/neoforged/neoforge/21.1.268/neoforge-21.1.268-client.jar',
    )
    expect(artifactPath('net.neoforged:neoform:1.21.1-20240808.144430:mappings@txt')).toBe(
      'net/neoforged/neoform/1.21.1-20240808.144430/neoform-1.21.1-20240808.144430-mappings.txt',
    )
    expect(artifactPath('net.neoforged:neoform:1.21.11-20251209.172050:mappings@tsrg.lzma')).toBe(
      'net/neoforged/neoform/1.21.11-20251209.172050/neoform-1.21.11-20251209.172050-mappings.tsrg.lzma',
    )
    expect(artifactPath('net.neoforged:neoform:1.21.1-20240808.144430@zip')).toBe(
      'net/neoforged/neoform/1.21.1-20240808.144430/neoform-1.21.1-20240808.144430.zip',
    )
    expect(artifactPath('net.neoforged:minecraft-client-patched:26.3.0.119')).toBe(
      'net/neoforged/minecraft-client-patched/26.3.0.119/minecraft-client-patched-26.3.0.119.jar',
    )
  })

  it('refuses coordinates that would leave the libraries', () => {
    for (const bad of ['a:..:1', 'a:b', 'a/b:c:1', 'a:b:1:../x', 'a:b:1@../jar', 'a:b:c:d:e']) {
      expect(() => artifactPath(bad), bad).toThrow()
    }
  })

  it('replaces {KEY}, keeps quoted text and escapes, refuses a missing key', () => {
    const tokens = new Map([
      ['ROOT', 'C:/store'],
      ['SIDE', 'client'],
    ])
    expect(replaceTokens(tokens, '{ROOT}/libraries/')).toBe('C:/store/libraries/')
    expect(replaceTokens(tokens, "'{SIDE}' is {SIDE}")).toBe('{SIDE} is client')
    expect(replaceTokens(tokens, '\\{SIDE}')).toBe('{SIDE}')
    expect(() => replaceTokens(tokens, '{NOPE}')).toThrow(/missing key NOPE/)
    expect(() => replaceTokens(tokens, '{ROOT')).toThrow(/unclosed/)
  })

  it('lists maven.neoforged.net among the official hosts, by its exact name', () => {
    expect(OFFICIAL_HOSTS).toContain('maven.neoforged.net')
    expect(() => assertOfficialUrl('https://maven.neoforged.net/releases/x.jar')).not.toThrow()
    expect(() => assertOfficialUrl('https://evil.maven.neoforged.net/x.jar')).toThrow()
    expect(() => assertOfficialUrl('https://maven.neoforged.net.evil.com/x.jar')).toThrow()
  })
})

// Each test installs a whole fake NeoForge (zips, hashes, the real Downloader): slow on a busy machine.
describe('installNeoForgeProfile', { timeout: 30_000 }, () => {
  it('installs through the Downloader, runs the client processors with the version Java, records the outputs', async () => {
    const f = await fixture()
    const report = await installGame(f.deps, MC, LOADER)
    expect(report.game.profileId).toBe(`neoforge-${NF}`)
    expect(report.game.javaComponent).toBe('java-runtime-delta')

    // Only official hosts, the installer's SHA-1 from the file next to it.
    for (const url of f.hosts.requests) expect(() => assertOfficialUrl(url)).not.toThrow()
    expect(f.hosts.requests).toContain(`${neoforgeInstallerUrl(NF)}.sha1`)
    // DOWNLOAD_MOJMAPS is replaced by the version's client_mappings, verified by its SHA-1.
    expect(f.hosts.requests.filter((url) => url.endsWith('/client.txt'))).toHaveLength(1)
    const mojmaps = lib(f.storeDir, `net.minecraft:client:${MC}-20240808.144430:mappings@txt`)
    expect(new Uint8Array(await readFile(mojmaps))).toEqual(f.mappings)

    // Client processors only, DOWNLOAD_MOJMAPS and the server one not run; the version's Java.
    expect(f.runs.map((run) => run.args[run.args.indexOf('-cp') + 2])).toEqual([
      'net.neoforged.installertools.ConsoleTool',
      'net.neoforged.installertools.ConsoleTool',
      'net.neoforged.jarsplitter.ConsoleTool',
      'net.neoforged.binarypatcher.ConsoleTool',
    ])
    expect(f.runs.map((run) => run.args[run.args.indexOf('--task') + 1]).slice(0, 2)).toEqual([
      'MCP_DATA',
      'MERGE_MAPPING',
    ])
    expect(f.javaAsked).toEqual(['java-runtime-delta'])
    for (const run of f.runs) {
      expect(run.executable).toBe(path.join(path.dirname(f.storeDir), 'java.exe'))
      expect(run.args).toContain('-Dhttps.proxyHost=127.0.0.1')
      // Every path a processor is given is in the store.
      for (const arg of run.args) if (path.isAbsolute(arg)) expect(arg.startsWith(f.storeDir)).toBe(true)
    }
    const mcp = f.runs[0]!
    expect(mcp.args[mcp.args.indexOf('-cp') + 1]!.split(path.delimiter)).toEqual([
      lib(f.storeDir, TOOLS),
      lib(f.storeDir, TOOLS),
      lib(f.storeDir, 'net.sf.jopt-simple:jopt-simple:5.0.4'),
    ])
    const patch = f.runs[3]!
    expect(patch.args.at(-1)).toBe(
      path.join(f.storeDir, 'versions', `neoforge-${NF}`, 'installer-data', 'data', 'client.lzma'),
    )

    // The record: installer, mappings, outputs with SHA-256, in the profile's folder.
    const recordFile = path.join(f.storeDir, 'versions', `neoforge-${NF}`, NEOFORGE_INSTALL_RECORD)
    const record = NeoForgeInstallRecordSchema.parse(JSON.parse(await readFile(recordFile, 'utf8')))
    expect(record.installer.path).toBe(`libraries/net/neoforged/neoforge/${NF}/neoforge-${NF}-installer.jar`)
    expect(record.processors.map((p) => [p.task, p.outputs.map((o) => path.posix.basename(o.path))])).toEqual([
      ['MCP_DATA', [`neoform-${MC}-20240808.144430-mappings.txt`]],
      ['MERGE_MAPPING', [`neoform-${MC}-20240808.144430-mappings-merged.txt`]],
      [null, [`client-${MC}-20240808.144430-slim.jar`, `client-${MC}-20240808.144430-extra.jar`]],
      [null, [`neoforge-${NF}-client.jar`]],
    ])
    const patched = lib(f.storeDir, `net.neoforged:neoforge:${NF}:client`)
    expect(record.processors[3]!.outputs[0]!.sha256).toBe(
      createHash('sha256')
        .update(await readFile(patched))
        .digest('hex'),
    )
    // The launcher profile as NeoForge wrote it, found through the index; the universal jar installed.
    const profile = JSON.parse(
      await readFile(path.join(f.storeDir, 'versions', `neoforge-${NF}`, `neoforge-${NF}.json`), 'utf8'),
    ) as { mainClass: string }
    expect(profile.mainClass).toBe('cpw.mods.bootstraplauncher.BootstrapLauncher')
    expect(JSON.parse(await readFile(path.join(f.storeDir, 'mas-loader-profiles.json'), 'utf8'))).toEqual({
      [`neoforge/${MC}/${NF}`]: `neoforge-${NF}`,
    })
    expect((await stat(lib(f.storeDir, `net.neoforged:neoforge:${NF}:universal`))).isFile()).toBe(true)
    expect((await stat(lib(f.storeDir, 'net.neoforged:bus:8.0.5'))).isFile()).toBe(true)

    const status = await readInstallStatus(f.deps, MC, LOADER)
    expect(status).toMatchObject({ loaderProfile: true, complete: true })
  })

  it('downloads and processes nothing the second time', async () => {
    const f = await fixture()
    await installGame(f.deps, MC, LOADER)
    f.hosts.requests.length = 0
    f.runs.length = 0
    f.javaAsked.length = 0
    const again = await installGame(f.deps, MC, LOADER)
    expect(f.hosts.requests).toEqual([])
    expect(f.runs).toEqual([])
    expect(f.javaAsked).toEqual([])
    expect(again.downloadedFiles).toBe(0)
  })

  it('runs the processors again when an output was modified, and only then', async () => {
    const f = await fixture()
    await installGame(f.deps, MC, LOADER)
    const patched = lib(f.storeDir, `net.neoforged:neoforge:${NF}:client`)
    await writeFile(patched, 'tampered!')
    // Status reads sizes only: a file of another size is not complete.
    expect((await readInstallStatus(f.deps, MC, LOADER)).complete).toBe(false)
    f.runs.length = 0
    f.hosts.requests.length = 0
    await installGame(f.deps, MC, LOADER)
    expect(f.runs).toHaveLength(4)
    expect(f.hosts.requests).toEqual([])
    expect(await readFile(patched, 'utf8')).toMatch(/^made by/)
  })

  it('reads a store without its record as not installed', async () => {
    const f = await fixture()
    await installGame(f.deps, MC, LOADER)
    await rm(path.join(f.storeDir, 'versions', `neoforge-${NF}`, NEOFORGE_INSTALL_RECORD))
    expect(await readInstallStatus(f.deps, MC, LOADER)).toMatchObject({ loaderProfile: false, complete: false })
    expect((await readNeoForgeInstallState(f.storeDir, MC, LOADER)).recorded).toBe(false)
  })

  it('fails explicitly when a processor fails, and records nothing', async () => {
    const f = await fixture()
    const deps = { ...f.deps, runProcessor: () => Promise.resolve({ exitCode: 1 }) }
    await expect(installGame(deps, MC, LOADER)).rejects.toThrow(/ended with code 1/)
    expect(await readFile(path.join(f.storeDir, 'mas-loader-profiles.json'), 'utf8').catch(() => null)).toBeNull()
  })

  it('refuses a processor it does not know, a task it does not run, a path outside the store', async () => {
    const unknown = await fixture({
      processors: [{ jar: 'com.example:tool:1', classpath: [], args: ['--output', '{PATCHED}'] }],
    })
    await expect(installGame(unknown.deps, MC, LOADER)).rejects.toThrow(/unknown tool/)
    expect(unknown.runs).toEqual([])

    const task = await fixture({
      processors: [{ jar: TOOLS, classpath: [TOOLS], args: ['--task', 'EXTRACT_FILES', '--to', '{PATCHED}'] }],
    })
    await expect(installGame(task.deps, MC, LOADER)).rejects.toThrow(/EXTRACT_FILES is not one the engine runs/)

    const outside = await fixture({
      processors: [{ jar: PATCHER, classpath: [PATCHER], args: ['--clean', '{MC_SLIM}', '--output', '{OUT}'] }],
      installerData: { OUT: { client: "'C:/Users/someone/AppData/Roaming/.minecraft/x.jar'", server: "''" } },
    })
    await expect(installGame(outside.deps, MC, LOADER)).rejects.toThrow(NeoForgeInstallError)
    await expect(installGame(outside.deps, MC, LOADER)).rejects.toThrow(/outside the store/)
    expect(outside.runs).toEqual([])

    // DOWNLOAD_MOJMAPS's output is checked like the others: a relative path would land in the engine's
    // working folder.
    const mojmaps = await fixture({
      processors: [
        {
          jar: TOOLS,
          classpath: [TOOLS],
          args: ['--task', 'DOWNLOAD_MOJMAPS', '--version', MC, '--side', '{SIDE}', '--output', '{MOJ}'],
        },
      ],
      installerData: { MOJ: { client: "'client_mappings.txt'", server: "''" } },
    })
    await expect(installGame(mojmaps.deps, MC, LOADER)).rejects.toThrow(
      /DOWNLOAD_MOJMAPS writes .* outside the libraries/,
    )
    expect(mojmaps.runs).toEqual([])
  })

  it('refuses an installer whose SHA-1 does not match the file next to it', async () => {
    const f = await fixture()
    f.hosts.files.set(`${neoforgeInstallerUrl(NF)}.sha1`, text('0'.repeat(40)))
    await expect(installGame(f.deps, MC, LOADER)).rejects.toThrow(/SHA-1 mismatch/)
  })

  it('refuses without the Java runtimes when processors must run', async () => {
    const f = await fixture()
    const { javaRuntimes: _, ...deps } = f.deps
    await expect(
      installNeoForgeProfile({ storeDir: f.storeDir, downloader: deps.downloader, gameVersion: MC, loader: LOADER }),
    ).rejects.toThrow(/version file of Minecraft 1.21.1 is not in the store/)
    await expect(installGame(deps, MC, LOADER)).rejects.toThrow(/need the Java runtime/)
  })
})
