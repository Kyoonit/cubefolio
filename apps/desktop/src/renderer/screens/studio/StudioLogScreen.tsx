// The full journal of a render session (wave 08, section 6.4), on a page of its own: read one page
// at a time (`studio.log`, 200 lines a page), each line with its time, level and source, the
// latest session when the route names none. The window cannot open a session folder itself
// (shell.openFolder knows the library, the logs and the data folder only): the page gives the
// session's folder (`paths.session`) to copy, and opens the data folder that holds it.
import { type IpcError } from '@mas/contracts/ipc'
import { ArrowLeft, Copy, FolderOpen } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Pagination } from '../../components/Pagination.tsx'
import { ScreenHeader } from '../../components/ScreenHeader.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { type RouteOf, useNavigation } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { selectLogPageCount } from '../../state/studioStore.ts'
import { useStore } from '../../state/useStore.ts'
import { errorProps } from '../collections/errorProps.ts'
import { formatNumber } from '../collections/format.ts'
import { Section } from '../collections/PageParts.tsx'
import { useEngineQuery } from '../collections/useEngineQuery.ts'
import '../collections/screens.css'
import { LogLines } from './LogLines.tsx'
import { logRange } from './studioLogic.ts'
import './studio.css'

export type StudioLogScreenProps = Omit<RouteOf<'studio-log'>, 'screen'>

export function StudioLogScreen({ sessionId }: StudioLogScreenProps) {
  const { t, i18n } = useTranslation('studio')
  const language = i18n.language
  const app = useAppState()
  const navigation = useNavigation()
  const log = useStore(app.studio, (state) => state.log)
  const query = useStore(app.studio, (state) => state.logQuery)
  const pageCount = useStore(app.studio, selectLogPageCount)

  useEffect(() => {
    void app.studio.openLog(sessionId, 0)
  }, [app, sessionId])

  const page = log.data
  const shownSession = page?.sessionId ?? sessionId

  const back = (
    <Button variant="quiet" size="sm" icon={ArrowLeft} onClick={() => navigation.navigate({ screen: 'studio' })}>
      {t('logPage.back')}
    </Button>
  )
  const header = (
    <ScreenHeader
      title={t('logPage.title')}
      description={
        shownSession === null ? t('logPage.latest') : <span className="mas-page__mono">{breakable(shownSession)}</span>
      }
    />
  )

  if (page === null) {
    return (
      <div className="mas-page">
        <div>{back}</div>
        {header}
        {log.status === 'error' && log.error !== null ? (
          <ErrorState
            title={t('logPage.error')}
            untouched={t('error.untouched')}
            {...errorProps(i18n, log.error)}
            action={
              <Button onClick={() => void app.studio.openLog(sessionId, query.page)}>
                {t('common:actions.retry')}
              </Button>
            }
          />
        ) : (
          <SkeletonGroup label={t('logPage.loading')}>
            <Skeleton lines={12} />
          </SkeletonGroup>
        )}
      </div>
    )
  }

  if (page.sessionId === null) {
    return (
      <div className="mas-page">
        <div>{back}</div>
        {header}
        <EmptyState
          title={t('logPage.empty.title')}
          description={t('logPage.empty.body')}
          action={
            <Button variant="primary" onClick={() => navigation.navigate({ screen: 'studio' })}>
              {t('logPage.empty.action')}
            </Button>
          }
        />
      </div>
    )
  }

  const range = logRange(page.offset, page.lines.length)

  return (
    <div className="mas-page">
      <div>{back}</div>
      {header}
      <SessionFolder key={page.sessionId} sessionId={page.sessionId} />
      <Section
        heading={t('logPage.lines')}
        sub={
          range === null
            ? t('logPage.noLines')
            : t('logPage.range', {
                first: formatNumber(language, range.first),
                last: formatNumber(language, range.last),
                total: formatNumber(language, page.total),
              })
        }
      >
        {log.status === 'error' && log.error !== null ? (
          <ErrorState size="inline" title={t('logPage.error')} {...errorProps(i18n, log.error)} />
        ) : null}
        {page.lines.length === 0 ? (
          <p className="mas-page__muted">{t('logPage.noLines')}</p>
        ) : (
          <LogLines lines={page.lines} firstNumber={page.offset + 1} label={t('logPage.lines')} />
        )}
        {pageCount > 1 ? (
          <Pagination
            page={query.page + 1}
            pageCount={pageCount}
            onChange={(next) => void app.studio.goToLogPage(next - 1)}
            label={t('logPage.pages')}
            totalItems={page.total}
            pageSize={query.pageSize}
          />
        ) : null}
      </Section>
    </div>
  )
}

/** Where the files of a session are: its folder to copy, and the data folder that holds it. */
function SessionFolder({ sessionId }: { readonly sessionId: string }) {
  const { t, i18n } = useTranslation('studio')
  const app = useAppState()
  const folder = useEngineQuery('paths.session', { sessionId })
  const [copied, setCopied] = useState<'done' | 'failed' | null>(null)
  const [openError, setOpenError] = useState<IpcError | null>(null)

  const copyPath = async (path: string) => {
    try {
      await navigator.clipboard.writeText(path)
      setCopied('done')
    } catch {
      setCopied('failed')
    }
  }

  const openData = async () => {
    setOpenError(null)
    const outcome = await app.client.call('shell.openFolder', { target: 'data' })
    if (!outcome.ok) setOpenError(outcome.error)
    else if (!outcome.value.opened) setOpenError({ code: 'not-opened', message: t('logPage.folderNotOpened') })
  }

  const path = folder.data?.path ?? null
  return (
    <Section heading={t('logPage.folder')}>
      {folder.data === null ? (
        folder.status === 'error' && folder.error !== null ? (
          <ErrorState size="inline" title={t('logPage.folderFailed')} {...errorProps(i18n, folder.error)} />
        ) : (
          <SkeletonGroup label={t('logPage.loading')}>
            <Skeleton lines={1} />
          </SkeletonGroup>
        )
      ) : path === null ? (
        <p className="mas-page__muted">{t('logPage.folderGone')}</p>
      ) : (
        <>
          <p className="mas-page__mono mas-studio-path">{breakable(path)}</p>
          <p className="mas-page__muted">{t('logPage.folderHint')}</p>
          <div className="mas-page__actions">
            <Button size="sm" icon={Copy} onClick={() => void copyPath(path)}>
              {copied === 'done' ? t('logPage.copied') : t('logPage.copy')}
            </Button>
            <Button size="sm" variant="quiet" icon={FolderOpen} onClick={() => void openData()}>
              {t('logPage.openData')}
            </Button>
          </div>
          {copied === 'failed' ? <p className="mas-page__muted">{t('logPage.copyFailed')}</p> : null}
        </>
      )}
      {openError === null ? null : (
        <ErrorState size="inline" title={t('logPage.folderFailed')} {...errorProps(i18n, openError)} />
      )}
    </Section>
  )
}
