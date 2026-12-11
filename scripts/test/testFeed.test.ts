// The local update feed of the trials (scripts/release/testFeed.mjs): Range parsing, the fault
// counter, path confinement, and a server on 127.0.0.1 answering whole files, one range, several
// ranges (multipart/byteranges, rebuilt by electron-updater's own DataSplitter as its differential
// download does) and each fault for the first matching requests only, those of an agents pack
// (D-247) included: a tampered signature, an older or foreign-protocol manifest re-signed with the
// test key, a redirect to another host name.
import { generateKeyPairSync, type KeyObject } from 'node:crypto'
import { closeSync, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs'
import { request, type IncomingHttpHeaders, type Server } from 'node:http'
import { type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { DataSplitter } from 'electron-updater/out/differentialDownloader/DataSplitter.js'
import { OperationKind } from 'electron-updater/out/differentialDownloader/downloadPlanBuilder.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { keyIdOf, publicKeyBase64 } from '../release/lib/keys.mjs'
import { buildAgentsSignature, checkAgentsSignature } from '../release/lib/signature.mjs'
import {
  createFaultCounter,
  createFeedServer,
  faultOptions,
  HOST,
  main,
  multipartSegments,
  parseRange,
  resolveInside,
} from '../release/testFeed.mjs'

describe('parseRange', () => {
  it('reads single, open, suffix and multiple ranges, clamped and in the order asked', () => {
    expect(parseRange(undefined, 100)).toEqual({ kind: 'full' })
    expect(parseRange('bytes=0-9', 100)).toEqual({ kind: 'ranges', ranges: [{ start: 0, end: 9 }] })
    expect(parseRange('bytes=90-', 100)).toEqual({ kind: 'ranges', ranges: [{ start: 90, end: 99 }] })
    expect(parseRange('bytes=-10', 100)).toEqual({ kind: 'ranges', ranges: [{ start: 90, end: 99 }] })
    expect(parseRange('bytes=95-200', 100)).toEqual({ kind: 'ranges', ranges: [{ start: 95, end: 99 }] })
    expect(parseRange('bytes=50-59, 0-9,20-29', 100)).toEqual({
      kind: 'ranges',
      ranges: [
        { start: 50, end: 59 },
        { start: 0, end: 9 },
        { start: 20, end: 29 },
      ],
    })
  })

  it('ignores a malformed header and refuses a range outside the file', () => {
    expect(parseRange('items=0-9', 100)).toEqual({ kind: 'full' })
    expect(parseRange('bytes=9-0', 100)).toEqual({ kind: 'full' })
    expect(parseRange('bytes=a-b', 100)).toEqual({ kind: 'full' })
    expect(parseRange('bytes=-', 100)).toEqual({ kind: 'full' })
    expect(parseRange('bytes=100-', 100)).toEqual({ kind: 'unsatisfiable' })
    expect(parseRange('bytes=-0', 100)).toEqual({ kind: 'unsatisfiable' })
    expect(parseRange('bytes=0-9', 0)).toEqual({ kind: 'unsatisfiable' })
    expect(parseRange('bytes=200-300, 0-1', 100)).toEqual({ kind: 'ranges', ranges: [{ start: 0, end: 1 }] })
  })
})

describe('createFaultCounter', () => {
  it('gives the fault to the first N requests only', () => {
    const counter = createFaultCounter(2)
    expect([counter.take(), counter.take(), counter.take(), counter.take()]).toEqual([true, true, false, false])
    expect(counter.used).toBe(2)
  })
})

describe('faultOptions', () => {
  it('fills the defaults of each fault and refuses what makes no sense', () => {
    const none = new Set<string>()
    expect(faultOptions({}, none)).toBeNull()
    expect(faultOptions({ '--fault': 'cut' }, none)).toMatchObject({
      kind: 'cut',
      times: 1,
      target: '.exe',
      after: 1048576,
    })
    expect(faultOptions({ '--fault': '429', '--retry-after': '5' }, new Set(['--http-date']))).toMatchObject({
      kind: '429',
      target: '.yml',
      retryAfter: 5,
      httpDate: true,
    })
    expect(faultOptions({ '--fault': 'agents-signature' }, none)).toMatchObject({ target: 'agents.json.sig' })
    expect(faultOptions({ '--fault': 'agents-older' }, none)).toMatchObject({ target: 'agents.json' })
    expect(faultOptions({ '--fault': 'agents-protocol' }, none)).toMatchObject({ target: 'agents.json' })
    expect(faultOptions({ '--fault': 'agents-redirect', '--times': '2' }, none)).toMatchObject({
      kind: 'agents-redirect',
      times: 2,
      target: '.jar',
    })
    expect(() => faultOptions({ '--fault': 'slow' }, none)).toThrow('--fault must be one of')
    expect(() => faultOptions({ '--times': '2' }, none)).toThrow('--times needs --fault')
    expect(() => faultOptions({ '--fault': 'cut', '--times': '0' }, none)).toThrow('--times must be 1 or more')
    expect(() => faultOptions({ '--fault': 'cut', '--after': '-1' }, none)).toThrow('--after must be a whole number')
    expect(() => faultOptions({ '--fault': '403' }, new Set(['--http-date']))).toThrow('--http-date is for --fault 429')
  })
})

describe('resolveInside', () => {
  it('keeps every path inside the served folder', () => {
    const dir = join(tmpdir(), 'feed')
    expect(resolveInside(dir, '/latest.yml')).toBe(join(dir, 'latest.yml'))
    expect(resolveInside(dir, '/a%20b.exe')).toBe(join(dir, 'a b.exe'))
    expect(resolveInside(dir, '/../secret')).toBeNull()
    expect(resolveInside(dir, '/%2e%2e/secret')).toBeNull()
    expect(resolveInside(dir, '/..%5csecret')).toBeNull()
    expect(resolveInside(dir, '/')).toBeNull()
    expect(resolveInside(dir, '/%zz')).toBeNull()
  })
})

describe('multipartSegments', () => {
  it('computes the exact length of the body', () => {
    const { segments, length } = multipartSegments(
      [
        { start: 0, end: 9 },
        { start: 20, end: 24 },
      ],
      100,
      'B',
      'x/y',
    )
    const text = segments.filter((segment) => Buffer.isBuffer(segment)).map((segment) => segment.toString())
    expect(text).toEqual([
      '--B\r\nContent-Type: x/y\r\nContent-Range: bytes 0-9/100\r\n\r\n',
      '\r\n--B\r\nContent-Type: x/y\r\nContent-Range: bytes 20-24/100\r\n\r\n',
      '\r\n--B--\r\n',
    ])
    expect(length).toBe(text.join('').length + 10 + 5)
  })
})

interface Answer {
  status: number
  headers: IncomingHttpHeaders
  body: Buffer
  broken: boolean
}

const FILE = Buffer.from(Array.from({ length: 300_000 }, (_, index) => index % 251))

const get = (port: number, path: string, headers: Record<string, string> = {}, waitMs = 0): Promise<Answer> =>
  new Promise((done, fail) => {
    const chunks: Buffer[] = []
    const req = request({ host: HOST, port, path, headers }, (response) => {
      let broken = false
      const finish = (): void =>
        done({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks), broken })
      response.on('data', (chunk: Buffer) => chunks.push(chunk))
      response.on('aborted', () => {
        broken = true
      })
      response.on('error', () => {
        broken = true
      })
      response.on('close', finish)
      if (waitMs > 0) {
        setTimeout(() => {
          broken = true
          finish()
          req.destroy()
        }, waitMs)
      }
    })
    req.on('error', fail)
    req.end()
  })

describe('the feed server', () => {
  let dir = ''
  const lines: string[] = []
  const servers: Server[] = []

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'mas-test-feed-'))
    writeFileSync(join(dir, 'Cubefolio-Setup-1.0.1.exe'), FILE)
    writeFileSync(join(dir, 'latest.yml'), 'version: 1.0.1\n')
  })
  afterAll(() => {
    for (const server of servers) {
      server.closeAllConnections()
      server.close()
    }
    rmSync(dir, { recursive: true, force: true })
  })

  const start = async (fault: ReturnType<typeof faultOptions>): Promise<number> => {
    const server = createFeedServer({ dir, fault, log: (line: string) => lines.push(line), now: () => 0 })
    servers.push(server)
    await new Promise<void>((done) => server.listen(0, HOST, done))
    return (server.address() as AddressInfo).port
  }

  it('serves a whole file, one range and several ranges', async () => {
    const port = await start(null)
    const whole = await get(port, '/Cubefolio-Setup-1.0.1.exe?noCache=1')
    expect(whole.status).toBe(200)
    expect(whole.headers['accept-ranges']).toBe('bytes')
    expect(whole.body.equals(FILE)).toBe(true)

    const one = await get(port, '/Cubefolio-Setup-1.0.1.exe', { Range: 'bytes=10-19' })
    expect(one.status).toBe(206)
    expect(one.headers['content-range']).toBe('bytes 10-19/300000')
    expect(one.body.equals(FILE.subarray(10, 20))).toBe(true)

    const several = await get(port, '/Cubefolio-Setup-1.0.1.exe', { Range: 'bytes=0-99, 200000-299999' })
    expect(several.status).toBe(206)
    const boundary = /^multipart\/byteranges; boundary=(\w+)$/.exec(several.headers['content-type'] ?? '')?.[1]
    expect(boundary).toBeDefined()
    expect(Number(several.headers['content-length'])).toBe(several.body.length)
    const parts = several.body.toString('latin1').split(`--${boundary}`)
    expect(parts.at(-1)).toBe('--\r\n')
    const bodies = parts.slice(1, -1).map((part) => {
      const [head = '', data = ''] = part.split('\r\n\r\n')
      return { range: /Content-Range: (.+)/.exec(head)?.[1], data: Buffer.from(data.replace(/\r\n$/, ''), 'latin1') }
    })
    expect(bodies.map((part) => part.range)).toEqual(['bytes 0-99/300000', 'bytes 200000-299999/300000'])
    expect(bodies[0]?.data.equals(FILE.subarray(0, 100))).toBe(true)
    expect(bodies[1]?.data.equals(FILE.subarray(200000, 300000))).toBe(true)

    expect((await get(port, '/Cubefolio-Setup-1.0.1.exe', { Range: 'bytes=400000-' })).status).toBe(416)
    expect((await get(port, '/missing.yml')).status).toBe(404)
    expect((await get(port, '/../package.json')).status).toBe(404)
    expect(
      lines.some((line) => line.includes('GET /Cubefolio-Setup-1.0.1.exe range=bytes=10-19 -> 206 10 bytes')),
    ).toBe(true)
  })

  it("answers several ranges in the form electron-updater's differential download rebuilds", async () => {
    const port = await start(null)
    // The old installer differs from the new one in the two ranges downloaded; the rest is copied.
    const old = Buffer.from(FILE)
    old.fill(0, 0, 100)
    old.fill(0, 200_000)
    writeFileSync(join(dir, 'old.exe'), old)
    const tasks = [
      { kind: OperationKind.DOWNLOAD, start: 0, end: 100 },
      { kind: OperationKind.COPY, start: 100, end: 200_000 },
      { kind: OperationKind.DOWNLOAD, start: 200_000, end: 300_000 },
    ]
    const fd = openSync(join(dir, 'old.exe'), 'r')
    try {
      const rebuilt = await new Promise<Buffer>((done, fail) => {
        const chunks: Buffer[] = []
        const out = new Writable({
          write(chunk: Buffer, _encoding, callback) {
            chunks.push(chunk)
            callback()
          },
        })
        const req = request(
          { host: HOST, port, path: '/Cubefolio-Setup-1.0.1.exe', headers: { Range: 'bytes=0-99, 200000-299999' } },
          (response) => {
            const boundary = /boundary=(w+)/.exec(response.headers['content-type'] ?? '')?.[1] ?? ''
            const splitter = new DataSplitter(
              out,
              { oldFileFd: fd, tasks, start: 0, end: tasks.length },
              new Map([
                [0, 0],
                [1, 2],
              ]),
              boundary,
              [100, 100_000],
              () => done(Buffer.concat(chunks)),
              100_100,
            )
            splitter.on('error', fail)
            response.pipe(splitter)
          },
        )
        req.on('error', fail)
        req.end()
      })
      expect(rebuilt.equals(FILE)).toBe(true)
    } finally {
      closeSync(fd)
    }
  })

  it('answers 429 with Retry-After, then the file', async () => {
    const port = await start(faultOptions({ '--fault': '429', '--retry-after': '30' }, new Set()))
    const limited = await get(port, '/latest.yml?noCache=1')
    expect(limited.status).toBe(429)
    expect(limited.headers['retry-after']).toBe('30')
    expect((await get(port, '/Cubefolio-Setup-1.0.1.exe', { Range: 'bytes=0-0' })).status).toBe(206)
    expect((await get(port, '/latest.yml')).status).toBe(200)
  })

  it('answers 403 with GitHub rate limit headers for the first two requests', async () => {
    const port = await start(faultOptions({ '--fault': '403', '--times': '2', '--retry-after': '90' }, new Set()))
    for (let attempt = 0; attempt < 2; attempt++) {
      const refused = await get(port, '/latest.yml')
      expect(refused.status).toBe(403)
      expect(refused.headers['x-ratelimit-remaining']).toBe('0')
      expect(refused.headers['x-ratelimit-reset']).toBe('90')
    }
    expect((await get(port, '/latest.yml')).status).toBe(200)
  })

  it('cuts the installer after K bytes once, then serves it whole', async () => {
    const port = await start(faultOptions({ '--fault': 'cut', '--after': '1000' }, new Set()))
    const cut = await get(port, '/Cubefolio-Setup-1.0.1.exe')
    expect(cut.broken).toBe(true)
    expect(cut.body.length).toBe(1000)
    expect(cut.body.equals(FILE.subarray(0, 1000))).toBe(true)
    expect((await get(port, '/Cubefolio-Setup-1.0.1.exe')).body.equals(FILE)).toBe(true)
  })

  it('stalls the installer after K bytes, keeping the socket open', async () => {
    const port = await start(faultOptions({ '--fault': 'stall', '--after': '5000' }, new Set()))
    const stalled = await get(port, '/Cubefolio-Setup-1.0.1.exe', {}, 400)
    expect(stalled.broken).toBe(true)
    expect(stalled.body.length).toBe(5000)
    expect((await get(port, '/Cubefolio-Setup-1.0.1.exe')).body.equals(FILE)).toBe(true)
    expect(lines.some((line) => line.includes('stalled /Cubefolio-Setup-1.0.1.exe after 5000 bytes'))).toBe(true)
  })

  it('corrupts one byte of the installer once', async () => {
    const port = await start(faultOptions({ '--fault': 'corrupt' }, new Set()))
    const outside = await get(port, '/Cubefolio-Setup-1.0.1.exe', { Range: 'bytes=0-99' })
    expect(outside.body.equals(FILE.subarray(0, 100))).toBe(true)
    const bad = await get(port, '/Cubefolio-Setup-1.0.1.exe')
    expect(bad.body.length).toBe(FILE.length)
    const differing = [...bad.body.keys()].filter((index) => bad.body[index] !== FILE[index])
    expect(differing).toEqual([150_000])
    expect((await get(port, '/Cubefolio-Setup-1.0.1.exe')).body.equals(FILE)).toBe(true)
  })
})

describe('the faults of an agents pack', () => {
  const VERSION = '1.0.1'
  const { privateKey } = generateKeyPairSync('ed25519')
  const publicKey = publicKeyBase64(privateKey)
  const keys = [{ keyId: keyIdOf(publicKey), publicKey, source: 'test' }]
  const agentOf = (gameVersion: string) => ({
    family: 'fabric-1',
    agentVersion: '1.0.0',
    renderRevision: 1,
    protocol: [1],
    gameVersions: [gameVersion],
    loader: { kind: 'fabric', version: '0.16.0' },
    jar: { file: `mas-agent-${gameVersion}.jar`, sha256: 'a'.repeat(64), size: 11 },
  })
  const MANIFEST = { schema: 1, generatedAt: '2026-12-10T10:00:00.000Z', agents: [agentOf('1.22'), agentOf('1.23')] }
  // Written compactly, so that an altered manifest (2-space indentation) can never be the same bytes.
  const MANIFEST_BYTES = Buffer.from(JSON.stringify(MANIFEST))
  const SIGNATURE_TEXT = `${JSON.stringify(buildAgentsSignature(privateKey, { version: VERSION, manifestBytes: MANIFEST_BYTES }), null, 2)}\n`
  const JAR = Buffer.from('PK fake jar')
  const reformat = (manifest: object): Buffer => Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`)
  const signatureCheck = (text: string, manifestBytes: Buffer) =>
    checkAgentsSignature(text, { version: VERSION, manifestBytes }, keys)

  let dir = ''
  const servers: Server[] = []
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'mas-test-feed-agents-'))
    writeFileSync(join(dir, 'agents.json'), MANIFEST_BYTES)
    writeFileSync(join(dir, 'agents.json.sig'), SIGNATURE_TEXT)
    writeFileSync(join(dir, 'mas-agent-1.22.jar'), JAR)
  })
  afterAll(() => {
    for (const server of servers) {
      server.closeAllConnections()
      server.close()
    }
    rmSync(dir, { recursive: true, force: true })
  })

  const start = async (
    fault: ReturnType<typeof faultOptions>,
    signingKey: KeyObject | null = privateKey,
  ): Promise<number> => {
    const server = createFeedServer({ dir, fault, log: () => undefined, now: () => 0, signingKey })
    servers.push(server)
    await new Promise<void>((done) => server.listen(0, HOST, done))
    return (server.address() as AddressInfo).port
  }

  it('needs a signing key for the faults that sign again', () => {
    expect(() => createFeedServer({ dir, fault: faultOptions({ '--fault': 'agents-older' }, new Set()) })).toThrow(
      'signing key',
    )
  })

  it('agents-signature: the first signature no longer matches, the next one is the file', async () => {
    const port = await start(faultOptions({ '--fault': 'agents-signature' }, new Set()))
    expect(signatureCheck(SIGNATURE_TEXT, MANIFEST_BYTES)).toBeNull()
    const tampered = await get(port, '/agents.json.sig')
    expect(tampered.status).toBe(200)
    const original = JSON.parse(SIGNATURE_TEXT) as Record<string, string>
    const altered = JSON.parse(tampered.body.toString('utf8')) as Record<string, string>
    expect({ ...altered, signature: '' }).toEqual({ ...original, signature: '' })
    expect(altered.signature).not.toBe(original.signature)
    expect(altered.signature).toMatch(/^[A-Za-z0-9+/]{86}==$/)
    expect(Buffer.from(altered.signature ?? '', 'base64')).toHaveLength(64)
    expect(signatureCheck(tampered.body.toString('utf8'), MANIFEST_BYTES)).toContain('does not match')
    expect((await get(port, '/agents.json')).body.equals(MANIFEST_BYTES)).toBe(true)
    expect((await get(port, '/agents.json.sig')).body.toString('utf8')).toBe(SIGNATURE_TEXT)
  })

  it.each([
    ['agents-older', { ...MANIFEST, generatedAt: '2000-01-01T00:00:00.000Z' }],
    ['agents-protocol', { ...MANIFEST, agents: MANIFEST.agents.map((entry) => ({ ...entry, protocol: [99] })) }],
  ])('%s: a manifest altered and signed again with the test key, once each', async (kind, expected) => {
    const port = await start(faultOptions({ '--fault': kind }, new Set()))
    const manifest = await get(port, '/agents.json')
    expect(manifest.status).toBe(200)
    expect(manifest.body.equals(reformat(expected))).toBe(true)
    const signature = await get(port, '/agents.json.sig')
    const text = signature.body.toString('utf8')
    expect(signatureCheck(text, manifest.body)).toBeNull()
    expect(JSON.parse(text)).toMatchObject({ appVersion: VERSION, generatedAt: expected.generatedAt })
    expect((await get(port, '/agents.json')).body.equals(MANIFEST_BYTES)).toBe(true)
    expect((await get(port, '/agents.json.sig')).body.toString('utf8')).toBe(SIGNATURE_TEXT)
  })

  it('agents-redirect: the first jars are sent to localhost on the same port, then served', async () => {
    const port = await start(faultOptions({ '--fault': 'agents-redirect', '--times': '2' }, new Set()))
    expect((await get(port, '/agents.json')).status).toBe(200)
    for (let attempt = 0; attempt < 2; attempt++) {
      const moved = await get(port, '/mas-agent-1.22.jar')
      expect(moved.status).toBe(302)
      expect(moved.headers.location).toBe(`http://localhost:${port}/mas-agent-1.22.jar`)
    }
    const served = await get(port, '/mas-agent-1.22.jar')
    expect(served.status).toBe(200)
    expect(served.body.equals(JAR)).toBe(true)
  })

  it('refuses to sign with a release key, or without a key', async () => {
    const root = mkdtempSync(join(tmpdir(), 'mas-test-feed-root-'))
    try {
      const keysFolder = join(root, 'apps', 'desktop', 'src', 'main', 'updater')
      mkdirSync(keysFolder, { recursive: true })
      writeFileSync(
        join(keysFolder, 'releaseKeys.json'),
        JSON.stringify({ keys: [{ keyId: keys[0]?.keyId, publicKey, addedAt: '2026-12-01', note: 'release' }] }),
      )
      const keyFile = join(root, 'key.pem')
      writeFileSync(keyFile, privateKey.export({ format: 'pem', type: 'pkcs8' }))
      const run = async (env: Record<string, string>) => {
        const err: string[] = []
        const code = (await main(['--dir', dir, '--fault', 'agents-protocol'], {
          root,
          env,
          log: () => undefined,
          err: (line: string) => err.push(line),
        })) as number
        return { code, err: err.join('\n') }
      }
      const release = await run({ MAS_UPDATE_SIGNING_KEY_FILE: keyFile })
      expect(release.code).toBe(1)
      expect(release.err).toContain('release key')
      const none = await run({})
      expect(none.code).toBe(1)
      expect(none.err).toContain('no signing key')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
