// The message of a failed session (U6B R-1): running the same command again resumes a session, but
// not one Fabric Loader refused to start (D-227): then the loader's sentence and what to fix.
import { describe, expect, it } from 'vitest'
import { renderFailureMessage } from '../../src/workflows/preview.ts'

describe('the message of a failed session', () => {
  it('says what to fix after a refusal of Fabric Loader, never to run the same command again', () => {
    const message = renderFailureMessage(
      'ref-1',
      'modded',
      {
        code: 'game_crashed',
        message:
          'the Minecraft client crashed: Non-unique Mixin config name u6b_dup.mixins.json used by the mods u6b_dup_a and u6b_dup_b',
        crash: 'fabric-loader',
      },
      'C:/data/sessions/ref-1',
    )
    expect(message).toContain(
      'Fabric Loader refused to start the game: Non-unique Mixin config name u6b_dup.mixins.json used by the mods u6b_dup_a and u6b_dup_b.',
    )
    expect(message).toContain('mas environment diagnostics --collection modded')
    expect(message).toContain('Copy diagnostics')
    expect(message).not.toContain('run the same command again')
    expect(message).not.toContain('the Minecraft client crashed')
  })

  it('keeps "run the same command again" for any other failure', () => {
    for (const failure of [
      {
        code: 'game_crashed',
        message: 'the Minecraft client crashed: the game exited with code 1',
        crash: 'exit-code' as const,
      },
      { code: 'attempts_exhausted', message: 'the game was launched 3 time(s)' },
    ]) {
      expect(renderFailureMessage('s', 'c', failure, 'd')).toBe(
        `the session s of "c" failed (${failure.code}): ${failure.message}; its files are kept in d, run the same command again`,
      )
    }
  })
})
