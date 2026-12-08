// Release notes of the offered update (wave U2): the safe Markdown subset, the HTML of GitHub's
// release feed, the choice of versions, the link rule and the bounds. Every output is checked
// against ReleaseNotesSchema, adversarial inputs included.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  RELEASE_NOTES_LIMITS,
  ReleaseNotesSchema,
  type ReleaseNoteBlock,
  type ReleaseNoteInline,
} from '@mas/contracts/ipc'
import {
  parseReleaseNotes,
  safeNoteLink,
  type ParsedReleaseNotes,
  type RawReleaseNotes,
} from '../../../src/main/updater/releaseNotes.ts'

const ROOT = join(import.meta.dirname, '..', '..', '..', '..', '..')

function inlinesOf(block: ReleaseNoteBlock): ReleaseNoteInline[] {
  if (block.kind === 'code') return []
  return block.kind === 'list' ? block.items.flat() : block.inlines
}

/** parseReleaseNotes, its output checked: the schema, a link list per version, every link number in it. */
function parse(raw: RawReleaseNotes, installed = '1.0.0', offered = '1.1.0'): ParsedReleaseNotes {
  const parsed = parseReleaseNotes(raw, installed, offered)
  ReleaseNotesSchema.parse(parsed.notes)
  expect([...parsed.links.keys()]).toEqual(parsed.notes.entries.map((entry) => entry.version))
  for (const entry of parsed.notes.entries) {
    const links = parsed.links.get(entry.version) ?? []
    expect(links.length).toBeLessThanOrEqual(RELEASE_NOTES_LIMITS.links)
    for (const address of links) expect(safeNoteLink(address)?.url).toBe(address)
    for (const inline of entry.blocks.flatMap(inlinesOf)) {
      if (inline.kind !== 'link') continue
      expect(inline.link).toBeLessThan(links.length)
      expect(safeNoteLink(links[inline.link]!)?.host).toBe(inline.host)
    }
  }
  return parsed
}

/** The blocks of one Markdown note (the release chain's array form). */
function blocks(note: string): ReleaseNoteBlock[] {
  const parsed = parse([{ version: '1.1.0', note }])
  return parsed.notes.entries[0]?.blocks ?? []
}

function only(note: string): ReleaseNoteInline[] {
  const [block] = blocks(note)
  expect(block?.kind).toBe('paragraph')
  return block === undefined ? [] : inlinesOf(block)
}

const plain = (inlines: readonly ReleaseNoteInline[]): string => inlines.map((inline) => inline.text).join('')

/** The body of the `## [` section of CHANGELOG.md that starts at `start`, as the release chain cuts a section. */
function sectionAt(changelog: string, start: number): string {
  expect(start).toBeGreaterThanOrEqual(0)
  const body = changelog.slice(changelog.indexOf('\n', start) + 1)
  const next = body.search(/^## \[/m)
  return (next < 0 ? body : body.slice(0, next)).trim()
}

/**
 * The body of `## [Unreleased]` in CHANGELOG.md or, when a release has just emptied it, of the newest
 * version's section: the notes that release published.
 */
function currentNotes(changelog: string): string {
  const unreleased = sectionAt(changelog, changelog.indexOf('## [Unreleased]'))
  return unreleased !== '' ? unreleased : sectionAt(changelog, changelog.search(/^## \[\d/m))
}

/** A copy of the [Unreleased] section as it stood when the parser was written (CRLF-free, 2-space continuations). */
const CHANGELOG_SECTION = `### Changed

- A collection's folder now follows its name: renaming a collection moves its folder, and a new
  collection or a copy gets a folder named after its name. The rename shows the folder it will
  give, refuses a folder already used (with a free name offered in one click), says so when
  Windows keeps the folder open, and is finished or undone at the next opening if it is cut. The
  library file moves to format 1.1; an older library keeps its folders until each rename.
- The explorer keeps the preview of the selected element always in view and fully visible; its
  details follow in the page. The collection, search and gallery controls sit on one aligned row.
- Dialogs lock the page behind them, close on a click outside, and give the focus back to what
  opened them. The keyboard shortcuts are shown in columns.
- Snapshots are listed again in Versions and in the new-collection wizard with **Show the
  snapshots**, marked not supported.
- No word is broken across two lines any more, at any window width or text size.

### Removed

- The last traces of the former language choice. The window stays English only.

### Development

- A light local test suite (\`npm test\`): unit tests and layout checks of the window on the
  simulated engine (D-138).`

describe('release notes from CHANGELOG.md', () => {
  it('reads a section with headings, lists, continuation lines, bold and code', () => {
    const result = blocks(CHANGELOG_SECTION)
    expect(result.map((block) => block.kind)).toEqual(['heading', 'list', 'heading', 'list', 'heading', 'list'])
    expect(result[0]).toEqual({ kind: 'heading', level: 3, inlines: [{ kind: 'text', text: 'Changed' }] })
    const changed = result[1]
    if (changed?.kind !== 'list') throw new Error('a list was expected')
    expect(changed.ordered).toBe(false)
    expect(changed.items).toHaveLength(5)
    expect(plain(changed.items[0]!)).toMatch(/^A collection's folder now follows its name: .* until each rename\.$/)
    expect(plain(changed.items[0]!)).toContain('a new collection or a copy')
    expect(changed.items[3]).toEqual([
      { kind: 'text', text: 'Snapshots are listed again in Versions and in the new-collection wizard with ' },
      { kind: 'strong', text: 'Show the snapshots' },
      { kind: 'text', text: ', marked not supported.' },
    ])
    const development = result[5]
    if (development?.kind !== 'list') throw new Error('a list was expected')
    expect(development.items[0]).toEqual([
      { kind: 'text', text: 'A light local test suite (' },
      { kind: 'code', text: 'npm test' },
      { kind: 'text', text: '): unit tests and layout checks of the window on the simulated engine (D-138).' },
    ])
  })

  it('reads the real [Unreleased] section of CHANGELOG.md, or the newest version when it is empty', () => {
    const section = currentNotes(readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8'))
    const parsed = parse([{ version: '1.1.0', note: section }])
    expect(parsed.notes.truncated).toBe(false)
    const result = parsed.notes.entries[0]!.blocks
    expect(result.length).toBeGreaterThan(0)
    expect(['heading', 'paragraph']).toContain(result[0]?.kind)
    for (const inline of result.flatMap(inlinesOf)) {
      expect(inline.text).not.toMatch(/\n|\*\*|^- /)
      if (inline.kind !== 'code') expect(inline.text).not.toContain('`')
    }
  })
})

describe('choice of versions', () => {
  const notes = [
    { version: '1.3.0', note: 'Too new.' },
    { version: '1.1.0', note: 'Eleven.' },
    { version: 'not-a-version', note: 'Skipped.' },
    { version: '1.2.0', note: 'Twelve.' },
    { version: '1.1.0', note: 'A duplicate.' },
    { version: '1.0.0', note: 'Installed.' },
    { version: '0.9.0', note: 'Older.' },
  ]

  it('keeps the versions after the installed one up to the offered one, newest first, the first of a duplicate', () => {
    const parsed = parse(notes, '1.0.0', '1.2.0')
    expect(parsed.notes.entries.map((entry) => entry.version)).toEqual(['1.2.0', '1.1.0'])
    expect(plain(inlinesOf(parsed.notes.entries[1]!.blocks[0]!))).toBe('Eleven.')
    expect(parsed.notes.complete).toBe(true)
    expect(parsed.notes.truncated).toBe(false)
  })

  it('orders betas before their release', () => {
    const parsed = parse(
      [
        { version: '1.0.0-beta.2', note: 'b2' },
        { version: '1.0.0', note: 'release' },
        { version: '1.0.0-beta.10', note: 'b10' },
        { version: '1.0.0-beta.1', note: 'b1' },
      ],
      '1.0.0-beta.1',
      '1.0.0',
    )
    expect(parsed.notes.entries.map((entry) => entry.version)).toEqual(['1.0.0', '1.0.0-beta.10', '1.0.0-beta.2'])
    expect(parsed.notes.complete).toBe(true)
  })

  it('is not complete when no version reaches back to the installed one', () => {
    const parsed = parse(notes.slice(0, 4), '1.0.0', '1.2.0')
    expect(parsed.notes.entries.map((entry) => entry.version)).toEqual(['1.2.0', '1.1.0'])
    expect(parsed.notes.complete).toBe(false)
  })

  it('keeps every version up to the offered one when the installed version is not a release version', () => {
    const parsed = parse(notes, '0.0.0-dev', '1.2.0')
    expect(parsed.notes.entries.map((entry) => entry.version)).toEqual(['1.2.0', '1.1.0', '1.0.0', '0.9.0'])
    expect(parsed.notes.complete).toBe(false)
  })

  it('skips entries that are not objects or have no valid version, and reads a missing note as empty', () => {
    const raw = [null, 'text', 42, { note: 'no version' }, { version: 1 }, { version: '1.1.0', note: null }]
    const parsed = parse(raw as unknown as RawReleaseNotes)
    expect(parsed.notes.entries).toEqual([{ version: '1.1.0', blocks: [] }])
    expect(parsed.links.get('1.1.0')).toEqual([])
  })

  it('gives a string as the notes of the offered version alone, never complete', () => {
    const parsed = parse('Only the **latest**.', '1.0.0', '1.2.0')
    expect(parsed.notes.entries).toHaveLength(1)
    expect(parsed.notes.entries[0]!.version).toBe('1.2.0')
    expect(parsed.notes.complete).toBe(false)
  })

  it('gives nothing for null, undefined or an object', () => {
    for (const raw of [null, undefined, {} as unknown as RawReleaseNotes]) {
      const parsed = parse(raw)
      expect(parsed.notes).toEqual({ entries: [], complete: false, truncated: false })
      expect(parsed.links.size).toBe(0)
    }
  })

  it('keeps the newest 40 versions and says the rest was cut', () => {
    const raw = Array.from({ length: 60 }, (_, index) => ({ version: `1.${index + 1}.0`, note: `v${index + 1}` }))
    raw.push({ version: '1.0.0', note: 'installed' })
    const parsed = parse(raw, '1.0.0', '1.60.0')
    expect(parsed.notes.entries).toHaveLength(RELEASE_NOTES_LIMITS.entries)
    expect(parsed.notes.entries[0]!.version).toBe('1.60.0')
    expect(parsed.notes.entries.at(-1)!.version).toBe('1.21.0')
    expect(parsed.notes.truncated).toBe(true)
    expect(parsed.notes.complete).toBe(false)
  })
})

describe('Markdown blocks', () => {
  it('maps ATX headings to levels 1 to 3 and removes closing hashes', () => {
    const result = blocks('# One\n## Two ##\n### Three\n#### Four\n###### Six #\n#NoSpace\n### C# \\#')
    expect(result).toEqual([
      { kind: 'heading', level: 1, inlines: [{ kind: 'text', text: 'One' }] },
      { kind: 'heading', level: 2, inlines: [{ kind: 'text', text: 'Two' }] },
      { kind: 'heading', level: 3, inlines: [{ kind: 'text', text: 'Three' }] },
      { kind: 'heading', level: 3, inlines: [{ kind: 'text', text: 'Four' }] },
      { kind: 'heading', level: 3, inlines: [{ kind: 'text', text: 'Six' }] },
      { kind: 'paragraph', inlines: [{ kind: 'text', text: '#NoSpace' }] },
      { kind: 'heading', level: 3, inlines: [{ kind: 'text', text: 'C# #' }] },
    ])
  })

  it('joins the lines of a paragraph and separates paragraphs with blank lines', () => {
    expect(blocks('First line\nsecond line.\n\n  Another\tparagraph.  ')).toEqual([
      { kind: 'paragraph', inlines: [{ kind: 'text', text: 'First line second line.' }] },
      { kind: 'paragraph', inlines: [{ kind: 'text', text: 'Another paragraph.' }] },
    ])
  })

  it('reads ordered and unordered lists, flattens nested items and keeps loose items together', () => {
    const result = blocks(
      '- one\n  continued\n  - nested\n    deeper\n* two\n\n+ three\nlazy line\n\n1. first\n2) second\n\nAfter.',
    )
    expect(result).toEqual([
      {
        kind: 'list',
        ordered: false,
        items: [
          [{ kind: 'text', text: 'one continued' }],
          [{ kind: 'text', text: 'nested deeper' }],
          [{ kind: 'text', text: 'two' }],
          [{ kind: 'text', text: 'three lazy line' }],
        ],
      },
      {
        kind: 'list',
        ordered: true,
        items: [[{ kind: 'text', text: 'first' }], [{ kind: 'text', text: 'second' }]],
      },
      { kind: 'paragraph', inlines: [{ kind: 'text', text: 'After.' }] },
    ])
  })

  it('keeps fenced code as text, with its indentation, and never reads Markdown in it', () => {
    const result = blocks('Before\n```ts\nconst a = **1**\n  <b>x</b>\n```\n~~~\nplain ~~~ text\n~~~~\nAfter')
    expect(result).toEqual([
      { kind: 'paragraph', inlines: [{ kind: 'text', text: 'Before' }] },
      { kind: 'code', text: 'const a = **1**\n  <b>x</b>' },
      { kind: 'code', text: 'plain ~~~ text' },
      { kind: 'paragraph', inlines: [{ kind: 'text', text: 'After' }] },
    ])
    expect(blocks('```\nunclosed\n\ncode')).toEqual([{ kind: 'code', text: 'unclosed\n\ncode' }])
  })

  it('reads block quotes as plain text and draws nothing for a horizontal rule', () => {
    expect(blocks('> Quoted **text**\n> > deeper\n\n---\n\n> - a quoted item')).toEqual([
      {
        kind: 'paragraph',
        inlines: [
          { kind: 'text', text: 'Quoted ' },
          { kind: 'strong', text: 'text' },
          { kind: 'text', text: ' deeper' },
        ],
      },
      { kind: 'list', ordered: false, items: [[{ kind: 'text', text: 'a quoted item' }]] },
    ])
  })

  it('reads CRLF line ends, tabs and Unicode', () => {
    expect(blocks('### Ajouté\r\n\r\n-\tÉlément 🧱 **gras**\r\n\t- 日本語\r\n')).toEqual([
      { kind: 'heading', level: 3, inlines: [{ kind: 'text', text: 'Ajouté' }] },
      {
        kind: 'list',
        ordered: false,
        items: [
          [
            { kind: 'text', text: 'Élément 🧱 ' },
            { kind: 'strong', text: 'gras' },
          ],
          [{ kind: 'text', text: '日本語' }],
        ],
      },
    ])
  })

  it('gives no block for empty notes or notes made of white space', () => {
    for (const note of ['', '   ', '\n\n\t\n', '\r\n \r\n', '<!-- only a comment -->', '---', '#', '-']) {
      expect(blocks(note)).toEqual([])
    }
  })
})

describe('Markdown inline text', () => {
  it('reads bold, italics and code', () => {
    expect(only('A **bold** and *italic* and __strong__ and _em_ and `code`.')).toEqual([
      { kind: 'text', text: 'A ' },
      { kind: 'strong', text: 'bold' },
      { kind: 'text', text: ' and ' },
      { kind: 'emphasis', text: 'italic' },
      { kind: 'text', text: ' and ' },
      { kind: 'strong', text: 'strong' },
      { kind: 'text', text: ' and ' },
      { kind: 'emphasis', text: 'em' },
      { kind: 'text', text: ' and ' },
      { kind: 'code', text: 'code' },
      { kind: 'text', text: '.' },
    ])
  })

  it('reads code spans first, their content literal', () => {
    expect(only('`**not bold** [no](https://x.org)` then ``a ` b``')).toEqual([
      { kind: 'code', text: '**not bold** [no](https://x.org)' },
      { kind: 'text', text: ' then ' },
      { kind: 'code', text: 'a ` b' },
    ])
    expect(only('`unclosed **bold**')).toEqual([
      { kind: 'text', text: '`unclosed ' },
      { kind: 'strong', text: 'bold' },
    ])
  })

  it('reads underscores at word boundaries only', () => {
    expect(only('snake_case_name and file_name.txt stay; _this_ is italic')).toEqual([
      { kind: 'text', text: 'snake_case_name and file_name.txt stay; ' },
      { kind: 'emphasis', text: 'this' },
      { kind: 'text', text: ' is italic' },
    ])
  })

  it('flattens nested formatting into the outer kind', () => {
    expect(only('**bold *and italic* and `code`**')).toEqual([{ kind: 'strong', text: 'bold and italic and code' }])
    expect(only('***both***')).toEqual([{ kind: 'strong', text: 'both' }])
    const linked = only('[**bold** `label`](https://example.com)')
    expect(linked).toEqual([{ kind: 'link', text: 'bold label', link: 0, host: 'example.com' }])
  })

  it('keeps unmatched delimiters and 2 * 3 as text', () => {
    expect(plain(only('2 * 3 = 6, **open and *half'))).toBe('2 * 3 = 6, **open and *half')
  })

  it('reads backslash escapes and a small set of entities', () => {
    expect(
      only('\\*not italic\\* \\[x\\] &amp; &lt;b&gt; &quot;q&quot; &#39;s&#39; &#x1F600; &#65; &unknown; &nbsp;.'),
    ).toEqual([{ kind: 'text', text: '*not italic* [x] & <b> "q" \'s\' 😀 A &unknown; \u00a0.' }])
  })

  it('keeps raw HTML as text and removes HTML comments', () => {
    expect(only('<b>bold</b> <script>alert(1)</script><!-- hidden --> <img src=x onerror=alert(1)>')).toEqual([
      { kind: 'text', text: '<b>bold</b> <script>alert(1)</script> <img src=x onerror=alert(1)>' },
    ])
  })

  it('reads links, autolinks and bare https URLs, trailing punctuation left out', () => {
    const parsed = parse([
      {
        version: '1.1.0',
        note: 'See [the guide](https://Example.COM/guide "Title"), <https://example.com/a> and https://example.com/b. Also (https://example.com/c) and https://example.com/wiki/A_(b).',
      },
    ])
    const inlines = inlinesOf(parsed.notes.entries[0]!.blocks[0]!)
    expect(inlines).toEqual([
      { kind: 'text', text: 'See ' },
      { kind: 'link', text: 'the guide', link: 0, host: 'example.com' },
      { kind: 'text', text: ', ' },
      { kind: 'link', text: 'https://example.com/a', link: 1, host: 'example.com' },
      { kind: 'text', text: ' and ' },
      { kind: 'link', text: 'https://example.com/b', link: 2, host: 'example.com' },
      { kind: 'text', text: '. Also (' },
      { kind: 'link', text: 'https://example.com/c', link: 3, host: 'example.com' },
      { kind: 'text', text: ') and ' },
      { kind: 'link', text: 'https://example.com/wiki/A_(b)', link: 4, host: 'example.com' },
      { kind: 'text', text: '.' },
    ])
    expect(parsed.links.get('1.1.0')).toEqual([
      'https://example.com/guide',
      'https://example.com/a',
      'https://example.com/b',
      'https://example.com/c',
      'https://example.com/wiki/A_(b)',
    ])
  })

  it('numbers links per version from 0 and gives the same address the same number', () => {
    const parsed = parse(
      [
        { version: '1.2.0', note: '[a](https://a.org) [b](https://b.org)\n\n- [again](https://a.org)' },
        { version: '1.1.0', note: '[b](https://b.org)' },
      ],
      '1.0.0',
      '1.2.0',
    )
    const [newest, older] = parsed.notes.entries
    expect(newest!.blocks.flatMap(inlinesOf).filter((inline) => inline.kind === 'link')).toEqual([
      { kind: 'link', text: 'a', link: 0, host: 'a.org' },
      { kind: 'link', text: 'b', link: 1, host: 'b.org' },
      { kind: 'link', text: 'again', link: 0, host: 'a.org' },
    ])
    expect(older!.blocks.flatMap(inlinesOf)).toEqual([{ kind: 'link', text: 'b', link: 0, host: 'b.org' }])
    expect(parsed.links.get('1.2.0')).toEqual(['https://a.org/', 'https://b.org/'])
    expect(parsed.links.get('1.1.0')).toEqual(['https://b.org/'])
  })

  it('shows an image as its description, never as a link', () => {
    const parsed = parse([
      {
        version: '1.1.0',
        note: '![a screenshot](https://example.com/s.png) [![badge](https://x.org/b.svg)](https://x.org)',
      },
    ])
    expect(inlinesOf(parsed.notes.entries[0]!.blocks[0]!)).toEqual([
      { kind: 'text', text: 'a screenshot ' },
      { kind: 'link', text: 'badge', link: 0, host: 'x.org' },
    ])
    expect(parsed.links.get('1.1.0')).toEqual(['https://x.org/'])
  })

  it('uses the host as the text of a link without one', () => {
    expect(only('[](https://example.org/x)')).toEqual([
      { kind: 'link', text: 'example.org', link: 0, host: 'example.org' },
    ])
  })

  it('removes control characters and bidirectional overrides', () => {
    expect(plain(only('a\u0000b\u0007c\u202ed\u2066e &#x202E;f &#0;g'))).toBe('abcde \ufffdf \ufffdg')
  })
})

describe('the link rule', () => {
  const unsafe = [
    'http://example.com',
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'java\tscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///C:/Windows/System32/calc.exe',
    'mailto:someone@example.com',
    'ftp://example.com/file',
    'ms-settings:privacy',
    '/relative/path',
    '../up',
    '#anchor',
    '//evil.example/path',
    'https://user:secret@example.com/',
    'https://user@example.com/',
    'https://',
    'https:// spaced.example',
    '',
  ]

  it('keeps only https links with a host and no credentials', () => {
    expect(safeNoteLink('https://GitHub.com/Kyoonit/cubefolio/releases')).toEqual({
      url: 'https://github.com/Kyoonit/cubefolio/releases',
      host: 'github.com',
    })
    expect(safeNoteLink('https://bücher.example/')?.host).toBe('xn--bcher-kva.example')
    expect(safeNoteLink(`https://example.com/${'a'.repeat(3000)}`)).toBeNull()
    // Format characters (here removed from the notes before parsing) are refused in an address too.
    for (const address of [...unsafe, 'https://exa‮mple.com', 'https://exa​mple.com']) {
      expect(safeNoteLink(address), address).toBeNull()
    }
  })

  it('turns every unsafe Markdown link into its text', () => {
    for (const address of unsafe) {
      const parsed = parse([{ version: '1.1.0', note: `[shown text](${address}) <${address}>` }])
      const inlines = parsed.notes.entries[0]!.blocks.flatMap(inlinesOf)
      expect(
        inlines.some((inline) => inline.kind === 'link'),
        address,
      ).toBe(false)
      expect(plain(inlines), address).toContain('shown text')
      expect(parsed.links.get('1.1.0'), address).toEqual([])
    }
  })

  it('keeps a bare http URL as text', () => {
    expect(only('Visit http://example.com/page.')).toEqual([{ kind: 'text', text: 'Visit http://example.com/page.' }])
  })

  it('turns every unsafe HTML link into its text', () => {
    for (const address of unsafe) {
      const escaped = address.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
      const parsed = parse(`<p><a href="${escaped}">shown text</a></p>`)
      const inlines = parsed.notes.entries[0]!.blocks.flatMap(inlinesOf)
      expect(inlines, address).toEqual([{ kind: 'text', text: 'shown text' }])
      expect(parsed.links.get('1.1.0'), address).toEqual([])
    }
  })
})

describe('HTML of GitHub release feed', () => {
  const html = `<h2>What&#39;s new</h2>
<div class="markdown-heading"><h3 class="heading-element">Changed</h3><a id="user-content-changed" class="anchor" aria-label="Permalink: Changed" href="#changed"><svg class="octicon" viewBox="0 0 16 16"><path d="M7.775 3.275"></path></svg></a></div>
<ul>
<li>A <strong>bold</strong> change with <code>npm test</code> and <em>care</em>.</li>
<li>See <a href="https://github.com/Kyoonit/cubefolio/pull/1">the pull request</a> &amp; <a href="javascript:alert(1)">this</a>.
<ul><li>A nested item</li></ul>
</li>
</ul>
<ol><li><p>First</p></li><li>Second<br>line</li></ol>
<pre><code class="language-sh">npm run dist
echo "&lt;done&gt;"
</code></pre>
<p>Thanks to <a class="user-mention" href="https://github.com/someone"><b>@someone</b></a>!</p>
<script>alert('never')</script><style>p { color: red }</style>
<blockquote><p>Quoted</p></blockquote>
<p>Text with &lt;b&gt;escaped&lt;/b&gt; markup.</p>`

  it('maps the structure to the same blocks and never passes markup through', () => {
    const parsed = parse(html, '1.0.0', '1.1.0')
    expect(parsed.notes.complete).toBe(false)
    expect(parsed.notes.entries[0]!.blocks).toEqual([
      { kind: 'heading', level: 2, inlines: [{ kind: 'text', text: "What's new" }] },
      { kind: 'heading', level: 3, inlines: [{ kind: 'text', text: 'Changed' }] },
      {
        kind: 'list',
        ordered: false,
        items: [
          [
            { kind: 'text', text: 'A ' },
            { kind: 'strong', text: 'bold' },
            { kind: 'text', text: ' change with ' },
            { kind: 'code', text: 'npm test' },
            { kind: 'text', text: ' and ' },
            { kind: 'emphasis', text: 'care' },
            { kind: 'text', text: '.' },
          ],
          [
            { kind: 'text', text: 'See ' },
            { kind: 'link', text: 'the pull request', link: 0, host: 'github.com' },
            { kind: 'text', text: ' & this.' },
          ],
          [{ kind: 'text', text: 'A nested item' }],
        ],
      },
      {
        kind: 'list',
        ordered: true,
        items: [[{ kind: 'text', text: 'First' }], [{ kind: 'text', text: 'Second line' }]],
      },
      { kind: 'code', text: 'npm run dist\necho "<done>"' },
      {
        kind: 'paragraph',
        inlines: [
          { kind: 'text', text: 'Thanks to ' },
          { kind: 'link', text: '@someone', link: 1, host: 'github.com' },
          { kind: 'text', text: '!' },
        ],
      },
      { kind: 'paragraph', inlines: [{ kind: 'text', text: 'Quoted' }] },
      { kind: 'paragraph', inlines: [{ kind: 'text', text: 'Text with <b>escaped</b> markup.' }] },
    ])
    expect(parsed.links.get('1.1.0')).toEqual([
      'https://github.com/Kyoonit/cubefolio/pull/1',
      'https://github.com/someone',
    ])
  })

  it('reads a string without tags as Markdown', () => {
    const parsed = parse('### Fixed\n\n- A crash, 1 < 2.')
    expect(parsed.notes.entries[0]!.blocks.map((block) => block.kind)).toEqual(['heading', 'list'])
  })

  it('reads broken HTML without failing', () => {
    for (const broken of [
      '<p>open <b>never closed',
      '<a href="https://x.org>unclosed',
      '</ul></li><li>x',
      '<<p>>',
      '<p',
    ]) {
      parse(broken)
    }
    expect(plain(parse('<li>loose item').notes.entries[0]!.blocks.flatMap(inlinesOf))).toBe('loose item')
  })
})

describe('bounds', () => {
  it('cuts a long text with an ellipsis', () => {
    const [inline] = only(`**${'a'.repeat(5000)}**`)
    expect(inline?.kind).toBe('strong')
    expect(inline?.text).toHaveLength(RELEASE_NOTES_LIMITS.text)
    expect(inline?.text.endsWith('…')).toBe(true)
    const parsed = parse([{ version: '1.1.0', note: `\`\`\`\n${'b'.repeat(5000)}\n\`\`\`` }])
    expect(parsed.notes.truncated).toBe(true)
  })

  it('never cuts between the two halves of a character', () => {
    const [inline] = only(`a${'😀'.repeat(3000)}`)
    expect(inline?.text.isWellFormed()).toBe(true)
  })

  it('keeps 300 blocks per version', () => {
    const parsed = parse([{ version: '1.1.0', note: Array.from({ length: 400 }, (_, i) => `P${i}`).join('\n\n') }])
    expect(parsed.notes.entries[0]!.blocks).toHaveLength(RELEASE_NOTES_LIMITS.blocks)
    expect(parsed.notes.truncated).toBe(true)
    const exact = parse([{ version: '1.1.0', note: Array.from({ length: 300 }, (_, i) => `P${i}`).join('\n\n') }])
    expect(exact.notes.truncated).toBe(false)
  })

  it('keeps 300 items per list and 200 pieces per item', () => {
    const items = parse([{ version: '1.1.0', note: Array.from({ length: 350 }, (_, i) => `- item ${i}`).join('\n') }])
    const [list] = items.notes.entries[0]!.blocks
    expect(list?.kind === 'list' && list.items.length).toBe(RELEASE_NOTES_LIMITS.blocks)
    expect(items.notes.truncated).toBe(true)
    const pieces = parse([{ version: '1.1.0', note: '`c` t '.repeat(150) }])
    expect(inlinesOf(pieces.notes.entries[0]!.blocks[0]!)).toHaveLength(RELEASE_NOTES_LIMITS.inlines)
    expect(pieces.notes.truncated).toBe(true)
  })

  it('keeps 200 links per version, the next ones as text', () => {
    const note = Array.from({ length: 250 }, (_, i) => `- [l${i}](https://example.com/${i})`).join('\n')
    const parsed = parse([{ version: '1.1.0', note }])
    const inlines = parsed.notes.entries[0]!.blocks.flatMap(inlinesOf)
    expect(inlines.filter((inline) => inline.kind === 'link')).toHaveLength(RELEASE_NOTES_LIMITS.links)
    expect(inlines.at(-1)).toEqual({ kind: 'text', text: 'l249' })
    expect(parsed.links.get('1.1.0')).toHaveLength(RELEASE_NOTES_LIMITS.links)
    expect(parsed.notes.truncated).toBe(true)
  })

  it('reads a very long note in part and says so', () => {
    const parsed = parse([{ version: '1.1.0', note: `${'word '.repeat(50_000)}` }])
    expect(parsed.notes.truncated).toBe(true)
  })
})

describe('pathological inputs', () => {
  const n = 100_000
  const cases: Record<string, string> = {
    stars: '*'.repeat(n),
    'spaced stars': '* '.repeat(n),
    'star words': '*a '.repeat(n / 3),
    underscores: '_a '.repeat(n / 3),
    brackets: '['.repeat(n),
    'closing brackets': ']'.repeat(n),
    'image openers': '!['.repeat(n / 2),
    'unclosed links': '[a]('.repeat(n / 4),
    'nested links': `${'['.repeat(n / 2)}x${'](https://e.org)'.repeat(n / 20)}`,
    'nested images': `${'!['.repeat(n / 4)}x${'](https://e.org/i.png)'.repeat(n / 25)}`,
    backticks: '`'.repeat(n),
    'backtick runs': '` `` ``` '.repeat(n / 10),
    'angle brackets': '<'.repeat(n),
    'unclosed autolinks': '<https://a '.repeat(n / 11),
    ampersands: '&'.repeat(n),
    'entity-like': '&#123456789'.repeat(n / 11),
    'bare URLs': 'https://'.repeat(n / 8),
    'URL with parentheses': `https://e.org/${')'.repeat(n)}`,
    quotes: '> '.repeat(n / 2),
    hashes: '#'.repeat(n),
    'list markers': '- '.repeat(n / 2),
    'nested list': Array.from({ length: 5000 }, (_, i) => `${' '.repeat(i % 400)}- item`).join('\n'),
    fences: '```\n'.repeat(n / 4),
    'spaces then text': `${' '.repeat(n)}x`,
    'code with spaces': `\`\`\`\n${' '.repeat(n)}x\n\`\`\``,
    lines: '\n'.repeat(n),
    'mixed CRLF': 'a\r\n\r'.repeat(n / 4),
    'HTML tags': '<a'.repeat(n / 2),
    'HTML quotes': '<a href="'.repeat(n / 9),
    'HTML comments': '<!--'.repeat(n / 4),
    'HTML nesting': '<ul><li><b>'.repeat(n / 11),
    'HTML pre': `<pre>${'<br>'.repeat(n / 4)}`,
    'HTML script': `<script>${'</scrip'.repeat(n / 7)}`,
  }

  for (const [name, note] of Object.entries(cases)) {
    it(`reads ${name} quickly`, () => {
      const started = performance.now()
      parse([{ version: '1.1.0', note }])
      parse(note)
      expect(performance.now() - started).toBeLessThan(1500)
    })
  }
})
