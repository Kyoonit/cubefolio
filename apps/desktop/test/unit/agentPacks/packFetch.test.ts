// D-247: where the files of a pack may be read from. On GitHub, the release of this version and the
// hosts of GitHub release assets only; in a test build, the exact origin of its local feed only.
import { describe, expect, it } from 'vitest'
import { packSource } from '../../../src/main/agentPacks/packFetch.ts'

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
