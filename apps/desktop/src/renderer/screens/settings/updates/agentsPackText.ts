// The words of an agents pack (D-247): what a pack changes, one line each, said in the offer and
// again in the confirmation before it is installed.
import { type AgentsPackOffer } from '@mas/contracts/ipc'
import { type TFunction } from 'i18next'
import { formatBytes, formatNumber } from '../../../shell/format.ts'

/** At most this many versions are named in a line; the rest are counted. */
export const NAMED_VERSIONS = 12

/** Names at most NAMED_VERSIONS items, then "and N more". */
export function namedList(t: TFunction, items: readonly string[], language: string): string {
  const named = items.slice(0, NAMED_VERSIONS).join(', ')
  const more = items.length - NAMED_VERSIONS
  return more > 0
    ? t('updates.agents.more', { list: named, count: more, formatted: formatNumber(more, language) })
    : named
}

/** Added versions, changed agents (and whether images may change), removed versions, download, total. */
export function offerSummary(t: TFunction, offer: AgentsPackOffer, language: string): string[] {
  const lines: string[] = []
  if (offer.addedVersions.length > 0) {
    lines.push(
      t('updates.agents.offer.added', {
        count: offer.addedVersions.length,
        list: namedList(t, offer.addedVersions, language),
      }),
    )
  }
  if (offer.changed.length > 0) {
    const names = offer.changed.map((change) =>
      t('updates.agents.offer.changedAgent', {
        version: change.gameVersion,
        loader: t(`updates.agents.loader.${change.loader}`),
      }),
    )
    lines.push(t('updates.agents.offer.changed', { count: offer.changed.length, list: namedList(t, names, language) }))
    if (offer.changed.some((change) => change.renderRevisionChanged)) {
      lines.push(t('updates.agents.offer.renderRevision'))
    }
  }
  if (offer.removedVersions.length > 0) {
    lines.push(
      t('updates.agents.offer.removed', {
        count: offer.removedVersions.length,
        list: namedList(t, offer.removedVersions, language),
      }),
    )
  }
  lines.push(
    offer.download.files === 0
      ? t('updates.agents.offer.noDownload')
      : t('updates.agents.offer.download', {
          count: offer.download.files,
          size: formatBytes(offer.download.bytes, language),
        }),
  )
  lines.push(
    t('updates.agents.offer.total', { count: offer.versions, formatted: formatNumber(offer.versions, language) }),
  )
  return lines
}
