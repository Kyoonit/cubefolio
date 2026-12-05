// `mas versions list|install|status|diff|scan`: the official versions, their installation in the
// shared store, their capture agent, their support status (D-158), their Java runtime and what
// changed in their assets (D-159). Everything is done by @mas/core.
import { readFile, stat } from 'node:fs/promises'
import {
  ASSET_CHANGES_FILE_NAME,
  CLI_OUTPUT_SCHEMA_VERSION,
  VersionInstallSchema,
  VersionsDiffSchema,
  VersionsListSchema,
  VersionsScanSchema,
  VersionStatusSchema,
  type AgentEntry,
  type AssetCounts,
  type ImageFacts,
  type VersionsDiff,
  type VersionStatus,
  type VersionSupport,
} from '@mas/contracts'
import {
  canRender,
  CatalogUnavailableError,
  currentAssetChange,
  diffVersions,
  expectedFamily,
  fetchVersionAssets,
  findVersion,
  installStateOf,
  javaRequirementOf,
  prepareVersion,
  readAssetChanges,
  safeJoin,
  scanVersions,
  selectVersions,
  storePaths,
  supportOf,
  UnknownVersionError,
  versionSeries,
  type AssetComparisonEnv,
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

export const VERSIONS_USAGE = `Usage: mas versions <list|install|status|diff|scan> [options]

  mas versions list [--snapshots] [--json]
      Official Minecraft versions, newest first (releases only unless --snapshots): type, series,
      release date, agent family, support status and its reason, last comparison of its assets,
      Java runtime, installation state. Downloads nothing but Mojang's version manifest.
  mas versions install <version> [--${ACCEPT_LICENSE_OPTION}] [--json]
      Installs the version, its loader, its capture agent and its Java runtime, every file verified.
  mas versions status <version> [--json]
      What the store holds for the version, its Java runtime, agent and instance. Downloads nothing.
  mas versions diff <a> <b> [--files] [--${ACCEPT_LICENSE_OPTION}] [--json]
      What changed in the assets from version a (the older) to version b: class, counts by group,
      signals that the capture agent may need work and, with --files, every file that can change an
      image (--json always lists them), with the dimensions and transparency (opaque, cutout,
      translucent) of each side of a PNG file. Downloads what the data folder lacks of the two
      version files, client jars and asset indexes, each file checked. Keeps no result.
  mas versions scan (--series <series> | <version>...) [--${ACCEPT_LICENSE_OPTION}] [--json]
      Compares each release and snapshot of a series (26.4), or each version named, with the one
      before it, oldest first, and keeps each result for "versions list" as soon as it is made.
      Exit code 1 when a version could not be compared; the others are still compared and kept.
`

/**
 * The agent built for exactly this version, from agents/dist/agents.json (not verified yet). Wave U6C
 * (D-228): the version's own agent, never its NeoForge agent (chosen only for NeoForge mods).
 */
function agentFor(services: MinecraftServices, version: string): AgentEntry | null {
  return (
    services.agents.agents.find((entry) => entry.gameVersions.includes(version) && entry.loader.kind !== 'neoforge') ??
    null
  )
}

/**
 * Where NeoForge mods can be rendered (D-228): each version with a NeoForge agent in agents.json and its
 * NeoForge release, one line; '' without a NeoForge agent, so that the list prints as before. `unusable`:
 * the versions whose NeoForge agent jar is missing or modified (problemOf with `neoforge`), said so.
 */
export function neoforgeOffersText(
  agents: readonly {
    readonly gameVersions: readonly string[]
    readonly loader: { readonly kind: string; readonly version: string }
  }[],
  unusable: ReadonlySet<string> = new Set(),
): string {
  const offers = agents
    .filter((entry) => entry.loader.kind === 'neoforge')
    .flatMap((entry) => entry.gameVersions.map((version) => ({ version, neoforge: entry.loader.version })))
    .sort((a, b) => a.version.localeCompare(b.version, 'en', { numeric: true }))
  if (offers.length === 0) return ''
  return `NeoForge mods can be rendered on: ${offers.map((offer) => `${offer.version} (NeoForge ${offer.neoforge}${unusable.has(offer.version) ? ', agent unusable' : ''})`).join(', ')}.\n`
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
  const warned = new Set<string>()
  const warn = (message: string) => {
    if (warned.has(message)) return
    warned.add(message)
    ctx.io.stderr(`warning: ${message}\n`)
  }
  const kept = await readAssetChanges(assetChangesFile(services), warn)
  const series = versionSeries(snapshot.versions)

  const versions = []
  for (const version of selectVersions(snapshot, { snapshots: values.snapshots })) {
    const agent = agentFor(services, version.id)
    const status = await installStatusOf(services, version.id, agent)
    const family = agent?.family ?? expectedFamily(version.id, snapshot)
    // Hashes the agent jar only when it changed since the last look (AgentCatalog.problemOf).
    const problem = agent === null ? null : await services.agents.problemOf(version.id)
    const support = supportOf({ entry: agent, problem, family })
    // One agent covers several versions: its problem is said once (status error, agent-unusable).
    if (support.detail !== null) warn(support.detail)
    const previous = series.previousOf(version.id)
    versions.push({
      id: version.id,
      type: version.type,
      releaseTime: version.releaseTime,
      family,
      supported: canRender(support),
      series: series.seriesOf(version.id) ?? version.id,
      support,
      previous: previous?.id ?? null,
      changes: currentAssetChange(kept, version, previous),
      javaComponent: status.javaComponent,
      install: installStateOf(status),
    })
  }
  // Wave U6C (D-228): each NeoForge agent jar is checked too (missing, modified). The rows have no
  // NeoForge field (VersionsList): its problem is a warning, and the offers line marks the version.
  const unusable = new Set<string>()
  for (const entry of services.agents.agents.filter((agent) => agent.loader.kind === 'neoforge')) {
    for (const version of entry.gameVersions) {
      const neoforgeProblem = await services.agents.problemOf(version, 'neoforge')
      if (neoforgeProblem === null) continue
      unusable.add(version)
      warn(
        `the NeoForge agent of Minecraft ${version} cannot be used, so NeoForge mods cannot be rendered on it: ${neoforgeProblem}`,
      )
    }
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
      ['VERSION', 'TYPE', 'SERIES', 'RELEASED', 'FAMILY', 'STATUS', 'CHANGES', 'JAVA', 'INSTALL'],
      versions.map((v) => [
        v.id,
        v.type,
        v.series,
        v.releaseTime.slice(0, 10),
        v.family ?? '-',
        statusText(v.support),
        v.changes === null ? '-' : `${v.changes.class} vs ${v.changes.against}`,
        v.javaComponent ?? '-',
        v.install,
      ]),
    ),
  )
  const supported = services.agents.supportedVersions()
  ctx.io.stdout(
    `\n${supported.length === 0 ? 'No capture agent is built yet.' : `Capture agents are built for: ${supported.join(', ')}.`} ` +
      'Only a supported or partial version can be installed and rendered. CHANGES is the last comparison ' +
      'of its assets with the version before it (mas versions scan).\n' +
      neoforgeOffersText(services.agents.agents, unusable),
  )
  return EXIT_OK
}

/** "supported", "partial: inventory, blockstate", "not-yet (no-agent)", "error (agent-unusable)". */
function statusText(support: VersionSupport): string {
  if (support.status === 'partial') return `partial: ${support.coverage.join(', ')}`
  return support.reason === null ? support.status : `${support.status} (${support.reason})`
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
      state: installStateOf(install),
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

const assetChangesFile = (services: MinecraftServices) => safeJoin(services.folders.catalog, ASSET_CHANGES_FILE_NAME)

/**
 * The files of a version a comparison reads: only what the data folder lacks is downloaded, from
 * Mojang's official hosts, each file checked against its SHA-1. What was downloaded is said on stderr.
 */
function assetFetcher(ctx: CommandContext, services: MinecraftServices): AssetComparisonEnv['fetch'] {
  return async (version, signal) => {
    const files = await fetchVersionAssets(
      {
        storeDir: services.folders.store,
        catalogDir: services.folders.catalog,
        downloader: services.downloader,
        resolveVersion: (id) => services.resolveVersion(id),
      },
      version,
      signal === undefined ? {} : { signal },
    )
    if (files.downloadedFiles > 0) {
      ctx.io.stderr(`      ${files.downloadedFiles} files downloaded (${formatBytes(files.downloadedBytes)})\n`)
    }
    return files
  }
}

/** Refuses an id Mojang's manifest does not list before anything is downloaded. */
function assertListed(snapshot: CatalogSnapshot, ids: readonly string[]): void {
  const unknown = ids.find((id) => findVersion(snapshot, id) === undefined)
  if (unknown !== undefined) {
    throw new UnknownVersionError(
      unknown,
      `Minecraft ${unknown} is not in Mojang's version manifest: check the spelling with "mas versions list --snapshots"`,
    )
  }
}

/** Runs `work` so that Ctrl+C stops it: files already verified and results already kept stay. */
async function interruptible(
  ctx: CommandContext,
  command: string,
  work: (signal: AbortSignal) => Promise<number>,
): Promise<number> {
  const controller = new AbortController()
  const interruption: { signal: InterruptSignal | null } = { signal: null }
  const release = ctx.deps.onInterrupt((signal) => {
    if (interruption.signal !== null) return
    interruption.signal = signal
    ctx.io.stderr(`\n${signal}: stopping; files already verified and results already kept stay.\n`)
    controller.abort()
  })
  try {
    return await work(controller.signal)
  } catch (error) {
    if (interruption.signal === null) throw error
    ctx.io.stderr(`mas ${command}: interrupted (${describeError(error)}).\n`)
    return INTERRUPT_EXIT_CODES[interruption.signal]
  } finally {
    release()
  }
}

const LICENSE_OPTION = { [ACCEPT_LICENSE_OPTION]: { type: 'boolean', default: false } } as const

const countsText = (counts: AssetCounts) =>
  `${counts.added} added, ${counts.modified} modified, ${counts.removed} removed`

const CHANGE_MARKS = { added: '+', modified: '~', removed: '-' } as const

type DiffFile = VersionsDiff['files'][number]
type DiffImage = NonNullable<DiffFile['image']>

/**
 * One comparator column of a PNG file (wave U7, D-236): `16×16 (same)`, `16×16 → 32×32`, `- → cutout`
 * (`-` for a side absent or not decoded); empty for any other file.
 */
function imageColumn(
  image: DiffImage | undefined,
  verdict: 'dimensions' | 'transparency',
  text: (facts: ImageFacts) => string,
): string {
  if (image === undefined) return ''
  const before = image.before === null ? '-' : text(image.before)
  const after = image.after === null ? '-' : text(image.after)
  return image[verdict] === 'same' ? `${before} (same)` : `${before} → ${after}`
}

/** The table of `mas versions diff --files`, then the PNG sides that could not be decoded. */
function diffFilesText(files: readonly DiffFile[]): string {
  if (files.length === 0) return 'No file that can change an image differs.\n'
  const rows = files.map((file) => [
    CHANGE_MARKS[file.change],
    file.path,
    imageColumn(file.image, 'dimensions', (facts) => `${facts.width}×${facts.height}`),
    imageColumn(file.image, 'transparency', (facts) => facts.alpha),
  ])
  const problems = files.flatMap((file) =>
    file.image?.problem === undefined || file.image.problem === null ? [] : [`  ${file.path}: ${file.image.problem}\n`],
  )
  return (
    table(['', 'FILE', 'DIMENSIONS', 'TRANSPARENCY'], rows) +
    (problems.length === 0 ? '' : `\nImages that could not be decoded:\n${problems.join('')}`)
  )
}

async function diff(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values, positionals } = parseCommand(
    args,
    { ...LICENSE_OPTION, files: { type: 'boolean', default: false } },
    VERSIONS_USAGE,
    { min: 2, max: 2, names: '<a> <b>' },
  )
  if (values.help) {
    ctx.io.stdout(VERSIONS_USAGE)
    return EXIT_OK
  }
  const [against, version] = positionals as [string, string]
  if (against === version) {
    throw new UsageError(`Minecraft ${version} cannot be compared with itself: name two versions`, VERSIONS_USAGE)
  }
  if (!(await ensureLicenseOwnership(ctx, 'versions diff', values[ACCEPT_LICENSE_OPTION]))) return EXIT_FAILURE
  const services = await openServices(ctx)
  const snapshot = await services.catalog.load()
  catalogNotes(ctx, services, snapshot)
  assertListed(snapshot, [against, version])

  return interruptible(ctx, 'versions diff', async (signal) => {
    ctx.io.stderr(`Comparing the assets of Minecraft ${version} with those of ${against}...\n`)
    const result = await diffVersions(
      {
        fetch: assetFetcher(ctx, services),
        now: () => ctx.deps.now(),
        signal,
        // The asset index's own PNGs are read from the store when an installation put them there.
        assetObjectPath: storePaths(services.folders.store).assetObject,
      },
      against,
      version,
    )
    if (ctx.json || values.json) {
      printJson(ctx.io, VersionsDiffSchema, result)
      return EXIT_OK
    }
    const { summary } = result
    ctx.io.stdout(
      `Minecraft ${version} compared with ${against}: ${summary.class}\n` +
        fields([
          ['Visual files', countsText(summary.visual)],
          ...summary.groups.map((group): [string, string] => [`  ${group.group}`, countsText(group)]),
          ['Other files', `${countsText(summary.other)} (change no image)`],
          ...summary.adaptation.map((item): [string, string] => [
            'Agent may need work',
            `${item.reason}: ${item.values.join(', ')}`,
          ]),
        ]),
    )
    if (values.files) ctx.io.stdout(`\n${diffFilesText(result.files)}`)
    return EXIT_OK
  })
}

async function scan(ctx: CommandContext, args: readonly string[]): Promise<number> {
  const { values, positionals } = parseCommand(
    args,
    { ...LICENSE_OPTION, series: { type: 'string' } },
    VERSIONS_USAGE,
    { min: 0, max: Number.POSITIVE_INFINITY, names: '<version>' },
  )
  if (values.help) {
    ctx.io.stdout(VERSIONS_USAGE)
    return EXIT_OK
  }
  const series = values.series ?? null
  if (series !== null && positionals.length > 0) {
    throw new UsageError('give --series <series> or versions, not both', VERSIONS_USAGE)
  }
  if (series === null && positionals.length === 0) {
    throw new UsageError('missing --series <series> or <version>', VERSIONS_USAGE)
  }
  if (series?.trim() === '') throw new UsageError('--series needs a series, such as 26.4', VERSIONS_USAGE)
  if (!(await ensureLicenseOwnership(ctx, 'versions scan', values[ACCEPT_LICENSE_OPTION]))) return EXIT_FAILURE
  const services = await openServices(ctx)
  const snapshot = await services.catalog.load()
  catalogNotes(ctx, services, snapshot)
  const index = versionSeries(snapshot.versions)
  let wanted: string[]
  if (series === null) {
    assertListed(snapshot, positionals)
    wanted = positionals
  } else {
    wanted = index.versionsOf(series).map((version) => version.id)
    if (wanted.length === 0) {
      ctx.io.stderr(
        `mas versions scan: Mojang's version manifest has no release or snapshot of the series "${series}": ` +
          'see the SERIES column of "mas versions list --snapshots"\n',
      )
      return EXIT_FAILURE
    }
  }
  const pairs = index.scanPairs(wanted)

  return interruptible(ctx, 'versions scan', async (signal) => {
    ctx.io.stderr(
      `Comparing ${series === null ? `${pairs.length} versions` : `the ${pairs.length} versions of the series ${series}`}, ` +
        'each with the one before it...\n',
    )
    const result = await scanVersions(
      {
        fetch: assetFetcher(ctx, services),
        cacheFile: assetChangesFile(services),
        now: () => ctx.deps.now(),
        signal,
        onProgress: ({ done, total, current }) => {
          if (current?.step === 'fetching') ctx.io.stderr(`  [${done + 1}/${total}] ${current.version}\n`)
        },
        onWarning: (message) => ctx.io.stderr(`warning: ${message}\n`),
      },
      pairs,
      series,
    )
    const code = result.failed.length === 0 ? EXIT_OK : EXIT_FAILURE
    if (ctx.json || values.json) {
      printJson(ctx.io, VersionsScanSchema, result)
      return code
    }
    const short = (counts: AssetCounts) => `${counts.added}/${counts.modified}/${counts.removed}`
    ctx.io.stdout(
      `${series === null ? 'Versions named' : `Series ${series}`}: ${result.results.length} of ${pairs.length} compared and kept\n\n`,
    )
    if (result.results.length > 0) {
      ctx.io.stdout(
        table(
          ['VERSION', 'AGAINST', 'CHANGES', 'VISUAL +/~/-', 'OTHER +/~/-', 'AGENT MAY NEED WORK'],
          result.results.map((summary) => [
            summary.version,
            summary.against,
            summary.class,
            short(summary.visual),
            short(summary.other),
            summary.adaptation.map((item) => item.reason).join(', ') || '-',
          ]),
        ),
      )
    }
    for (const failure of result.failed) ctx.io.stdout(`\nNot compared: ${failure.version}: ${failure.message}\n`)
    ctx.io.stdout(
      `\n${result.downloadedFiles} files downloaded (${formatBytes(result.downloadedBytes)}). ` +
        'The files of one comparison: mas versions diff <against> <version> --files\n',
    )
    return code
  })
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
  if (sub === 'diff') return diff(ctx, rest)
  if (sub === 'scan') return scan(ctx, rest)
  throw new UsageError(sub === undefined ? 'missing sub-command' : `unknown sub-command "${sub}"`, VERSIONS_USAGE)
}
