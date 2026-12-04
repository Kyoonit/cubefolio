import { UpdateOpenRequestSchema } from '@mas/contracts/ipc'
import { describe, expect, it } from 'vitest'
import { createMainHandlers, type MainCommandDeps } from '../../../src/main/commands/mainCommands.ts'
import { releasePageUrl } from '../../../src/shared/product.ts'

function handlers(options: { link?: string | null; logFile?: string | null; logExists?: boolean } = {}) {
  const opened: string[] = []
  const paths: string[] = []
  const deps = {
    openExternal: (url: string) => {
      opened.push(url)
      return Promise.resolve()
    },
    openPath: (file: string) => {
      paths.push(file)
      return Promise.resolve('')
    },
    isFile: () => Promise.resolve(options.logExists ?? true),
    updates: {
      noteLink: () => (options.link === undefined ? 'https://example.org/notes' : options.link),
      installerLogFile: () =>
        options.logFile === undefined ? 'C:\\Local\\Cubefolio\\logs\\installer.log' : options.logFile,
      dismissFailure: () => Promise.resolve({ installFailure: null }),
    },
  } as unknown as MainCommandDeps
  return { main: createMainHandlers(deps), opened, paths }
}

describe('appUpdate.open', () => {
  it('opens the release page of a version, or the list of releases', async () => {
    const h = handlers()
    expect(await h.main['appUpdate.open']({ target: 'release-page', version: '1.1.0' })).toEqual({ opened: true })
    await h.main['appUpdate.open']({ target: 'release-page', version: null })
    expect(h.opened).toEqual([releasePageUrl('1.1.0'), releasePageUrl(null)])
  })

  it('accepts only a release version for the release page, so its address stays a release page', () => {
    const ok = (version: string | null) =>
      UpdateOpenRequestSchema.safeParse({ target: 'release-page', version }).success
    expect(ok('1.1.0')).toBe(true)
    expect(ok('1.0.0-beta.2')).toBe(true)
    expect(ok(null)).toBe(true)
    expect(ok('x/../../../evil/repo/releases/download/t/p.exe')).toBe(false)
    expect(ok('1.1.0?x=1')).toBe(false)
    expect(releasePageUrl('1.0.0-beta.2')).toBe('https://github.com/Kyoonit/cubefolio/releases/tag/v1.0.0-beta.2')
  })

  it('opens a note link only when it is known and https', async () => {
    const known = handlers()
    expect(await known.main['appUpdate.open']({ target: 'note-link', version: '1.1.0', link: 0 })).toEqual({
      opened: true,
    })
    expect(known.opened).toEqual(['https://example.org/notes'])
    for (const link of [null, 'http://example.org/', 'javascript:alert(1)']) {
      const h = handlers({ link })
      expect(await h.main['appUpdate.open']({ target: 'note-link', version: '1.1.0', link: 0 })).toEqual({
        opened: false,
      })
      expect(h.opened).toEqual([])
    }
  })

  it('opens the installer log only when it exists', async () => {
    const h = handlers()
    expect(await h.main['appUpdate.open']({ target: 'installer-log' })).toEqual({ opened: true })
    expect(h.paths).toEqual(['C:\\Local\\Cubefolio\\logs\\installer.log'])
    expect(await handlers({ logExists: false }).main['appUpdate.open']({ target: 'installer-log' })).toEqual({
      opened: false,
    })
    expect(await handlers({ logFile: null }).main['appUpdate.open']({ target: 'installer-log' })).toEqual({
      opened: false,
    })
  })

  it('dismisses a failed installation', async () => {
    expect(await handlers().main['appUpdate.dismissFailure']({})).toEqual({ installFailure: null })
  })
})
