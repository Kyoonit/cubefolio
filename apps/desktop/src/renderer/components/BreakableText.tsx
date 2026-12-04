// A path, an id, a file name or a key: text without spaces that must still wrap in a narrow box.
// A word never splits over two lines (docs/UI_DESIGN.md), so the line may only break right after a
// separator (`\`, `/`, `-`, `.`, `_`, `:`): `<wbr>` marks each of these places.
import { Fragment, type ReactNode } from 'react'
import { classNames } from './classNames.ts'

const SEPARATOR_RUN = /[\\/\-._:]+/g

/** The pieces of `text`, each ending after its separators: `a\b-c` → `a\`, `b-`, `c`. */
export function breakablePieces(text: string): string[] {
  const pieces: string[] = []
  let start = 0
  for (const match of text.matchAll(SEPARATOR_RUN)) {
    const end = match.index + match[0].length
    if (end < text.length) {
      pieces.push(text.slice(start, end))
      start = end
    }
  }
  pieces.push(text.slice(start))
  return pieces
}

export interface BreakableTextProps {
  readonly text: string
  readonly className?: string
  /** Shows the text in the monospaced face (`.mas-mono`). */
  readonly mono?: boolean
}

export function BreakableText({ text, className, mono = false }: BreakableTextProps) {
  const pieces = breakablePieces(text)
  return (
    <span className={classNames('mas-breakable', mono && 'mas-mono', className)}>
      {pieces.map((piece, index) => (
        <Fragment key={index}>
          {index === 0 ? null : <wbr />}
          {piece}
        </Fragment>
      ))}
    </span>
  )
}

/** `node` with its break places marked when it is plain text (a path, an id); other content as is. */
export function breakable(node: ReactNode): ReactNode {
  return typeof node === 'string' ? <BreakableText text={node} /> : node
}
