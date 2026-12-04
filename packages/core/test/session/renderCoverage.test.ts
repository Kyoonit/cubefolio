// A version declared `partial` (agents.json `coverage`, D-158) renders only the types its real trial
// proved: the session refuses the others, job by job, with a message that says why (I-8). The game
// is the fake one of session/testing (I-1: no real render here).
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DEFAULT_RENDER_SETTINGS, RenderRequestSchema, type RenderType } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { createGameLauncher } from '../../src/session/gameLauncher.ts'
import { createRenderSession } from '../../src/session/renderSession.ts'
import { runRender } from '../../src/session/renderRun.ts'
import { createFakeGame, FAKE_ENTITY_ENTRIES, FAKE_ENTRIES } from '../../src/session/testing/index.ts'
import type { AgentChoice } from '../../src/minecraft/types.ts'

const FAST_TIMEOUTS = { helloMs: 2000, readyMs: 2000, heartbeatSilenceMs: 1000, stopMs: 500 }

async function renderWith(coverage: readonly RenderType[] | undefined) {
  const sessionDir = await mkdtemp(path.join(tmpdir(), 'cubefolio-coverage-test-'))
  const game = createFakeGame({ heartbeatMs: 20, agent: { entries: [...FAKE_ENTRIES, ...FAKE_ENTITY_ENTRIES] } })
  const launcher = coverage === undefined ? game : { start: game.start.bind(game), coverage }
  const request = RenderRequestSchema.parse({
    version: '26.4-snapshot-1',
    kinds: ['inventory', 'entity'],
    filter: null,
    settings: DEFAULT_RENDER_SETTINGS,
  })
  const result = await runRender(
    {
      openSession: () =>
        createRenderSession({ launcher, sessionDir, id: 'coverage', timeouts: FAST_TIMEOUTS, exitGraceMs: 200 }),
    },
    { sessionDir, sessionId: 'coverage', request, resume: false },
  )
  return result.manifest.jobs
}

describe('a partial version renders only what its agent covers', () => {
  it('fails every entity portrait of an agent that covers icons and block views only', async () => {
    const jobs = await renderWith(['inventory', 'blockstate'])
    const entities = jobs.filter((job) => job.render === 'entity')
    const icons = jobs.filter((job) => job.render === 'inventory')
    expect(entities.length).toBeGreaterThan(0)
    expect(icons.length).toBeGreaterThan(0)
    for (const job of entities) {
      expect(job.status).toBe('failed')
      expect(job.failure?.code).toBe('unsupported')
      expect(job.failure?.message).toBe(
        'the entity render is not proven for this version yet: its capture agent covers inventory, blockstate (D-158)',
      )
    }
    expect(icons.every((job) => job.status === 'rendered')).toBe(true)
  }, 20_000)

  it('renders every type when the launcher declares no coverage', async () => {
    const jobs = await renderWith(undefined)
    expect(jobs.some((job) => job.render === 'entity' && job.status === 'rendered')).toBe(true)
    expect(jobs.every((job) => job.failure?.code !== 'unsupported')).toBe(true)
  }, 20_000)

  it('the launcher of a real game carries the coverage of its agent entry', () => {
    const base = { runtime: {}, instances: {}, game: {}, java: {}, logDir: '.' } as unknown as Omit<
      Parameters<typeof createGameLauncher>[0],
      'agent'
    >
    const agentWith = (coverage?: RenderType[]) =>
      ({
        entry: { family: 'fabric-26', ...(coverage === undefined ? {} : { coverage }) },
        jarPath: 'a.jar',
      }) as unknown as AgentChoice
    expect(createGameLauncher({ ...base, agent: agentWith(['inventory']) }).coverage).toEqual(['inventory'])
    expect(createGameLauncher({ ...base, agent: agentWith() }).coverage).toBeUndefined()
  })
})
