// The activity band of the shell (docs/UI_DESIGN.md, section 2): which entries of the activity store
// it shows, and their words. Folded away when nothing happens: an operation that ended before the
// window opened is not shown, and the engine's own unavailability (already said by the context bar
// and by its engine entry) is not repeated as an error of every read it refused.
import { type OperationSnapshot, type UpdateState } from '@mas/contracts/ipc'
import { type i18n as I18n } from 'i18next'
import { type ActivityState } from '../layout/ActivityBand.tsx'
import { type Route } from '../navigation/navigation.ts'
import { type ActivityEntry } from '../state/activityStore.ts'
import { type RecoveryNotice } from '../state/libraryStore.ts'
import { errorMessage } from './errors.ts'
import { formatBytes, formatPercent, formatTime } from './format.ts'
import { operationTarget, operationTitle, progressText, stageLabel, type NameOf } from './operationText.ts'

/** Error codes the band leaves out: the engine's state says them already. */
const ENGINE_DOWN_CODES: ReadonlySet<string> = new Set(['engine-unavailable', 'engine-crashed'])

const time = (iso: string): number => Date.parse(iso)

function isRunning(entry: ActivityEntry): boolean {
  return entry.kind === 'operation' && entry.operation.state === 'running'
}

/**
 * The entries the band shows, running operations first then the latest: operations that run or
 * ended since `openedAt`, journals recovered, engine incidents, and errors other than the engine's
 * unavailability.
 */
export function bandEntries(entries: readonly ActivityEntry[], openedAt: number): ActivityEntry[] {
  const shown = entries.filter((entry) => {
    switch (entry.kind) {
      case 'operation':
        return (
          entry.operation.state === 'running' ||
          time(entry.operation.finishedAt ?? entry.operation.updatedAt) >= openedAt
        )
      case 'error':
        return !ENGINE_DOWN_CODES.has(entry.error.code)
      default:
        return true
    }
  })
  return [...shown.filter(isRunning), ...shown.filter((entry) => !isRunning(entry))]
}

/** Whether the band holds something the user can clear (anything but a running operation). */
export function hasClearable(entries: readonly ActivityEntry[]): boolean {
  return entries.some((entry) => !isRunning(entry))
}

/** One row of the band, in words; `target` is the screen it opens (none for an error). */
export interface ActivityView {
  readonly id: string
  readonly title: string
  readonly state: ActivityState
  readonly stateLabel: string
  readonly stage: string
  readonly progress: { readonly done: number; readonly total: number | null; readonly text: string } | null
  readonly error: string | null
  readonly target: Route | null
}

export function recoveryState(recovery: RecoveryNotice): ActivityState {
  return recovery.action === 'rolled-back' ? 'cancelled' : 'succeeded'
}

function operationView(i18n: I18n, id: string, operation: OperationSnapshot, nameOf: NameOf): ActivityView {
  const running = operation.state === 'running'
  return {
    id,
    title: operationTitle(i18n, operation, nameOf),
    state: operation.state,
    stateLabel: i18n.t(`common:status.${operation.state}`),
    stage: running
      ? stageLabel(i18n, operation)
      : i18n.t('shell:activity.endedAt', {
          time: formatTime(operation.finishedAt ?? operation.updatedAt, i18n.language),
        }),
    progress:
      running && operation.progress !== null
        ? {
            done: operation.progress.done,
            total: operation.progress.total,
            text: progressText(i18n, operation.progress),
          }
        : null,
    error: operation.error === null ? null : errorMessage(i18n, operation.error),
    target: operationTarget(operation),
  }
}

/**
 * The download of an update of the application (wave 10): a row of the band while it runs, nothing
 * otherwise. It opens the Updates section of Settings. Wave U2: once the watchdog started a stalled
 * download again, its stage says so.
 */
export function describeUpdateDownload(i18n: I18n, update: UpdateState | null): ActivityView | null {
  if (update === null || update.phase !== 'downloading') return null
  const { language } = i18n
  const progress = update.progress
  const done = progress?.transferred ?? 0
  const total = progress !== null && progress.total > 0 ? progress.total : null
  const resumes = progress?.resumes ?? 0
  return {
    id: 'app-update',
    title: i18n.t('shell:activity.update.title', { version: update.available?.version ?? '' }),
    state: 'running',
    stateLabel: i18n.t('common:status.running'),
    stage:
      resumes > 0
        ? i18n.t('shell:activity.update.stageResumed', { count: resumes })
        : i18n.t('shell:activity.update.stage'),
    progress: {
      done,
      total,
      text:
        total === null
          ? formatBytes(done, language)
          : i18n.t('shell:progress.withTotal', {
              done: formatBytes(done, language),
              total: formatBytes(total, language),
              percent: formatPercent(done / total, language),
            }),
    },
    error: null,
    target: { screen: 'settings', section: 'updates' },
  }
}

export function describeActivity(i18n: I18n, entry: ActivityEntry, nameOf: NameOf): ActivityView {
  switch (entry.kind) {
    case 'operation':
      return operationView(i18n, entry.id, entry.operation, nameOf)
    case 'recovery': {
      const { recovery } = entry
      return {
        id: entry.id,
        title: i18n.t('shell:recovery.title', { subject: nameOf(recovery.collectionId) ?? recovery.collectionId }),
        state: recoveryState(recovery),
        stateLabel: i18n.t(`shell:recovery.action.${recovery.action}`),
        stage: i18n.t(`shell:recovery.description.${recovery.action}`),
        progress: null,
        error: null,
        target: { screen: 'collection', id: recovery.collectionId },
      }
    }
    case 'engine': {
      const crashed = entry.status.state !== 'ready'
      return {
        id: entry.id,
        title: i18n.t(crashed ? 'shell:engine.crashedTitle' : 'shell:engine.restartedTitle'),
        state: crashed ? 'failed' : 'succeeded',
        stateLabel: i18n.t(crashed ? 'shell:engine.state.crashed' : 'shell:engine.state.ready'),
        stage: i18n.t('shell:activity.endedAt', { time: formatTime(entry.status.since, i18n.language) }),
        progress: null,
        error:
          crashed && entry.status.lastError !== null
            ? errorMessage(i18n, { code: entry.status.lastError.code, message: entry.status.lastError.message })
            : null,
        target: null,
      }
    }
    case 'error':
      return {
        id: entry.id,
        title: i18n.t('shell:activity.error.title'),
        state: 'failed',
        stateLabel: i18n.t('common:status.failed'),
        stage:
          entry.count > 1
            ? i18n.t('shell:activity.error.repeated', { source: entry.source, count: entry.count })
            : entry.source,
        progress: null,
        error: errorMessage(i18n, entry.error),
        target: null,
      }
  }
}
