// D-247: where the files of a pack may be read from. On GitHub, the release of this version and the
// hosts of GitHub release assets only; in a test build, the exact origin of its local feed only.
// Audit: a server that sends a byte now and then never trips the idle timeout; the whole download of
// a file also has a deadline, scaled to its size.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import {
  fetchPackFile,
  PACK_DEADLINE_BASE_MS,
  PACK_MIN_BYTES_PER_SECOND,
  packDeadlineMs,
  packSource,
} from '../../../src/main/agentPacks/packFetch.ts'

describe('packSource', () => {
  const github = packSource({ kind: 'github', owner: 'Kyoonit', repo: 'cubefolio' }, '1.0.0-beta.5')

  it('reads the assets of the release of its own version', () => {
    expect(github.urlOf('agents.json')).toBe(
      'https://github.com/Kyoonit/cubefolio/releases/download/v1.0.0-beta.5/agents.json',
    )
  })

  it('allows the hosts of GitHub release assets only, over https', () => {
    expect(github.allow('https://release-assets.githubusercontent.com/x').hostname).toBe(
      'release-assets.githubusercontent.com',
    )
    expect(github.allow('https://objects.githubusercontent.com/x').hostname).toBe('objects.githubusercontent.com')
    for (const url of [
      'https://example.com/agents.json',
      'http://github.com/agents.json',
      'https://evil.github.com.example/x',
      'https://user:secret@github.com/x',
      'https://github.com:8443/x',
    ]) {
      expect(() => github.allow(url)).toThrow(/Refusing/)
    }
  })

  it('reads a test feed only on this computer, and only from its exact origin', () => {
    const local = packSource({ kind: 'generic', url: 'http://127.0.0.1:45780/' }, '1.0.0-beta.5')
    expect(local.urlOf('mas-agent-26.4.jar')).toBe('http://127.0.0.1:45780/mas-agent-26.4.jar')
    expect(local.allow('http://127.0.0.1:45780/agents.json').pathname).toBe('/agents.json')
    expect(() => local.allow('http://localhost:45780/agents.json')).toThrow(/not the test feed/)
    expect(() => local.allow('http://127.0.0.1:45781/agents.json')).toThrow(/not the test feed/)
    expect(() => packSource({ kind: 'generic', url: 'https://mirror.example/updates/' }, '1.0.0-beta.5')).toThrow(
      /local test feed only/,
    )
  })
})

describe('fetchPackFile deadline', () => {
  const servers: Server[] = []
  afterEach(async () => {
    for (const server of servers.splice(0)) {
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
    }
  })

  /** A local feed that sends one byte every 20 ms, forever: never idle, never done. */
  async function tricklingFeed(): Promise<string> {
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/octet-stream' })
      const timer = setInterval(() => response.write('x'), 20)
      response.on('close', () => clearInterval(timer))
    })
    servers.push(server)
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`
  }

  it('cuts a download that trickles past its deadline, though it is never idle', async () => {
    const source = packSource({ kind: 'generic', url: await tricklingFeed() }, '1.0.0-beta.5')
    const started = Date.now()
    const error = await fetchPackFile(source, 'mas-agent-26.4.jar', 1_000_000, { idleMs: 1000, deadlineMs: 300 }).catch(
      (e: unknown) => e,
    )
    expect(error).toMatchObject({ name: 'PackFetchError', kind: 'network' })
    expect((error as Error).message).toMatch(/took longer than/)
    expect(Date.now() - started).toBeLessThan(3000)
  })

  it('gives each file a deadline scaled to its size', () => {
    expect(packDeadlineMs(0)).toBe(PACK_DEADLINE_BASE_MS)
    expect(packDeadlineMs(64 * 1024 * 1024)).toBe(
      PACK_DEADLINE_BASE_MS + Math.ceil(((64 * 1024 * 1024) / PACK_MIN_BYTES_PER_SECOND) * 1000),
    )
  })
})
