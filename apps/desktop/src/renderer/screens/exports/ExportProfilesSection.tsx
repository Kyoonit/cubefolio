// Settings, "Export profiles" (wave 09): the provided profiles, read only, each of which can be
// duplicated; the user's own profiles (settings.json, `exports.profiles`), created, edited,
// duplicated and deleted after a confirmation. The engine keeps them (exports.saveProfile,
// exports.deleteProfile) and answers the whole list, shown at once.
import { type ExportProfile, type ExportProfilesListOutput } from '@mas/contracts'
import { type IpcError } from '@mas/contracts/ipc'
import { Copy, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { useAppState } from '../../state/appStateContext.ts'
import { useEngineQuery } from '../collections/useEngineQuery.ts'
import { InlineError, SettingsSection } from '../settings/SettingsParts.tsx'
import {
  copyName,
  draftOf,
  newDraft,
  profileDescription,
  profileFacts,
  profileTitle,
  takenProfileNames,
  type ListedProfile,
  type ProfileDraft,
  type TextOf,
} from './exportLogic.ts'
import { ProfileForm } from './ProfileForm.tsx'
import './exports.css'

type Editing =
  | { readonly kind: 'new'; readonly draft: ProfileDraft }
  | { readonly kind: 'edit'; readonly name: string; readonly draft: ProfileDraft }

/** One profile: its name, what it writes, and its actions. */
export function ProfileRow({
  listed,
  onEdit,
  onDuplicate,
  onDelete,
}: {
  readonly listed: ListedProfile
  readonly onEdit?: () => void
  readonly onDuplicate: () => void
  readonly onDelete?: () => void
}) {
  const { t } = useTranslation('exports')
  const say = (item: TextOf) => t(item.key, item.values)
  const description = profileDescription(listed)
  return (
    <li className="mas-export-profile">
      <div className="mas-export-profile__text">
        <p className="mas-export-profile__name">
          <span>{say(profileTitle(listed))}</span>
          {listed.builtIn ? <StatusBadge status="info">{t('settings.builtIn')}</StatusBadge> : null}
        </p>
        <p className="mas-page__mono mas-page__muted">{breakable(listed.profile.name)}</p>
        {description === null ? null : <p className="mas-page__muted">{say(description)}</p>}
        <p className="mas-export-profile__facts">{profileFacts(listed.profile).map(say).join(' · ')}</p>
      </div>
      <div className="mas-page__actions mas-export-profile__actions">
        {onEdit === undefined ? null : (
          <Button size="sm" icon={Pencil} onClick={onEdit}>
            {t('settings.edit')}
          </Button>
        )}
        <Button size="sm" icon={Copy} onClick={onDuplicate}>
          {t('settings.duplicate')}
        </Button>
        {onDelete === undefined ? null : (
          <Button size="sm" variant="quiet" icon={Trash2} onClick={onDelete}>
            {t('settings.delete')}
          </Button>
        )}
      </div>
    </li>
  )
}

export function ExportProfilesSection() {
  const { t } = useTranslation('exports')
  const app = useAppState()
  const query = useEngineQuery('exports.profiles', {})
  // The answer of the last save or deletion, newer than the first reading.
  const [saved, setSaved] = useState<ExportProfilesListOutput | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [busy, setBusy] = useState(false)
  const [saveError, setSaveError] = useState<IpcError | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<IpcError | null>(null)
  const list = saved ?? query.data

  const section = (children: ReactNode) => (
    <SettingsSection id="exports" title={t('settings.title')} description={t('settings.description')}>
      {children}
    </SettingsSection>
  )

  if (list === null) {
    return section(
      query.status === 'error' && query.error !== null ? (
        <>
          <InlineError title={t('settings.failed')} error={query.error} />
          <div className="mas-panel__actions">
            <Button icon={RefreshCw} onClick={query.reload}>
              {t('common:actions.retry')}
            </Button>
          </div>
        </>
      ) : (
        <SkeletonGroup label={t('settings.loading')}>
          <Skeleton lines={4} />
        </SkeletonGroup>
      ),
    )
  }

  const builtIn = list.profiles.filter((item) => item.builtIn)
  const personal = list.profiles.filter((item) => !item.builtIn)
  const taken = takenProfileNames(list.profiles)

  const open = (next: Editing) => {
    setSaveError(null)
    setEditing(next)
  }
  const duplicate = (listed: ListedProfile) => {
    const shown = profileTitle(listed)
    const label = t('settings.copyLabel', { name: t(shown.key, shown.values) }).slice(0, 80)
    open({ kind: 'new', draft: draftOf(listed.profile, copyName(listed.profile.name, taken), label) })
  }
  const save = async (profile: ExportProfile) => {
    if (editing === null) return
    setBusy(true)
    setSaveError(null)
    const outcome = await app.client.call('exports.saveProfile', {
      profile,
      replaces: editing.kind === 'edit' ? editing.name : null,
    })
    setBusy(false)
    if (outcome.ok) {
      setSaved(outcome.value)
      setEditing(null)
    } else setSaveError(outcome.error)
  }
  const remove = async () => {
    if (deleting === null) return
    setBusy(true)
    setDeleteError(null)
    const outcome = await app.client.call('exports.deleteProfile', { name: deleting, confirm: true })
    setBusy(false)
    setDeleting(null)
    if (outcome.ok) setSaved(outcome.value)
    else setDeleteError(outcome.error)
  }

  const form =
    editing === null ? null : (
      <ProfileForm
        key={editing.kind === 'edit' ? `edit-${editing.name}` : `new-${editing.draft.name}`}
        title={editing.kind === 'edit' ? t('form.editTitle', { name: editing.name }) : t('form.createTitle')}
        initial={editing.draft}
        replaces={editing.kind === 'edit' ? editing.name : null}
        taken={taken}
        busy={busy}
        error={saveError}
        onSave={(profile) => void save(profile)}
        onCancel={() => setEditing(null)}
      />
    )

  return section(
    <>
      <h3 className="mas-export-panel__subtitle">{t('settings.personalTitle')}</h3>
      {personal.length === 0 ? <p className="mas-page__muted">{t('settings.none')}</p> : null}
      {personal.length === 0 ? null : (
        <ul className="mas-export-profiles">
          {personal.map((listed) => (
            <ProfileRow
              key={listed.profile.name}
              listed={listed}
              onEdit={() => open({ kind: 'edit', name: listed.profile.name, draft: draftOf(listed.profile) })}
              onDuplicate={() => duplicate(listed)}
              onDelete={() => {
                setDeleteError(null)
                setDeleting(listed.profile.name)
              }}
            />
          ))}
        </ul>
      )}
      {deleteError === null ? null : <InlineError title={t('settings.deleteFailed')} error={deleteError} />}
      {editing === null ? (
        <div className="mas-panel__actions">
          <Button icon={Plus} onClick={() => open({ kind: 'new', draft: newDraft(taken) })}>
            {t('settings.create')}
          </Button>
        </div>
      ) : (
        form
      )}
      <h3 className="mas-export-panel__subtitle">{t('settings.builtInTitle')}</h3>
      <p className="mas-page__muted">{t('settings.builtInNote')}</p>
      <ul className="mas-export-profiles">
        {builtIn.map((listed) => (
          <ProfileRow key={listed.profile.name} listed={listed} onDuplicate={() => duplicate(listed)} />
        ))}
      </ul>
      <ConfirmDialog
        open={deleting !== null}
        title={t('settings.confirm.title', { name: deleting ?? '' })}
        description={t('settings.confirm.description')}
        affects={[t('settings.confirm.affects', { name: deleting ?? '' })]}
        untouched={[t('settings.confirm.exports'), t('settings.confirm.others')]}
        confirmLabel={t('settings.confirm.confirm')}
        tone="danger"
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => setDeleting(null)}
      />
    </>,
  )
}
