// `mas update show` with failures acknowledged as expected (D-248): the counts say the new failures and
// the expected ones apart, the text lists the expected ones after the new ones, and --json marks them
// (`expected: true`) in the plan, checked against its contract schema. The acknowledgement is made by
// the workflow of @mas/core, as the window does; the command line has no command for it.
import { UpdateShowSchema } from '@mas/contracts'
import { expectFailures } from '@mas/core'
import { describe, expect, it } from 'vitest'
import { cliFixture, NOW } from './environmentFixture.ts'

const ACCEPT = '--accept-license-ownership'
const AIR = 'inventory/minecraft:air'

describe('mas update show: expected failures', () => {
  it('counts and lists the failures acknowledged as expected apart from the new ones', async () => {
    const fixture = await cliFixture({ airFails: 'empty_render' })
    await fixture.addCollection('blocks')
    expect((await fixture.mas('update', 'preview', '--collection', 'blocks', ACCEPT)).code).toBe(0)
    expect((await fixture.mas('update', 'accept', '--collection', 'blocks', '--all-new')).code).toBe(0)
    expect((await fixture.mas('update', 'integrate', '--collection', 'blocks', '--yes')).code).toBe(0)
    await expectFailures(fixture.root, 'blocks', [{ key: AIR, code: 'empty_render' }], { now: () => NOW })

    expect((await fixture.mas('update', 'preview', '--collection', 'blocks', '--full', ACCEPT)).code).toBe(0)
    const json = await fixture.mas('update', 'show', '--collection', 'blocks', '--json')
    expect(json.code).toBe(0)
    const output = UpdateShowSchema.parse(JSON.parse(json.stdout))
    const failed = output.plan?.entries.filter((entry) => entry.class === 'failed') ?? []
    expect(failed.map((entry) => [entry.key, entry.failure?.code, entry.expected])).toEqual([
      [AIR, 'empty_render', true],
    ])

    const text = await fixture.mas('update', 'show', '--collection', 'blocks')
    expect(text.code).toBe(0)
    expect(text.stdout).toMatch(/failed +0 new, 1 expected \(acknowledged for this collection\)/)
    expect(text.stdout).toContain('Expected failures, acknowledged (1):')
    expect(text.stdout).not.toContain('Failed (')
  })
})
