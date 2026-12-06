// The summary of an export before it runs (exports.plan, wave 09): how many elements and files, the
// estimated size, the size of the images, where it goes and what is there now, and each problem that
// keeps it from running, in words, with the elements concerned. Nothing is written by a plan. An
// export of several sizes (wave U3) shows its sizes and its `<N>px/` folders.
import { type ExportPlan } from '@mas/contracts'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { StatusBadge, type StatusKind } from '../../components/StatusBadge.tsx'
import { formatBytes } from '../../shell/format.ts'
import { formatNumber } from '../collections/format.ts'
import { planReadiness, problemText, sizesFact, type TextOf } from './exportLogic.ts'
import './exports.css'
import { sizeFolders } from './sizeLogic.ts'

const STATE_BADGE: Readonly<Record<ExportPlan['destination']['state'], StatusKind>> = {
  missing: 'new',
  empty: 'ok',
  'previous-export': 'warning',
  'not-empty': 'error',
  unwritable: 'error',
}

/** The folders of an export of several sizes, one per size (`64px/`), as export.json lists them. */
export function SizeFolders({ sizes }: { readonly sizes: readonly number[] }) {
  const { t } = useTranslation('exports')
  return (
    <div className="mas-export-summary__destination">
      <p className="mas-export-summary__label">{t('summary.folders')}</p>
      <ul className="mas-export-folders" aria-label={t('summary.folders')}>
        {sizeFolders(sizes).map((folder) => (
          <li key={folder} className="mas-page__mono">
            {folder}
          </li>
        ))}
      </ul>
    </div>
  )
}

export function ExportSummary({ plan }: { readonly plan: ExportPlan }) {
  const { t, i18n } = useTranslation('exports')
  const language = i18n.language
  const say = (item: TextOf) => t(item.key, item.values)
  const readiness = planReadiness(plan)
  const { state } = plan.destination

  return (
    <div className="mas-export-summary" aria-label={t('summary.title')} role="group">
      <dl className="mas-facts">
        <div className="mas-facts__pair">
          <dt className="mas-facts__label">{t('summary.assets')}</dt>
          <dd className="mas-facts__value mas-num">{formatNumber(language, plan.assets)}</dd>
        </div>
        <div className="mas-facts__pair">
          <dt className="mas-facts__label">{t('summary.files')}</dt>
          <dd className="mas-facts__value mas-num">{formatNumber(language, plan.files)}</dd>
        </div>
        <div className="mas-facts__pair">
          <dt className="mas-facts__label">{t('summary.size')}</dt>
          <dd className="mas-facts__value mas-num">{formatBytes(plan.estimatedBytes, language)}</dd>
        </div>
        {plan.sizes === null ? (
          <div className="mas-facts__pair">
            <dt className="mas-facts__label">{t('summary.imageSize')}</dt>
            <dd className="mas-facts__value mas-num">
              {plan.size === null ? t('summary.imageSizeUnknown') : t('summary.imageSizeValue', { size: plan.size })}
            </dd>
          </div>
        ) : (
          <div className="mas-facts__pair">
            <dt className="mas-facts__label">{t('summary.imageSizes')}</dt>
            <dd className="mas-facts__value mas-num">{say(sizesFact(plan.sizes))}</dd>
          </div>
        )}
      </dl>
      {plan.sizes === null ? null : <SizeFolders sizes={plan.sizes} />}
      <div className="mas-export-summary__destination">
        <p className="mas-export-summary__label">{t('summary.destination')}</p>
        <p className="mas-page__mono mas-export-summary__path">{breakable(plan.destination.path)}</p>
        <p className="mas-export-summary__state">
          <StatusBadge status={STATE_BADGE[state]}>{t(`summary.state.${state}`)}</StatusBadge>
          <span className="mas-page__muted">{t(`summary.stateHint.${state}`)}</span>
        </p>
      </div>
      {readiness === 'blocked' ? (
        <div className="mas-export-summary__problems" role="alert">
          <p className="mas-export-summary__label">{t('summary.blocked', { count: plan.problems.length })}</p>
          <ul className="mas-export-summary__list">
            {plan.problems.map((problem) => {
              const words = problemText(problem)
              return (
                <li key={problem.code} className="mas-export-summary__problem">
                  <span>{say(words.reason)}</span>
                  {words.keys === null ? null : (
                    <span className="mas-page__mono mas-page__muted">{breakable(say(words.keys))}</span>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      ) : (
        <p className="mas-page__muted">{readiness === 'replace' ? t('summary.readyReplace') : t('summary.ready')}</p>
      )}
    </div>
  )
}
