// `mas collection show` (wave U7, D-239): for each rendering line of the recent history, the environment
// lines written since the previous rendering line, in --json (`history.environmentChanges`, checked
// against its contract schema) and in the text, under that line. History lines written by the test.
import { CollectionShowSchema, type HistoryEntry, metadataFilePath } from '@mas/contracts'
import { appendHistory, collectionFolder, openLibrary, readHistoryFile, runTransaction } from '@mas/core'
import { describe, expect, it } from 'vitest'
import { cliFixture } from './environmentFixture.ts'

function line(at: string, operation: HistoryEntry['operation'], summary: string, code?: string): HistoryEntry {
  return {
    at,
    operation,
    revision: 1,
    minecraftVersion: '1.21.4',
    report: null,
    summary,
    ...(code === undefined ? {} : { summaryCode: code }),
  }
}

describe('mas collection show: environment changes since the previous rendering', () => {
  it('lists them in --json and prints them under the rendering line', async () => {
    const fixture = await cliFixture()
    await fixture.addCollection('packed')
    const dir = collectionFolder(await openLibrary(fixture.root), 'packed')
    let history = await readHistoryFile(dir)
    const env = line('2026-12-05T10:01:00Z', 'environment', 'resource packs: Shiny (top first); 1 added', 'environment')
    const gen = line('2026-12-05T10:02:00Z', 'generation', 'generated 1.21.4', 'generation')
    const integ = line('2026-12-05T10:03:00Z', 'integration', 'integrated', 'integration')
    const prev = line('2026-12-05T10:04:00Z', 'preview', 'previewed 1.21.4', 'preview')
    for (const entry of [env, gen, integ, prev]) history = appendHistory(history, entry)
    await runTransaction(dir, {
      operation: 'metadata',
      steps: [{ op: 'write', to: metadataFilePath('history'), data: `${JSON.stringify(history, null, 2)}\n` }],
    })

    const json = await fixture.mas('collection', 'show', 'packed', '--json')
    expect(json.code).toBe(0)
    const output = CollectionShowSchema.parse(JSON.parse(json.stdout))
    expect(output.history.environmentChanges).toEqual([{ at: gen.at, revision: 1, changes: [env] }])

    const text = await fixture.mas('collection', 'show', 'packed')
    expect(text.code).toBe(0)
    const lines = text.stdout.split('\n')
    const at = lines.findIndex((each) => each.includes('generated 1.21.4'))
    expect(lines[at + 1]).toContain('environment changed since the previous rendering (2026-12-05T10:01:00Z)')
    expect(lines[at + 1]).toContain('Shiny (top first)')
    // The preview after it: nothing changed since the generation.
    const preview = lines.findIndex((each) => each.includes('previewed 1.21.4'))
    expect(lines[preview + 1] ?? '').not.toContain('environment changed')
  })
})
