// Wave U7 (D-237, D-240): the explorer of the real engine over the test backend (the fake agent draws
// squares for the game's elements). A vanilla collection (index 1.0): every element is the game's or
// drawn by code, no source, no mod; the sheet gives the provenance with the class of the last
// generation and the date of the image. A collection with a mod (index 1.1): its sources and the mod
// are named, the new filters answer, and the facets count every element.
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { GAME_SOURCE_ID, modSourceId, type ModRef } from '@mas/contracts'
import type { ExplorerFilters, ExplorerSearch, ExplorerSourceKind } from '@mas/contracts/ipc'
import { buildStoredZip, encodeTestPng, iconImage } from '@mas/core/testing'
import { expect, test } from 'vitest'
import { startTestEngine, type TestEngine } from './engineHarness.ts'

const bytes = (value: string) => new Uint8Array(Buffer.from(value, 'utf8'))

async function install(engine: TestEngine): Promise<void> {
  const done = await engine.finished((await engine.call('versions.install', { version: '26.2' })).operationId)
  expect(done.state).toBe('succeeded')
}

async function rubyMod(engine: TestEngine): Promise<ModRef> {
  const file = path.join(engine.root, 'inputs', 'ruby.jar')
  await mkdir(path.dirname(file), { recursive: true })
  const files = {
    'fabric.mod.json': bytes(
      JSON.stringify({ schemaVersion: 1, id: 'ruby_tools', version: '1.0.0', name: 'Ruby Tools' }),
    ),
    'assets/ruby_tools/textures/item/ruby.png': encodeTestPng(iconImage(16, [200, 20, 60])),
  }
  await writeFile(file, buildStoredZip(new Map(Object.entries(files))))
  const done = await engine.finished((await engine.call('mods.import', { paths: [file] })).operationId)
  const mod = done.kind === 'mod-import' ? done.result?.imported[0]?.mod : undefined
  if (mod === undefined) throw new Error('the mod was not kept')
  return { sha256: mod.sha256, name: mod.name }
}

const search = (engine: TestEngine, collectionId: string, filters: ExplorerFilters = {}): Promise<ExplorerSearch> =>
  engine.call('explorer.search', {
    collectionId,
    text: '',
    language: 'en',
    filters,
    group: false,
    sort: 'game',
    offset: 0,
    limit: 1000,
  })

const total = (facet: readonly { count: number }[]) => facet.reduce((sum, entry) => sum + entry.count, 0)

test('a vanilla collection: the game or code, no source, the provenance of a sheet', { timeout: 60_000 }, async () => {
  const engine = await startTestEngine()
  await engine.newCollection('plain')
  const before = await search(engine, 'plain')
  expect(before.state).toBe('not-generated')
  expect([before.sources, before.mods, before.facets.sourceKinds]).toEqual([[], [], []])

  await install(engine)
  await engine.generateAndIntegrate('plain')
  const found = await search(engine, 'plain')
  expect(found.state).toBe('ready')
  expect(found.total).toBeGreaterThan(0)
  expect(found.sources).toEqual([])
  expect(found.mods).toEqual([])
  const facets = found.facets
  expect(facets.namespaces).toEqual([{ value: 'minecraft', count: found.total }])
  expect(facets.sources).toEqual([])
  expect(facets.mods).toEqual([])
  expect(total(facets.sourceKinds)).toBe(found.total)
  expect(facets.sourceKinds.every((facet) => facet.value === 'game' || facet.value === 'code')).toBe(true)
  expect(total(facets.renderedWith)).toBe(found.total)

  // The filters answer what the facets count.
  for (const facet of facets.sourceKinds) {
    expect((await search(engine, 'plain', { sourceKinds: [facet.value as ExplorerSourceKind] })).total).toBe(
      facet.count,
    )
  }
  expect((await search(engine, 'plain', { namespaces: ['other'] })).total).toBe(0)
  expect((await search(engine, 'plain', { renderedWith: ['26.2'] })).total).toBe(found.total)

  const item = found.items[0]
  if (item === undefined) throw new Error('no item')
  const asset = await engine.call('explorer.asset', { collectionId: 'plain', key: item.key, language: 'en' })
  expect(asset.provenance).toMatchObject({
    namespace: 'minecraft',
    source: null,
    mod: null,
    pack: null,
    imageDate: asset.addedAt,
  })
  expect(['game', 'code']).toContain(asset.provenance.sourceKind)
  expect(asset.provenance.imageDate).not.toBeNull()
  // The class of the last generation, from its report.
  expect(asset.provenance.origin).not.toBeNull()
})

test('a collection with a mod: its sources and the mod are named and filter', { timeout: 60_000 }, async () => {
  const engine = await startTestEngine()
  await engine.newCollection('modded')
  await install(engine)
  const ruby = await rubyMod(engine)
  await engine.call('environment.set', { collectionId: 'modded', resourcePacks: [], mods: [ruby], confirm: true })
  // Before the first generation: the profile's mod is already offered.
  expect((await search(engine, 'modded')).mods).toEqual([{ sha256: ruby.sha256, name: ruby.name }])

  await engine.generateAndIntegrate('modded')
  const found = await search(engine, 'modded')
  expect(found.sources.map((source) => source.id)).toEqual([modSourceId(ruby.sha256), GAME_SOURCE_ID])
  expect(found.mods).toEqual([{ sha256: ruby.sha256, name: ruby.name }])
  expect(total(found.facets.sourceKinds)).toBe(found.total)
  expect(total(found.facets.namespaces)).toBe(found.total)
  for (const facet of found.facets.sources) {
    expect((await search(engine, 'modded', { sources: [facet.value] })).total).toBe(facet.count)
  }
  const modCount = found.facets.mods.find((facet) => facet.value === ruby.sha256)?.count ?? 0
  expect((await search(engine, 'modded', { mods: [ruby.sha256] })).total).toBe(modCount)

  const item = found.items[0]
  if (item === undefined) throw new Error('no item')
  const asset = await engine.call('explorer.asset', { collectionId: 'modded', key: item.key, language: 'en' })
  const { provenance } = asset
  expect(provenance.namespace).toBe('minecraft')
  expect(provenance.mod).toBeNull()
  if (provenance.sourceKind === 'code') expect(provenance.source).toBeNull()
  else expect(provenance.source?.id).toBe(asset.record.source)
})
