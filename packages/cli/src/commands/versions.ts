// `mas versions list|install|status`: the official versions, their installation in the shared
// store, their capture agent and their Java runtime. Everything is done by @mas/core.
import { readFile, stat } from 'node:fs/promises'
import {
  CLI_OUTPUT_SCHEMA_VERSION,
  VersionInstallSchema,
  VersionsListSchema,
  VersionStatusSchema,
  type AgentEntry,
  type VersionStatus,
} from '@mas/contracts'
import {
  CatalogUnavailableError,
  expectedFamily,
  findVersion,
  javaRequirementOf,
  prepareVersion,
  safeJoin,
  selectVersions,
  storePaths,
  UnknownVersionError,
  type CatalogSnapshot,
  type InstallStatus,
  type MinecraftServices,
} from '@mas/core'
import { ACCEPT_LICENSE_OPTION, ensureLicenseOwnership } from './license.ts'
import {
  describeError,
  EXIT_FAILURE,
  EXIT_OK,
  fields,
  formatBytes,
  formatDuration,
  INTERRUPT_EXIT_CODES,
  openServices,
  parseCommand,
  printJson,
  progressPrinter,
  table,
  UsageError,
  type CommandContext,
  type InterruptSignal,
} from './shared.ts'

export const VERSIONS_USAGE = `Usage: mas versions <list|install|status> [options]

  mas versions list [--snapshots] [--json]
      Official Minecraft versions, newest first (releases only unless --snapshots): type, release
      date, agent family, whether an agent is built for it, Java runtime, installation state.
  mas versions install <version> [--${ACCEPT_LICENSE_OPTION}] [--json]
      Installs the version, its loader, its capture agent and its Java runtime, every file verified.
  mas versions status <version> [--json]
      What the store holds for the version, its Java runtime, agent and instance. Downloads nothing.
`

type InstallState = VersionStatus['install']['state']

/** The agent built for exactly this version, from agents/dist/agents.json (not verified yet). */
function agentFor(services: MinecraftServices, version: string): AgentEntry | null {
  return services.agents.agents.find((entry) => entry.gameVersions.includes(version)) ?? null
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    (info) => info.isFile(),
    () => false,
  )
}

/** A version without agent has no loader profile: only its vanilla files can be looked at. */
async function vanillaStatus(services: MinecraftServices, version: string): Promise<InstallStatus> {
  const absent: InstallStatus = {
    gameVersion: version,
    versionFile: false,
    clientJar: false,
    loaderProfile: false,
    libraries: null,
    assets: null,
    javaComponent: null,
    complete: false,
  }
  let paths
  try {
    const store = storePaths(services.folders.store)
    paths = { versionJson: store.versionJson(version), clientJar: store.clientJar(version) }
  } catch {
    return absent // an id the store cannot hold (spaces in some very old ids): never installed
  }
  const versionFile = await exists(paths.versionJson)
  let javaComponent: string | null = null
  if (versionFile) {
    try {
      javaComponent = javaRequirementOf(JSON.parse(await readFile(paths.versionJson, 'utf8'))).component
    } catch {
      javaComponent = null
    }
  }
  return { ...absent, versionFile, clientJar: await exists(paths.clientJar), javaComponent }
}

function installStatusOf(services: MinecraftServices, version: string, agent: AgentEntry | null) {
  return agent === null ? vanillaStatus(services, version) : services.runtime.status(version, agent.loader)
}

function stateOf(status: InstallStatus): InstallState {
  if (status.complete) return 'complete'
  const some =
    status.versionFile ||
    status.clientJar ||
    status.loaderProfile ||
    (status.libraries?.present ?? 0) > 0 ||
    (status.assets?.present ?? 0) > 0
  return some ? 'partial' : 'absent'
}

function agentSummary(entry: AgentEntry) {
  return {
    family: entry.family,
    agentVersion: entry.agentVersion,
    renderRevision: entry.renderRevision,
    loader: { kind: entry.loader.kind, version: entry.loader.version },
  }
}

function catalogNotes(ctx: CommandContext, services: MinecraftServices, snapshot: CatalogSnapshot | null): void {
  if (snapshot !== null && snapshot.warning !== null) ctx.io.stderr(`warning: ${snapshot.warning}\n`)
  if (services.agents.notice !== null) ctx.io.stderr(`note: ${services.agents.notice}\n`)
}

const formatUtc = (date: Date) => `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`

// ---------------------------------------------------------------------------------------------

async function list(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values } = parseCommand(args, { snapshots: { type: 'boolean', default: false } }, VERSIONS_USAGE)
  if (values.help) {
    ctx.io.stdout(VERSIONS_USAGE)
    return EXIT_OK
  }
  const services = await openServices(ctx)
  const snapshot = await services.catalog.load()
  catalogNotes(ctx, services, snapshot)

  const versions = []
  for (const version of selectVersions(snapshot, { snapshots: values.snapshots })) {
    const agent = agentFor(services, version.id)
    const status = await installStatusOf(services, version.id, agent)
    versions.push({
      id: version.id,
      type: version.type,
      releaseTime: version.releaseTime,
      family: agent?.family ?? expectedFamily(version.id, snapshot),
      supported: agent !== null,
      javaComponent: status.javaComponent,
      install: stateOf(status),
    })
  }
  const catalog = {
    source: snapshot.source,
    fetchedAt: snapshot.fetchedAt.toISOString(),
    warning: snapshot.warning,
    latest: snapshot.latest,
  }

  if (ctx.json || values.json) {
    printJson(ctx.io, VersionsListSchema, { schema: CLI_OUTPUT_SCHEMA_VERSION, catalog, versions })
    return EXIT_OK
  }
  const kind = values.snapshots ? 'releases and snapshots' : 'releases'
  ctx.io.stdout(
    `Minecraft versions (${kind}, ${versions.length}): Mojang's manifest from the ${snapshot.source}, ` +
      `${formatUtc(snapshot.fetchedAt)}; latest release ${snapshot.latest.release}, latest snapshot ${snapshot.latest.snapshot}\n\n`,
  )
  ctx.io.stdout(
    table(
      ['VERSION', 'TYPE', 'RELEASED', 'FAMILY', 'AGENT', 'JAVA', 'INSTALL'],
      versions.map((v) => [
        v.id,
        v.type,
        v.releaseTime.slice(0, 10),
        v.family ?? '-',
        v.supported ? 'built' : '-',
        v.javaComponent ?? '-',
        v.install,
      ]),
    ),
  )
  const supported = services.agents.supportedVersions()
  ctx.io.stdout(
    `\n${supported.length === 0 ? 'No capture agent is built yet.' : `Capture agents are built for: ${supported.join(', ')}.`} ` +
      'A version without agent cannot be installed nor rendered.\n',
  )
  return EXIT_OK
}

// ---------------------------------------------------------------------------------------------

async function install(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values, positionals } = parseCommand(
    args,
    { [ACCEPT_LICENSE_OPTION]: { type: 'boolean', default: false } },
    VERSIONS_USAGE,
    { min: 1, max: 1, names: '<version>' },
  )
  if (values.help) {
    ctx.io.stdout(VERSIONS_USAGE)
    return EXIT_OK
  }
  const version = positionals[0] as string
  const json = ctx.json || values.json
  if (!(await ensureLicenseOwnership(ctx, 'versions install', values[ACCEPT_LICENSE_OPTION] === true))) {
    return EXIT_FAILURE
  }
  const services = await openServices(ctx)

  const controller = new AbortController()
  const interruption: { signal: InterruptSignal | null } = { signal: null }
  const release = ctx.deps.onInterrupt((signal) => {
    if (interruption.signal !== null) return
    interruption.signal = signal
    ctx.io.stderr(`\n${signal}: stopping the installation; files already verified are kept.\n`)
    controller.abort()
  })
  try {
    ctx.io.stderr(`Installing Minecraft ${version}...\n`)
    const prepared = await prepareVersion(services, version, {
      signal: controller.signal,
      onProgress: progressPrinter(ctx.io, () => ctx.deps.now()),
    })
    const { agent, game, java, install: report } = prepared
    if (json) {
      printJson(ctx.io, VersionInstallSchema, {
        schema: CLI_OUTPUT_SCHEMA_VERSION,
        version,
        agent: agentSummary(agent.entry),
        profileId: game.profileId,
        java: { component: java.component, version: java.version },
        durationMs: prepared.durationMs,
        downloadedFiles: report.downloadedFiles,
        downloadedBytes: report.downloadedBytes,
        keptFiles: report.keptFiles,
      })
    } else {
      ctx.io.stdout(
        `Minecraft ${version} is installed and verified (${formatDuration(prepared.durationMs)}).\n` +
          fields([
            [
              'Agent',
              `${agent.entry.family} ${agent.entry.agentVersion}, render revision ${agent.entry.renderRevision}, ${agent.entry.loader.kind} loader ${agent.entry.loader.version}`,
            ],
            ['Profile', game.profileId],
            ['Java', `${java.component} ${java.version} (${java.executable})`],
            [
              'Files',
              `${report.downloadedFiles} downloaded (${formatBytes(report.downloadedBytes)}), ${report.keptFiles} already present and kept`,
            ],
          ]),
      )
    }
    return EXIT_OK
  } catch (error) {
    if (interruption.signal !== null) {
      ctx.io.stderr(`mas versions install: interrupted (${describeError(error)}).\n`)
      return INTERRUPT_EXIT_CODES[interruption.signal]
    }
    throw error
  } finally {
    release()
  }
}

// ---------------------------------------------------------------------------------------------

async function status(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values, positionals } = parseCommand(args, {}, VERSIONS_USAGE, { min: 1, max: 1, names: '<version>' })
  if (values.help) {
    ctx.io.stdout(VERSIONS_USAGE)
    return EXIT_OK
  }
  const version = positionals[0] as string
  const services = await openServices(ctx)

  let snapshot: CatalogSnapshot | null = null
  try {
    snapshot = await services.catalog.load()
  } catch (error) {
    if (!(error instanceof CatalogUnavailableError)) throw error
    ctx.io.stderr(`warning: ${error.message} Type and family are unknown.\n`)
  }
  catalogNotes(ctx, services, snapshot)
  const listed = snapshot === null ? null : (findVersion(snapshot, version) ?? null)
  const entry = agentFor(services, version)
  if (snapshot !== null && listed === null && entry === null) {
    throw new UnknownVersionError(
      version,
      `Minecraft ${version} is not in Mojang's version manifest: check the spelling with "mas versions list --snapshots"`,
    )
  }

  // The agent is reported only once its jar matches agents.json (SHA-256 and size).
  let agent: VersionStatus['agent'] = null
  if (entry !== null) {
    try {
      const chosen = await services.agents.choose(version)
      agent = { ...agentSummary(chosen.entry), jar: chosen.jarPath }
    } catch (error) {
      ctx.io.stderr(`warning: the agent of ${version} is unusable: ${describeError(error)}\n`)
    }
  }
  const install = await installStatusOf(services, version, entry)
  const runtimes = await services.javaRuntimes.list()
  const runtime = runtimes.find((r) => r.component === install.javaComponent) ?? null
  const family = entry?.family ?? (snapshot === null ? null : expectedFamily(version, snapshot))
  const instanceDir = entry === null ? null : safeJoin(services.folders.instances, `${version}__${entry.family}`)
  const output: VersionStatus = {
    schema: CLI_OUTPUT_SCHEMA_VERSION,
    version,
    type: listed?.type ?? null,
    family,
    agent,
    install: {
      state: stateOf(install),
      versionFile: install.versionFile,
      clientJar: install.clientJar,
      loaderProfile: install.loaderProfile,
      libraries: install.libraries,
      assets: install.assets,
    },
    java: { component: install.javaComponent, installed: runtime !== null, version: runtime?.version ?? null },
    instance:
      instanceDir === null
        ? null
        : {
            dir: instanceDir,
            exists: await stat(instanceDir).then(
              (i) => i.isDirectory(),
              () => false,
            ),
          },
  }

  if (ctx.json || values.json) {
    printJson(ctx.io, VersionStatusSchema, output)
    return EXIT_OK
  }
  const yesNo = (value: boolean) => (value ? 'yes' : 'no')
  const counted = (value: { present: number; total: number } | null) =>
    value === null ? 'unknown (needs the loader profile)' : `${value.present}/${value.total}`
  ctx.io.stdout(
    `Minecraft ${version} (${output.type ?? 'type unknown'}), family ${family ?? 'unknown'}\n` +
      fields([
        [
          'Agent',
          agent !== null
            ? `${agent.family} ${agent.agentVersion}, render revision ${agent.renderRevision}, ${agent.loader.kind} loader ${agent.loader.version}; jar verified: ${agent.jar}`
            : entry !== null
              ? 'built but unusable (see the warning above)'
              : 'none built for this version: it cannot be installed nor rendered',
        ],
        ['Store', `${output.install.state} (files checked by presence and size)`],
        ['  version file', yesNo(install.versionFile)],
        ['  client jar', yesNo(install.clientJar)],
        ['  loader profile', yesNo(install.loaderProfile)],
        ['  libraries', counted(install.libraries)],
        ['  assets', counted(install.assets)],
        [
          'Java',
          install.javaComponent === null
            ? 'unknown until the version file is in the store'
            : `${install.javaComponent}: ${runtime === null ? 'not installed' : `${runtime.version} (${runtime.home})`}`,
        ],
        [
          'Instance',
          output.instance === null
            ? '-'
            : `${output.instance.dir} (${output.instance.exists ? 'exists' : 'not created yet'})`,
        ],
      ]),
  )
  return EXIT_OK
}

// ---------------------------------------------------------------------------------------------

export async function versionsCommand(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args
  if (sub === '--help' || sub === '-h') {
    ctx.io.stdout(VERSIONS_USAGE)
    return EXIT_OK
  }
  if (sub === 'list') return list(ctx, rest)
  if (sub === 'install') return install(ctx, rest)
  if (sub === 'status') return status(ctx, rest)
  throw new UsageError(sub === undefined ? 'missing sub-command' : `unknown sub-command "${sub}"`, VERSIONS_USAGE)
}
