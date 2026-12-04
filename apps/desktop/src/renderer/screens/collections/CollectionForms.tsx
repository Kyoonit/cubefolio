// Renaming and duplicating a collection, in the page under its header (no modal window): the
// change is sent when the user confirms it; a refusal of the engine is shown with its reason.
import { type IpcError } from '@mas/contracts/ipc'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { TextField } from '../../components/TextField.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { useStore } from '../../state/useStore.ts'
import { FolderPreview, useFolderCheck } from './FolderPreview.tsx'
import { Card } from './PageParts.tsx'
import { errorProps } from './errorProps.ts'
import './screens.css'
import { suggestId, takenIdsOf } from './wizardLogic.ts'

function Refusal({ error }: { readonly error: IpcError }) {
  const { t, i18n } = useTranslation('collections')
  return (
    <ErrorState
      size="inline"
      title={t('forms.refused')}
      untouched={t('forms.untouched')}
      {...errorProps(i18n, error)}
    />
  )
}

export function RenameForm({
  id,
  name,
  onDone,
}: {
  readonly id: string
  readonly name: string
  readonly onDone: () => void
}) {
  const { t } = useTranslation('collections')
  const app = useAppState()
  const pending = useStore(app.collections, (state) => state.pending === 'rename')
  const [value, setValue] = useState(name)
  const [error, setError] = useState<IpcError | null>(null)
  const trimmed = value.trim()
  const folder = useFolderCheck(id, value)
  const invalid = trimmed === '' || trimmed.length > 200 || folder.taken
  const submit = async () => {
    if (invalid || trimmed === name) return
    const outcome = await app.collections.rename(id, trimmed)
    if (outcome.ok) onDone()
    else setError(outcome.error)
  }
  return (
    <Card>
      <form
        className="mas-inline-form"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <h2 className="mas-card__title">{t('forms.rename.title')}</h2>
        <TextField
          label={t('forms.rename.name')}
          value={value}
          onChange={setValue}
          hint={
            <>
              {t('forms.rename.hint')}
              <FolderPreview folder={folder} onUse={setValue} />
            </>
          }
          {...(trimmed === '' ? { error: t('wizard.errors.nameMissing') } : {})}
          required
        />
        {error === null ? null : <Refusal error={error} />}
        <div className="mas-page__actions">
          <Button variant="primary" type="submit" loading={pending} disabled={invalid || trimmed === name}>
            {t('forms.rename.submit')}
          </Button>
          <Button variant="quiet" onClick={onDone}>
            {t('common:actions.cancel')}
          </Button>
        </div>
      </form>
    </Card>
  )
}

export function DuplicateForm({
  id,
  name,
  onDone,
}: {
  readonly id: string
  readonly name: string
  readonly onDone: () => void
}) {
  const { t } = useTranslation('collections')
  const app = useAppState()
  const navigation = useNavigation()
  const pending = useStore(app.collections, (state) => state.pending === 'duplicate')
  const rows = useStore(app.collections, (state) => state.rows)
  const [value, setValue] = useState(() => t('forms.duplicate.defaultName', { name }))
  const [newId, setNewId] = useState('')
  const [error, setError] = useState<IpcError | null>(null)
  const taken = takenIdsOf(rows)
  const trimmed = value.trim()
  const proposed = trimmed === '' ? '' : suggestId(trimmed, taken)
  const chosenId = newId.trim()
  const idTaken = chosenId !== '' && taken.has(chosenId.toLowerCase())
  const folder = useFolderCheck(undefined, value)
  const invalid = trimmed === '' || trimmed.length > 200 || idTaken || folder.taken
  const submit = async () => {
    if (invalid) return
    const outcome = await app.collections.duplicate(id, trimmed, chosenId === '' ? proposed : chosenId)
    if (outcome.ok) navigation.navigate({ screen: 'collection', id: outcome.value.collection.id })
    else setError(outcome.error)
  }
  return (
    <Card>
      <form
        className="mas-inline-form"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <h2 className="mas-card__title">{t('forms.duplicate.title')}</h2>
        <p className="mas-page__text">{t('forms.duplicate.description')}</p>
        <div className="mas-inline-form__fields">
          <TextField
            label={t('forms.duplicate.name')}
            value={value}
            onChange={setValue}
            hint={<FolderPreview folder={folder} onUse={setValue} />}
            {...(trimmed === '' ? { error: t('wizard.errors.nameMissing') } : {})}
            required
          />
          <TextField
            label={t('forms.duplicate.id')}
            value={newId}
            onChange={setNewId}
            placeholder={proposed}
            hint={t('forms.duplicate.idHint', { id: proposed === '' ? id : proposed })}
            {...(idTaken ? { error: t('wizard.errors.idTaken', { id: chosenId }) } : {})}
            mono
          />
        </div>
        {error === null ? null : <Refusal error={error} />}
        <div className="mas-page__actions">
          <Button variant="primary" type="submit" loading={pending} disabled={invalid}>
            {t('forms.duplicate.submit')}
          </Button>
          <Button variant="quiet" onClick={onDone}>
            {t('common:actions.cancel')}
          </Button>
        </div>
      </form>
    </Card>
  )
}
