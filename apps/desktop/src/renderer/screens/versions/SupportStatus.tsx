// The support of a version (wave U4, D-158): its status badge and, in words, why it is not fully
// supported. Used by the Versions screen and by the version step of the new-collection wizard.
import { type RenderType, type VersionSupport, type VersionSupportStatus } from '@mas/contracts'
import { useTranslation } from 'react-i18next'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { EngineText } from './EngineText.tsx'
import { supportBadge } from './versionsLogic.ts'
import './versions.css'

export function SupportBadge({ status }: { readonly status: VersionSupportStatus }) {
  const { t } = useTranslation('versions')
  return <StatusBadge status={supportBadge(status)}>{t(`support.status.${status}`)}</StatusBadge>
}

/** "inventory icons and block views": the render types a coverage names, as a list of the language. */
export function useRenderList(): (coverage: readonly RenderType[]) => string {
  const { t, i18n } = useTranslation('versions')
  return (coverage) =>
    new Intl.ListFormat(i18n.language, { style: 'long', type: 'conjunction' }).format(
      coverage.map((render) => t(`support.renders.${render}`)),
    )
}

/** Why a version is not fully supported; nothing when it is. */
export function SupportNote({ support, family }: { readonly support: VersionSupport; readonly family: string | null }) {
  const { t } = useTranslation('versions')
  const list = useRenderList()
  switch (support.status) {
    case 'supported':
      return null
    case 'partial':
      return <p className="mas-page__text">{t('support.partial', { kinds: list(support.coverage) })}</p>
    case 'not-yet':
      // D-247: an agent built later can arrive without a new version of the application.
      return (
        <p className="mas-page__muted">
          {t(`support.reason.${support.reason ?? 'no-agent'}`, { family: family ?? '' })}
          {(support.reason ?? 'no-agent') === 'no-agent' ? ` ${t('support.newAgents')}` : null}
        </p>
      )
    case 'error':
      return (
        <div className="mas-versions-error">
          <p className="mas-page__text">{t('support.reason.agent-unusable')}</p>
          {support.detail === null ? null : (
            <p className="mas-versions-error__detail">
              <EngineText text={support.detail} />
            </p>
          )}
        </div>
      )
  }
}
