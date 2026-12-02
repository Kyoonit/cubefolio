// How an engine operation is named in the window: its kind, what it works on, its stage and its
// progress. Shared by the activity band, the notifications and the close dialog.
import { type OperationProgress, type OperationSnapshot } from '@mas/contracts/ipc'
import { type i18n as I18n } from 'i18next'
import { type Route } from '../navigation/navigation.ts'
import { formatBytes, formatNumber, formatPercent } from './format.ts'

/** The display name of a collection, when the list of collections knows it. */
export type NameOf = (collectionId: string) => string | null

/** What the operation works on: a collection by its name, the library, or the data folder. */
export function operationSubject(i18n: I18n, operation: OperationSnapshot, nameOf: NameOf): string {
  if (operation.collectionId !== null) return nameOf(operation.collectionId) ?? operation.collectionId
  return i18n.t(
    operation.kind === 'cache-clean' ? 'shell:operation.subject.dataFolder' : 'shell:operation.subject.library',
  )
}

/** "Generation — Vanilla (current)". */
export function operationTitle(i18n: I18n, operation: OperationSnapshot, nameOf: NameOf): string {
  return i18n.t('shell:operation.title', {
    kind: i18n.t(`shell:operation.kind.${operation.kind}`),
    subject: operationSubject(i18n, operation, nameOf),
  })
}

export function stageLabel(i18n: I18n, operation: OperationSnapshot): string {
  return i18n.t(`shell:operation.stage.${operation.stage}`)
}

/** "2 291 / 3 702 elements · 62 %", "120 MB / 400 MB", "14 files" while the total is unknown. */
export function progressText(i18n: I18n, progress: OperationProgress): string {
  const { language } = i18n
  // A count with its unit ("3 702 elements"); bytes carry their own unit ("400 MB").
  const counted = (value: number): string =>
    progress.unit === 'bytes'
      ? formatBytes(value, language)
      : i18n.t(`shell:progress.unit.${progress.unit}`, { count: value })
  if (progress.total === null) return counted(progress.done)
  const done = progress.unit === 'bytes' ? formatBytes(progress.done, language) : formatNumber(progress.done, language)
  const total = counted(progress.total)
  const percent = formatPercent(progress.total === 0 ? 1 : progress.done / progress.total, language)
  return i18n.t('shell:progress.withTotal', { done, total, percent })
}

/** The screen an operation belongs to: its collection, Settings for the cache, else the dashboard. */
export function operationTarget(operation: OperationSnapshot): Route {
  if (operation.collectionId !== null) return { screen: 'collection', id: operation.collectionId }
  if (operation.kind === 'cache-clean') return { screen: 'settings' }
  return { screen: 'dashboard' }
}
