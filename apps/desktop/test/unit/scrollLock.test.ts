import { describe, expect, it } from 'vitest'
import { createScrollLock, type ScrollLockHost } from '../../src/renderer/components/scrollLock.ts'

function fakePage(options: { scrollbar?: boolean; top?: number } = {}) {
  const values = new Map<string, string>()
  const calls: number[] = []
  const state = { top: options.top ?? 0 }
  const host: ScrollLockHost = {
    style: {
      getPropertyValue: (property) => values.get(property) ?? '',
      setProperty: (property, value) => void values.set(property, value),
      removeProperty: (property) => {
        const previous = values.get(property) ?? ''
        values.delete(property)
        return previous
      },
    },
    scrollTop: () => state.top,
    scrollTo: (top) => {
      calls.push(top)
      state.top = top
    },
    hasScrollbar: () => options.scrollbar ?? true,
  }
  return { host, values, calls, state }
}

describe('scroll lock', () => {
  it('locks the page, keeps the scrollbar track and restores everything on release', () => {
    const page = fakePage({ top: 340 })
    page.values.set('overflow', 'auto')
    const lock = createScrollLock(page.host)
    const release = lock.acquire()
    expect(page.values.get('overflow')).toBe('hidden')
    expect(page.values.get('scrollbar-gutter')).toBe('stable')
    expect(lock.depth).toBe(1)
    page.state.top = 0 // the browser may reset the position while the page is locked
    release()
    expect(page.values.get('overflow')).toBe('auto')
    expect(page.values.has('scrollbar-gutter')).toBe(false)
    expect(page.calls).toEqual([340])
    expect(lock.depth).toBe(0)
  })

  it('keeps the page locked until the last of several dialogs closes', () => {
    const page = fakePage({ top: 120 })
    const lock = createScrollLock(page.host)
    const first = lock.acquire()
    const second = lock.acquire()
    expect(lock.depth).toBe(2)
    first()
    expect(page.values.get('overflow')).toBe('hidden')
    expect(page.calls).toEqual([])
    second()
    expect(page.values.has('overflow')).toBe(false)
    expect(page.calls).toEqual([120])
  })

  it('ignores a release made twice', () => {
    const page = fakePage()
    const lock = createScrollLock(page.host)
    const first = lock.acquire()
    const second = lock.acquire()
    first()
    first()
    expect(lock.depth).toBe(1)
    expect(page.values.get('overflow')).toBe('hidden')
    second()
    expect(lock.depth).toBe(0)
  })

  it('adds no gutter to a page without a scrollbar', () => {
    const page = fakePage({ scrollbar: false })
    const lock = createScrollLock(page.host)
    const release = lock.acquire()
    expect(page.values.get('overflow')).toBe('hidden')
    expect(page.values.has('scrollbar-gutter')).toBe(false)
    release()
    expect(page.values.size).toBe(0)
  })

  it('can lock again after it was released', () => {
    const page = fakePage({ top: 10 })
    const lock = createScrollLock(page.host)
    lock.acquire()()
    page.state.top = 55
    const release = lock.acquire()
    release()
    expect(page.calls).toEqual([10, 55])
  })
})
