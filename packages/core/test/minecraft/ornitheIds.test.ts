// Wave U5B: Ornithe knows Mojang's Minecraft 1.0 as "1.0.0". Its meta server also answers for "1.0",
// but with a profile that lists no calamus-intermediary-gen2, so the game could not load an agent.
// The engine asks for "1.0.0" and reads the parent "1.0.0-vanilla" as Mojang's "1.0"; every other
// version keeps its own id, and a parent that is neither is still refused.
import { describe, expect, it } from 'vitest'
import { LoaderProfileError, loaderProfileUrl, parseLoaderProfile } from '../../src/minecraft/loaderInstaller.ts'
import type { LoaderSpec } from '../../src/minecraft/types.ts'

const ORNITHE: LoaderSpec = { kind: 'ornithe', version: '0.20.1' }
const FABRIC: LoaderSpec = { kind: 'fabric', version: '0.17.3' }

function profileText(id: string, inheritsFrom: string): string {
  return JSON.stringify({
    id,
    inheritsFrom,
    mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient',
    libraries: [{ name: 'net.fabricmc:fabric-loader:0.20.1', url: 'https://maven.fabricmc.net/' }],
  })
}

describe('Ornithe ids of Mojang versions', () => {
  it('asks Ornithe for 1.0.0 when the game is Mojang 1.0', () => {
    expect(loaderProfileUrl('ornithe', '1.0', '0.20.1')).toBe(
      'https://meta.ornithemc.net/v3/versions/fabric-loader/1.0.0/0.20.1/profile/json',
    )
  })

  it('reads the parent 1.0.0-vanilla as Mojang 1.0', () => {
    const profile = parseLoaderProfile(
      profileText('fabric-loader-0.20.1-1.0.0-ornithe-gen2', '1.0.0-vanilla'),
      ORNITHE,
      '1.0',
    )
    expect(profile.id).toBe('fabric-loader-0.20.1-1.0.0-ornithe-gen2')
    expect(profile.inheritsFrom).toBe('1.0')
  })

  it('reads a stored 1.0 profile again (its parent already rewritten)', () => {
    const stored = profileText('fabric-loader-0.20.1-1.0.0-ornithe-gen2', '1.0')
    expect(parseLoaderProfile(stored, ORNITHE, '1.0').inheritsFrom).toBe('1.0')
  })

  it.each(['1.1', '1.2.5', '1.8'])('keeps the URL and the parent of Ornithe %s', (version) => {
    expect(loaderProfileUrl('ornithe', version, '0.20.1')).toBe(
      `https://meta.ornithemc.net/v3/versions/fabric-loader/${version}/0.20.1/profile/json`,
    )
    const id = `fabric-loader-0.20.1-${version}-ornithe-gen2`
    expect(parseLoaderProfile(profileText(id, `${version}-vanilla`), ORNITHE, version).inheritsFrom).toBe(version)
  })

  it('keeps the URL and the parent of Fabric 26.3', () => {
    expect(loaderProfileUrl('fabric', '26.3', '0.17.3')).toBe(
      'https://meta.fabricmc.net/v2/versions/loader/26.3/0.17.3/profile/json',
    )
    expect(parseLoaderProfile(profileText('fabric-loader-0.17.3-26.3', '26.3'), FABRIC, '26.3').inheritsFrom).toBe(
      '26.3',
    )
  })

  it('refuses a parent that is not the game asked for', () => {
    expect(() =>
      parseLoaderProfile(profileText('fabric-loader-0.20.1-1.0.0-ornithe-gen2', '1.0.0-vanilla'), ORNITHE, '1.1'),
    ).toThrow(LoaderProfileError)
    expect(() =>
      parseLoaderProfile(profileText('fabric-loader-0.20.1-1.0.0-ornithe-gen2', '1.0.0-vanilla'), ORNITHE, '1.1'),
    ).toThrow(/inherits from "1\.0\.0-vanilla", expected 1\.1/)
    // Ornithe's "1.0" profile (no intermediary) is not the one the engine installs for 1.0.
    expect(() =>
      parseLoaderProfile(profileText('fabric-loader-0.20.1-1.0-ornithe-gen2', '1.0-vanilla'), ORNITHE, '1.0'),
    ).toThrow(/inherits from "1\.0-vanilla", expected 1\.0/)
    // The table is Ornithe's: Fabric's parents are not translated.
    expect(() => parseLoaderProfile(profileText('fabric-loader-0.17.3-1.0', '1.0.0'), FABRIC, '1.0')).toThrow(
      LoaderProfileError,
    )
  })
})
