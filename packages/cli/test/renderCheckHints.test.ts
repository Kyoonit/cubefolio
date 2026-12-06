// `mas render check` checks a session with the context of each job (wave U5B): an icon whose entry
// is hinted `opaqueSprite: true` is checked without `no_transparency`, and the version of the
// session tells the checks how its missing texture looks, as the run itself did. The session is
// made by the fake game of session/testing (I-1: no real render here); the file checker is a spy
// around the real one.
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DEFAULT_RENDER_SETTINGS, OPAQUE_SPRITE_HINT, RenderRequestSchema } from '@mas/contracts'
import { checkRenderedFile, createRenderSession, runRender, type QualityInput } from '@mas/core'
import { createFakeGame, fakeEntry } from '@mas/core/testing'
import { describe, expect, it } from 'vitest'
import { renderCommand } from '../src/commands/render.ts'
import type { CliDependencies, CommandContext } from '../src/commands/shared.ts'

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
]

async function sessionOf(version: string): Promise<string> {
  const sessionDir = await mkdtemp(path.join(tmpdir(), 'cubefolio-check-hints-'))
  const game = createFakeGame({ heartbeatMs: 20, agent: { entries: ENTRIES } })
  const request = RenderRequestSchema.parse({
    version,
    kinds: ['inventory'],
    filter: null,
    settings: DEFAULT_RENDER_SETTINGS,
  })
  await runRender(
    {
      openSession: () =>
        createRenderSession({ launcher: game, sessionDir, id: 'hints', timeouts: FAST_TIMEOUTS, exitGraceMs: 200 }),
      checkFile: checkRenderedFile,
    },
    { sessionDir, sessionId: 'hints', request, resume: false },
  )
  return sessionDir
}

describe('mas render check', () => {
  it.each([
    ['26.4-snapshot-1', undefined],
    ['1.5.2', true],
  ] as const)(
    'checks each image of a %s session with its entry hints and version',
    async (version, paper) => {
      const sessionDir = await sessionOf(version)
      const inputs: QualityInput[] = []
      const deps = {
        pathContext: () => ({ cwd: sessionDir }),
        render: {
          checkRenderedFile: (file: string, input: QualityInput) => {
            inputs.push({ ...input, file: path.basename(file) } as QualityInput)
            return checkRenderedFile(file, input)
          },
        },
      } as unknown as CliDependencies
      let stdout = ''
      const ctx: CommandContext = {
        io: {
          stdout: (text) => {
            stdout += text
          },
          stderr: () => {},
        },
        deps,
        json: true,
      }

      const code = await renderCommand(ctx, ['check', sessionDir, '--expectations', 'none'])

      expect(code, stdout).toBe(0)
      expect(inputs).toHaveLength(2)
      const byFile = (needle: string) =>
        inputs.find((input) => String((input as { file?: string }).file).includes(needle))
      expect(byFile('lava')?.opaqueSprite).toBe(true)
      expect(byFile('stone')?.opaqueSprite).toBeUndefined()
      for (const input of inputs) expect(input.paperMissingTexture).toBe(paper)
    },
    20_000,
  )
})
