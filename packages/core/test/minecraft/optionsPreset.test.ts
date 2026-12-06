// The options.txt values forced at each launch depend on the family and, for the language, on the
// exact version: Minecraft spells its language codes `en_US` before 1.11 and `en_us` from 1.11
// (weekly snapshot 16w32a). Wave U5 adds 1.9.4 and 1.10.2 to legacy-1.9-1.12, whose preset said
// `en_us` for 1.12.2 alone (D-164).
import { describe, expect, it } from 'vitest'
import {
  languageCodeFor,
  optionsForInstance,
  OPTIONS_PRESETS,
  UnknownFamilyError,
} from '../../src/minecraft/instanceManager.ts'
import { InstanceError } from '../../src/minecraft/types.ts'

describe('languageCodeFor', () => {
  it('spells the code in upper case before 1.11', () => {
    for (const version of ['1.8', '1.8.9', '1.9.4', '1.10', '1.10.2', '1.10-pre1']) {
      expect(languageCodeFor(version)).toBe('en_US')
    }
  })

  it('spells it in lower case from 1.11, snapshot 16w32a and the year-numbered versions', () => {
    for (const version of ['1.11', '1.11.2', '1.12.2', '1.13', '1.16.5', '1.21.11', '26.3', '26.4-snapshot-1']) {
      expect(languageCodeFor(version)).toBe('en_us')
    }
    expect(languageCodeFor('16w32a')).toBe('en_us')
    expect(languageCodeFor('16w15a')).toBe('en_US')
  })

  it('refuses a version id it cannot place', () => {
    expect(() => languageCodeFor('b1.7.3')).toThrow(InstanceError)
    expect(() => languageCodeFor('')).toThrow(InstanceError)
  })
})

describe('optionsForInstance', () => {
  it('gives legacy-1.9-1.12 the language spelling of each version', () => {
    expect(optionsForInstance('legacy-1.9-1.12', '1.9.4', {}).lang).toBe('en_US')
    expect(optionsForInstance('legacy-1.9-1.12', '1.10.2', {}).lang).toBe('en_US')
    expect(optionsForInstance('legacy-1.9-1.12', '1.11.2', {}).lang).toBe('en_us')
    expect(optionsForInstance('legacy-1.9-1.12', '1.12.2', {}).lang).toBe('en_us')
    expect(optionsForInstance('legacy-1.8', '1.8.9', {}).lang).toBe('en_US')
  })

  it('keeps what the presets wrote before wave U5 for the versions already declared', () => {
    expect(optionsForInstance('legacy-1.8', '1.8', {}).lang).toBe('en_US')
    for (const [family, version] of [
      ['fabric-26', '26.3'],
      ['fabric-1.21.5-1.21.11', '1.21.11'],
      ['fabric-1.19.3-1.20.4', '1.20.1'],
      ['fabric-1.15-1.16', '1.16.5'],
      ['legacy-1.9-1.12', '1.12.2'],
    ] as const) {
      expect(optionsForInstance(family, version, {}).lang).toBe('en_us')
    }
    expect(optionsForInstance('fabric-26', '26.3', {}).preferredGraphicsBackend).toBe('"opengl"')
    expect(optionsForInstance('legacy-1.8', '1.8', {}).preferredGraphicsBackend).toBeUndefined()
  })

  it('knows the families of wave U5A', () => {
    for (const [family, version] of [
      ['legacy-1.13-1.14', '1.13.2'],
      ['legacy-1.13-1.14', '1.14.4'],
      ['fabric-1.17-1.19.2', '1.18.2'],
      ['fabric-1.20.5-1.21.1', '1.21.1'],
      ['fabric-1.21.2-1.21.4', '1.21.4'],
    ] as const) {
      expect(Object.hasOwn(OPTIONS_PRESETS, family)).toBe(true)
      expect(optionsForInstance(family, version, {}).lang).toBe('en_us')
    }
  })

  it('still refuses a family without a preset', () => {
    expect(() => optionsForInstance('legacy-1.13', '1.13.2', {})).toThrow(UnknownFamilyError)
    expect(() => optionsForInstance('fabric-1.14', '1.14.4', {})).toThrow(UnknownFamilyError)
  })

  // A new options.txt takes the keys in this order (applyOptions appends the missing ones): the
  // order of the presets before wave U5, the language before the graphics backend.
  it('writes the keys in the order the presets had before wave U5', () => {
    const before = [
      'pauseOnLostFocus',
      'onboardAccessibility',
      'tutorialStep',
      'skipMultiplayerWarning',
      'joinedFirstServer',
      'narrator',
      'renderDistance',
      'particles',
      'fullscreen',
      'soundCategory_master',
      'maxFps',
      'enableVsync',
      'lang',
    ]
    expect(Object.keys(optionsForInstance('fabric-26', '26.3', {}))).toEqual([...before, 'preferredGraphicsBackend'])
    expect(Object.keys(optionsForInstance('fabric-26', '26.3', { MAS_GRAPHICS_BACKEND: 'vulkan' }))).toEqual([
      ...before,
      'preferredGraphicsBackend',
    ])
    expect(Object.keys(optionsForInstance('fabric-1.21.5-1.21.11', '1.21.11', {}))).toEqual(before)
    expect(Object.keys(optionsForInstance('legacy-1.8', '1.8.9', {}))).toEqual(before)
  })
})
