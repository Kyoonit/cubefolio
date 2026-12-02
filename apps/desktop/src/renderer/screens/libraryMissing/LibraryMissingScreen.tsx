// The library folder cannot be found (wave 07, section 6.6): a drive not connected, a folder moved
// or renamed. The window says where it looked, then offers to look again or to choose another
// folder (confirmed, library.setFolder). It never creates a library elsewhere by itself.
import { FolderOpen, Info, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Icon } from '../../components/Icon.tsx'
import { useAppState } from '../../state/appStateContext.ts'
import { selectLibraryDirOverridden } from '../../state/settingsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { errorDetail, errorMessage } from '../../shell/errors.ts'
import { useFolderChange } from '../../shell/FolderChange.tsx'
import { missingDescription } from './libraryMissingLogic.ts'
import './libraryMissing.css'

export function LibraryMissingScreen() {
  const app = useAppState()
  const { t, i18n } = useTranslation('libraryMissing')
  const library = useStore(app.library)
  const settingsPath = useStore(app.settings, (state) => state.view.data?.paths.libraryDir ?? '')
  const overridden = useStore(app.settings, selectLibraryDirOverridden)
  const folder = useFolderChange()
  const [looked, setLooked] = useState(0)
  const status = library.status.data
  const path = status?.path ?? settingsPath
  const description = missingDescription(path)
  const checking = library.status.status === 'loading'

  const retry = (): void => {
    void app.library.load().then(() => setLooked((count) => count + 1))
  }

  const detail = folder.error === null ? undefined : errorDetail(i18n, folder.error)

  return (
    <div className="mas-gate__page mas-library-missing">
      <ErrorState
        title={t('title')}
        description={t(description.key, description.values)}
        untouched={t('untouched')}
        code="library-missing"
        {...(status?.problem === null || status?.problem === undefined ? {} : { detail: status.problem })}
        action={
          <>
            <Button variant="primary" icon={RefreshCw} loading={checking} onClick={retry}>
              {t('retry')}
            </Button>
            {overridden ? null : (
              <Button icon={FolderOpen} loading={folder.busy} onClick={folder.choose}>
                {t('choose')}
              </Button>
            )}
          </>
        }
      />
      {looked > 0 && !checking ? (
        <p className="mas-library-missing__note" role="status">
          {t('stillMissing')}
        </p>
      ) : null}
      {overridden ? (
        <p className="mas-library-missing__note">
          <Icon icon={Info} size="sm" />
          <span>{t('overridden', { variable: 'MAS_LIBRARY_DIR' })}</span>
        </p>
      ) : (
        <p className="mas-library-missing__note">
          <Icon icon={Info} size="sm" />
          <span>{t('chooseHint')}</span>
        </p>
      )}
      {folder.error === null ? null : (
        <ErrorState
          size="inline"
          title={t('chooseFailed')}
          description={errorMessage(i18n, folder.error)}
          code={folder.error.code}
          {...(detail === undefined ? {} : { detail })}
        />
      )}
      {folder.dialog}
    </div>
  )
}
