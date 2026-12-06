// A path, an id, a file name or a key: text without spaces that must still wrap in a narrow box.
// A word never splits over two lines (docs/UI_DESIGN.md), so the line may only break right after a
// separator (`\`, `/`, `-`, `.`, `_`, `:`): `<wbr>` marks each of these places.
import { Fragment, type CSSProperties, type ReactNode } from 'react'
import { prosePieces } from './breakableProse.ts'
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
  /**
   * For monospaced text in a query container (`container-type: inline-size`): the font shrinks so
   * that the longest piece fits the container's width (less `--mas-fit-room`), never grows. A long id
   * without separators (`22w13oneblockatatime`) then stays whole on a narrow window.
   */
  readonly fit?: boolean
}

export function BreakableText({ text, className, mono = false, fit = false }: BreakableTextProps) {
  const pieces = breakablePieces(text)
  const longest = Math.max(...pieces.map((piece) => piece.length))
  return (
    <span
      className={classNames('mas-breakable', mono && 'mas-mono', fit && 'mas-breakable--fit', className)}
      style={fit ? ({ '--mas-fit-chars': String(longest) } as CSSProperties) : undefined}
    >
      {pieces.map((piece, index) => (
        <Fragment key={index}>
          {index === 0 ? null : <wbr />}
          {piece}
        </Fragment>
      ))}
    </span>
  )
}

/**
 * Prose that holds paths or ids (U6B R-3): its words stay whole, its paths and ids may break after their
 * separators only, so a long texture path wraps inside a narrow card instead of widening the page.
 */
export function BreakableProse({ text }: { readonly text: string }) {
  return (
    <>
      {prosePieces(text).map((piece, index) =>
        piece.path ? <BreakableText key={index} text={piece.text} /> : <Fragment key={index}>{piece.text}</Fragment>,
      )}
    </>
  )
}

/** `node` with its break places marked when it is plain text (a path, an id); other content as is. */
export function breakable(node: ReactNode): ReactNode {
  return typeof node === 'string' ? <BreakableText text={node} /> : node
}
