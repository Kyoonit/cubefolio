// Prose written by the engine that holds paths or ids (a resource graph reason: "missing texture
// assets/minecraft/textures/trims/items/leggings_trim_quartz.png"). Such a token has no space, so without
// break places it pushed the page past a narrow window (U6B R-3). The words stay whole; the tokens that
// are paths or ids are marked, and `BreakableProse` lets a line break only after their separators.

export interface ProsePiece {
  readonly text: string
  /** A path or an id: shown with a break place after each separator (`BreakableText`). */
  readonly path: boolean
}

/** A path (`/`, `\`) or an id (`ns:name`, `snake_case`); not a hyphenated word or a word before a colon. */
const PATH_TOKEN = /[\\/]|[\p{L}\p{N}][:_][\p{L}\p{N}]/u

/** `text` cut into runs of plain prose and single path tokens, spaces kept in the prose runs. */
export function prosePieces(text: string): ProsePiece[] {
  const pieces: ProsePiece[] = []
  let prose = ''
  for (const part of text.split(/(\s+)/)) {
    if (part === '') continue
    if (!/\s/.test(part) && PATH_TOKEN.test(part)) {
      if (prose !== '') pieces.push({ text: prose, path: false })
      prose = ''
      pieces.push({ text: part, path: true })
    } else {
      prose += part
    }
  }
  if (prose !== '') pieces.push({ text: prose, path: false })
  return pieces
}
