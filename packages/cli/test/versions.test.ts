// `mas versions list|diff|scan` (wave U4, D-158, D-159) over the real services and downloader, Mojang
// served from memory: a manifest of three versions, their version files, small jars drawn here and
// their asset indexes. Every --json output is checked against its schema; nothing leaves the machine.
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { AGENTS_MANIFEST_FILE_NAME, VersionsDiffSchema, VersionsListSchema, VersionsScanSchema } from '@mas/contracts'
import {
  createDownloader,
  createMinecraftServices,
  encodePng,
  UnknownVersionError,
  VERSION_MANIFEST_URL,
} from '@mas/core'
import { buildStoredZip } from '@mas/core/testing'
import { describe, expect, it } from 'vitest'
import { versionsCommand } from '../src/commands/versions.ts'
import { UsageError, type CliDependencies, type CommandContext } from '../src/commands/shared.ts'

const NOW = new Date('2026-12-04T10:00:00.000Z')
const sha1 = (data: string | Buffer) => createHash('sha1').update(data).digest('hex')
const urlOf = (data: string | Buffer) => `https://piston-meta.mojang.com/v1/packages/${sha1(data)}/file`

const jar = (entries: Record<string, string | Uint8Array>) =>
  buildStoredZip(
    new Map(
      Object.entries(entries).map(([name, value]) => [
        name,
        typeof value === 'string' ? Buffer.from(value, 'utf8') : Buffer.from(value),
      ]),
    ),
  )

/** A 16×16 PNG whose pixels are opaque and fully transparent in turn: a cutout (wave U7, D-236). */
const TUFF = encodePng({
  width: 16,
  height: 16,
  data: new Uint8Array(16 * 16 * 4).map((_, i) => (i % 4 === 3 ? (i % 8 === 3 ? 255 : 0) : 90)),
})

const BASE = {
  'assets/.mcassetsroot': '',
  'assets/minecraft/textures/block/stone.png': 'stone',
  'assets/minecraft/lang/en_us.json': '{}',
}

/** 26.3, then a snapshot that adds a texture, then one that changes only a language. */
const VERSIONS = [
  { id: '26.3', type: 'release', releaseTime: '2026-11-17T10:00:00+00:00', jar: jar(BASE) },
  {
    id: '26.4-snapshot-1',
    type: 'snapshot',
    releaseTime: '2026-11-24T10:00:00+00:00',
    jar: jar({ ...BASE, 'assets/minecraft/textures/block/tuff.png': TUFF }),
  },
  {
    id: '26.4-snapshot-2',
    type: 'snapshot',
    releaseTime: '2026-12-01T10:00:00+00:00',
    jar: jar({
      ...BASE,
      'assets/minecraft/textures/block/tuff.png': TUFF,
      'assets/minecraft/lang/en_us.json': '{"a":"b"}',
    }),
  },
]

const AGENT_JAR = Buffer.from('a fake agent jar')

/** Mojang in memory: every file it serves, and every URL asked for. */
function fakeMojang() {
  const served = new Map<string, string | Buffer>()
  const serve = (data: string | Buffer) => {
    served.set(urlOf(data), data)
    return { url: urlOf(data), sha1: sha1(data), size: Buffer.byteLength(data) }
  }
  const entries = VERSIONS.map((version) => {
    const index = JSON.stringify({ objects: {} })
    const versionFile = JSON.stringify({
      javaVersion: { component: 'java-runtime-epsilon', majorVersion: 25 },
      downloads: { client: serve(version.jar) },
      assetIndex: { id: '36', ...serve(index) },
    })
    const { url, sha1: hash } = serve(versionFile)
    return {
      id: version.id,
      type: version.type,
      url,
      sha1: hash,
      time: version.releaseTime,
      releaseTime: version.releaseTime,
    }
  })
  served.set(
    VERSION_MANIFEST_URL,
    JSON.stringify({ latest: { release: '26.3', snapshot: '26.4-snapshot-2' }, versions: entries.reverse() }),
  )
  const asked: string[] = []
  const fetch = (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input)
    asked.push(url)
    const body = served.get(url)
    return Promise.resolve(new Response(body ?? '', { status: body === undefined ? 404 : 200 }))
  }
  return { fetch, asked }
}

interface Run {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

async function setUp() {
  const home = await mkdtemp(path.join(tmpdir(), 'cubefolio-cli-versions-test-'))
  const agentsDir = path.join(home, 'agents')
  await mkdir(agentsDir)
  await writeFile(path.join(agentsDir, 'agent.jar'), AGENT_JAR)
  await writeFile(
    path.join(agentsDir, AGENTS_MANIFEST_FILE_NAME),
    JSON.stringify({
      schema: 1,
      generatedAt: NOW.toISOString(),
      agents: [
        {
          family: 'fabric-26',
          agentVersion: '1.0.0',
          renderRevision: 1,
          protocol: [1],
          gameVersions: ['26.3'],
          loader: { kind: 'fabric', version: '0.20.1' },
          jar: {
            file: 'agent.jar',
            sha256: createHash('sha256').update(AGENT_JAR).digest('hex'),
            size: AGENT_JAR.length,
          },
        },
      ],
    }),
  )
  const mojang = fakeMojang()
  const deps = {
    pathContext: () => ({
      env: { APPDATA: path.join(home, 'config'), LOCALAPPDATA: path.join(home, 'data') },
      platform: process.platform,
      homeDir: home,
      cwd: home,
    }),
    createServices: ({ dataDir }: { dataDir: string }) =>
      createMinecraftServices({ dataDir, agentsDir, downloader: createDownloader({ fetch: mojang.fetch }) }),
    now: () => NOW,
    onInterrupt: () => () => undefined,
  } as unknown as CliDependencies

  const mas = async (...args: string[]): Promise<Run> => {
    let stdout = ''
    let stderr = ''
    const ctx: CommandContext = {
      io: {
        stdout: (text) => {
          stdout += text
        },
        stderr: (text) => {
          stderr += text
        },
      },
      deps,
      json: false,
    }
    const code = await versionsCommand(ctx, args)
    return { code, stdout, stderr }
  }
  return { mas, asked: mojang.asked }
}

const ACCEPT = '--accept-license-ownership'

describe('mas versions scan', () => {
  it('downloads nothing before the attestation', async () => {
    const { mas, asked } = await setUp()
    const run = await mas('scan', '--series', '26.4', '--json')
    expect(run.code).toBe(1)
    expect(run.stderr).toMatch(/refused.*--accept-license-ownership/s)
    expect(asked).toEqual([])
  })

  it('compares each version of a series with the one before it, and versions list shows it', async () => {
    const { mas } = await setUp()
    const run = await mas('scan', '--series', '26.4', ACCEPT, '--json')
    expect(run.code).toBe(0)
    const result = VersionsScanSchema.parse(JSON.parse(run.stdout))
    expect(result.series).toBe('26.4')
    expect(result.failed).toEqual([])
    expect(result.results.map((summary) => [summary.version, summary.against, summary.class])).toEqual([
      ['26.4-snapshot-1', '26.3', 'new'],
      ['26.4-snapshot-2', '26.4-snapshot-1', 'unchanged'],
    ])
    // Three version files, three jars, and one asset index: the three versions share it (kept by SHA-1).
    expect(result.downloadedFiles).toBe(7)

    const listed = VersionsListSchema.parse(JSON.parse((await mas('list', '--snapshots', '--json')).stdout))
    const row = (id: string) => listed.versions.find((version) => version.id === id)
    expect(listed.versions.map((version) => [version.id, version.previous])).toEqual([
      ['26.4-snapshot-2', '26.4-snapshot-1'],
      ['26.4-snapshot-1', '26.3'],
      ['26.3', null],
    ])
    expect(row('26.3')).toMatchObject({
      series: '26.3',
      supported: true,
      support: { status: 'supported' },
      changes: null,
    })
    expect(row('26.4-snapshot-1')).toMatchObject({
      series: '26.4',
      supported: false,
      support: { status: 'not-yet' },
      changes: { against: '26.3', class: 'new', visual: { added: 1, modified: 0, removed: 0 } },
    })
    expect(row('26.4-snapshot-2')?.changes).toMatchObject({ against: '26.4-snapshot-1', class: 'unchanged' })

    const text = await mas('list', '--snapshots')
    expect(text.stdout).toMatch(/26\.4-snapshot-1 +snapshot +26\.4 .* new vs 26\.3 /)
    expect(text.stdout).toMatch(/26\.3 +release +26\.3 .* supported +- /)
  })

  it('compares the versions named, says which could not be, and exits with 1', async () => {
    const { mas } = await setUp()
    const run = await mas('scan', '26.4-snapshot-2', '26.3', ACCEPT)
    expect(run.code).toBe(1)
    expect(run.stdout).toContain('Versions named: 1 of 2 compared and kept')
    expect(run.stdout).toMatch(/26\.4-snapshot-2 +26\.4-snapshot-1 +unchanged/)
    expect(run.stdout).toContain('Not compared: 26.3: no earlier release or snapshot to compare Minecraft 26.3 with')
  })

  it('refuses a wrong request before downloading anything', async () => {
    const { mas, asked } = await setUp()
    await expect(mas('scan', ACCEPT)).rejects.toThrow(UsageError)
    await expect(mas('scan', '--series', '26.4', '26.3', ACCEPT)).rejects.toThrow(UsageError)
    await expect(mas('scan', '26.3', '99.9', ACCEPT)).rejects.toThrow(UnknownVersionError)
    const empty = await mas('scan', '--series', '27.1', ACCEPT)
    expect(empty).toMatchObject({ code: 1, stdout: '' })
    expect(empty.stderr).toContain('no release or snapshot of the series "27.1"')
    expect(asked).toEqual([VERSION_MANIFEST_URL])
  })
})

describe('mas versions diff', () => {
  it('says what changed from a to b, keeps nothing, and lists the files on demand', async () => {
    const { mas } = await setUp()
    const json = await mas('diff', '26.3', '26.4-snapshot-1', ACCEPT, '--json')
    expect(json.code).toBe(0)
    const diff = VersionsDiffSchema.parse(JSON.parse(json.stdout))
    expect(diff.summary).toMatchObject({ version: '26.4-snapshot-1', against: '26.3', class: 'new' })
    expect(diff.files).toEqual([
      {
        path: 'assets/minecraft/textures/block/tuff.png',
        change: 'added',
        image: {
          before: null,
          after: { width: 16, height: 16, alpha: 'cutout' },
          dimensions: null,
          transparency: null,
          problem: null,
        },
      },
    ])

    // Wave U7 (D-236): --files gives the dimensions and transparency of each side of a PNG file.
    const files = await mas('diff', '26.3', '26.4-snapshot-1', '--files')
    expect(files.stdout).toMatch(/\s+FILE\s+DIMENSIONS\s+TRANSPARENCY\n/)
    expect(files.stdout).toMatch(/\+\s+assets\/minecraft\/textures\/block\/tuff\.png\s+- → 16×16\s+- → cutout\n/)

    const text = await mas('diff', '26.4-snapshot-1', '26.4-snapshot-2', '--files')
    expect(text.code).toBe(0)
    expect(text.stdout).toContain('Minecraft 26.4-snapshot-2 compared with 26.4-snapshot-1: unchanged')
    expect(text.stdout).toContain('No file that can change an image differs.')

    const listed = VersionsListSchema.parse(JSON.parse((await mas('list', '--snapshots', '--json')).stdout))
    expect(listed.versions.every((version) => version.changes === null)).toBe(true)
  })

  it('refuses a version compared with itself or one Mojang does not list', async () => {
    const { mas } = await setUp()
    await expect(mas('diff', '26.3', '26.3', ACCEPT)).rejects.toThrow(UsageError)
    await expect(mas('diff', '26.3', '26.9', ACCEPT)).rejects.toThrow(UnknownVersionError)
  })
})
