// Wave U5B: the options.txt values of the family legacy-1.0-1.2, read from GameOptions of 1.2.5 (the
// version the family proves first). These versions have no pauseOnLostFocus, fullscreen or
// enableVsync option (the agent keeps the game running in the background itself), and the 1.5.2
// names for the others: viewDistance 3 is "tiny", fpsLimit 0 is "max framerate"; difficulty 0 is peaceful
// (a client option before 1.3, copied into the world on every tick).
import { describe, expect, it } from 'vitest'
import { AGENT_FAMILY_RANGES } from '../../src/minecraft/families.ts'
import { OPTIONS_PRESETS, optionsForInstance } from '../../src/minecraft/instanceManager.ts'

describe('legacy-1.0-1.2 preset', () => {
  it('uses the option names of 1.2.5: tiny view distance, no frame limit, no sound, peaceful', () => {
    expect(optionsForInstance('legacy-1.0-1.2', '1.2.5', {})).toEqual({
      viewDistance: '3',
      particles: '2',
      sound: '0.0',
      music: '0.0',
      fpsLimit: '0',
      difficulty: '0',
      lang: 'en_US',
    })
  })

  it('names no option these versions do not read', () => {
    const preset = OPTIONS_PRESETS['legacy-1.0-1.2']
    expect(preset).toBeDefined()
    for (const absent of ['pauseOnLostFocus', 'fullscreen', 'enableVsync', 'renderDistance', 'maxFps']) {
      expect(preset).not.toHaveProperty(absent)
    }
  })

  it('serves every version of the family and refuses vulkan', () => {
    expect(AGENT_FAMILY_RANGES).toContainEqual({ family: 'legacy-1.0-1.2', first: '1.0', last: '1.2.5' })
    for (const version of ['1.0', '1.1', '1.2.1', '1.2.5']) {
      expect(optionsForInstance('legacy-1.0-1.2', version, {}).lang).toBe('en_US')
    }
    expect(() => optionsForInstance('legacy-1.0-1.2', '1.2.5', { MAS_GRAPHICS_BACKEND: 'vulkan' })).toThrow(
      /cannot apply/,
    )
  })
})
