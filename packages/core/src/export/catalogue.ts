// catalogue.html of an export (docs/ASSET_FORMAT.md, C.2): one self-contained
// page of thumbnails. Styles and script are inline (allowed by the page's content security policy
// through their hashes), nothing is loaded from elsewhere (no remote font, no address of another
// site), the images are named by relative paths and load lazily. Search by name and identifier,
// filter by type, a checkerboard behind each image, light and dark themes, texts in English (D-134).
// Owner's rules (docs/UI_DESIGN.md): no focus outline and no
// focus indicator of any kind, and nothing scrolls inside the page at any width.
import { createHash } from 'node:crypto'
import { type AssetCategory, type AssetType, type RenderType } from '@mas/contracts'

export interface CatalogueItem {
  readonly key: string
  readonly id: string
  /** English name. */
  readonly name: string
  readonly type: AssetType
  readonly render: RenderType
  readonly category: AssetCategory
  readonly variant: string | null
  /** Relative to the export folder, with '/'. */
  readonly path: string
  readonly width: number
  readonly height: number
}

export interface CatalogueInput {
  /** Name of the collection. */
  readonly title: string
  readonly minecraftVersion: string
  /** ISO date of the export. */
  readonly generatedAt: string
  /** In the order of the index. */
  readonly items: readonly CatalogueItem[]
}

/** Images up to this side are drawn with sharp pixels when enlarged. */
const PIXELATED_UP_TO = 128

const TYPE_ORDER: readonly AssetType[] = ['block', 'item', 'entity']

const STRINGS = {
  generated: 'Generated',
  search: 'Search',
  placeholder: 'Name or identifier',
  types: 'Type',
  all: 'All',
  block: 'Blocks',
  item: 'Items',
  entity: 'Entities',
  'render-inventory': 'Inventory icon',
  'render-blockstate': 'Block view',
  'render-entity': 'Entity portrait',
  allShown: '{total} elements',
  someShown: '{shown} of {total} elements',
  empty: 'No element matches the search.',
} as const

const STYLE = String.raw`
:root {
  color-scheme: light dark;
  --bg: #f4f5f7;
  --surface: #ffffff;
  --text: #17191e;
  --muted: #555c69;
  --line: #d6dae0;
  --hover: #9aa1ad;
  --accent: #2b62c9;
  --accent-text: #ffffff;
  --check-a: #ffffff;
  --check-b: #dfe3e8;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #111316;
    --surface: #1a1d22;
    --text: #e9ebee;
    --muted: #a4abb6;
    --line: #2f343c;
    --hover: #5d6470;
    --accent: #7aa5ff;
    --accent-text: #0b1322;
    --check-a: #2b2f36;
    --check-b: #23262c;
  }
}
*, *::before, *::after { box-sizing: border-box; }
html {
  -webkit-tap-highlight-color: transparent;
  -webkit-text-size-adjust: 100%;
  text-size-adjust: 100%;
  background: var(--bg);
}
:focus, :focus-visible { outline: none; }
[hidden] { display: none !important; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font: 1rem/1.45 system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
}
.page { max-width: 120rem; margin: 0 auto; padding: 1rem; }
h1 { margin: 0; font-size: 1.5rem; line-height: 1.25; overflow-wrap: anywhere; }
.meta { margin: 0.25rem 0 0; color: var(--muted); font-size: 0.875rem; overflow-wrap: anywhere; }
.tools {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 0.75rem;
  margin: 1rem 0 0.75rem;
  padding: 0.5rem 0;
  background: var(--bg);
}
@media (min-width: 48rem) and (min-height: 40rem) {
  .tools { position: sticky; top: 0; z-index: 1; }
}
.search {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  flex: 1 1 16rem;
  min-width: 0;
  color: var(--muted);
  font-size: 0.875rem;
}
.search input {
  width: 100%;
  min-width: 0;
  margin: 0;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--line);
  border-radius: 0.5rem;
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-size: 1rem;
}
.types { display: flex; flex-wrap: wrap; gap: 0.5rem; min-width: 0; }
.types button {
  margin: 0;
  padding: 0.375rem 0.875rem;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-size: 0.875rem;
  cursor: pointer;
}
.types button:hover { border-color: var(--hover); }
.types button[aria-pressed="true"] { border-color: var(--accent); background: var(--accent); color: var(--accent-text); }
.count { font-variant-numeric: tabular-nums; }
.status { margin: 0 0 0.75rem; color: var(--muted); font-size: 0.875rem; }
.empty { margin: 2rem 0; color: var(--muted); text-align: center; }
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 9rem), 1fr));
  gap: 0.75rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.card {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  min-width: 0;
  padding: 0.5rem;
  border: 1px solid var(--line);
  border-radius: 0.75rem;
  background: var(--surface);
  content-visibility: auto;
  contain-intrinsic-size: auto 15rem;
}
.tile {
  position: relative;
  aspect-ratio: 1 / 1;
  border-radius: 0.5rem;
  background-color: var(--check-a);
  background-image: repeating-conic-gradient(var(--check-b) 0 25%, transparent 0 50%);
  background-size: 1rem 1rem;
}
.tile img { position: absolute; inset: 0; display: block; width: 100%; height: 100%; object-fit: contain; }
.tile img.px { image-rendering: pixelated; }
.name { margin: 0.25rem 0 0; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
.id {
  margin: 0;
  color: var(--muted);
  font: 0.8125rem/1.35 ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace;
  overflow-wrap: anywhere;
}
.facts { margin: 0; color: var(--muted); font-size: 0.75rem; overflow-wrap: anywhere; }
`

function script(): string {
  // JSON in a script: "<" written as < so that no text of it can end the element.
  const strings = JSON.stringify({ allShown: STRINGS.allShown, someShown: STRINGS.someShown }).replaceAll(
    '<',
    '\\u003c',
  )
  return String.raw`
(() => {
  'use strict';
  const t = ${strings};
  const lang = 'en';
  const number = new Intl.NumberFormat(lang);
  for (const element of document.querySelectorAll('.count')) element.textContent = number.format(Number(element.dataset.n));
  const time = document.querySelector('time[datetime]');
  if (time !== null) {
    const date = new Date(time.dateTime);
    if (!Number.isNaN(date.getTime())) {
      time.textContent = new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeStyle: 'short' }).format(date);
    }
  }
  const cards = Array.from(document.querySelectorAll('.card'));
  const texts = cards.map((card) => card.dataset.search || '');
  const types = cards.map((card) => card.dataset.type);
  const input = document.getElementById('search');
  const buttons = Array.from(document.querySelectorAll('[data-filter]'));
  const status = document.getElementById('status');
  const empty = document.getElementById('empty');
  const fold = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const fill = (template, values) => template.replace(/\{(\w+)\}/g, (_, name) => values[name]);
  let type = '';
  const apply = () => {
    const terms = fold(input.value).split(/\s+/).filter((term) => term !== '');
    let shown = 0;
    for (let i = 0; i < cards.length; i++) {
      const match = (type === '' || types[i] === type) && terms.every((term) => texts[i].includes(term));
      if (cards[i].hidden === match) cards[i].hidden = !match;
      if (match) shown++;
    }
    const total = number.format(cards.length);
    status.textContent = shown === cards.length
      ? fill(t.allShown, { total })
      : fill(t.someShown, { shown: number.format(shown), total });
    empty.hidden = shown !== 0;
  };
  let timer = 0;
  const delay = cards.length > 3000 ? 120 : 0;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(apply, delay);
  });
  for (const button of buttons) {
    button.addEventListener('click', () => {
      type = button.dataset.filter;
      for (const other of buttons) other.setAttribute('aria-pressed', String(other === button));
      apply();
    });
  }
  apply();
})();
`
}

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

/** Text and attribute values: & < > " ' escaped. */
function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c)
}

/** Text compared by the search: accents removed, lower case (as `fold` in the page). */
function fold(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/** The src of an image: a relative path, each segment percent-encoded. */
function imageUrl(path: string): string {
  const segments = path.split('/')
  if (path.startsWith('/') || path.includes('\\') || segments.some((s) => s === '' || s === '.' || s === '..')) {
    throw new RangeError(`Not a relative image path of the export: ${JSON.stringify(path)}.`)
  }
  return segments.map((segment) => encodeURIComponent(segment)).join('/')
}

function dimension(value: number): string {
  if (!Number.isInteger(value) || value < 1) throw new RangeError(`Invalid image dimension ${String(value)}.`)
  return String(value)
}

function card(item: CatalogueItem): string {
  const width = dimension(item.width)
  const height = dimension(item.height)
  const sharp = Math.max(item.width, item.height) <= PIXELATED_UP_TO ? ' class="px"' : ''
  const shownKey = item.key.startsWith(`${item.render}/`) ? item.key.slice(item.render.length + 1) : item.key
  return [
    `<li class="card" data-type="${escapeHtml(item.type)}" data-render="${escapeHtml(item.render)}" data-search="${escapeHtml(fold(`${item.name} ${item.key}`))}">`,
    `<div class="tile"><img src="${escapeHtml(imageUrl(item.path))}" alt="" loading="lazy" decoding="async" width="${width}" height="${height}"${sharp}></div>`,
    `<p class="name">${escapeHtml(item.name)}</p>`,
    `<p class="id">${escapeHtml(shownKey)}</p>`,
    `<p class="facts"><span>${escapeHtml(STRINGS[`render-${item.render}`])}</span> · ${width} × ${height} px</p>`,
    '</li>',
  ].join('')
}

function hash(text: string): string {
  return `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`
}

/**
 * The page: self-contained (no external resource), images by relative path, every value of the
 * input escaped. Throws a RangeError for an image path that is not relative or a bad dimension.
 */
export function catalogueHtml(input: CatalogueInput): string {
  const { title, minecraftVersion, generatedAt, items } = input
  const counts = new Map<AssetType, number>()
  for (const item of items) counts.set(item.type, (counts.get(item.type) ?? 0) + 1)
  const filters = [
    `<button type="button" data-filter="" aria-pressed="true"><span>${STRINGS.all}</span> <span class="count" data-n="${items.length}">${items.length}</span></button>`,
    ...TYPE_ORDER.filter((type) => (counts.get(type) ?? 0) > 0).map((type) => {
      const count = counts.get(type) ?? 0
      return `<button type="button" data-filter="${type}" aria-pressed="false"><span>${STRINGS[type]}</span> <span class="count" data-n="${count}">${count}</span></button>`
    }),
  ]
  const code = script()
  const policy = [
    "default-src 'none'",
    "img-src 'self' file: data:",
    `style-src ${hash(STYLE)}`,
    `script-src ${hash(code)}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    // Written as is: the policy holds no double quote, no < and no & (hashes are base64).
    `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
    '<meta name="color-scheme" content="light dark">',
    '<meta name="generator" content="Cubefolio">',
    `<title>${escapeHtml(title)} · Minecraft ${escapeHtml(minecraftVersion)}</title>`,
    `<style>${STYLE}</style>`,
    '</head>',
    '<body>',
    '<div class="page">',
    '<header>',
    `<h1>${escapeHtml(title)}</h1>`,
    `<p class="meta">Minecraft ${escapeHtml(minecraftVersion)} · <span>${STRINGS.generated}</span> <time datetime="${escapeHtml(generatedAt)}">${escapeHtml(generatedAt)}</time></p>`,
    '</header>',
    '<div class="tools" role="search">',
    `<label class="search"><span>${STRINGS.search}</span><input id="search" type="search" autocomplete="off" spellcheck="false" placeholder="${STRINGS.placeholder}"></label>`,
    `<div class="types" role="group" aria-labelledby="types-label"><span id="types-label" hidden>${STRINGS.types}</span>${filters.join('')}</div>`,
    '</div>',
    '<main>',
    `<p class="status" id="status" aria-live="polite">${items.length} elements</p>`,
    `<p class="empty" id="empty" hidden>${STRINGS.empty}</p>`,
    `<ul class="grid">${items.map(card).join('\n')}</ul>`,
    '</main>',
    '</div>',
    `<script>${code}</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n')
}
