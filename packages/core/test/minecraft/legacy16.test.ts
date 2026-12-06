// Wave U5B: the options.txt values of the family legacy-1.6 (1.6.1 to 1.6.4) use the option names of
// 1.6.4's GameSettings (GameOptions): the same names as 1.5.2 (viewDistance 3 is "tiny", fpsLimit 0 is
// "max framerate", one volume for the sounds and one for the music), no graphics backend option.
import { describe, expect, it } from 'vitest'
import { OPTIONS_PRESETS, optionsForInstance } from '../../src/minecraft/instanceManager.ts'

describe('legacy-1.6 preset', () => {
  it('uses the option names of 1.6.4: tiny view distance, no frame limit, no sound', () => {
    for (const version of ['1.6.1', '1.6.2', '1.6.4']) {
      expect(optionsForInstance('legacy-1.6', version, {})).toEqual({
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
    }
  })

  it('has no backend option and refuses vulkan', () => {
    expect(Object.hasOwn(OPTIONS_PRESETS, 'legacy-1.6')).toBe(true)
    expect(optionsForInstance('legacy-1.6', '1.6.4', {})).not.toHaveProperty('preferredGraphicsBackend')
    expect(() => optionsForInstance('legacy-1.6', '1.6.4', { MAS_GRAPHICS_BACKEND: 'vulkan' })).toThrow(/cannot apply/)
  })
})
