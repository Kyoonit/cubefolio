// Every NeoForge release a capture agent build pins (agents/adapters/neoforge-<family>/gradle.properties,
// D-228) has its FancyModLoader in core's table, and its own nested jars: a pinned release without them
// would leave the checks without FML's rules (version-not-checked) and without NeoForge's MixinExtras.
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { fmlVersionOfNeoForge, neoforgeJarJar } from '../../src/environments/neoforgeChecks.ts'

const ADAPTERS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../agents/adapters')

/** Each pinned release: minecraft_versions lists the versions, neoforge_version_<v> pins each. */
async function pinned(): Promise<{ family: string; minecraft: string; neoforge: string | undefined }[]> {
  const families = (await readdir(ADAPTERS)).filter((name) => name.startsWith('neoforge-'))
  const pins = []
  for (const family of families) {
    const properties = new Map<string, string>()
    for (const line of (await readFile(path.join(ADAPTERS, family, 'gradle.properties'), 'utf8')).split(/\r?\n/)) {
      const match = /^\s*([^#=\s][^=]*?)\s*=\s*(.*?)\s*$/.exec(line)
      if (match !== null) properties.set(match[1] as string, match[2] as string)
    }
    for (const minecraft of (properties.get('minecraft_versions') ?? '').split(',').filter(Boolean))
      pins.push({ family, minecraft, neoforge: properties.get(`neoforge_version_${minecraft}`) })
  }
  return pins
}

describe('the NeoForge releases the agent builds pin', () => {
  it('each have their FancyModLoader and nested jars in core', async () => {
    const pins = await pinned()
    expect(new Set(pins.map((pin) => pin.family)).size).toBeGreaterThanOrEqual(4)
    for (const pin of pins) {
      expect(pin.neoforge, `${pin.family} ${pin.minecraft}: no neoforge_version_${pin.minecraft}`).toBeDefined()
      const neoforge = pin.neoforge as string
      expect(fmlVersionOfNeoForge(neoforge), `${pin.family}: NeoForge ${neoforge} has no FML entry`).not.toBeNull()
      expect(neoforgeJarJar(neoforge).length, `${pin.family}: NeoForge ${neoforge} has no nested jars`).toBeGreaterThan(
        0,
      )
    }
    expect(fmlVersionOfNeoForge('21.1.999')).toBeNull()
  })
})
