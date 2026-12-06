// The words of the notices of the notifications store (state/notificationsStore.ts): an operation
// that ended, a journal recovered, the engine that stopped or came back, an error. Each one says
// what happened and, when there is one, the single action that follows from it.
import { type OperationSnapshot } from '@mas/contracts/ipc'
import { type i18n as I18n } from 'i18next'
import { type Route } from '../navigation/navigation.ts'
import { type AppNotification, type NotificationTone } from '../state/notificationsStore.ts'
import { errorMessage } from './errors.ts'
import { formatBytes } from './format.ts'
import { operationTarget, operationTitle, type NameOf } from './operationText.ts'

export type NoticeAction =
  | { readonly kind: 'open'; readonly route: Route }
  /** Shown only while the engine is down: the main process may already restart it. */
  | { readonly kind: 'restart-engine' }
  /** The installation of the downloaded update was proposed again: installs now (wave 10). */
  | { readonly kind: 'install-update' }

export interface NoticeView {
  readonly id: string
  readonly tone: NotificationTone
  readonly title: string
  readonly message: string | null
  readonly action: NoticeAction | null
}

/** How long a notice stays before it goes by itself; errors and warnings stay until dismissed. */
export function autoDismissMs(tone: NotificationTone): number | null {
  return tone === 'success' || tone === 'info' ? 8000 : null
}

function resultMessage(i18n: I18n, operation: OperationSnapshot): string {
  switch (operation.kind) {
    case 'cache-clean':
      return i18n.t('shell:notice.result.cache-clean', {
        size: formatBytes(operation.result?.freedBytes ?? 0, i18n.language),
      })
    case 'verify': {
      const findings = operation.result?.findings ?? 0
      return findings === 0
        ? i18n.t('shell:notice.result.verifyClean')
        : i18n.t('shell:notice.result.verifyFindings', { count: findings })
    }
    case 'scan': {
      const compared = operation.result?.results.length ?? 0
      const failed = operation.result?.failed.length ?? 0
      return failed === 0
        ? i18n.t('shell:notice.result.scan', { count: compared })
        : i18n.t('shell:notice.result.scanFailed', { count: failed, compared })
    }
    case 'export':
      return i18n.t('shell:notice.result.export', {
        count: operation.result?.manifest.counts.assets ?? 0,
        destination: operation.result?.destination ?? '',
      })
    case 'pack-import': {
      const name = operation.result?.pack.name ?? ''
      return operation.result?.alreadyPresent === true
        ? i18n.t('shell:notice.result.pack-importPresent', { name })
        : i18n.t('shell:notice.result.pack-import', { name })
    }
    default:
      return i18n.t(`shell:notice.result.${operation.kind}`)
  }
}

function operationMessage(i18n: I18n, operation: OperationSnapshot): string {
  switch (operation.state) {
    case 'succeeded':
      return resultMessage(i18n, operation)
    case 'cancelled':
      return i18n.t('shell:notice.operation.cancelledMessage')
    case 'interrupted':
      return operation.kind === 'generate'
        ? i18n.t('shell:notice.operation.resumable')
        : operation.error === null
          ? i18n.t('shell:notice.operation.interruptedMessage')
          : errorMessage(i18n, operation.error)
    case 'failed':
    case 'running':
      return operation.error === null
        ? i18n.t('shell:notice.operation.failedMessage')
        : errorMessage(i18n, operation.error)
  }
}

export function describeNotification(i18n: I18n, notification: AppNotification, nameOf: NameOf): NoticeView {
  const base = { id: notification.id, tone: notification.tone }
  const { content } = notification
  switch (content.type) {
    case 'operation-finished': {
      const { operation } = content
      return {
        ...base,
        title: i18n.t(`shell:notice.operation.${operation.state}`, { title: operationTitle(i18n, operation, nameOf) }),
        message: operationMessage(i18n, operation),
        action: { kind: 'open', route: operationTarget(operation) },
      }
    }
    case 'recovered': {
      const { recovery } = content
      return {
        ...base,
        title: i18n.t('shell:recovery.title', { subject: nameOf(recovery.collectionId) ?? recovery.collectionId }),
        message: i18n.t(`shell:recovery.description.${recovery.action}`),
        action: { kind: 'open', route: { screen: 'collection', id: recovery.collectionId } },
      }
    }
    case 'engine-crashed':
      return {
        ...base,
        title: i18n.t('shell:engine.crashedTitle'),
        message: i18n.t('shell:notice.engineCrashed'),
        action: { kind: 'restart-engine' },
      }
    case 'engine-restarted':
      return {
        ...base,
        title: i18n.t('shell:engine.restartedTitle'),
        message: i18n.t('shell:notice.engineRestarted'),
        action: null,
      }
    case 'update-available':
      return {
        ...base,
        title: i18n.t('shell:notice.update.availableTitle', { version: content.version }),
        message: i18n.t(
          content.prerelease ? 'shell:notice.update.availableBeta' : 'shell:notice.update.availableMessage',
        ),
        action: { kind: 'open', route: { screen: 'settings', section: 'updates' } },
      }
    case 'update-install-failed':
      return {
        ...base,
        title: i18n.t('shell:notice.update.failedTitle', { version: content.version }),
        message: i18n.t('shell:notice.update.failedMessage', { version: content.installedVersion }),
        action: { kind: 'open', route: { screen: 'settings', section: 'updates' } },
      }
    case 'update-install-proposed':
      return {
        ...base,
        title: i18n.t('shell:notice.update.proposedTitle', { version: content.version }),
        message: i18n.t('shell:notice.update.proposedMessage'),
        action: { kind: 'install-update' },
      }
    case 'collection-deleted':
      return {
        ...base,
        title: i18n.t('shell:notice.deleted.title', { name: content.name }),
        message: i18n.t(`shell:notice.deleted.${content.folder === 'recycle-bin' ? 'recycled' : 'missing'}`),
        action: { kind: 'open', route: { screen: 'collections' } },
      }
    case 'error':
      return {
        ...base,
        title: i18n.t('shell:notice.errorTitle', { source: content.source }),
        message: errorMessage(i18n, content.error),
        action: null,
      }
  }
}
