// `node scripts/build-agents.mjs build` (wave U6C, D-228): which agents may share a game version in
// agents/dist/agents.json. A version has at most one agent per loader kind of the engine's choice: one
// NeoForge agent beside the Fabric (or Ornithe) one, never two of either.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmdirSync, symlinkSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LOADERS, checkClaims } from '../build-agents.mjs'

const SCRIPTS = fileURLToPath(new URL('..', import.meta.url))

const agent = (family: string, kind: string, versions: string[], file = `${family}-${versions.join('_')}.jar`) => ({
  family,
  gameVersions: versions,
  loader: { kind, version: '1' },
  jar: { file },
})

describe('LOADERS', () => {
  it('accepts the NeoForge descriptors beside Fabric and Ornithe', () => {
    expect(LOADERS).toEqual(['fabric', 'ornithe', 'neoforge'])
  })
})

describe('checkClaims', () => {
  it('accepts a Fabric and a NeoForge agent for one version', () => {
    expect(() =>
      checkClaims([
        agent('fabric-1.21.5-1.21.11', 'fabric', ['1.21.5']),
        agent('neoforge-1.21.5-1.21.11', 'neoforge', ['1.21.5']),
      ]),
    ).not.toThrow()
  })

  it('refuses two Fabric agents for one version', () => {
    expect(() =>
      checkClaims([agent('fabric-a', 'fabric', ['1.21.5']), agent('fabric-b', 'fabric', ['1.21.5'])]),
    ).toThrow('game version 1.21.5 is claimed by two agents: fabric-a and fabric-b')
  })

  it('refuses a Fabric and an Ornithe agent for one version', () => {
    expect(() => checkClaims([agent('legacy-a', 'ornithe', ['1.14']), agent('fabric-b', 'fabric', ['1.14'])])).toThrow(
      'game version 1.14 is claimed by two agents: legacy-a and fabric-b',
    )
  })

  it('refuses two NeoForge agents for one version, even beside a Fabric one', () => {
    expect(() =>
      checkClaims([
        agent('fabric-a', 'fabric', ['1.21.1']),
        agent('neoforge-a', 'neoforge', ['1.21.1']),
        agent('neoforge-b', 'neoforge', ['1.21.1']),
      ]),
    ).toThrow('game version 1.21.1 is claimed by two NeoForge agents: neoforge-a and neoforge-b')
  })

  it('refuses two agents producing one jar name', () => {
    expect(() =>
      checkClaims([
        agent('fabric-a', 'fabric', ['1.21.4'], 'same.jar'),
        agent('neoforge-a', 'neoforge', ['1.21.4'], 'same.jar'),
      ]),
    ).toThrow('jar name same.jar is produced by two agents: fabric-a and neoforge-a')
  })
})

describe('run as a script', () => {
  // Review U6C: run through a junction (or a link), Node resolves import.meta.url to the real path but not
  // argv[1]; the script then did nothing and exited 0, a hidden failure (I-8). A bad mode must say its usage.
  it('runs main through a junction path too', () => {
    const folder = mkdtempSync(join(tmpdir(), 'mas-build-agents-'))
    const linked = join(folder, 'scripts')
    symlinkSync(SCRIPTS, linked, 'junction')
    try {
      const run = spawnSync(process.execPath, [join(linked, 'build-agents.mjs'), 'no-such-mode'], { encoding: 'utf8' })
      expect(run.status).toBe(2)
      expect(run.stderr + run.stdout).toMatch(/usage/i)
    } finally {
      unlinkSync(linked)
      rmdirSync(folder)
    }
  })
})
