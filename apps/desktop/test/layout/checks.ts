// The layout checks of the owner's rules (docs/UI_DESIGN.md): no internal scrolling, no word broken
// across lines, no missing translation, no focus outline. `collectLayout` runs inside the page; the
// rest runs in the test.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { expect, type Page } from '@playwright/test'

export type ViolationKind =
  'scroll-x' | 'scroll-y' | 'clipped-x' | 'page-scroll-x' | 'broken-word' | 'missing-key' | 'focus-outline'

export interface Violation {
  readonly kind: ViolationKind
  readonly selector: string
  readonly detail: string
}

/** Runs in the page. Self-contained: no closure, no import. */
export function collectLayout(): Violation[] {
  const found: Violation[] = []
  const describe = (el: Element): string => {
    const parts: string[] = []
    let node: Element | null = el
    for (let depth = 0; node !== null && node !== document.body && depth < 5; depth += 1) {
      let part = node.tagName.toLowerCase()
      const classes = Array.from(node.classList).slice(0, 2)
      if (classes.length > 0) part += `.${classes.join('.')}`
      parts.unshift(part)
      node = node.parentElement
    }
    return parts.join(' > ')
  }
  const specimenOf = (el: Element): string => {
    const owner = el.closest('[data-demo-specimen]')
    return owner === null ? '' : `{${owner.getAttribute('data-demo-specimen') ?? ''}} `
  }

  // (a) internal scrolling
  const root = document.documentElement
  const pageWidth = Math.max(root.scrollWidth, document.body.scrollWidth)
  if (pageWidth > root.clientWidth + 1) {
    found.push({
      kind: 'page-scroll-x',
      selector: 'html',
      detail: `page scrolls horizontally (${String(pageWidth)} > ${String(root.clientWidth)})`,
    })
  }
  for (const el of Array.from(document.querySelectorAll('*'))) {
    if (el === root || el === document.body || el.matches('.mas-frame__rail')) continue
    // D-242: the sheet beside the content, taller than the window, scrolls inside itself (vertically
    // only: its horizontal overflow is still checked below).
    const sheetScroll = el.matches(".mas-frame__inspector[data-sticky='scroll'] > .mas-frame__inspector-content")
    if (el.closest('svg') !== null && el.tagName.toLowerCase() !== 'svg') continue
    if (el.getClientRects().length === 0) continue
    const style = getComputedStyle(el)
    if (style.visibility === 'hidden') continue
    const box = el.getBoundingClientRect()
    if (box.width <= 1 || box.height <= 1) continue // visually hidden text
    const overY = el.scrollHeight > el.clientHeight + 1
    const overX = el.scrollWidth > el.clientWidth + 1
    if (!overX && !overY) continue
    // A modal dialog as tall as a window that is too short: the browser's own layer.
    if (el.tagName === 'DIALOG' && el.matches(':modal') && el.clientHeight >= window.innerHeight - 80) continue
    const scrollsY = /auto|scroll/.test(style.overflowY)
    const scrollsX = /auto|scroll/.test(style.overflowX)
    const clipsX = /hidden|clip/.test(style.overflowX)
    const where = `${specimenOf(el)}${describe(el)}`
    if (overY && scrollsY && !sheetScroll) {
      found.push({
        kind: 'scroll-y',
        selector: where,
        detail: `scrollHeight ${String(el.scrollHeight)} > clientHeight ${String(el.clientHeight)}`,
      })
    }
    if (overX && scrollsX) {
      found.push({
        kind: 'scroll-x',
        selector: where,
        detail: `scrollWidth ${String(el.scrollWidth)} > clientWidth ${String(el.clientWidth)}`,
      })
    } else if (overX && clipsX && style.textOverflow !== 'ellipsis') {
      found.push({
        kind: 'clipped-x',
        selector: where,
        detail: `content ${String(el.scrollWidth)} px clipped to ${String(el.clientWidth)} px`,
      })
    }
  }

  // (b) words broken across lines (runs of letters and digits; code, kbd, samp and pre may break)
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const seen = new Set<string>()
  const word = /[\p{L}\p{N}]+/gu
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const parent = node.parentElement
    const text = node.textContent ?? ''
    if (parent === null || text.trim() === '') continue
    if (parent.closest('script,style,code,kbd,samp,pre,textarea,svg,[data-allow-break]') !== null) continue
    if (parent.getClientRects().length === 0 || getComputedStyle(parent).visibility === 'hidden') continue
    const pbox = parent.getBoundingClientRect()
    if (pbox.width <= 1 || pbox.height <= 1) continue
    for (const match of text.matchAll(word)) {
      if (match[0].length < 2) continue
      const range = document.createRange()
      range.setStart(node, match.index)
      range.setEnd(node, match.index + match[0].length)
      const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0.5 && r.height > 0.5)
      const first = rects[0]
      if (first === undefined) continue
      if (!rects.some((r) => Math.abs(r.top - first.top) > first.height / 2)) continue
      const where = `${specimenOf(parent)}${describe(parent)}`
      const key = `${where}|${match[0]}`
      if (seen.has(key)) continue
      seen.add(key)
      found.push({ kind: 'broken-word', selector: where, detail: `word "${match[0]}" broken across lines` })
    }
  }
  return found
}

/** Runs in the page: the focused element, when it draws an outline. */
export function focusOutline(): string | null {
  const el = document.activeElement
  if (el === null || el === document.body || el === document.documentElement) return null
  const style = getComputedStyle(el)
  if (style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0) {
    return `${el.tagName.toLowerCase()}.${Array.from(el.classList).slice(0, 2).join('.')} outline ${style.outlineStyle} ${style.outlineWidth}`
  }
  return null
}

/** Tab through the page and click on interactive elements: none may draw an outline. */
export async function focusViolations(page: Page): Promise<Violation[]> {
  const outlines = new Set<string>()
  await page.mouse.click(2, 2)
  for (let i = 0; i < 30; i += 1) {
    await page.keyboard.press('Tab')
    const outline = await page.evaluate(focusOutline)
    if (outline !== null) outlines.add(`Tab: ${outline}`)
  }
  const targets = await page.evaluate(() => {
    const picks: { x: number; y: number }[] = []
    const items = Array.from(document.querySelectorAll('button,a[href],input,select,textarea,[tabindex="0"]'))
    for (const el of items) {
      const box = el.getBoundingClientRect()
      if (box.width < 4 || box.height < 4 || box.bottom < 0 || box.top > window.innerHeight) continue
      const x = box.left + box.width / 2
      const y = box.top + box.height / 2
      if (!el.contains(document.elementFromPoint(x, y))) continue
      picks.push({ x, y })
      if (picks.length >= 8) break
    }
    return picks
  })
  for (const { x, y } of targets) {
    await page.mouse.click(x, y)
    const outline = await page.evaluate(focusOutline)
    if (outline !== null) outlines.add(`click: ${outline}`)
    await page.keyboard.press('Escape')
  }
  return Array.from(outlines, (detail) => ({ kind: 'focus-outline' as const, selector: 'focus', detail }))
}

export function missingKeys(keys: readonly string[]): Violation[] {
  return keys.map((key) => ({ kind: 'missing-key' as const, selector: 'i18n', detail: key }))
}

export const REPORT_DIR = path.resolve(import.meta.dirname, '../../../../test-results/layout')

export function formatViolations(violations: readonly Violation[]): string {
  return violations.map((v) => `[${v.kind}] ${v.selector} - ${v.detail}`).join('\n')
}

/** Writes the violations of one case to test-results/layout/ (ignored by Git), then fails when any. */
export function expectNoViolations(caseName: string, context: string, violations: readonly Violation[]): void {
  mkdirSync(REPORT_DIR, { recursive: true })
  const file = path.join(REPORT_DIR, `${caseName.replace(/[^\w.-]+/g, '_')}.json`)
  writeFileSync(file, `${JSON.stringify({ context, violations }, null, 2)}\n`)
  expect(violations, `${context}\n${formatViolations(violations)}`).toEqual([])
}
