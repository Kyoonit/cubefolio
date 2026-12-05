// Third-party code carried by the capture agents is listed in the installer's notices (wave U5, D-209):
// the agents of 1.0 to 1.5.2 bundle Gson 2.2.4 (the game has none before 1.6), whose jar ships no
// licence file, and Apache-2.0 asks that its text travel with the code. Every `bundled(...)` library
// of an adapter build, other than our own agents/common, must be declared in generateNotices.mjs; and
// when the agents are built, every class of their jars must be ours or a declared library's.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { AGENT_BUNDLED, collectPackages, renderNotices } from '../release/generateNotices.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const ADAPTERS = path.join(ROOT, 'agents', 'adapters')
const DIST = path.join(ROOT, 'agents', 'dist')
const OWN = 'io.github.kyoonit.mas:mas-agent-common'
const OWN_CLASSES = 'io/github/kyoonit/'

/** The Maven coordinates of every `bundled("group:artifact:version")` line of a Gradle build script. */
function bundledCoordinates(script: string): string[] {
  return [...script.matchAll(/\bbundled\(\s*"([^"]+)"/g)].map((match) => match[1] as string)
}

/** Every `bundled(` call of a build script, whatever its argument. */
function bundledCalls(script: string): number {
  return [...script.matchAll(/\bbundled\(/g)].length
}

/** The entry names of a zip file, read from its central directory (no compression involved). */
function zipEntryNames(file: string): string[] {
  const data = readFileSync(file)
  let end = data.length - 22
  while (end >= 0 && data.readUInt32LE(end) !== 0x06054b50) end--
  if (end < 0) throw new Error(`${file}: no end of central directory`)
  const count = data.readUInt16LE(end + 10)
  let at = data.readUInt32LE(end + 16)
  const names: string[] = []
  for (let index = 0; index < count; index++) {
    if (data.readUInt32LE(at) !== 0x02014b50) throw new Error(`${file}: bad central directory entry`)
    const nameLength = data.readUInt16LE(at + 28)
    const extraLength = data.readUInt16LE(at + 30)
    const commentLength = data.readUInt16LE(at + 32)
    names.push(data.toString('utf8', at + 46, at + 46 + nameLength))
    at += 46 + nameLength + extraLength + commentLength
  }
  return names
}

const adapters = readdirSync(ADAPTERS).filter((name) => existsSync(path.join(ADAPTERS, name, 'build.gradle.kts')))
const scriptOf = (adapter: string): string => readFileSync(path.join(ADAPTERS, adapter, 'build.gradle.kts'), 'utf8')

describe('the libraries bundled by the agents', () => {
  it('are read from the build scripts', () => {
    expect(bundledCoordinates('bundled("a.b:c:1.0") { isTransitive = false }\nbundled( "d:e:2" )')).toEqual([
      'a.b:c:1.0',
      'd:e:2',
    ])
    expect(bundledCalls('bundled("a:b:1")\nbundled(libs.gson)')).toBe(2)
  })

  it('are each named by their coordinates in the build scripts', () => {
    for (const adapter of adapters) {
      const script = scriptOf(adapter)
      expect(bundledCoordinates(script).length, adapter).toBe(bundledCalls(script))
    }
  })

  it('bring nothing with agents/common, which has no run-time dependency', () => {
    const common = readFileSync(path.join(ROOT, 'agents', 'common', 'build.gradle.kts'), 'utf8')
    expect(common).not.toMatch(/^\s*(implementation|api|runtimeOnly)\(/m)
  })

  it('are each declared for the notices, with the families that carry them', () => {
    const found = new Map<string, string[]>()
    for (const adapter of adapters) {
      for (const coordinates of bundledCoordinates(scriptOf(adapter))) {
        if (coordinates === OWN) continue
        found.set(coordinates, [...(found.get(coordinates) ?? []), adapter])
      }
    }
    expect([...found.keys()].sort()).toEqual(AGENT_BUNDLED.map((library) => library.coordinates).sort())
    for (const library of AGENT_BUNDLED) expect(library.families).toEqual(found.get(library.coordinates)?.sort())
  })

  it.skipIf(!existsSync(path.join(DIST, 'agents.json')))(
    'are the only classes of the built agent jars besides ours',
    () => {
      const manifest = JSON.parse(readFileSync(path.join(DIST, 'agents.json'), 'utf8')) as {
        agents: { family: string; jar: { file: string } }[]
      }
      expect(manifest.agents.length).toBeGreaterThan(0)
      for (const agent of manifest.agents) {
        const allowed = AGENT_BUNDLED.filter((library) => library.families.includes(agent.family)).flatMap(
          (library) => library.packages,
        )
        const foreign = zipEntryNames(path.join(DIST, agent.jar.file)).filter(
          (name) =>
            name.endsWith('.class') &&
            !name.startsWith(OWN_CLASSES) &&
            !allowed.some((prefix) => name.startsWith(prefix)),
        )
        expect(foreign, agent.jar.file).toEqual([])
      }
    },
  )

  it('are written in the notices with their licence text', () => {
    const packages = collectPackages()
    const gson = packages.find((item) => item.name === 'com.google.code.gson:gson')
    expect(gson?.version).toBe('2.2.4')
    expect(gson?.license).toBe('Apache-2.0')
    const text = gson?.texts.map((item) => item.text).join('\n') ?? ''
    expect(text).toContain('Copyright (C) 2008 Google Inc.')
    expect(text).toContain('Apache License')
    expect(text).toContain('END OF TERMS AND CONDITIONS')
    const notices = renderNotices(packages)
    expect(notices).toContain('com.google.code.gson:gson 2.2.4')
    expect(notices).toContain('capture agents of legacy-1.0-1.2, legacy-1.3-1.5')
  })
})
