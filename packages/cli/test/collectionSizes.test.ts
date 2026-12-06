// `mas collection create --sizes` (wave U3, D-153): the sizes of a new collection, ascending, the
// largest being the render size; one size is a collection of one size, without `sizes`.
import { CollectionProfileSchema } from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import { profileFrom } from '../src/commands/collection.ts'
import { UsageError } from '../src/commands/shared.ts'

describe('collection create --sizes', () => {
  it('sorts the sizes and renders the largest', () => {
    const profile = CollectionProfileSchema.parse(profileFrom('custom', { sizes: '512, 32,128,32' }))
    expect(profile.sizes).toEqual([32, 128, 512])
    expect(profile.render.size).toBe(512)
  })

  it('gives a collection of one size for one value', () => {
    const profile = CollectionProfileSchema.parse(profileFrom('custom', { sizes: '256' }))
    expect(profile.sizes).toBeUndefined()
    expect(profile.render.size).toBe(256)
  })

  it('accepts --size only when it is the largest of --sizes', () => {
    const profile = CollectionProfileSchema.parse(profileFrom('custom', { size: '256', sizes: '64,256' }))
    expect(profile.sizes).toEqual([64, 256])
    expect(() => profileFrom('custom', { size: '512', sizes: '64,256' })).toThrow(UsageError)
    expect(() => profileFrom('custom', { sizes: '64,big' })).toThrow(UsageError)
    expect(() => profileFrom('custom', { sizes: ' , ' })).toThrow(/names no size/)
  })
})
