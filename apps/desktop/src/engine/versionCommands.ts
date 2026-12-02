// Versions of Minecraft from the Versions screen (wave 08): install one (`mas versions install
// --json`) and say what the data folder holds of it (`mas versions status --json`). Downloads come
// only from the official hosts, each file checked against its fingerprint (@mas/core); nothing is
// downloaded before the attestation (D-06). The installation runs beside the game slot: it is
// refused while an operation prepares or plays the same version, or while the cache is cleaned.
import { CLI_OUTPUT_SCHEMA_VERSION } from '@mas/contracts'
import type { CommandHandlers } from './context.ts'
import { downloadProgress } from './collectionOperations.ts'
import { EngineError } from './errors.ts'
import { assertNotCleaning, assertVersionFree, startWithVersion } from './gameVersions.ts'

export const versionCommands = {
  'versions.install': async (ctx, { version }) => {
    const { paths, settings } = await ctx.locations()
    const dataDir = paths.dataDir.path
    // D-06: nothing is downloaded before the attestation.
    if (settings.licenseOwnership === undefined) {
      throw new EngineError(
        'license-required',
        'Minecraft: Java Edition is downloaded only for people who own it: attest it first',
      )
    }
    const services = await ctx.backend.services(dataDir)
    if (!services.agents.supportedVersions().includes(version)) {
      throw new EngineError('unsupported-version', `no capture agent is built for Minecraft ${version} yet`)
    }
    const attempted = `install Minecraft ${version}`
    assertNotCleaning(ctx, attempted)
    assertVersionFree(ctx, version, attempted)
    const started = startWithVersion(ctx, version, {
      kind: 'install',
      collectionId: null,
      game: false,
      stage: 'preparing',
      cancellable: true,
      run: async (op) => {
        const installed = await ctx.backend.installVersion({
          dataDir,
          version,
          signal: op.signal,
          onProgress: (progress) => op.stage('preparing', downloadProgress(progress)),
        })
        return { schema: CLI_OUTPUT_SCHEMA_VERSION, ...installed }
      },
    })
    return { operationId: started.id }
  },

  'versions.verify': async (ctx, { version }) => {
    const dataDir = (await ctx.locations()).paths.dataDir.path
    return ctx.backend.versionStatus(dataDir, version, (message) => ctx.log(message))
  },
} satisfies Pick<CommandHandlers, 'versions.install' | 'versions.verify'>
