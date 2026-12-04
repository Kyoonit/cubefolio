// The folder a collection name gives (D-139), shown under the name field of the rename dialog, the
// duplicate dialog and the new-collection wizard: asked from the engine (`collections.checkName`)
// once the typing pauses, the latest answer wins. A taken folder is said plainly and a free name
// is offered with one button.
import { type CollectionNameCheck, type IpcError } from '@mas/contracts/ipc'
import { Fragment, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { useAppState } from '../../state/appStateContext.ts'
import './screens.css'

const DEBOUNCE_MS = 300
const MAX_NAME_LENGTH = 200

export interface FolderCheck {
  /** The answer for the name typed now; null while it is asked, or when nothing can be asked. */
  readonly check: CollectionNameCheck | null
  /** The engine could not answer (the form still works: the engine refuses a taken folder itself). */
  readonly error: IpcError | null
  /** The folder is taken by another collection or folder: the form must not be submitted. */
  readonly taken: boolean
}

/** The answer of `collections.checkName` for `name` (`id`: the collection renamed, none for a new one or a copy). */
export function useFolderCheck(id: string | undefined, name: string): FolderCheck {
  const { client } = useAppState()
  const trimmed = name.trim()
  const [answer, setAnswer] = useState<{
    readonly name: string
    readonly check: CollectionNameCheck | null
    readonly error: IpcError | null
  } | null>(null)
  const generation = useRef(0)
  const first = useRef(true)

  useEffect(() => {
    generation.current += 1
    const mine = generation.current
    if (trimmed === '' || trimmed.length > MAX_NAME_LENGTH) return
    const delay = first.current ? 0 : DEBOUNCE_MS
    first.current = false
    const timer = setTimeout(() => {
      void client
        .call('collections.checkName', id === undefined ? { name: trimmed } : { id, name: trimmed })
        .then((outcome) => {
          if (mine !== generation.current) return
          setAnswer(
            outcome.ok
              ? { name: trimmed, check: outcome.value, error: null }
              : { name: trimmed, check: null, error: outcome.error },
          )
        })
    }, delay)
    return () => clearTimeout(timer)
  }, [client, id, trimmed])

  const current = answer !== null && answer.name === trimmed ? answer : null
  const check = current?.check ?? null
  return {
    check,
    error: current?.error ?? null,
    taken: check !== null && !check.free && !check.unchanged,
  }
}

/** `collections/Vanilla 1.16.5` → `collections\Vanilla 1.16.5`, with a break allowed after each backslash. */
export function FolderPath({ path }: { readonly path: string }) {
  const parts = path.split('/')
  return (
    <span className="mas-folder-preview__path">
      {parts.map((part, index) => (
        <Fragment key={index}>
          {index === 0 ? null : <wbr />}
          {part}
          {index < parts.length - 1 ? '\\' : null}
        </Fragment>
      ))}
    </span>
  )
}

/** The preview itself: a line of text under the field (a hint is a paragraph: only inline content). */
export function FolderPreview({
  folder,
  onUse,
}: {
  readonly folder: FolderCheck
  /** Puts the suggested name in the field. */
  readonly onUse: (name: string) => void
}) {
  const { t } = useTranslation('collections')
  const { check, error } = folder
  if (check === null && error !== null) return <span className="mas-folder-preview">{t('folder.unavailable')}</span>
  if (check === null) return <span className="mas-folder-preview">{t('folder.checking')}</span>
  if (check.unchanged) {
    return (
      <span className="mas-folder-preview">
        {t('folder.unchanged')} <FolderPath path={check.path} />
      </span>
    )
  }
  if (check.free) {
    return (
      <span className="mas-folder-preview">
        {t('folder.free')} <FolderPath path={check.path} />
      </span>
    )
  }
  return (
    <span className="mas-folder-preview mas-folder-preview--taken">
      {t('folder.taken', { name: check.name })} <FolderPath path={check.path} />
      {check.suggestion === null ? null : (
        <>
          {' '}
          <Button variant="secondary" size="sm" onClick={() => onUse(check.suggestion ?? '')}>
            {t('folder.use', { name: check.suggestion })}
          </Button>
        </>
      )}
    </span>
  )
}
