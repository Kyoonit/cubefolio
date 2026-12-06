// The findings of the real trial of wave U7 (lot R), window side: the filter values a newly opened
// collection does not offer are dropped (R-3); the cleaning confirmation says "downloaded again" only
// for what is downloaded, and "rendered again by the game" for the shared render cache (R-4).
import { readFileSync } from 'node:fs'
import type { ExplorerFacets, ExplorerSearch, IpcPayload } from '@mas/contracts/ipc'
import { describe, expect, it } from 'vitest'
import type { IpcClient } from '../../src/renderer/ipc/ipcClient.ts'
import { cleanConfirmDescription } from '../../src/renderer/screens/settings/settingsLogic.ts'
import { createExplorerStore, filtersOfferedBy } from '../../src/renderer/state/explorerStore.ts'

const PACK = `pack-${'d'.repeat(12)}`

function facets(patch: Partial<ExplorerFacets> = {}): ExplorerFacets {
  return {
    total: 10,
    types: [{ value: 'block', count: 10 }],
    renders: [],
    categories: [],
    tabs: [],
    addedIn: [],
    statuses: [],
    entityGroups: [],
    lastUpdate: [],
    variants: { with: 0, without: 10 },
    addedDates: null,
    namespaces: [{ value: 'minecraft', count: 10 }],
    sourceKinds: [{ value: 'game', count: 10 }],
    sources: [{ value: 'minecraft', count: 10 }],
    mods: [],
    renderedWith: [],
    ...patch,
  }
}

describe('the filters a newly opened collection offers (R-3)', () => {
  it('drops the values its facets do not offer, keeps the others, the types and the single filters', () => {
    expect(
      filtersOfferedBy(
        {
          sources: [PACK, 'minecraft'],
          sourceKinds: ['resource-pack'],
          types: ['entity'],
          variants: 'with',
          addedFrom: '2026-01-01',
        },
        facets(),
      ),
    ).toEqual({ sources: ['minecraft'], types: ['entity'], variants: 'with', addedFrom: '2026-01-01' })
  })

  it('drops a Pack filter set on another collection once the new one answers, and searches again', async () => {
    const searched: IpcPayload<'explorer.search'>[] = []
    const answer = (payload: IpcPayload<'explorer.search'>): ExplorerSearch => ({
      collectionId: payload.collectionId,
      revision: 1,
      state: 'ready',
      total: payload.filters.sources === undefined ? 10 : payload.collectionId === 'coll-d' ? 3 : 0,
      offset: payload.offset,
      items: [],
      facets:
        payload.collectionId === 'coll-d'
          ? facets({
              sources: [
                { value: 'minecraft', count: 7 },
                { value: PACK, count: 3 },
              ],
            })
          : facets(),
      corrected: [],
      tookMs: 1,
      sources: [],
      mods: [],
    })
    const client = {
      protocolVersion: 1,
      compatible: true,
      call: (_command: string, payload: IpcPayload<'explorer.search'>) => {
        searched.push(payload)
        return Promise.resolve({ ok: true, value: answer(payload) })
      },
      on: () => () => {},
    } as unknown as IpcClient
    const store = createExplorerStore({ client, now: () => new Date('2026-12-06T00:00:00Z') })
    await store.setQuery({ collectionId: 'coll-d', text: 'stone' })
    await store.addFilterValue('sources', PACK)
    expect(store.getState().results.data?.total).toBe(3)

    await store.setQuery({ collectionId: 'coll-b' })
    const state = store.getState()
    expect(state.query.filters).toEqual({})
    expect(state.query.text).toBe('stone')
    expect(state.results.data?.total).toBe(10)
    expect(searched.at(-1)?.filters).toEqual({})

    // Within the same collection, a value set stays even when it matches nothing.
    await store.setFilter('sources', [PACK])
    expect(store.getState().query.filters).toEqual({ sources: [PACK] })
    store.dispose()
  })
})

describe('the words of the cleaning confirmation (R-4)', () => {
  const settings = JSON.parse(
    readFileSync(new URL('../../src/renderer/i18n/locales/en/settings.json', import.meta.url), 'utf8'),
  ) as { cache: { confirm: Record<string, string> } }
  const confirm = settings.cache.confirm

  it('says "downloaded again" only when a downloadable part is chosen', () => {
    expect(cleanConfirmDescription({ versions: [], parts: ['renders'] })).toBe('descriptionRendered')
    expect(cleanConfirmDescription({ versions: [], parts: ['store', 'sessions'] })).toBe('description')
    expect(cleanConfirmDescription({ versions: ['1.21.4'], parts: [] })).toBe('description')
    expect(cleanConfirmDescription({ versions: [], parts: ['catalog', 'renders'] })).toBe('descriptionBoth')
  })

  it('has words for each case, the render cache rendered again by the game, never downloaded', () => {
    expect(confirm['description']).toContain('downloaded again')
    expect(confirm['descriptionRendered']).toMatch(/rendered again by the game/)
    expect(confirm['descriptionRendered']).not.toMatch(/download/)
    expect(confirm['descriptionBoth']).toMatch(/downloaded again/)
    expect(confirm['descriptionBoth']).toMatch(/rendered again by the game/)
    for (const key of ['description', 'descriptionRendered', 'descriptionBoth']) {
      expect(confirm[key]).toContain('{{size}}')
    }
  })
})
