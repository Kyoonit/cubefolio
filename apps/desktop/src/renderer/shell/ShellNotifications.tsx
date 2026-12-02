// The notices of the notifications store, newest at the bottom of the stack. Successes and
// information go by themselves after a while; warnings and errors stay until dismissed.
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Notification, NotificationStack } from '../components/Notification.tsx'
import { useNavigation } from '../navigation/navigation.ts'
import { useAppState } from '../state/appStateContext.ts'
import { isEngineDown } from '../state/engineStore.ts'
import { type AppNotification } from '../state/notificationsStore.ts'
import { useStore } from '../state/useStore.ts'
import { InstallConfirm } from './InstallConfirm.tsx'
import { autoDismissMs, describeNotification } from './notifications.ts'
import { useNameOf } from './useNameOf.ts'

export function ShellNotifications() {
  const app = useAppState()
  const items = useStore(app.notifications, (state) => state.items)
  if (items.length === 0) return null
  // The store keeps the latest first; the stack wants it last.
  return (
    <NotificationStack>
      {[...items].reverse().map((item) => (
        <ShellNotice key={item.id} notification={item} />
      ))}
    </NotificationStack>
  )
}

function ShellNotice({ notification }: { readonly notification: AppNotification }) {
  const app = useAppState()
  const navigation = useNavigation()
  const { t, i18n } = useTranslation('shell')
  const nameOf = useNameOf()
  const engineDown = useStore(app.engine, isEngineDown)
  const view = describeNotification(i18n, notification, nameOf)
  const { id, tone } = view
  // "Install and restart" closes the window: it is confirmed first, and the notice waits meanwhile.
  const [asking, setAsking] = useState(false)

  useEffect(() => {
    const delay = autoDismissMs(tone)
    if (delay === null || asking) return
    const timer = setTimeout(() => app.notifications.dismiss(id), delay)
    return () => clearTimeout(timer)
  }, [app, id, tone, asking])

  const dismiss = (): void => app.notifications.dismiss(id)
  const action = view.action
  const shownAction =
    action === null
      ? undefined
      : action.kind === 'open'
        ? {
            label: t('notice.action.open'),
            onClick: () => {
              navigation.navigate(action.route)
              dismiss()
            },
          }
        : action.kind === 'install-update'
          ? {
              label: t('notice.update.install'),
              onClick: () => setAsking(true),
            }
          : engineDown
            ? {
                label: t('engine.restart'),
                onClick: () =>
                  void app.engine.restart().then((outcome) => {
                    if (outcome.ok) dismiss()
                  }),
              }
            : undefined

  return (
    <>
      <Notification
        tone={tone}
        title={view.title}
        {...(view.message === null ? {} : { message: view.message })}
        {...(shownAction === undefined ? {} : { action: shownAction })}
        onDismiss={dismiss}
      />
      {action?.kind === 'install-update' ? (
        <InstallConfirm
          open={asking}
          onInstalled={() => {
            setAsking(false)
            dismiss()
          }}
          onCancel={() => setAsking(false)}
        />
      ) : null}
    </>
  )
}
