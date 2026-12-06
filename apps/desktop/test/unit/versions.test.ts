// The window side of wave U4 (D-158 to D-160): what the Versions screen decides (filters, series,
// pages, what a check compares and may download, what is not offered and why, the outcome of a
// check), the versions the wizard lists, the words of a check, and the simulated engine's
// `versions.scan` the development pages play it with.
import { VersionsScanSchema, type AssetChangeSummary, type VersionSupport } from '@mas/contracts'
import {
  IPC_COMMANDS,
  type IpcCommandName,
  type IpcPayload,
  type IpcResult,
  type OperationSnapshot,
} from '@mas/contracts/ipc'
import { afterEach, describe, expect, it } from 'vitest'
import { createI18n } from '../../src/renderer/i18n/setup.ts'
import { versionChoices } from '../../src/renderer/screens/collections/wizardLogic.ts'
import {
  currentScan,
  defaultKindFilter,
  filterByKind,
  filterVersions,
  groupBySeries,
  installAction,
  installBlock,
  pageOfSeries,
  previousVersions,
  removeBlock,
  resultsByClass,
  SCAN_MAX_VERSIONS,
  scanBlock,
  scanFailure,
  scanPlan,
  seriesPlan,
  seriesTargets,
  versionPlan,
  versionsInUse,
  type VersionsContext,
} from '../../src/renderer/screens/versions/versionsLogic.ts'
import { progressText, stageLabel } from '../../src/renderer/shell/operationText.ts'
import { toneOfOperation } from '../../src/renderer/state/notificationsStore.ts'
import { type VersionRow } from '../../src/renderer/state/versionsStore.ts'
import { UNCOMPARABLE_VERSION } from '../../src/renderer/testing/simulatedAssetChanges.ts'
import { isAprilFools, previousVersionsOf } from '../../src/renderer/testing/simulatedSeries.ts'
import {
  createSimulatedEngine,
  type SimulatedEngine,
  type SimulatedScenario,
} from '../../src/renderer/testing/simulatedEngine.ts'

const SUPPORTED: VersionSupport = {
  status: 'supported',
  reason: null,
  coverage: ['inventory', 'blockstate', 'entity'],
  detail: null,
}
const NO_AGENT: VersionSupport = { status: 'not-yet', reason: 'no-agent', coverage: [], detail: null }

/** A row of the screen; `day` orders the rows (a later day is a newer version). */
function row(id: string, series: string, day: number, patch: Partial<VersionRow> = {}): VersionRow {
  return {
    id,
    type: 'release',
    releaseTime: new Date(Date.UTC(2026, 0, day)).toISOString(),
    series,
    family: 'fabric-26',
    supported: true,
    support: SUPPORTED,
    previous: null,
    changes: null,
    install: 'absent',
    javaComponent: null,
    bytes: null,
    collections: [],
    latestRelease: false,
    latestSnapshot: false,
    ...patch,
  }
}

const summary = (version: string, against: string, change: AssetChangeSummary['class']): AssetChangeSummary => ({
  version,
  against,
  comparedAt: '2026-12-01T10:00:00Z',
  class: change,
  visual: { added: 0, modified: 0, removed: 0 },
  groups: [],
  other: { added: 0, modified: 0, removed: 0 },
  adaptation: [],
})

const ROWS = [
  row('1.21.11', '1.21', 3),
  row('26.4-snapshot-1', '26.4', 20, { type: 'snapshot', supported: false, support: NO_AGENT }),
  row('26.3', '26.3', 10, { install: 'complete', bytes: 61_000_000 }),
  row('26.4-pre-1', '26.4', 25, { type: 'snapshot', changes: summary('26.4-pre-1', '26.4-snapshot-1', 'new') }),
  row('b1.7.3', '1.0', 1, { type: 'old_beta', supported: false, support: NO_AGENT }),
  // A version of the 26.3 series published after the first 26.4 snapshot.
  row('26.3.1', '26.3', 22),
]

const ids = (rows: readonly VersionRow[]): string[] => rows.map((item) => item.id)

function operation(
  kind: 'scan' | 'cache-clean' | 'install' | 'generate',
  patch: Record<string, unknown> = {},
): OperationSnapshot {
  return {
    kind,
    id: `op-${kind}-1`,
    collectionId: null,
    state: 'running',
    stage: 'preparing',
    progress: null,
    startedAt: '2026-12-04T10:00:00Z',
    updatedAt: '2026-12-04T10:00:00Z',
    finishedAt: null,
    error: null,
    result: null,
    ...patch,
  }
}

const scanEnded = (
  failed: { version: string; message: string }[],
  results: AssetChangeSummary[] = [],
  id = 'op-scan-1',
): OperationSnapshot =>
  operation('scan', {
    id,
    state: 'succeeded',
    finishedAt: '2026-12-04T10:01:00Z',
    result: { schema: 1, series: null, results, failed, downloadedFiles: 0, downloadedBytes: 0 },
  })

describe('the filters of the Versions screen', () => {
  it('starts from the saved preference "show the snapshots"', () => {
    expect(defaultKindFilter(true)).toBe('all')
    expect(defaultKindFilter(false)).toBe('stable')
  })

  it('separates releases from snapshots; "all" keeps every kind', () => {
    expect(ids(filterByKind(ROWS, 'stable'))).toEqual(['1.21.11', '26.3', '26.3.1'])
    expect(ids(filterByKind(ROWS, 'snapshots'))).toEqual(['26.4-snapshot-1', '26.4-pre-1'])
    expect(filterByKind(ROWS, 'all')).toHaveLength(ROWS.length)
    expect(ids(filterVersions(filterByKind(ROWS, 'snapshots'), 'supported'))).toEqual(['26.4-pre-1'])
    expect(ids(filterVersions(ROWS, 'installed'))).toEqual(['26.3'])
  })
})

describe('the series', () => {
  it('orders the series by their newest version, the versions newest first, and counts the comparisons', () => {
    const groups = groupBySeries(ROWS)
    expect(groups.map((group) => group.series)).toEqual(['26.4', '26.3', '1.21', '1.0'])
    expect(ids(groups[0]?.rows ?? [])).toEqual(['26.4-pre-1', '26.4-snapshot-1'])
    expect(groups[0]?.compared).toBe(1)
    expect(ids(groups[1]?.rows ?? [])).toEqual(['26.3.1', '26.3'])
    expect(groups[1]?.newest).toBe(new Date(Date.UTC(2026, 0, 22)).toISOString())
  })

  it('pages across the series and says on which side one is cut', () => {
    const groups = groupBySeries(ROWS)
    const shape = (page: number) =>
      pageOfSeries(groups, page, 3).groups.map((group) => [
        group.series,
        ids(group.rows),
        group.total,
        group.continued,
        group.continues,
      ])
    expect(shape(1)).toEqual([
      ['26.4', ['26.4-pre-1', '26.4-snapshot-1'], 2, false, false],
      ['26.3', ['26.3.1'], 2, false, true],
    ])
    expect(shape(2)).toEqual([
      ['26.3', ['26.3'], 2, true, false],
      ['1.21', ['1.21.11'], 1, false, false],
      ['1.0', ['b1.7.3'], 1, false, false],
    ])
    // A page past the end is brought back to the last one.
    expect(pageOfSeries(groups, 9, 3).page).toBe(2)
    expect(pageOfSeries([], 1, 3)).toEqual({ page: 1, groups: [] })
  })
})

describe('what a check of asset changes compares (D-159)', () => {
  // The simulated engine's copy of the engine's rule; the window itself only reads `previous` from the rows.
  const previous = previousVersionsOf(ROWS)

  it('reads what each version is compared with from the rows the engine sent', () => {
    const found = previousVersions([row('a', 's', 2, { previous: 'b' }), row('b', 's', 1)])
    expect(found.get('a')).toBe('b')
    expect(found.get('b')).toBeNull()
  })

  it('compares a version with the newest earlier one of its series, else the newest earlier release', () => {
    expect(previous.get('26.4-pre-1')).toBe('26.4-snapshot-1')
    expect(previous.get('26.4-snapshot-1')).toBe('26.3')
    expect(previous.get('26.3.1')).toBe('26.3')
    expect(previous.get('26.3')).toBe('1.21.11')
    // Nothing earlier but old betas: nothing to compare with; an old beta is never compared.
    expect(previous.get('1.21.11')).toBeNull()
    expect(previous.has('b1.7.3')).toBe(false)
  })

  it("orders versions published at the same moment as the list does (Mojang's, newest first)", () => {
    const twins = [row('a', 's', 5), row('b', 's', 5), row('r', 'p', 1)]
    const found = previousVersionsOf(twins)
    expect(found.get('b')).toBe('r')
    expect(found.get('a')).toBe('b')
  })

  it('never compares a version with an April Fools one, which is still compared itself', () => {
    const at = (id: string, type: 'release' | 'snapshot', series: string, releaseTime: string) => ({
      id,
      type,
      series,
      releaseTime,
    })
    const rows = [
      at('1.19', 'release', '1.19', '2022-06-07T10:00:00Z'),
      at('22w14a', 'snapshot', '1.19', '2022-04-06T10:00:00Z'),
      at('22w13oneblockatatime', 'snapshot', '1.19', '2022-04-01T10:00:00Z'),
      at('22w12a', 'snapshot', '1.19', '2022-03-24T10:00:00Z'),
      at('15w14a', 'snapshot', '1.9', '2015-04-01T10:00:00Z'),
      at('1.18.2', 'release', '1.18', '2022-02-28T10:00:00Z'),
    ]
    expect(isAprilFools(rows[2] as (typeof rows)[number])).toBe(true)
    // A weekly id is an April Fools one only when published on 1 April (UTC).
    expect(isAprilFools(rows[1] as (typeof rows)[number])).toBe(false)
    expect(isAprilFools(rows[4] as (typeof rows)[number])).toBe(true)
    expect(isAprilFools(rows[0] as (typeof rows)[number])).toBe(false)
    const found = previousVersionsOf(rows)
    expect(found.get('22w13oneblockatatime')).toBe('22w12a')
    expect(found.get('22w14a')).toBe('22w12a')
    expect(found.get('22w12a')).toBe('1.18.2')
  })

  it('checks every release and snapshot of a series, whatever the filters show, up to the limit', () => {
    expect(seriesTargets(ROWS, '26.4')).toEqual({ versions: ['26.4-pre-1', '26.4-snapshot-1'], left: 0 })
    // An old beta takes no part in a series check.
    expect(seriesTargets(ROWS, '1.0')).toEqual({ versions: [], left: 0 })
    const many = Array.from({ length: SCAN_MAX_VERSIONS + 3 }, (_, index) => row(`w${index}`, '26.4', index + 1))
    const targets = seriesTargets(many, '26.4')
    expect(targets.versions).toHaveLength(SCAN_MAX_VERSIONS)
    expect(targets.versions[0]).toBe(`w${SCAN_MAX_VERSIONS + 2}`)
    expect(targets.left).toBe(3)
    const asked = { versions: targets.versions, series: '26.4' }
    expect(IPC_COMMANDS['versions.scan'].request.safeParse(asked).success).toBe(true)
  })

  it('says what it reads and what may be downloaded, before anything is', () => {
    const one = versionPlan(ROWS, previous, '26.4-snapshot-1')
    expect(one.pairs).toEqual([{ version: '26.4-snapshot-1', against: '26.3' }])
    expect(one.involved).toEqual(['26.4-snapshot-1', '26.3'])
    // 26.3 is in the data folder: only the snapshot's files are missing.
    expect(one.missing).toEqual(['26.4-snapshot-1'])
    const series = seriesPlan(ROWS, previous, '26.4')
    expect(series.series).toBe('26.4')
    expect(series.pairs.map((pair) => pair.against)).toEqual(['26.4-snapshot-1', '26.3'])
    expect(series.involved).toEqual(['26.4-pre-1', '26.4-snapshot-1', '26.3'])
    const alone = scanPlan(ROWS, previous, { series: null, versions: ['1.21.11'] })
    expect(alone.pairs).toEqual([{ version: '1.21.11', against: null }])
    expect(alone.involved).toEqual(['1.21.11'])
  })
})

describe('what the screen does not offer, and why', () => {
  const context: VersionsContext = { licensed: true, active: [], inUse: new Set(), instanceLocked: false }

  it('says why a check of asset changes waits', () => {
    expect(scanBlock(context, ['26.3'])).toBeNull()
    expect(scanBlock({ ...context, licensed: false })).toBe('license')
    expect(scanBlock({ ...context, active: [operation('cache-clean')] })).toBe('cleaning')
    expect(scanBlock({ ...context, active: [operation('scan')] })).toBe('scanning')
    // The version compared, or the one it is compared with, is installed or played.
    expect(scanBlock({ ...context, inUse: new Set(['26.3']) }, ['26.4-snapshot-1', '26.3'])).toBe('inUse')
  })

  it('counts the versions a running check reads as in use, and keeps the cache meanwhile', () => {
    const active = [operation('scan', { id: 'op-scan-9' })]
    const inUse = versionsInUse({
      active,
      collections: [],
      installs: {},
      scans: {
        'op-scan-9': { involved: ['26.4-pre-1', '26.4-snapshot-1'] },
        'op-scan-old': { involved: ['1.21.11'] },
      },
      clientVersion: null,
    })
    expect([...inUse].sort()).toEqual(['26.4-pre-1', '26.4-snapshot-1'])
    const cached = row('26.4-pre-1', '26.4', 1, { bytes: 10 })
    expect(installBlock(cached, { ...context, active, inUse })).toBe('inUse')
    expect(removeBlock(cached, context)).toBeNull()
    expect(removeBlock(cached, { ...context, active, inUse })).toBe('inUse')
    expect(removeBlock(row('x', 's', 1, { bytes: 10 }), { ...context, active })).toBe('busy')
  })

  it('offers no install for a version that cannot be rendered: its status says why', () => {
    expect(installAction(row('a', 's', 1, { supported: false, support: NO_AGENT }))).toBeNull()
    expect(installAction(row('a', 's', 1, { install: 'partial' }))).toBe('complete')
    expect(installAction(row('a', 's', 1, { install: 'complete' }))).toBeNull()
    expect(installBlock(row('a', 's', 1), { ...context, licensed: false })).toBe('license')
  })
})

describe('a check of asset changes in the window', () => {
  const failed = [{ version: '26.3', message: 'the download failed' }]

  it('shows the running check, else the last one that ended, unless put away', () => {
    const running = operation('scan', { id: 'op-scan-2' })
    expect(currentScan([running], [scanEnded([])])?.id).toBe('op-scan-2')
    expect(currentScan([running], [scanEnded([])], 'op-scan-2')?.id).toBe('op-scan-2')
    expect(currentScan([operation('install')], [operation('install'), scanEnded([])])?.id).toBe('op-scan-1')
    expect(currentScan([], [scanEnded([])], 'op-scan-1')).toBeNull()
    expect(currentScan([], [])).toBeNull()
  })

  it('never loses what it could not compare', () => {
    const scan = currentScan([], [scanEnded(failed)])
    expect(scanFailure(scan, '26.3')).toBe('the download failed')
    expect(scanFailure(scan, '26.4')).toBeNull()
    expect(toneOfOperation(scanEnded(failed))).toBe('warning')
    expect(toneOfOperation(scanEnded([]))).toBe('success')
  })

  it('lists the results by verdict, strongest first, in the order of the list', () => {
    const results = [
      summary('a', 'z', 'new'),
      summary('b', 'z', 'adaptation'),
      summary('c', 'z', 'new'),
      summary('d', 'z', 'unchanged'),
    ]
    const order = new Map([
      ['c', 0],
      ['b', 1],
      ['a', 2],
      ['d', 3],
    ])
    expect(
      resultsByClass({ results }, order).map((item) => [item.change, item.versions.map((s) => s.version)]),
    ).toEqual([
      ['adaptation', ['b']],
      ['new', ['c', 'a']],
      ['unchanged', ['d']],
    ])
  })

  it('has its own words for the stage and counts in versions', () => {
    const i18n = createI18n({
      onMissingKey: (namespace, key) => {
        throw new Error(`missing ${namespace}:${key}`)
      },
    })
    // The engine reports 'preparing' while it gets a version's files, 'comparing' while it compares:
    // neither is about a game being prepared or a collection being compared.
    expect(stageLabel(i18n, operation('scan'))).toBe('Getting the game files')
    expect(stageLabel(i18n, operation('scan', { stage: 'comparing' }))).toBe(
      'Comparing each version with the one before it',
    )
    expect(stageLabel(i18n, operation('install'))).not.toBe(stageLabel(i18n, operation('scan')))
    expect(stageLabel(i18n, operation('generate', { stage: 'comparing' }))).toBe('Comparing with the collection')
    expect(progressText(i18n, { done: 1, total: 4, unit: 'versions' })).toContain('1 / 4 versions')
    expect(i18n.t('collections:kind.snapshot')).toBe('Fixed version')
  })
})

// ---- the simulated engine

let engine: SimulatedEngine | null = null

afterEach(() => {
  engine?.dispose()
  engine = null
})

function start(scenario: SimulatedScenario = 'populated', stepMs = 1): SimulatedEngine {
  engine?.dispose()
  engine = createSimulatedEngine({ scenario, stepMs })
  return engine
}

async function call<C extends IpcCommandName>(sim: SimulatedEngine, command: C, payload: IpcPayload<C>) {
  const envelope = await sim.invoke(command, payload)
  if (!envelope.ok) throw new Error(`${command}: ${envelope.error.code} ${envelope.error.message}`)
  return IPC_COMMANDS[command].result.parse(envelope.result) as IpcResult<C>
}

async function refused<C extends IpcCommandName>(sim: SimulatedEngine, command: C, payload: IpcPayload<C>) {
  const envelope = await sim.invoke(command, payload)
  if (envelope.ok) throw new Error(`${command} was not refused`)
  return envelope.error
}

/** Resolves with the first snapshot of the operation that `test` accepts. */
function seen(
  sim: SimulatedEngine,
  operationId: string,
  test: (snapshot: OperationSnapshot) => boolean,
): Promise<OperationSnapshot> {
  return new Promise((resolve) => {
    const off = sim.on('operation.updated', (payload) => {
      const snapshot = payload as OperationSnapshot
      if (snapshot.id === operationId && test(snapshot)) {
        off()
        resolve(snapshot)
      }
    })
  })
}

const ended = (sim: SimulatedEngine, operationId: string) => seen(sim, operationId, (item) => item.state !== 'running')

const changesOf = (list: IpcResult<'versions.list'>, id: string) =>
  list.versions.find((version) => version.id === id)?.changes ?? null

describe('the simulated engine, wave U4', () => {
  it('lists the four statuses, the four verdicts and the series', async () => {
    const sim = start()
    const list = await call(sim, 'versions.list', {})
    expect(new Set(list.versions.map((version) => version.support.status))).toEqual(
      new Set(['supported', 'partial', 'not-yet', 'error']),
    )
    expect(new Set(list.versions.flatMap((version) => version.changes?.class ?? []))).toEqual(
      new Set(['unchanged', 'new', 'modified', 'adaptation']),
    )
    expect(list.versions.find((version) => version.id === '26.4-pre-1')?.series).toBe('26.4')
    expect(list.versions.find((version) => version.id === '1.21.11')?.series).toBe('1.21')
    // A weekly id takes the series of the next release; an April Fools one is never compared with.
    expect(list.versions.find((version) => version.id === '22w13oneblockatatime')?.series).toBe('1.19')
    expect(previousVersions(list.versions).get('1.19')).toBe('1.16.5')
    expect(sim.defects).toEqual([])
  })

  it('compares as the engine does, keeps each result, downloads what is missing and names what fails', async () => {
    const sim = start()
    const before = await call(sim, 'versions.list', {})
    expect(changesOf(before, '26.4-pre-3')).toBeNull()
    const { operationId } = await call(sim, 'versions.scan', {
      versions: ['26.4-pre-3', '26.3-pre-1', UNCOMPARABLE_VERSION],
      series: null,
    })
    const done = ended(sim, operationId)
    // One check at a time; a version it reads is neither installed nor cleaned meanwhile.
    expect((await refused(sim, 'versions.scan', { versions: ['26.3'], series: null })).code).toBe('busy')
    expect((await refused(sim, 'versions.install', { version: '26.2' })).code).toBe('busy')
    expect((await refused(sim, 'cache.clean', { selection: { parts: ['store'] }, confirm: true })).code).toBe('busy')
    const snapshot = await done
    expect(snapshot.state).toBe('succeeded')
    const result = VersionsScanSchema.parse(snapshot.result)
    expect(result.results.map((item) => [item.version, item.against])).toEqual([
      // Oldest first; the first of a series is compared with the newest earlier release.
      ['26.3-pre-1', '26.2'],
      ['26.4-pre-3', '26.4-pre-2'],
    ])
    expect(result.failed.map((item) => item.version)).toEqual([UNCOMPARABLE_VERSION])
    expect(result.downloadedFiles).toBeGreaterThan(0)
    expect(result.downloadedBytes).toBeGreaterThan(result.downloadedFiles)
    const after = await call(sim, 'versions.list', {})
    expect(changesOf(after, '26.4-pre-3')?.against).toBe('26.4-pre-2')
    expect(changesOf(after, UNCOMPARABLE_VERSION)).toBeNull()
    // Its game files are in the store now.
    expect(after.versions.find((version) => version.id === '26.4-pre-3')?.install).toBe('partial')
    const cache = await call(sim, 'cache.status', {})
    expect(cache.versions.some((item) => item.id === '26.4-pre-3')).toBe(true)
    // Asked again, nothing is downloaded and the verdict is the same.
    const again = await call(sim, 'versions.scan', { versions: ['26.4-pre-3'], series: null })
    const second = VersionsScanSchema.parse((await ended(sim, again.operationId)).result)
    expect(second.downloadedFiles).toBe(0)
    expect(second.results[0]?.class).toBe(result.results[1]?.class)
    expect(sim.defects).toEqual([])
  })

  it('keeps what a cancelled check compared', async () => {
    const sim = start('populated', 40)
    const { operationId } = await call(sim, 'versions.scan', {
      versions: ['26.4-snapshot-2', '26.4-snapshot-1', '26.4-pre-3'],
      series: '26.4',
    })
    await seen(sim, operationId, (item) => (item.progress?.done ?? 0) >= 2)
    await call(sim, 'operations.cancel', { operationId })
    expect((await ended(sim, operationId)).state).toBe('cancelled')
    const list = await call(sim, 'versions.list', {})
    expect(changesOf(list, '26.4-snapshot-1')?.against).toBe('26.3')
    expect(changesOf(list, '26.4-snapshot-2')?.against).toBe('26.4-snapshot-1')
    expect(changesOf(list, '26.4-pre-3')).toBeNull()
  })

  it('refuses an unknown version, and any check without the attestation', async () => {
    expect((await refused(start(), 'versions.scan', { versions: ['9.9'], series: null })).code).toBe('unknown-version')
    const first = start('first-run')
    expect((await refused(first, 'versions.scan', { versions: ['26.3'], series: null })).code).toBe('license-required')
  })

  it('lets the wizard say why a version cannot be chosen', async () => {
    const list = await call(start(), 'versions.list', {})
    const { choices } = versionChoices(list, { showSnapshots: true, showAll: false })
    const statusOf = (id: string) => choices.find((choice) => choice.id === id)?.support.status
    // An agent that cannot be used is a failure to see: always listed.
    expect(statusOf('26.4-snapshot-5')).toBe('error')
    expect(statusOf('26.4-snapshot-8')).toBe('partial')
    expect(
      choices.every((choice) => choice.supported === ['supported', 'partial'].includes(choice.support.status)),
    ).toBe(true)
    const releases = versionChoices(list, { showSnapshots: false, showAll: false }).choices
    expect(releases.every((choice) => choice.type === 'release')).toBe(true)
  })
})
