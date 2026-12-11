// `npm run release:publish` and an agents pack (D-247): the release of a version may hold the files
// of a pack (agents.json, agents.json.sig, jars) that release:agents uploaded after it. Publishing
// again removes any file that is not a file of the release (D-136), but never those, as long as the
// pack still works with the installer published: later than the agents it bundles, every jar on the
// release or bundled. A pack that would not is refused (nothing changes), or removed on request
// (--drop-agents-pack). Run on a real signed release folder made here (verified by verify.mjs as in
// production) and a fake GitHub CLI.
import { generateKeyPairSync } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { main } from '../release/publish.mjs'
import { readUpdateYml, sha256Hex, sha512Base64 } from '../release/lib/common.mjs'
import { keyIdOf, publicKeyBase64 } from '../release/lib/keys.mjs'
import { releaseFiles, SUMS_FILE, writeChannelFiles } from '../release/lib/releaseFiles.mjs'
import { buildSignature } from '../release/lib/signature.mjs'

const VERSION = '1.0.0'
const BUNDLED_AT = '2026-12-01T00:00:00.000Z'
const PACK_JAR = 'mas-agent-fabric-26-1.0.0+26.2.jar'
const CHANGELOG = `# Changelog\n\n## [${VERSION}] — First\n\n- The first version.\n`

interface Asset {
  name: string
  size: number
  state?: string
}
type GhResult = { status: number; stdout: string; stderr: string }

let root = ''
let dir = ''

const write = (file: string, content: string | Buffer): void => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'mas-publish-pack-'))
  dir = join(root, 'dist')
  const { privateKey } = generateKeyPairSync('ed25519')
  const publicKey = publicKeyBase64(privateKey)
  const keyId = keyIdOf(publicKey)
  write(join(root, 'apps', 'desktop', 'package.json'), JSON.stringify({ version: VERSION }))
  write(
    join(root, 'apps', 'desktop', 'src', 'main', 'updater', 'releaseKeys.json'),
    JSON.stringify({ keys: [{ keyId, publicKey, addedAt: '2026-12-01', note: 'test' }] }),
  )
  write(join(root, 'CHANGELOG.md'), CHANGELOG)

  const files = releaseFiles(VERSION) as ReturnType<typeof releaseFiles> & { installer: string; summed: string[] }
  write(join(dir, files.installer), Buffer.from('MZ fake installer'))
  write(join(dir, `${files.installer}.blockmap`), Buffer.from('fake blockmap'))
  const sha512 = await sha512Base64(join(dir, files.installer))
  write(
    join(dir, 'latest.yml'),
    `version: ${VERSION}\npath: ${files.installer}\nsha512: ${sha512}\nreleaseDate: '2026-12-01T00:00:00.000Z'\n`,
  )
  writeChannelFiles(dir, VERSION, { changelog: CHANGELOG })
  for (const name of ['latest.yml', 'beta.yml']) {
    const signature = buildSignature(privateKey, name, readUpdateYml(join(dir, name))) as object
    write(join(dir, `${name}.sig`), `${JSON.stringify(signature, null, 2)}\n`)
  }
  write(
    join(dir, 'build-info.json'),
    JSON.stringify({
      format: 'mas.build-info',
      version: '1.0',
      product: { name: 'Cubefolio', id: 'io.github.kyoonit.cubefolio' },
      appVersion: VERSION,
      channel: 'stable',
      commit: 'a'.repeat(40),
      dirty: false,
      builtAt: '2026-12-01T00:00:00.000Z',
      tools: {},
      agents: [],
      updateKeys: [{ keyId, source: 'release' }],
      feed: { provider: 'github', owner: 'Kyoonit', repo: 'cubefolio' },
    }),
  )
  // The agents this installer bundles (none here): what an agents pack on the release is checked against.
  write(
    join(dir, 'win-unpacked', 'resources', 'agents', 'agents.json'),
    JSON.stringify({ schema: 1, generatedAt: BUNDLED_AT, agents: [] }),
  )
  write(join(dir, 'sbom.cdx.json'), '{"bomFormat":"CycloneDX"}\n')
  const lines: string[] = []
  for (const name of files.summed) lines.push(`${await sha256Hex(join(dir, name))}  ${name}`)
  write(join(dir, SUMS_FILE), `${lines.join('\n')}\n`)
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

/** agents.json of a pack naming one jar ('a'.repeat(64), 42 bytes) for Minecraft 26.2. */
function packManifest(generatedAt: string, jar = PACK_JAR): string {
  return JSON.stringify({
    schema: 1,
    generatedAt,
    agents: [
      {
        family: 'fabric-26',
        agentVersion: '1.0.0',
        renderRevision: 1,
        protocol: [1],
        gameVersions: ['26.2'],
        loader: { kind: 'fabric', version: '0.18.0' },
        jar: { file: jar, sha256: 'a'.repeat(64), size: 42 },
      },
    ],
  })
}

/** A published release in memory, every call recorded; `pack` is the agents.json it serves. */
function fakeGh(initial: Asset[], pack: string = packManifest('2026-12-10T00:00:00.000Z')) {
  let assets = [...initial]
  const calls: string[][] = []
  const ok = (stdout = ''): GhResult => ({ status: 0, stdout, stderr: '' })
  const gh = (args: string[]): GhResult => {
    calls.push(args)
    switch (args[1]) {
      case 'view':
        return ok(JSON.stringify({ isDraft: false, isPrerelease: false, assets }))
      case 'upload':
        for (const file of args.slice(3, args.indexOf('--repo'))) {
          const name = basename(file)
          assets = [...assets.filter((asset) => asset.name !== name), { name, size: statSync(file).size }]
        }
        return ok()
      case 'download': {
        const folder = args[args.indexOf('--dir') + 1] ?? ''
        if (args[args.indexOf('--pattern') + 1] !== 'agents.json')
          return { status: 1, stdout: '', stderr: 'no match\n' }
        write(join(folder, 'agents.json'), pack)
        return ok()
      }
      case 'delete-asset':
        assets = assets.filter((asset) => asset.name !== args[3])
        return ok()
      case 'list':
        return ok(JSON.stringify([{ tagName: 'v1.0.0', isDraft: false, publishedAt: '2026-12-01T00:00:00Z' }]))
      default:
        return { status: 1, stdout: '', stderr: `unexpected gh ${args.join(' ')}\n` }
    }
  }
  return { gh, calls, names: () => assets.map((asset) => asset.name).sort() }
}

async function publish(argv: string[], gh: (args: string[]) => GhResult) {
  const out: string[] = []
  const err: string[] = []
  const code = (await main([VERSION, '--dir', 'dist', '--root', root, ...argv], {
    root,
    env: { GH_TOKEN: 'token' },
    log: (line: string) => out.push(line),
    err: (line: string) => err.push(line),
    gh,
  })) as number
  return { code, out: out.join('\n'), err: err.join('\n') }
}

const PACK_FILES = ['agents.json', 'agents.json.sig', PACK_JAR]

describe('release:publish beside an agents pack', () => {
  it('says in its dry run that the files of a pack stay', async () => {
    const { code, out } = await publish([], fakeGh([]).gh)
    expect(code).toBe(0)
    expect(out).toContain('agents pack')
  })

  it('keeps the files of a pack when it runs again, and still removes a stray file', async () => {
    const files = releaseFiles(VERSION) as { published: string[] }
    const sized = (name: string): Asset => ({ name, size: statSync(join(dir, name)).size, state: 'uploaded' })
    const github = fakeGh([
      ...files.published.map(sized),
      ...PACK_FILES.map((name) => ({ name, size: 42, state: 'uploaded' })),
      { name: 'screenshot.png', size: 7, state: 'uploaded' },
    ])
    const { code, out, err } = await publish(['--yes'], github.gh)
    expect(err).toBe('')
    expect(code).toBe(0)
    const deleted = github.calls.filter((args) => args[1] === 'delete-asset').map((args) => args[3])
    expect(deleted).toEqual(['screenshot.png'])
    expect(github.calls.some((args) => args[1] === 'upload')).toBe(false)
    expect(github.names()).toEqual([...files.published, ...PACK_FILES].sort())
    expect(out).toMatch(/1 to remove, 3 of an agents pack kept/)
  })
  const releaseWithPack = (pack: string, jars = [PACK_JAR]) => {
    const files = releaseFiles(VERSION) as { published: string[] }
    const sized = (name: string): Asset => ({ name, size: statSync(join(dir, name)).size, state: 'uploaded' })
    return fakeGh(
      [
        ...files.published.map(sized),
        ...['agents.json', 'agents.json.sig'].map((name) => ({ name, size: 900, state: 'uploaded' })),
        ...jars.map((name) => ({ name, size: 42, state: 'uploaded' })),
      ],
      pack,
    )
  }
  const changes = (calls: string[][]) =>
    calls.filter((args) => ['upload', 'delete-asset', 'edit'].includes(args[1] ?? ''))

  it('refuses, changing nothing, a pack that is not later than the agents of this installer', async () => {
    const github = releaseWithPack(packManifest(BUNDLED_AT))
    const { code, err } = await publish(['--yes'], github.gh)
    expect(code).not.toBe(0)
    expect(err).toMatch(/not later than the ones this installer bundles/)
    expect(err).toContain('--drop-agents-pack')
    expect(changes(github.calls)).toEqual([])
  })

  it('refuses a pack that relies on a jar neither the release holds nor this installer bundles', async () => {
    const github = releaseWithPack(packManifest('2026-12-10T00:00:00.000Z', 'mas-agent-fabric-26-1.0.0+26.1.jar'))
    const { code, err } = await publish(['--yes'], github.gh)
    expect(code).not.toBe(0)
    expect(err).toMatch(
      /mas-agent-fabric-26-1\.0\.0\+26\.1\.jar, which neither the release holds nor this installer bundles/,
    )
    expect(changes(github.calls)).toEqual([])
  })

  it('removes the pack with --drop-agents-pack, then publishes', async () => {
    const github = releaseWithPack(packManifest(BUNDLED_AT))
    const { code, out, err } = await publish(['--yes', '--drop-agents-pack'], github.gh)
    expect(err).toBe('')
    expect(code).toBe(0)
    const files = releaseFiles(VERSION) as { published: string[] }
    expect(github.names()).toEqual([...files.published].sort())
    expect(out).toMatch(/3 to remove, 0 of an agents pack kept/)
    expect(github.calls.some((args) => args[1] === 'download')).toBe(false)
  })
})
