// The checks of a list of mods before any launch (wave U6B, D-222): errors, warnings and notes, each
// with the mod and the jar concerned, what it asks and what the environment has, the effect on the
// images and the solution. A solution never offers a download (D-37): the user imports each jar. While
// an error is left, the next generation or update is refused, and the screen says so.
import {
  type EnvironmentView,
  type KeptModLoader,
  type ModCheck,
  type ModChecks as ModChecksValue,
} from '@mas/contracts'
import { type IpcError } from '@mas/contracts/ipc'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { PropertyList } from '../../components/PropertyList.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { errorProps } from '../collections/errorProps.ts'
import { formatList } from '../collections/format.ts'
import { type EnvLine, envText } from './environmentLogic.ts'
import { checkText, groupChecks, isolated, LEVEL_BADGE, refusingErrors } from './modsLogic.ts'
import './environment.css'

/**
 * D-225: the warning before the first launch of a mod (its title names the mods, then three sentences),
 * as spans so that it can sit in the confirmation's description, which is a paragraph.
 */
export function FirstLaunchWarning({ lines }: { readonly lines: readonly EnvLine[] }) {
  const { t } = useTranslation('environment')
  return (
    <span className="mas-env-warning" data-mod-warning="">
      {lines.map((line, index) => (
        <span key={line.key} className={index === 0 ? 'mas-env-warning__title' : 'mas-env-warning__line'}>
          {envText(t, line)}
        </span>
      ))}
    </span>
  )
}

export interface ModChecksProps {
  /** The version the sentences name. */
  readonly view: Pick<EnvironmentView, 'minecraftVersion'>
  /** Wave U6C: the loader of the list checked, which some sentences name (modsLogic.checkVariant). */
  readonly loader: KeptModLoader
  /** The checks shown; null while the first ones are read. */
  readonly checks: ModChecksValue | null
  /** The checks of a list changed and not saved yet. */
  readonly draft: boolean
  readonly checking: boolean
  readonly error: IpcError | null
}

export function ModChecks({ view, loader, checks, draft, checking, error }: ModChecksProps) {
  const { t, i18n } = useTranslation('environment')
  const groups = checks === null ? null : groupChecks(checks.checks)
  const counts =
    groups === null
      ? []
      : [
          ...(groups.error.length === 0 ? [] : [t('mods.checks.errors', { count: groups.error.length })]),
          ...(groups.warning.length === 0 ? [] : [t('mods.checks.warnings', { count: groups.warning.length })]),
          ...(groups.info.length === 0 ? [] : [t('mods.checks.notes', { count: groups.info.length })]),
        ]
  const refusing = checks === null ? 0 : refusingErrors(checks.checks).length
  return (
    <div className="mas-env-checks" data-mod-checks="">
      <h3 className="mas-env-subtitle">{t('mods.checks.title')}</h3>
      <p className="mas-page__muted">{t('mods.checks.sub')}</p>
      {draft ? <p className="mas-page__text">{t('mods.checks.draft')}</p> : null}
      <p className="mas-page__muted" role="status">
        {checking ? t('mods.checks.checking') : ''}
      </p>
      {error === null ? null : (
        <ErrorState size="inline" title={t('mods.checks.failed')} {...errorProps(i18n, error)} />
      )}
      {checks === null || groups === null ? null : checks.checks.length === 0 ? (
        <p className="mas-page__text">{t('mods.checks.none')}</p>
      ) : (
        <>
          <p className="mas-page__strong">{formatList(i18n.language, counts)}</p>
          {refusing > 0 ? (
            <p className="mas-page__text">{t('mods.checks.refused')}</p>
          ) : groups.error.length > 0 ? (
            <p className="mas-page__text">{t('mods.checks.approvalOnly')}</p>
          ) : null}
          {(['error', 'warning', 'info'] as const).map((level) =>
            groups[level].length === 0 ? null : (
              <ul key={level} className="mas-env-list" aria-label={t(`mods.checks.level.${level}`)}>
                {groups[level].map((check, index) => (
                  <CheckCard
                    key={`${check.code}-${check.mod?.sha256 ?? ''}-${index}`}
                    check={check}
                    view={view}
                    loader={loader}
                  />
                ))}
              </ul>
            ),
          )}
        </>
      )}
    </div>
  )
}

function CheckCard({
  check,
  view,
  loader,
}: {
  readonly check: ModCheck
  readonly view: Pick<EnvironmentView, 'minecraftVersion'>
  readonly loader: KeptModLoader
}) {
  const { t } = useTranslation('environment')
  const text = checkText(check, view, loader)
  return (
    <li className={`mas-env-pack mas-env-check mas-env-check--${check.level}`} data-check={check.code}>
      <div className="mas-env-pack__head">
        <StatusBadge status={LEVEL_BADGE[check.level]}>{t(`mods.checks.level.${check.level}`)}</StatusBadge>
      </div>
      <p className="mas-env-check__problem">{envText(t, text.problem)}</p>
      <PropertyList
        items={[
          ...(check.mod === null
            ? []
            : [
                {
                  id: 'mod',
                  label: t('mods.checks.mod'),
                  value: t('mods.checks.modValue', {
                    name: isolated(check.mod.name),
                    version: check.mod.version,
                    id: check.mod.id,
                  }),
                },
              ]),
          ...(text.file === null ? [] : [{ id: 'file', label: t('mods.checks.file'), value: breakable(text.file) }]),
          ...(text.expected === null
            ? []
            : [
                {
                  id: 'expected',
                  label: t('mods.checks.expected'),
                  value:
                    text.expectedWords !== null
                      ? envText(t, text.expectedWords)
                      : breakable(
                          text.expectedNote === null
                            ? text.expected
                            : `${text.expected} ${envText(t, text.expectedNote)}`,
                        ),
                  mono: text.expectedWords === null,
                },
              ]),
          ...(text.expected === null && text.found === null
            ? []
            : [
                {
                  id: 'found',
                  label: t('mods.checks.found'),
                  value:
                    text.foundWords !== null
                      ? envText(t, text.foundWords)
                      : text.found === null
                        ? t('mods.checks.nothingFound')
                        : breakable(text.found),
                  mono: text.foundWords === null && text.found !== null,
                },
              ]),
          { id: 'effect', label: t('mods.checks.effect'), value: envText(t, text.effect) },
          { id: 'solution', label: t('mods.checks.solution'), value: envText(t, text.solution) },
        ]}
      />
    </li>
  )
}
