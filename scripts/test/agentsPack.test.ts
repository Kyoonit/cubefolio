// Agents packs (D-247): the signing key read the same way by every script, the agents.json.sig of a
// pack, the files of a release that belong to a pack, and `npm run release:agents` itself, run in a
// temporary repository with fake jars, a fake build folder, Ed25519 keys made here and a fake GitHub
// CLI that records its calls. Nothing leaves the computer.
import { generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { main } from '../release/agentsPack.mjs'
import { keyIdOf, publicKeyBase64, readSigningKey } from '../release/lib/keys.mjs'
import { isAgentsPackAsset } from '../release/lib/releaseFiles.mjs'
import { buildAgentsSignature, checkAgentsSignature } from '../release/lib/signature.mjs'
import { sha256Of } from '../release/stageAgents.mjs'

const VERSION = '1.0.0'
const BUNDLED_AT = '2026-12-01T10:00:00.000Z'
const PACK_AT = '2026-12-10T10:00:00.000Z'
const PACK_FOLDER = ['.mas-data', 'release', 'agents-pack', VERSION]

const keyPair = () => {
  const { privateKey } = generateKeyPairSync('ed25519')
  const publicKey = publicKeyBase64(privateKey)
  return {
    privateKey,
    pem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    publicKey,
    keyId: keyIdOf(publicKey),
  }
}
const RELEASE = keyPair()
const TEST = keyPair()
const STRANGER = keyPair()
const accepted = (key: typeof RELEASE, source = 'release') => [{ keyId: key.keyId, publicKey: key.publicKey, source }]

interface Agent {
  family: string
  agentVersion: string
  renderRevision: number
  protocol: number[]
  gameVersions: string[]
  loader: { kind: string; version: string }
  jar: { file: string; sha256: string; size: number }
}

const jarBytes = (label: string): Buffer => Buffer.from(`PK fake capture agent ${label}\n`)
const J119 = jarBytes('1.19')
const J120 = jarBytes('1.20')
const J121 = jarBytes('1.21')
const J121B = jarBytes('1.21 rebuilt')
const J122 = jarBytes('1.22')

function agent(
  gameVersion: string,
  file: string,
  bytes: Buffer,
  options: { loader?: string; protocol?: number[] } = {},
) {
  const loader = options.loader ?? 'fabric'
  return {
    family: loader === 'neoforge' ? 'neoforge-1' : 'fabric-1',
    agentVersion: '1.0.0',
    renderRevision: 1,
    protocol: options.protocol ?? [1],
    gameVersions: [gameVersion],
    loader: { kind: loader, version: '0.16.0' },
    jar: { file, sha256: sha256Of(bytes), size: bytes.length },
  } satisfies Agent
}

const manifestText = (generatedAt: string, agents: Agent[]): string =>
  `${JSON.stringify({ schema: 1, generatedAt, agents }, null, 2)}\n`

const BUNDLED = [
  agent('1.19', 'mas-agent-1.19.jar', J119),
  agent('1.20', 'mas-agent-1.20.jar', J120),
  agent('1.21', 'mas-agent-1.21.jar', J121),
]
// 1.20 kept, 1.20.1 added with a jar identical to the bundled 1.20 one, 1.21 rebuilt, 1.22 added, 1.19 removed.
const PACK = [
  agent('1.20', 'mas-agent-1.20.jar', J120),
  agent('1.20.1', 'mas-agent-1.20.1.jar', J120),
  agent('1.21', 'mas-agent-1.21+r2.jar', J121B),
  agent('1.22', 'mas-agent-1.22.jar', J122),
]
const JARS: Record<string, Buffer> = {
  'mas-agent-1.20.jar': J120,
  'mas-agent-1.20.1.jar': J120,
  'mas-agent-1.21+r2.jar': J121B,
  'mas-agent-1.22.jar': J122,
  // An older build left in agents/dist: never part of the pack.
  'mas-agent-1.19.jar': J119,
}
const UPLOADED_JARS = ['mas-agent-1.21+r2.jar', 'mas-agent-1.22.jar']
const UPLOAD_SET = [...UPLOADED_JARS, 'agents.json', 'agents.json.sig'].sort()

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

interface RepoOptions {
  pack?: Agent[]
  packAt?: string
  bundled?: Agent[]
  infoAgents?: { file: string; sha256: string }[]
  infoVersion?: string
  test?: boolean
}

const write = (file: string, content: string | Buffer): void => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
}

/** A repository with releaseKeys.json, a build folder `dist` of VERSION, a pack in agents/dist and the keys. */
function makeRepo(options: RepoOptions = {}) {
  const root = mkdtempSync(join(tmpdir(), 'mas-agents-pack-'))
  roots.push(root)
  const bundled = options.bundled ?? BUNDLED
  const test = options.test ?? false
  write(
    join(root, 'apps', 'desktop', 'src', 'main', 'updater', 'releaseKeys.json'),
    JSON.stringify({
      keys: [{ keyId: RELEASE.keyId, publicKey: RELEASE.publicKey, addedAt: '2026-12-01', note: 'release' }],
    }),
  )
  write(
    join(root, 'dist', 'build-info.json'),
    JSON.stringify({
      format: 'mas.build-info',
      version: '1.0',
      product: { name: 'Cubefolio', id: 'io.github.kyoonit.cubefolio' },
      appVersion: options.infoVersion ?? VERSION,
      channel: 'stable',
      commit: 'a'.repeat(40),
      dirty: false,
      builtAt: BUNDLED_AT,
      tools: { node: '24.0.0' },
      agents: options.infoAgents ?? bundled.map((entry) => ({ file: entry.jar.file, sha256: entry.jar.sha256 })),
      updateKeys: [{ keyId: test ? TEST.keyId : RELEASE.keyId, source: test ? 'test' : 'release' }],
      feed: test
        ? { provider: 'generic', url: 'http://127.0.0.1:45780/' }
        : { provider: 'github', owner: 'Kyoonit', repo: 'cubefolio' },
    }),
  )
  write(join(root, 'dist', 'win-unpacked', 'resources', 'agents', 'agents.json'), manifestText(BUNDLED_AT, bundled))
  write(join(root, 'agents', 'dist', 'agents.json'), manifestText(options.packAt ?? PACK_AT, options.pack ?? PACK))
  for (const [name, bytes] of Object.entries(JARS)) write(join(root, 'agents', 'dist', name), bytes)
  for (const key of [RELEASE, TEST, STRANGER]) write(join(root, 'keys', `${key.keyId}.pem`), key.pem)
  write(
    join(root, 'update-test.json'),
    JSON.stringify({ publicKeys: [TEST.publicKey], feedUrl: 'http://127.0.0.1:45780/' }),
  )
  return root
}

const keyFile = (root: string, key: typeof RELEASE) => join(root, 'keys', `${key.keyId}.pem`)

interface Asset {
  name: string
  size: number
  state?: string
}
type GhResult = { status: number; stdout: string; stderr: string }

/** A GitHub release in memory: view, upload (with its sizes) and delete-asset, every call recorded. */
function fakeGh(initial: Asset[] | null, options: { lose?: string } = {}) {
  let assets = initial === null ? null : [...initial]
  const calls: string[][] = []
  const ok: GhResult = { status: 0, stdout: '', stderr: '' }
  const gh = (args: string[]): GhResult => {
    calls.push(args)
    const verb = args[1]
    if (verb === 'view') {
      if (assets === null) return { status: 1, stdout: '', stderr: 'release not found\n' }
      return { status: 0, stdout: JSON.stringify({ isDraft: false, assets }), stderr: '' }
    }
    if (assets === null) return { status: 1, stdout: '', stderr: 'release not found\n' }
    if (verb === 'upload') {
      for (const file of args.slice(3, args.indexOf('--repo'))) {
        const name = basename(file)
        if (name === options.lose) continue
        assets = [
          ...assets.filter((asset) => asset.name !== name),
          { name, size: statSync(file).size, state: 'uploaded' },
        ]
      }
      return ok
    }
    if (verb === 'delete-asset') {
      assets = assets.filter((asset) => asset.name !== args[3])
      return ok
    }
    return { status: 1, stdout: '', stderr: `unexpected gh ${args.join(' ')}\n` }
  }
  return { gh, calls, assets: () => assets }
}

const noGh = (args: string[]): GhResult => {
  throw new Error(`gh must not run: ${args.join(' ')}`)
}

async function run(
  root: string,
  extra: string[] = [],
  env: Record<string, string> = {},
  gh: (args: string[]) => GhResult = noGh,
) {
  const out: string[] = []
  const err: string[] = []
  const code = (await main([VERSION, '--from', 'agents/dist', '--dir', 'dist', ...extra, '--root', root], {
    root,
    env,
    log: (line: string) => out.push(line),
    err: (line: string) => err.push(line),
    run: () => {
      throw new Error('no program may run')
    },
    gh,
  })) as number
  return { code, out: out.join('\n'), err: err.join('\n') }
}

describe('readSigningKey', () => {
  it('reads exactly one of the file and the PEM text, and never prints the key', () => {
    const root = makeRepo()
    expect(readSigningKey({ MAS_UPDATE_SIGNING_KEY_FILE: keyFile(root, RELEASE) }).asymmetricKeyType).toBe('ed25519')
    expect(readSigningKey({ UPDATE_SIGNING_KEY: RELEASE.pem }).asymmetricKeyType).toBe('ed25519')
    expect(() => readSigningKey({})).toThrow('no signing key')
    expect(() =>
      readSigningKey({ MAS_UPDATE_SIGNING_KEY_FILE: keyFile(root, RELEASE), UPDATE_SIGNING_KEY: RELEASE.pem }),
    ).toThrow('set only one of')
    expect(() => readSigningKey({ MAS_UPDATE_SIGNING_KEY_FILE: join(root, 'none.pem') })).toThrow(
      'does not name an existing file',
    )
    let message = ''
    try {
      readSigningKey({ UPDATE_SIGNING_KEY: 'SECRET-TEXT-OF-THE-KEY' })
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).toContain('not a readable PEM')
    expect(message).not.toContain('SECRET')
  })
})

describe('the signature of a pack', () => {
  const manifestBytes = Buffer.from(manifestText(PACK_AT, PACK))

  it('vouches for the product, the version, the exact bytes and the generatedAt', () => {
    const signature = buildAgentsSignature(RELEASE.privateKey, { version: VERSION, manifestBytes })
    expect(signature).toMatchObject({
      format: 'mas.agents-signature',
      version: '1.0',
      algorithm: 'ed25519',
      keyId: RELEASE.keyId,
      product: 'io.github.kyoonit.cubefolio',
      appVersion: VERSION,
      kind: 'agents',
      sha256: sha256Of(manifestBytes),
      generatedAt: PACK_AT,
    })
    const text = JSON.stringify(signature, null, 2)
    expect(checkAgentsSignature(text, { version: VERSION, manifestBytes }, accepted(RELEASE))).toBeNull()
  })

  it('refuses other bytes, another version, an unknown key and a repeated field that differs', () => {
    const signature = buildAgentsSignature(RELEASE.privateKey, { version: VERSION, manifestBytes })
    const text = JSON.stringify(signature)
    const keys = accepted(RELEASE)
    const otherBytes = Buffer.from(manifestText(PACK_AT, PACK.slice(1)))
    expect(checkAgentsSignature(text, { version: VERSION, manifestBytes: otherBytes }, keys)).toContain(
      'does not match',
    )
    expect(checkAgentsSignature(text, { version: '1.0.1', manifestBytes }, keys)).toContain('does not match')
    expect(checkAgentsSignature(text, { version: VERSION, manifestBytes }, accepted(STRANGER))).toContain(
      'not accepted',
    )
    expect(
      checkAgentsSignature(
        JSON.stringify({ ...signature, appVersion: '9.9.9' }),
        { version: VERSION, manifestBytes },
        keys,
      ),
    ).toBe('repeats a different appVersion than the one it signs')
    expect(
      checkAgentsSignature(JSON.stringify({ ...signature, kind: 'update' }), { version: VERSION, manifestBytes }, keys),
    ).toContain('mas.agents-signature')
    expect(checkAgentsSignature('{', { version: VERSION, manifestBytes }, keys)).toBe('is not valid JSON')
  })
})

describe('isAgentsPackAsset', () => {
  it('names the manifest, its signature and the jars, nothing else', () => {
    for (const name of ['agents.json', 'agents.json.sig', 'mas-agent-fabric-1.15-1.16-0.5.0+1.15.jar'])
      expect(isAgentsPackAsset(name), name).toBe(true)
    for (const name of ['latest.yml', 'latest.yml.sig', 'Cubefolio-Setup-1.0.0.exe', 'agents.json.bak', '-x.jar'])
      expect(isAgentsPackAsset(name), name).toBe(false)
  })
})

describe('npm run release:agents', () => {
  it('prints the plan of a dry run, writes nothing, reads no key and runs no gh', async () => {
    const root = makeRepo()
    const { code, out, err } = await run(root)
    expect(err).toBe('')
    expect(code).toBe(0)
    expect(out).toContain('DRY RUN')
    expect(out).toContain('v1.0.0')
    expect(out).toContain('Kyoonit/cubefolio')
    expect(out).toContain(BUNDLED_AT)
    expect(out).toContain(PACK_AT)
    expect(out).toMatch(/added: 1\.20\.1, 1\.22/)
    expect(out).toMatch(/removed: 1\.19/)
    expect(out).toMatch(/1\.21: mas-agent-1\.21\.jar -> mas-agent-1\.21\+r2\.jar/)
    for (const name of UPLOAD_SET) expect(out).toContain(name)
    expect(out).toMatch(new RegExp(`${J122.length} bytes\\s+mas-agent-1\\.22\\.jar`))
    expect(out).not.toMatch(/bytes\s+mas-agent-1\.20\.1\.jar/)
    expect(out).toContain('--yes')
    expect(existsSync(join(root, '.mas-data'))).toBe(false)
  })

  it('refuses a pack that is not later than the bundled agents', async () => {
    const { code, err } = await run(makeRepo({ packAt: BUNDLED_AT }))
    expect(code).toBe(1)
    expect(err).toContain('is not later than')
    expect(err).toContain('npm run agents:build')
  })

  it('refuses a build folder whose unpacked agents are not the ones build-info.json lists', async () => {
    const infoAgents = BUNDLED.map((entry) => ({ file: entry.jar.file, sha256: entry.jar.sha256 }))
    infoAgents[0] = { file: 'mas-agent-1.19.jar', sha256: sha256Of(J122) }
    const { code, err } = await run(makeRepo({ infoAgents }))
    expect(code).toBe(1)
    expect(err).toContain('win-unpacked')
    expect(err).toContain('build-info.json')
  })

  it('refuses the build folder of another version', async () => {
    const { code, err } = await run(makeRepo({ infoVersion: '1.0.1' }))
    expect(code).toBe(1)
    expect(err).toContain('is for version 1.0.1')
    expect(err).toContain('--dir')
  })

  it('refuses an agent that speaks no protocol version of the application', async () => {
    const pack = [...PACK.slice(0, 3), agent('1.22', 'mas-agent-1.22.jar', J122, { protocol: [99] })]
    const { code, err } = await run(makeRepo({ pack }))
    expect(code).toBe(1)
    expect(err).toContain('mas-agent-1.22.jar')
    expect(err).toContain('protocol')
  })

  it('refuses two agents in one slot of a version, and accepts a NeoForge agent beside the main one', async () => {
    const twice = [...PACK, agent('1.22', 'mas-agent-1.20.jar', J120)]
    const refused = await run(makeRepo({ pack: twice }))
    expect(refused.code).toBe(1)
    expect(refused.err).toContain('1.22')
    expect(refused.err).toContain('two agents')
    const neoforge = [...PACK, agent('1.22', 'mas-agent-1.20.jar', J120, { loader: 'neoforge' })]
    expect((await run(makeRepo({ pack: neoforge }))).code).toBe(0)
  })

  it('refuses one jar name listed with two different SHA-256', async () => {
    const pack = [...PACK, agent('1.23', 'mas-agent-1.22.jar', J121)]
    const { code, err } = await run(makeRepo({ pack }))
    expect(code).toBe(1)
    expect(err).toContain('mas-agent-1.22.jar')
    expect(err).toContain('two different SHA-256')
  })

  it('refuses a jar whose bytes are not the ones agents.json gives', async () => {
    const root = makeRepo()
    writeFileSync(join(root, 'agents', 'dist', 'mas-agent-1.22.jar'), jarBytes('something else'))
    const { code, err } = await run(root)
    expect(code).toBe(1)
    expect(err).toContain('mas-agent-1.22.jar')
  })

  it('refuses a signing key that is not accepted, before anything is written', async () => {
    const root = makeRepo()
    const { code, err } = await run(root, ['--yes'], {
      MAS_UPDATE_SIGNING_KEY_FILE: keyFile(root, STRANGER),
      GH_TOKEN: 'token',
    })
    expect(code).toBe(1)
    expect(err).toContain(STRANGER.keyId)
    expect(err).toContain('not accepted')
    expect(existsSync(join(root, '.mas-data'))).toBe(false)
  })

  it('refuses to upload without GH_TOKEN', async () => {
    const root = makeRepo()
    const { code, err } = await run(root, ['--yes'], { MAS_UPDATE_SIGNING_KEY_FILE: keyFile(root, RELEASE) })
    expect(code).toBe(1)
    expect(err).toContain('GH_TOKEN is not set')
  })

  it('refuses a release that does not exist', async () => {
    const root = makeRepo()
    const github = fakeGh(null)
    const { code, err } = await run(
      root,
      ['--yes'],
      { MAS_UPDATE_SIGNING_KEY_FILE: keyFile(root, RELEASE), GH_TOKEN: 'token' },
      github.gh,
    )
    expect(code).toBe(1)
    expect(err).toContain('publish the application first')
    expect(github.calls.map((args) => args[1])).toEqual(['view'])
  })

  it('writes a TEST pack holding exactly the upload set, signed with the test key, and uploads nothing', async () => {
    const root = makeRepo({ test: true })
    const { code, out, err } = await run(root, ['--yes', '--test-config', join(root, 'update-test.json')], {
      MAS_UPDATE_SIGNING_KEY_FILE: keyFile(root, TEST),
    })
    expect(err).toBe('')
    expect(code).toBe(0)
    const folder = join(root, ...PACK_FOLDER)
    expect(readdirSync(folder).sort()).toEqual(UPLOAD_SET)
    const manifestBytes = readFileSync(join(folder, 'agents.json'))
    expect(manifestBytes.equals(readFileSync(join(root, 'agents', 'dist', 'agents.json')))).toBe(true)
    expect(readFileSync(join(folder, 'mas-agent-1.22.jar')).equals(J122)).toBe(true)
    const signature = readFileSync(join(folder, 'agents.json.sig'), 'utf8')
    expect(checkAgentsSignature(signature, { version: VERSION, manifestBytes }, accepted(TEST, 'test'))).toBeNull()
    expect(out).toContain('TEST pack')
    expect(out).toContain(`npm run release:test-feed -- --dir ${folder}`)
  })

  it('refuses a key the application of that version does not trust', async () => {
    // The release key is accepted by the repository, but this test build trusts the test key only.
    const root = makeRepo({ test: true })
    const { code, err } = await run(root, ['--yes', '--test-config', join(root, 'update-test.json')], {
      MAS_UPDATE_SIGNING_KEY_FILE: keyFile(root, RELEASE),
    })
    expect(code).toBe(1)
    expect(err).toContain('does not trust')
  })

  it('uploads the jars, then agents.json with its .sig, removes only the stale jars and checks the result', async () => {
    const root = makeRepo()
    const github = fakeGh([
      { name: 'Cubefolio-Setup-1.0.0.exe', size: 1000, state: 'uploaded' },
      { name: 'latest.yml', size: 300, state: 'uploaded' },
      { name: 'latest.yml.sig', size: 400, state: 'uploaded' },
      { name: 'agents.json', size: 100, state: 'uploaded' },
      { name: 'agents.json.sig', size: 200, state: 'uploaded' },
      { name: 'mas-agent-1.21+r2.jar', size: 5, state: 'uploaded' },
      { name: 'mas-agent-old.jar', size: 10, state: 'uploaded' },
    ])
    const { code, out, err } = await run(
      root,
      ['--yes'],
      { MAS_UPDATE_SIGNING_KEY_FILE: keyFile(root, RELEASE), GH_TOKEN: 'token' },
      github.gh,
    )
    expect(err).toBe('')
    expect(code).toBe(0)
    const folder = join(root, ...PACK_FOLDER)
    const target = ['--repo', 'Kyoonit/cubefolio']
    expect(github.calls).toEqual([
      ['release', 'view', 'v1.0.0', ...target, '--json', 'isDraft,assets'],
      ['release', 'upload', 'v1.0.0', ...UPLOADED_JARS.map((name) => join(folder, name)), ...target, '--clobber'],
      [
        'release',
        'upload',
        'v1.0.0',
        join(folder, 'agents.json'),
        join(folder, 'agents.json.sig'),
        ...target,
        '--clobber',
      ],
      ['release', 'delete-asset', 'v1.0.0', 'mas-agent-old.jar', ...target, '--yes'],
      ['release', 'view', 'v1.0.0', ...target, '--json', 'isDraft,assets'],
    ])
    const names = (github.assets() ?? []).map((asset) => asset.name).sort()
    expect(names).toEqual([...UPLOAD_SET, 'Cubefolio-Setup-1.0.0.exe', 'latest.yml', 'latest.yml.sig'].sort())
    expect(out).toContain('mas-agent-old.jar')
    expect(out).not.toContain('token')
  })

  it('says to run again when a file is missing from the release after the upload', async () => {
    const root = makeRepo()
    const github = fakeGh([], { lose: 'mas-agent-1.22.jar' })
    const { code, err } = await run(
      root,
      ['--yes'],
      { MAS_UPDATE_SIGNING_KEY_FILE: keyFile(root, RELEASE), GH_TOKEN: 'token' },
      github.gh,
    )
    expect(code).toBe(1)
    expect(err).toContain('mas-agent-1.22.jar')
    expect(err).toContain('run this command again')
  })
})
