// The install state of a version, the one rule of `mas versions list`, `mas versions status` and the
// window's list. The version file and the client jar alone are what a check of asset changes
// fetches (D-159): they do not make a version partly installed.
import { describe, expect, it } from 'vitest'
import { installStateOf } from '../../src/minecraft/installer.ts'
import type { InstallStatus } from '../../src/minecraft/types.ts'

const NOTHING: InstallStatus = {
  gameVersion: '26.4-snapshot-10',
  versionFile: false,
  clientJar: false,
  loaderProfile: false,
  libraries: null,
  assets: null,
  javaComponent: null,
  complete: false,
}

describe('installStateOf', () => {
  it('reads nothing as absent and a complete install as complete', () => {
    expect(installStateOf(NOTHING)).toBe('absent')
    expect(
      installStateOf({
        ...NOTHING,
        versionFile: true,
        clientJar: true,
        loaderProfile: true,
        libraries: { present: 40, total: 40 },
        assets: { present: 4000, total: 4000 },
        complete: true,
      }),
    ).toBe('complete')
  })

  it('reads the version file and the client jar of a check of asset changes as not installed', () => {
    expect(installStateOf({ ...NOTHING, versionFile: true, javaComponent: 'java-runtime-epsilon' })).toBe('absent')
    expect(installStateOf({ ...NOTHING, versionFile: true, clientJar: true })).toBe('absent')
  })

  it('reads an install begun (loader, libraries or assets) as partial', () => {
    expect(installStateOf({ ...NOTHING, versionFile: true, loaderProfile: true })).toBe('partial')
    expect(installStateOf({ ...NOTHING, libraries: { present: 1, total: 40 } })).toBe('partial')
    expect(installStateOf({ ...NOTHING, assets: { present: 1, total: 4000 } })).toBe('partial')
  })
})
