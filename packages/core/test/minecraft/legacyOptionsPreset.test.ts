// Wave U5B: the options.txt values of the families before 1.8 use the option names of their era,
// read from the GameSettings class of the version each family proves (1.7.10 and 1.5.2): the
// presets of 1.8 and later would name options these versions do not have, and miss those they do.
import { describe, expect, it } from 'vitest'
import { OPTIONS_PRESETS, optionsForInstance } from '../../src/minecraft/instanceManager.ts'

describe('legacy-1.7 preset', () => {
  it('uses the option names of 1.7.10', () => {
    expect(optionsForInstance('legacy-1.7', '1.7.10', {})).toEqual({
      pauseOnLostFocus: 'false',
      renderDistance: '2',
      particles: '2',
      fullscreen: 'false',
      soundCategory_master: '0.0',
      maxFps: '260',
      enableVsync: 'false',
      lang: 'en_US',
    })
  })
})

describe('legacy-1.3-1.5 preset', () => {
  it('uses the option names of 1.5.2: tiny view distance, no frame limit, no sound', () => {
    expect(optionsForInstance('legacy-1.3-1.5', '1.5.2', {})).toEqual({
      pauseOnLostFocus: 'false',
      viewDistance: '3',
      particles: '2',
      fullscreen: 'false',
      sound: '0.0',
      music: '0.0',
      fpsLimit: '0',
      enableVsync: 'false',
      lang: 'en_US',
    })
  })
})

describe('the families before 1.8 and the graphics backend', () => {
  it('have no backend option and refuse vulkan', () => {
    for (const family of ['legacy-1.7', 'legacy-1.3-1.5']) {
      expect(Object.hasOwn(OPTIONS_PRESETS, family)).toBe(true)
      expect(optionsForInstance(family, family === 'legacy-1.7' ? '1.7.10' : '1.5.2', {})).not.toHaveProperty(
        'preferredGraphicsBackend',
      )
      expect(() =>
        optionsForInstance(family, family === 'legacy-1.7' ? '1.7.10' : '1.5.2', { MAS_GRAPHICS_BACKEND: 'vulkan' }),
      ).toThrow(/cannot apply/)
    }
  })
})
