// What a line of a collection's history says, in the user's language (audit UI-02): the engine
// writes its facts as a code and values (mas.history 1.1, HISTORY_SUMMARY_CODES), which the window
// turns into keys of the collections namespace. A line without a code (written before 1.1), with a
// code this window does not know, or whose values are not the expected ones is the engine's own
// sentence, in English, shown as the engine's detail under a translated label.
import { type HistoryEntry, type HistorySummaryCode, ID_MAPPING_SOURCES, UPDATE_MODES } from '@mas/contracts'
import { type TFunction } from 'i18next'
import { type Line } from './generationLogic.ts'
import { lineText } from './reasonText.ts'

export type HistoryText =
  /** The head of the line, then its counts and remarks (none when nothing changed). */
  | { readonly kind: 'lines'; readonly head: Line; readonly parts: readonly Line[] }
  /** The engine's sentence, as it is. */
  | { readonly kind: 'engine'; readonly message: string }

type Params = NonNullable<HistoryEntry['summaryParams']>

const line = (key: string, values: Record<string, string | number> = {}): Line => ({ key, values })

const text = (params: Params, name: string): string | null => {
  const value = params[name]
  return typeof value === 'string' && value.length > 0 ? value : null
}

const count = (params: Params, name: string): number | null => {
  const value = params[name]
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null
}

/** The counts named, in this order, each with its key; null when one is missing. Zeros are left out. */
function counts(params: Params, names: readonly string[]): Line[] | null {
  const parts: Line[] = []
  for (const name of names) {
    const value = count(params, name)
    if (value === null) return null
    if (value > 0) parts.push(line(`historySummary.part.${name}`, { count: value }))
  }
  return parts
}

const RENDER_COUNTS = ['new', 'updated', 'removed', 'failed'] as const
const INTEGRATION_COUNTS = ['added', 'replaced', 'removed', 'failed', 'rejected', 'pending'] as const
const INTEGRATION_MODES: ReadonlySet<string> = new Set(UPDATE_MODES)
const MAPPING_SOURCES: ReadonlySet<string> = new Set(ID_MAPPING_SOURCES)
/** The counts of an `environment` line and their keys: packs added, removed and moved, not images. */
const ENVIRONMENT_COUNTS = [
  ['added', 'packsAdded'],
  ['removed', 'packsRemoved'],
  ['moved', 'packsMoved'],
] as const
/**
 * Wave U6B (D-219): an `environment` line whose mods changed also carries `mods` (how many now),
 * `modsAdded` and `modsRemoved`. None of them: no part (a line of packs only); some missing or not
 * counts: null, and the engine's sentence is shown.
 */
function modParts(params: Params): Line[] | null {
  const names = ['mods', 'modsAdded', 'modsRemoved'] as const
  if (names.every((name) => !Object.hasOwn(params, name))) return []
  const mods = count(params, 'mods')
  const added = count(params, 'modsAdded')
  const removed = count(params, 'modsRemoved')
  if (mods === null || added === null || removed === null) return null
  return [
    mods === 0 ? line('historySummary.part.modsNone') : line('historySummary.part.mods', { count: mods }),
    ...(added === 0 ? [] : [line('historySummary.part.modsAdded', { count: added })]),
    ...(removed === 0 ? [] : [line('historySummary.part.modsRemoved', { count: removed })]),
  ]
}

/** Said when a render or an integration changed nothing. */
const NOTHING = line('historySummary.part.nothing')

type Builder = (params: Params) => HistoryText | null

const lines = (head: Line, parts: readonly Line[]): HistoryText => ({ kind: 'lines', head, parts })

/** A render of the collection staged: its version and its counts. */
const rendered =
  (code: 'generation' | 'preview' | 'regeneration'): Builder =>
  (params) => {
    const version = text(params, 'version')
    const parts = counts(params, RENDER_COUNTS)
    if (version === null || parts === null) return null
    return lines(line(`historySummary.head.${code}`, { version }), parts.length === 0 ? [NOTHING] : parts)
  }

const mapping =
  (code: 'mapping-added' | 'mapping-removed'): Builder =>
  (params) => {
    const from = text(params, 'from')
    const to = text(params, 'to')
    const source = text(params, 'source')
    if (from === null || to === null || source === null || !MAPPING_SOURCES.has(source)) return null
    const note = text(params, 'note')
    const key = code === 'mapping-added' ? 'mappingAdded' : 'mappingRemoved'
    return lines(line(`historySummary.head.${key}`, { from, to }), [
      line(`historySummary.source.${source}`),
      ...(note === null ? [] : [line('historySummary.part.note', { note })]),
    ])
  }

const BUILDERS: { readonly [C in HistorySummaryCode]: Builder } = {
  generation: rendered('generation'),
  preview: rendered('preview'),
  regeneration: rendered('regeneration'),
  integration: (params) => {
    const mode = text(params, 'mode')
    const version = text(params, 'version')
    const parts = counts(params, INTEGRATION_COUNTS)
    const frozen = params.frozen
    if (mode === null || !INTEGRATION_MODES.has(mode) || version === null || parts === null) return null
    if (frozen !== undefined && typeof frozen !== 'boolean') return null
    return lines(line(`historySummary.head.integration.${mode}`, { version }), [
      ...(parts.length === 0 ? [NOTHING] : parts),
      ...(frozen === true ? [line('historySummary.part.frozen')] : []),
    ])
  },
  discard: (params) => {
    const version = text(params, 'version')
    const files = count(params, 'files')
    if (version === null || files === null) return null
    return lines(line('historySummary.head.discard', { version }), [
      line('historySummary.part.files', { count: files }),
      line('historySummary.part.collectionUntouched'),
    ])
  },
  verification: (params) => {
    const elements = count(params, 'elements')
    const files = count(params, 'files')
    const findings = count(params, 'findings')
    if (elements === null || files === null || findings === null) return null
    return lines(
      findings === 0
        ? line('historySummary.head.verificationClean')
        : line('historySummary.head.verification', { count: findings }),
      [
        line('historySummary.part.elements', { count: elements }),
        line('historySummary.part.checkedFiles', { count: files }),
      ],
    )
  },
  'mapping-added': mapping('mapping-added'),
  'mapping-removed': mapping('mapping-removed'),
  // Wave U6A (D-216): the resource packs changed; packs is how many the collection now renders with.
  environment: (params) => {
    const packs = count(params, 'packs')
    const changes = ENVIRONMENT_COUNTS.map(([name, key]) => [count(params, name), key] as const)
    if (packs === null || changes.some(([value]) => value === null)) return null
    const mods = modParts(params)
    if (mods === null) return null
    return lines(
      packs === 0
        ? line('historySummary.head.environmentNone')
        : line('historySummary.head.environment', { count: packs }),
      [
        ...changes.flatMap(([value, key]) =>
          value === null || value === 0 ? [] : [line(`historySummary.part.${key}`, { count: value })],
        ),
        ...mods,
      ],
    )
  },
}

const isKnown = (code: string): code is HistorySummaryCode => Object.hasOwn(BUILDERS, code)

/** The words of a line of history: from its code when this window knows it, else the engine's sentence. */
export function historyText(entry: HistoryEntry): HistoryText {
  const code = entry.summaryCode
  if (code !== undefined && isKnown(code)) {
    const built = BUILDERS[code](entry.summaryParams ?? {})
    if (built !== null) return built
  }
  return { kind: 'engine', message: entry.summary }
}

type EnvironmentChanges = readonly {
  readonly at: string
  readonly revision: number
  readonly changes: readonly HistoryEntry[]
}[]

/**
 * Wave U7 (D-239): the `environment` lines written since the previous rendering line, shown under a
 * rendering line (`generation`, `preview`, `regeneration`) of the history; empty for any other line and
 * for a rendering line after which nothing changed. The engine names the rendering line by its date and
 * revision.
 */
export function environmentChangesFor(changes: EnvironmentChanges, entry: HistoryEntry): readonly HistoryEntry[] {
  const code = entry.summaryCode ?? entry.operation
  if (code !== 'generation' && code !== 'preview' && code !== 'regeneration') return []
  return changes.find((item) => item.at === entry.at && item.revision === entry.revision)?.changes ?? []
}

/** A line of history as one sentence: its head, then its parts as a list of the language ("a, b, c"; "a, b et c"). */
export function historySentence(t: TFunction, language: string, text: Extract<HistoryText, { kind: 'lines' }>): string {
  const head = lineText(t, text.head)
  if (text.parts.length === 0) return head
  const parts = new Intl.ListFormat(language, { style: 'short', type: 'unit' }).format(
    text.parts.map((part) => lineText(t, part)),
  )
  return t('collections:historySummary.withParts', { head, parts })
}
