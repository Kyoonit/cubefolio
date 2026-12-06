// The words of the dialog that confirms the deletion of a collection (D-243): what goes to the
// Recycle Bin, what stays, and that a historical collection's record goes with it. Pure, so that the
// unit tests read the same lines the dialog shows.
import { type CollectionKind } from '@mas/contracts'
import { type TFunction } from 'i18next'

export interface DeletionSubject {
  readonly name: string
  readonly kind: CollectionKind
  /** null when collection.json cannot be read. */
  readonly frozen: boolean | null
  readonly version: string | null
  /** The absolute folder, as the engine gave it. */
  readonly folder: string
  /** Integrated images (index.json); null before the first integration or when unknown. */
  readonly elements: number | null
}

export interface DeletionLines {
  readonly title: string
  readonly description: string
  readonly affects: readonly string[]
  readonly untouched: readonly string[]
}

export function deletionLines(t: TFunction, subject: DeletionSubject): DeletionLines {
  const key = (name: string, values: Record<string, unknown> = {}) => t(`forms.delete.${name}`, values)
  const historical = subject.kind === 'historical' && subject.frozen === true
  return {
    title: key('title', { name: subject.name }),
    description: key('description'),
    affects: [
      key('folder', { folder: subject.folder }),
      subject.elements === null || subject.elements === 0
        ? key('noImages')
        : key('images', { count: subject.elements }),
      ...(historical
        ? [key('historical', { version: subject.version ?? '' })]
        : subject.frozen === true
          ? [key('frozen')]
          : []),
      key('listed'),
      key('kept'),
    ],
    untouched: [key('exports'), key('others'), key('restore')],
  }
}
