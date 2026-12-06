// The entry hints reach the checks of a session (wave U5B): an icon whose entry is hinted
// `opaqueSprite: true` is checked without `no_transparency`, when it is rendered and when a resumed
// session verifies it again (D9, before the game lists anything); the version of the session tells
// the checks how its missing texture looks. The game is the fake one of
// session/testing (I-1: no real render here); the file checker is a spy around the real one.
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DEFAULT_RENDER_SETTINGS, OPAQUE_SPRITE_HINT, RenderRequestSchema } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { checkRenderedFile, type QualityInput } from '../../src/session/qualityChecks.ts'
import { createRenderSession } from '../../src/session/renderSession.ts'
import { runRender } from '../../src/session/renderRun.ts'
import { createFakeGame, fakeEntry } from '../../src/session/testing/index.ts'

const FAST_TIMEOUTS = { helloMs: 2000, readyMs: 2000, heartbeatSilenceMs: 1000, stopMs: 500 }

const ENTRIES = [
  fakeEntry({
    kind: 'item',
    id: 'minecraft:lava',
    isBlock: true,
    order: 1,
    renderHints: { [OPAQUE_SPRITE_HINT]: true },
  }),
  fakeEntry({ kind: 'item', id: 'minecraft:stone', isBlock: true, order: 2 }),
  fakeEntry({ kind: 'block', id: 'minecraft:lava', renderHints: { [OPAQUE_SPRITE_HINT]: true } }),
]

describe('the context of the checks in a render session', () => {
  it.each([
    ['26.4-snapshot-1', undefined],
    ['1.5.2', true],
  ] as const)(
    'reaches the checks of %s, rendered and verified again on resume',
    async (version, paper) => {
      const sessionDir = await mkdtemp(path.join(tmpdir(), 'cubefolio-hints-test-'))
      const game = createFakeGame({ heartbeatMs: 20, agent: { entries: ENTRIES } })
      const request = RenderRequestSchema.parse({
        version,
        kinds: ['inventory', 'blockstate'],
        filter: null,
        settings: DEFAULT_RENDER_SETTINGS,
      })
      const run = async (resume: boolean) => {
        const inputs = new Map<string, QualityInput>()
        const result = await runRender(
          {
            openSession: () =>
              createRenderSession({
                launcher: game,
                sessionDir,
                id: 'hints',
                timeouts: FAST_TIMEOUTS,
                exitGraceMs: 200,
              }),
            checkFile: (file, input) => {
              inputs.set(path.resolve(file), input)
              return checkRenderedFile(file, input)
            },
          },
          { sessionDir, sessionId: 'hints', request, resume },
        )
        const hintOf = (render: string, id: string) => {
          const job = result.manifest.jobs.find((candidate) => candidate.render === render && candidate.id === id)
          expect(job?.status, `${render} ${id}`).toBe('rendered')
          const input = inputs.get(path.resolve(sessionDir, job?.file ?? ''))
          expect(input, `${render} ${id} checked`).toBeDefined()
          expect(input?.paperMissingTexture, `${render} ${id} paper`).toBe(paper)
          return input?.opaqueSprite
        }
        return {
          lava: hintOf('inventory', 'minecraft:lava'),
          stone: hintOf('inventory', 'minecraft:stone'),
          block: hintOf('blockstate', 'minecraft:lava'),
        }
      }

      expect(await run(false)).toEqual({ lava: true, stone: undefined, block: undefined })
      expect(await run(true)).toEqual({ lava: true, stone: undefined, block: undefined })
    },
    20_000,
  )
})
