// Release notes as plain text (wave 10, section 6.5): electron-updater hands over HTML for GitHub
// releases; the window only ever receives text, never markup.

export type RawReleaseNotes =
  string | readonly { readonly version?: string; readonly note?: string | null }[] | null | undefined

const MAX_LENGTH = 20_000

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '-',
  mdash: '-',
  hellip: '...',
}

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith('#')) {
      const code = name[1]?.toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    }
    return ENTITIES[name.toLowerCase()] ?? whole
  })
}

/** Markup removed first, entities decoded last: an escaped tag stays text and is never markup again. */
export function htmlToPlainText(html: string): string {
  const text = html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<p\b[^>]*>/gi, '\n')
    .replace(/<(br|\/p|\/div|\/h[1-6]|\/ul|\/ol|\/tr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
  return decode(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function releaseNotesToText(notes: RawReleaseNotes): string {
  if (notes === null || notes === undefined) return ''
  const html =
    typeof notes === 'string'
      ? notes
      : notes
          .map((entry) => [entry.version === undefined ? '' : `<p>${entry.version}</p>`, entry.note ?? ''].join(''))
          .join('\n')
  const text = htmlToPlainText(html)
  return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH - 1)}…` : text
}
