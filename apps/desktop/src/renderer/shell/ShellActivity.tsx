// The activity band of the window: operations that run or ended since it opened, journals
// recovered, engine incidents and errors, in words. A row opens its screen; the button under the
// band hides what has ended (a running operation stays).
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../components/Button.tsx'
import { ActivityBand, type ActivityItem } from '../layout/ActivityBand.tsx'
import { useNavigation } from '../navigation/navigation.ts'
import { useAppState } from '../state/appStateContext.ts'
import { useStore } from '../state/useStore.ts'
import { bandEntries, describeActivity, describeUpdateDownload, hasClearable } from './activity.ts'
import { useNameOf } from './useNameOf.ts'

export function ShellActivity() {
  const app = useAppState()
  const navigation = useNavigation()
  const { t, i18n } = useTranslation('shell')
  const nameOf = useNameOf()
  const [openedAt] = useState(() => Date.now())
  const entries = useStore(app.activity, (state) => state.entries)
  const update = useStore(app.appUpdate, (state) => state.state.data)
  const shown = bandEntries(entries, openedAt)
  const download = describeUpdateDownload(i18n, update)
  if (shown.length === 0 && download === null) return null

  const views = [
    ...(download === null ? [] : [download]),
    ...shown.map((entry) => describeActivity(i18n, entry, nameOf)),
  ]
  const items: ActivityItem[] = views.map((view) => {
    const target = view.target
    return {
      id: view.id,
      title: view.title,
      state: view.state,
      stateLabel: view.stateLabel,
      stage: view.stage,
      progress: view.progress,
      ...(view.error === null ? {} : { error: view.error }),
      ...(target === null ? {} : { onOpen: () => navigation.navigate(target) }),
    }
  })

  return (
    <>
      <ActivityBand items={items} />
      {hasClearable(shown) ? (
        <div className="mas-shell-activity-foot">
          <Button size="sm" variant="quiet" onClick={() => app.activity.clear()}>
            {t('activity.clear')}
          </Button>
        </div>
      ) : null}
    </>
  )
}
