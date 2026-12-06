// The release notes of the offered version (wave U2): the blocks the main process parsed from the
// Markdown of each version (ReleaseNotes), drawn with React elements only, never as markup. A link
// is a button (Enter or Space, like a button) that names its number (the main process holds the address and opens it) and shows the
// host it leads to. Several versions: one sub-heading each, newest first. Notes that do not reach back
// to the installed version point to the release page. Pure: the caller says what a click asks for.
import { type ReleaseNoteBlock, type ReleaseNoteInline, type ReleaseNotes } from '@mas/contracts/ipc'
import { ExternalLink, Info } from 'lucide-react'
import { createElement } from 'react'
import { useTranslation } from 'react-i18next'
import { BreakableText } from '../../../components/BreakableText.tsx'
import { Button } from '../../../components/Button.tsx'
import { Icon } from '../../../components/Icon.tsx'
import { hasNotes, noteHeadingTag } from './updatesLogic.ts'

export interface ReleaseNotesViewProps {
  readonly notes: ReleaseNotes
  /** Link `link` of the notes of `version` was pressed. */
  readonly onOpenLink: (version: string, link: number) => void
  /** "Open the release page", offered when the notes do not reach back to the installed version. */
  readonly onOpenReleasePage: () => void
}

export function ReleaseNotesView({ notes, onOpenLink, onOpenReleasePage }: ReleaseNotesViewProps) {
  const { t } = useTranslation('settings')
  const several = notes.entries.length > 1
  return (
    <div className="mas-notes" data-testid="updates-notes">
      <h3 className="mas-updates__notes-title">{t('updates.notes.title')}</h3>
      {hasNotes(notes) ? (
        notes.entries.map((entry) => (
          <section key={entry.version} className="mas-notes__version" data-version={entry.version}>
            {several ? (
              <h4 className="mas-notes__version-title">
                {t('updates.available.headline', { version: entry.version })}
              </h4>
            ) : null}
            {entry.blocks.length === 0 ? (
              <p className="mas-panel__text">{t('updates.notes.noneForVersion')}</p>
            ) : (
              entry.blocks.map((block, index) => (
                <NoteBlock
                  key={index}
                  block={block}
                  underVersion={several}
                  onOpenLink={(link) => onOpenLink(entry.version, link)}
                />
              ))
            )}
          </section>
        ))
      ) : (
        <p className="mas-panel__text">{t('updates.notes.none')}</p>
      )}
      {notes.truncated ? (
        <p className="mas-panel__note" data-testid="updates-notes-truncated">
          <Icon icon={Info} size="sm" />
          <span>{t('updates.notes.truncated')}</span>
        </p>
      ) : null}
      {notes.complete ? null : (
        <div className="mas-notes__earlier" data-testid="updates-notes-incomplete">
          <p className="mas-panel__note">
            <Icon icon={Info} size="sm" />
            <span>{t('updates.notes.incomplete')}</span>
          </p>
          <div className="mas-panel__actions">
            <Button size="sm" icon={ExternalLink} onClick={onOpenReleasePage}>
              {t('updates.releasePage')}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

function NoteBlock({
  block,
  underVersion,
  onOpenLink,
}: {
  readonly block: ReleaseNoteBlock
  readonly underVersion: boolean
  readonly onOpenLink: (link: number) => void
}) {
  switch (block.kind) {
    case 'heading':
      return createElement(
        noteHeadingTag(block.level, underVersion),
        { className: 'mas-notes__heading', 'data-level': block.level },
        <Inlines inlines={block.inlines} onOpenLink={onOpenLink} />,
      )
    case 'paragraph':
      return (
        <p className="mas-notes__paragraph">
          <Inlines inlines={block.inlines} onOpenLink={onOpenLink} />
        </p>
      )
    case 'list': {
      const items = block.items.map((item, index) => (
        <li key={index}>
          <Inlines inlines={item} onOpenLink={onOpenLink} />
        </li>
      ))
      return block.ordered ? <ol className="mas-notes__list">{items}</ol> : <ul className="mas-notes__list">{items}</ul>
    }
    case 'code':
      return (
        <pre className="mas-notes__pre">
          <code>{block.text}</code>
        </pre>
      )
  }
}

function Inlines({
  inlines,
  onOpenLink,
}: {
  readonly inlines: readonly ReleaseNoteInline[]
  readonly onOpenLink: (link: number) => void
}) {
  return (
    <>
      {inlines.map((inline, index) => (
        <Inline key={index} inline={inline} onOpenLink={onOpenLink} />
      ))}
    </>
  )
}

function Inline({
  inline,
  onOpenLink,
}: {
  readonly inline: ReleaseNoteInline
  readonly onOpenLink: (link: number) => void
}) {
  const { t } = useTranslation('settings')
  switch (inline.kind) {
    case 'text':
      return <BreakableText text={inline.text} />
    case 'code':
      return <code className="mas-notes__code">{inline.text}</code>
    case 'strong':
      return (
        <strong>
          <BreakableText text={inline.text} />
        </strong>
      )
    case 'emphasis':
      return (
        <em>
          <BreakableText text={inline.text} />
        </em>
      )
    case 'link':
      return (
        // A button that flows like text: a <button> is an atomic box that would leave its brackets
        // and the full stop after it alone on a line.
        <span
          role="button"
          tabIndex={0}
          className="mas-notes__link"
          onClick={() => onOpenLink(inline.link)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            onOpenLink(inline.link)
          }}
        >
          <BreakableText className="mas-notes__link-text" text={inline.text} />{' '}
          <span className="mas-notes__host">
            <BreakableText text={t('updates.notes.host', { host: inline.host })} />
          </span>
        </span>
      )
  }
}
