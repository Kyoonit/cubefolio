// Versions of Minecraft from the Versions screen (wave 08): install one (`mas versions install
// --json`) and say what the data folder holds of it (`mas versions status --json`). Downloads come
// only from the official hosts, each file checked against its fingerprint (@mas/core); nothing is
// downloaded before the attestation (D-06). The installation runs beside the game slot: it is
// refused while an operation prepares or plays the same version, or while the cache is cleaned.
// Wave U4 (D-159): the assets of versions are compared as `mas versions scan` does, under the same
// rules, and a game cannot start on a version a comparison is downloading. Wave U7 (D-236): any two
// versions are compared as `mas versions diff` does, with the image facts of every PNG file.
import { CLI_OUTPUT_SCHEMA_VERSION } from '@mas/contracts'
import type { OperationStage } from '@mas/contracts/ipc'
import { findVersion, UnknownVersionError, versionSeries } from '@mas/core'
import type { CommandHandlers, EngineContext } from './context.ts'
import { downloadProgress } from './collectionOperations.ts'
import { EngineError } from './errors.ts'
import { assertNotCleaning, assertVersionFree, startWithVersion, startWithVersions } from './gameVersions.ts'

/** The data folder of a command that downloads game files: D-06, nothing before the attestation. */
async function attestedDataDir(ctx: EngineContext): Promise<string> {
  const { paths, settings } = await ctx.locations()
  if (settings.licenseOwnership === undefined) {
    throw new EngineError(
      'license-required',
      'Minecraft: Java Edition is downloaded only for people who own it: attest it first',
    )
  }
  return paths.dataDir.path
}

export const versionCommands = {
  'versions.install': async (ctx, { version }) => {
    const dataDir = await attestedDataDir(ctx)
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

  /**
   * Compares each version with the one before it (D-159) in an operation counted in versions: stage
   * `preparing` while the files of a version are fetched, `comparing` while its assets are read
   * and compared. Each result is kept as soon as it is made, so a cancelled scan keeps what it
   * finished. Refused while another comparison runs, while the cache is cleaned, or while any
   * operation uses one of its versions (the versions compared with included: their files are fetched
   * too); while it runs, no game is prepared on those versions and none is installed.
   */
  'versions.scan': async (ctx, { versions, series }) => {
    const dataDir = await attestedDataDir(ctx)
    const services = await ctx.backend.services(dataDir)
    const snapshot = await services.catalog.load()
    const unknown = versions.find((version) => findVersion(snapshot, version) === undefined)
    if (unknown !== undefined) {
      throw new UnknownVersionError(unknown, `Minecraft ${unknown} is not in Mojang's version manifest`)
    }
    const index = versionSeries(snapshot.versions)
    const outside = series === null ? [] : versions.filter((version) => index.seriesOf(version) !== series)
    if (outside.length > 0) {
      throw new EngineError(
        'invalid-request',
        `Minecraft ${outside.join(', ')} ${outside.length === 1 ? 'is' : 'are'} not of the series ${String(series)}`,
      )
    }
    const pairs = index.scanPairs(versions)
    const used = [
      ...new Set(pairs.flatMap(({ version, against }) => (against === null ? [version] : [against, version]))),
    ]
    const attempted = series === null ? 'compare these versions' : `compare the series ${series}`
    // From here to the claim nothing awaits: no other command can take one of these versions between.
    assertNotCleaning(ctx, attempted)
    for (const version of used) assertVersionFree(ctx, version, attempted)
    const started = startWithVersions(ctx, used, {
      kind: 'scan',
      collectionId: null,
      game: false,
      stage: 'preparing',
      cancellable: true,
      run: (op) => {
        let stage: OperationStage = 'preparing'
        return ctx.backend.scanVersions({
          dataDir,
          series,
          pairs,
          signal: op.signal,
          onProgress: ({ done, total, current }) => {
            if (current !== null) stage = current.step === 'fetching' ? 'preparing' : 'comparing'
            op.stage(stage, { done, total, unit: 'versions' })
          },
        })
      },
    })
    return { operationId: started.id }
  },

  /**
   * Wave U7 (D-236): compares any two versions as `mas versions diff` does, with the image facts of
   * every PNG file, in an operation of kind `compare`: stage `preparing` while the files of a version
   * are fetched and `comparing` while they are read (counted in versions), then `comparing` counted in
   * files while the PNG files are decoded. Keeps nothing. Refused for a version compared with itself,
   * and under the same rules as `versions.scan` (attestation, another comparison, the cache being
   * cleaned, an operation using one of the two versions).
   */
  'versions.compare': async (ctx, { older, newer }) => {
    if (older === newer) {
      throw new EngineError('invalid-request', `Minecraft ${newer} cannot be compared with itself: choose two versions`)
    }
    const dataDir = await attestedDataDir(ctx)
    const services = await ctx.backend.services(dataDir)
    const snapshot = await services.catalog.load()
    const unknown = [older, newer].find((version) => findVersion(snapshot, version) === undefined)
    if (unknown !== undefined) {
      throw new UnknownVersionError(unknown, `Minecraft ${unknown} is not in Mojang's version manifest`)
    }
    const attempted = `compare Minecraft ${older} with ${newer}`
    // From here to the claim nothing awaits: no other command can take one of these versions between.
    assertNotCleaning(ctx, attempted)
    for (const version of [older, newer]) assertVersionFree(ctx, version, attempted)
    const started = startWithVersions(ctx, [older, newer], {
      kind: 'compare',
      collectionId: null,
      game: false,
      stage: 'preparing',
      cancellable: true,
      run: (op) =>
        ctx.backend.compareVersions({
          dataDir,
          older,
          newer,
          signal: op.signal,
          onProgress: ({ step, done, total }) =>
            op.stage(step === 'fetching' ? 'preparing' : 'comparing', {
              done,
              total,
              unit: step === 'images' ? 'files' : 'versions',
            }),
        }),
    })
    return { operationId: started.id }
  },

  'versions.verify': async (ctx, { version }) => {
    const dataDir = (await ctx.locations()).paths.dataDir.path
    return ctx.backend.versionStatus(dataDir, version, (message) => ctx.log(message))
  },
} satisfies Pick<CommandHandlers, 'versions.install' | 'versions.scan' | 'versions.compare' | 'versions.verify'>
