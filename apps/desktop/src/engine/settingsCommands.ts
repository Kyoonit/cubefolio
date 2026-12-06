// Settings, licence attestation and folders (wave 07, sections 6.3 and 6.8). settings.json is the
// one the command line reads: unknown fields are kept, the MAS_* variables win over it.
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { GAME_MEMORY_MB, type Settings } from '@mas/contracts'
import type { SettingsView } from '@mas/contracts/ipc'
import { PATH_ENV, resolvePaths, updateSettings } from '@mas/core'
import { logsFolder, type CommandHandlers, type EngineContext } from './context.ts'
import { environmentLogFolder } from './environmentCommands.ts'
import { EngineError } from './errors.ts'
import { collectionDir, libraryStatusOf, openReadyLibrary, summaryOf } from './libraryAccess.ts'

export async function settingsView(ctx: EngineContext): Promise<SettingsView> {
  const { paths, settings } = await ctx.locations()
  // The default library folder, as if neither MAS_LIBRARY_DIR nor settings.json chose one.
  const defaults = resolvePaths({
    ...ctx.pathContext,
    env: { ...ctx.pathContext.env, [PATH_ENV.libraryDir]: undefined },
  })
  return {
    settings,
    paths: {
      configDir: paths.configDir.path,
      dataDir: paths.dataDir.path,
      libraryDir: paths.libraryDir.path,
      logsDir: logsFolder(paths.dataDir.path),
      settingsFile: paths.settingsFile,
    },
    overridden: {
      configDir: paths.configDir.source === 'env',
      dataDir: paths.dataDir.source === 'env',
      libraryDir: paths.libraryDir.source === 'env',
    },
    defaults: { libraryDir: defaults.libraryDir.path, gameMemoryMb: GAME_MEMORY_MB.default },
  }
}

export const settingsCommands = {
  'settings.get': (ctx) => settingsView(ctx),

  'settings.update': async (ctx, payload) => {
    const { paths } = await ctx.locations()
    await updateSettings(paths.settingsFile, (current) => {
      const next: Settings = { ...current }
      if (payload.desktop !== undefined) next.desktop = { ...current.desktop, ...payload.desktop }
      if (payload.game !== undefined) next.game = { ...current.game, ...payload.game }
      if (payload.updates !== undefined) next.updates = { ...current.updates, ...payload.updates }
      if (payload.renderDefaults === null) delete next.renderDefaults
      else if (payload.renderDefaults !== undefined) next.renderDefaults = payload.renderDefaults
      return next
    })
    return settingsView(ctx)
  },

  'license.attest': async (ctx) => {
    const { paths } = await ctx.locations()
    const acceptedAt = ctx.now().toISOString()
    // An attestation already recorded (by the command line or earlier) is kept as it was.
    const settings = await updateSettings(paths.settingsFile, (current) =>
      current.licenseOwnership !== undefined
        ? current
        : { ...current, licenseOwnership: { acceptedAt, via: 'desktop' } },
    )
    return { licenseOwnership: settings.licenseOwnership ?? { acceptedAt, via: 'desktop' } }
  },

  'paths.folder': async (ctx, payload) => {
    const { paths } = await ctx.locations()
    switch (payload.target) {
      case 'library': {
        const root = paths.libraryDir.path
        if ((await libraryStatusOf(root)).state === 'missing') {
          throw new EngineError('library-missing', `the library folder ${root} does not exist`)
        }
        return { path: root }
      }
      case 'collection': {
        const { root, listing } = await openReadyLibrary(ctx, { recover: false })
        return { path: collectionDir(root, summaryOf(listing, payload.collectionId ?? '')) }
      }
      case 'logs':
      case 'data':
      case 'config': {
        // The engine's own folders: created when missing, so that the system can open them.
        const folder =
          payload.target === 'logs'
            ? logsFolder(paths.dataDir.path)
            : payload.target === 'data'
              ? paths.dataDir.path
              : paths.configDir.path
        await mkdir(folder, { recursive: true })
        return { path: folder }
      }
      case 'environment-logs':
        // Wave U6B (D-227): the game's logs/ of the collection's instance, never created here (the
        // first launch makes it): refused `environment-not-launched` before.
        return { path: await environmentLogFolder(ctx, payload.collectionId ?? '') }
    }
  },
} satisfies Pick<CommandHandlers, 'settings.get' | 'settings.update' | 'license.attest' | 'paths.folder'>

/** An absolute folder for the platform of the paths (Windows paths on Windows). */
export function isAbsoluteFolder(ctx: EngineContext, folder: string): boolean {
  return (ctx.pathContext.platform === 'win32' ? path.win32 : path.posix).isAbsolute(folder)
}
