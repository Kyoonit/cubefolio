// One version of Minecraft in the Versions screen: its support status and why it is not fully
// supported (D-158), its capture agent family, what of it is in the data folder and the space it
// takes, its asset changes or their check (D-159, asked first by the screen), the collections that
// use it, and its actions: install a version that can be rendered (an operation followed here),
// verify what the data folder holds of it, remove it from the cache (asked first by the screen).
// What is not offered says why, once: the attestation is named in one line for the install and the
// check together.
import { type IpcError } from '@mas/contracts/ipc'
import { Download, SearchCheck, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BreakableText } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { ProgressBar } from '../../components/ProgressBar.tsx'
import { PropertyList } from '../../components/PropertyList.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { formatBytes } from '../../shell/format.ts'
import { progressText, stageLabel } from '../../shell/operationText.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { isCancelling } from '../../state/operationsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { selectVerified, type VersionRow } from '../../state/versionsStore.ts'
import { errorProps } from '../collections/errorProps.ts'
import { formatDate, formatNumber } from '../collections/format.ts'
import { SupportBadge, SupportNote } from './SupportStatus.tsx'
import { VersionChanges } from './VersionChanges.tsx'
import {
  installAction,
  installBadge,
  installBlock,
  removeBlock,
  type ScanBlock,
  type VersionsContext,
} from './versionsLogic.ts'
import './versions.css'

export interface VersionCardProps {
  readonly row: VersionRow
  readonly context: VersionsContext
  /** Asks the screen to confirm the removal of this version from the cache. */
  readonly onRemove: (row: VersionRow) => void
  /** The cleaning started for this version from this screen, if any. */
  readonly removalId: string | null
  /** Why the cleaning could not start. */
  readonly removeError: IpcError | null
  /** Why a check of this version is not offered now, or null. */
  readonly checkBlock: ScanBlock | null
  /** Asks the screen to confirm the check of the asset changes of this version. */
  readonly onCheck: (row: VersionRow) => void
  /** Why the last check could not compare this version, if it could not. */
  readonly checkFailure: string | null
  /** Why the engine refused the check asked for this version. */
  readonly checkRefusal: IpcError | null
}

export function VersionCard({
  row,
  context,
  onRemove,
  removalId,
  removeError,
  checkBlock,
  onCheck,
  checkFailure,
  checkRefusal,
}: VersionCardProps) {
  const { t, i18n } = useTranslation('versions')
  const language = i18n.language
  const app = useAppState()
  const navigation = useNavigation()
  const verified = useStore(app.versions, (state) => selectVerified(state, row.id))
  const installId = useStore(app.versions, (state) => state.installs[row.id] ?? null)
  const installRefused = useStore(app.versions, (state) =>
    state.installError?.version === row.id ? state.installError.error : null,
  )
  const install = useStore(app.operations, (state) => (installId === null ? null : (state.byId[installId] ?? null)))
  const removal = useStore(app.operations, (state) => (removalId === null ? null : (state.byId[removalId] ?? null)))
  const cancelling = useStore(app.operations, (state) => (installId === null ? false : isCancelling(state, installId)))
  const [starting, setStarting] = useState(false)

  const action = installAction(row)
  const iBlock = action === null ? null : installBlock(row, context)
  const rBlock = removeBlock(row, context)
  const installing = install?.state === 'running'
  const removing = removal?.state === 'running'
  const verifying = verified.status === 'loading'
  const yesNo = (value: boolean): string => (value ? t('verify.yes') : t('verify.no'))
  // The attestation is said once, for the install and the check together.
  const waitsForLicense = iBlock === 'license' || (row.changes === null && checkBlock === 'license')

  const startInstall = async () => {
    setStarting(true)
    await app.versions.install(row.id)
    setStarting(false)
  }

  return (
    <li className="mas-versions-card">
      <div className="mas-versions-card__head">
        <h4 className="mas-versions-card__title">
          <BreakableText text={row.id} mono fit />
        </h4>
        <div className="mas-versions-card__badges">
          {row.latestRelease ? <StatusBadge status="new">{t('badge.latestRelease')}</StatusBadge> : null}
          {row.latestSnapshot ? <StatusBadge status="changed">{t('badge.latestSnapshot')}</StatusBadge> : null}
          {row.type === 'release' ? null : (
            <StatusBadge status="info">{t(`collections:versionType.${row.type}`)}</StatusBadge>
          )}
          <SupportBadge status={row.support.status} />
          <StatusBadge status={installBadge(row.install)}>{t(`install.state.${row.install}`)}</StatusBadge>
        </div>
      </div>

      <SupportNote support={row.support} family={row.family} />

      <dl className="mas-facts">
        <div className="mas-facts__pair">
          <dt className="mas-facts__label">{t('facts.released')}</dt>
          <dd className="mas-facts__value">{formatDate(language, row.releaseTime)}</dd>
        </div>
        <div className="mas-facts__pair">
          <dt className="mas-facts__label">{t('facts.agent')}</dt>
          <dd className="mas-facts__value">
            {row.family === null ? t('facts.noFamily') : t('facts.familyValue', { family: row.family })}
          </dd>
        </div>
        <div className="mas-facts__pair">
          <dt className="mas-facts__label">{t('facts.space')}</dt>
          <dd className="mas-facts__value mas-num">
            {row.bytes === null ? t('facts.notInCache') : formatBytes(row.bytes, language)}
          </dd>
        </div>
        <div className="mas-facts__pair">
          <dt className="mas-facts__label">{t('facts.java')}</dt>
          <dd className="mas-facts__value">{row.javaComponent ?? t('facts.javaUnknown')}</dd>
        </div>
      </dl>

      <VersionChanges
        changes={row.changes}
        block={checkBlock}
        failure={checkFailure}
        refusal={checkRefusal}
        onCheck={() => onCheck(row)}
      />

      <div className="mas-versions-card__uses">
        <p className="mas-versions-card__label">{t('facts.collections')}</p>
        {row.collections.length === 0 ? (
          <p className="mas-page__muted">{t('facts.noCollection')}</p>
        ) : (
          <ul className="mas-versions-card__use-list">
            {row.collections.map((use) => (
              <li key={use.id}>
                <Button
                  size="sm"
                  variant="quiet"
                  onClick={() => navigation.navigate({ screen: 'collection', id: use.id })}
                >
                  {t('facts.collectionLink', { name: use.name ?? use.id, kind: t(`collections:kind.${use.kind}`) })}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {install === null ? null : install.state === 'running' ? (
        <div className="mas-versions-card__progress">
          <ProgressBar
            label={stageLabel(i18n, install)}
            value={install.progress === null || install.progress.total === null ? null : install.progress.done}
            max={Math.max(1, install.progress?.total ?? 1)}
            {...(install.progress === null ? {} : { valueText: progressText(i18n, install.progress) })}
          />
          <div className="mas-page__actions">
            <Button
              size="sm"
              variant="quiet"
              icon={X}
              disabled={cancelling}
              loading={cancelling}
              onClick={() => void app.operations.cancel(install.id)}
            >
              {cancelling ? t('install.cancelling') : t('install.cancel')}
            </Button>
          </div>
        </div>
      ) : install.state === 'succeeded' && install.kind === 'install' && install.result !== null ? (
        <p className="mas-page__muted">
          {t('install.done', {
            files: formatNumber(language, install.result.downloadedFiles),
            size: formatBytes(install.result.downloadedBytes, language),
          })}
        </p>
      ) : install.state === 'cancelled' ? (
        <p className="mas-page__muted">{t('install.cancelled')}</p>
      ) : install.error === null ? null : (
        <ErrorState
          size="inline"
          title={t('install.failed')}
          untouched={t('install.untouched')}
          {...errorProps(i18n, install.error)}
        />
      )}
      {installRefused === null ? null : (
        <ErrorState
          size="inline"
          title={t('install.refused')}
          untouched={t('install.untouched')}
          {...errorProps(i18n, installRefused)}
        />
      )}

      {removal === null ? null : removal.state === 'running' ? (
        <p className="mas-page__muted">{t('remove.running')}</p>
      ) : removal.state === 'succeeded' && removal.kind === 'cache-clean' && removal.result !== null ? (
        <p className="mas-page__muted">
          {t('remove.done', { size: formatBytes(removal.result.freedBytes, language) })}
        </p>
      ) : removal.error === null ? null : (
        <ErrorState size="inline" title={t('remove.failed')} {...errorProps(i18n, removal.error)} />
      )}
      {removeError === null ? null : (
        <ErrorState size="inline" title={t('remove.refused')} {...errorProps(i18n, removeError)} />
      )}

      <div className="mas-page__actions">
        {action === null ? null : (
          <Button
            variant="primary"
            size="sm"
            icon={Download}
            disabled={iBlock !== null || installing || starting}
            loading={starting || installing}
            onClick={() => void startInstall()}
          >
            {t(`actions.${action}`)}
          </Button>
        )}
        <Button
          size="sm"
          icon={SearchCheck}
          disabled={verifying}
          loading={verifying}
          onClick={() => void app.versions.verify(row.id)}
        >
          {t('actions.verify')}
        </Button>
        {rBlock === 'notInCache' ? null : (
          <Button
            size="sm"
            variant="quiet"
            icon={Trash2}
            disabled={rBlock !== null || removing}
            loading={removing}
            onClick={() => onRemove(row)}
          >
            {t('actions.remove')}
          </Button>
        )}
      </div>
      {waitsForLicense ? (
        <p className="mas-page__muted">{t('installBlocked.license')}</p>
      ) : iBlock !== null && !installing ? (
        <p className="mas-page__muted">{t(`installBlocked.${iBlock}`)}</p>
      ) : null}
      {rBlock !== null && rBlock !== 'notInCache' && !removing ? (
        <p className="mas-page__muted">{t(`removeBlocked.${rBlock}`)}</p>
      ) : null}

      {verified.status === 'idle' ? null : (
        <div className="mas-versions-card__verify">
          <p className="mas-versions-card__label">{t('verify.title')}</p>
          {verified.data === null ? (
            verified.status === 'error' && verified.error !== null ? (
              <ErrorState size="inline" title={t('verify.failed')} {...errorProps(i18n, verified.error)} />
            ) : (
              <SkeletonGroup label={t('verify.loading')}>
                <Skeleton lines={3} />
              </SkeletonGroup>
            )
          ) : (
            <PropertyList
              items={[
                { id: 'state', label: t('verify.state'), value: t(`install.state.${verified.data.install.state}`) },
                { id: 'versionFile', label: t('verify.versionFile'), value: yesNo(verified.data.install.versionFile) },
                { id: 'clientJar', label: t('verify.clientJar'), value: yesNo(verified.data.install.clientJar) },
                {
                  id: 'loaderProfile',
                  label: t('verify.loaderProfile'),
                  value: yesNo(verified.data.install.loaderProfile),
                },
                {
                  id: 'libraries',
                  label: t('verify.libraries'),
                  value:
                    verified.data.install.libraries === null
                      ? t('verify.unknown')
                      : t('verify.present', {
                          present: formatNumber(language, verified.data.install.libraries.present),
                          total: formatNumber(language, verified.data.install.libraries.total),
                        }),
                },
                {
                  id: 'assets',
                  label: t('verify.assets'),
                  value:
                    verified.data.install.assets === null
                      ? t('verify.unknown')
                      : t('verify.present', {
                          present: formatNumber(language, verified.data.install.assets.present),
                          total: formatNumber(language, verified.data.install.assets.total),
                        }),
                },
                {
                  id: 'java',
                  label: t('verify.java'),
                  value:
                    verified.data.java.component === null
                      ? t('verify.unknown')
                      : verified.data.java.installed
                        ? t('verify.javaInstalled', {
                            component: verified.data.java.component,
                            version: verified.data.java.version ?? t('verify.unknown'),
                          })
                        : t('verify.javaMissing', { component: verified.data.java.component }),
                },
                {
                  id: 'agent',
                  label: t('verify.agent'),
                  value:
                    verified.data.agent === null
                      ? t('verify.noAgent')
                      : t('verify.agentValue', {
                          family: verified.data.agent.family,
                          version: verified.data.agent.agentVersion,
                          revision: verified.data.agent.renderRevision,
                          loader: `${verified.data.agent.loader.kind} ${verified.data.agent.loader.version}`,
                        }),
                },
                {
                  id: 'instance',
                  label: t('verify.instance'),
                  value:
                    verified.data.instance === null
                      ? t('verify.noInstance')
                      : verified.data.instance.exists
                        ? verified.data.instance.dir
                        : t('verify.instanceAbsent'),
                  mono: verified.data.instance?.exists === true,
                },
              ]}
            />
          )}
          {verified.data !== null && verified.status === 'error' && verified.error !== null ? (
            <ErrorState size="inline" title={t('verify.stale')} {...errorProps(i18n, verified.error)} />
          ) : null}
        </div>
      )}
    </li>
  )
}
