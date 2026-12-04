// The whole window on the simulated engine (dev/app.html): every screen reachable from the navigation
// rail, at five window widths, at 100 % and 150 % text, in four scenarios. Wave U3: the scenario
// `rendering` sweeps the screens while a render runs, and the live feed of the Rendering Studio is
// checked: at most STUDIO_RECENT_MAX tiles, entries in opacity and transform only, and no motion
// under reduced motion (system preference or the setting).
import { expect, test, type Page } from '@playwright/test'
import { collectLayout, expectNoViolations, focusViolations, missingKeys, type Violation } from './checks.ts'

const SCENARIOS = ['populated', 'large-library', 'long-text', 'rendering'] as const
const WIDTHS = [375, 768, 1024, 1280, 1440]
/** STUDIO_RECENT_MAX of the contract. */
const RECENT_MAX = 24
/**
 * One operation step of the `rendering` scenario, in ms: its render (eight steps) then lasts about
 * ten seconds, long enough to sweep every screen while it runs.
 */
const RENDER_STEP_MS = 1200

async function openApp(page: Page, scenario: string, text: string): Promise<void> {
  const step = scenario === 'rendering' ? `&step=${String(RENDER_STEP_MS)}` : ''
  await page.goto(`/dev/app.html?scenario=${scenario}&text=${text}${step}`)
  await page.waitForSelector('nav.mas-rail button')
  await page.waitForTimeout(300)
}

const missing = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { masAppMissingKeys: string[] }).masAppMissingKeys)

/** Opens the Rendering Studio and waits until the game renders and the first tiles are in. */
async function studioRendering(page: Page): Promise<void> {
  await page.locator('nav.mas-rail button', { hasText: 'Rendering Studio' }).click()
  await page.waitForSelector('.mas-studio-state[data-state="rendering"]', { timeout: 30_000 })
  await page.waitForSelector('.mas-studio-feed__tile', { timeout: 10_000 })
}

for (const scenario of SCENARIOS) {
  for (const text of ['100', '150'] as const) {
    for (const width of WIDTHS) {
      test(`app ${scenario} at ${String(width)} px, text ${text} %`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 })
        await openApp(page, scenario, text)
        if (scenario === 'rendering') await studioRendering(page)
        const violations: Violation[] = []
        const count = await page.locator('nav.mas-rail button').count()
        for (let i = 0; i < count; i += 1) {
          const button = page.locator('nav.mas-rail button').nth(i)
          const name = ((await button.textContent()) ?? `item ${String(i)}`).trim()
          await button.click({ timeout: 5000 })
          await page.waitForTimeout(350)
          for (const v of await page.evaluate(collectLayout)) {
            violations.push({ ...v, selector: `[${name}] ${v.selector}` })
          }
          // A rail button may open a dialog (shortcuts): checked open, then closed.
          if ((await page.locator('dialog[open]').count()) > 0) {
            await page.keyboard.press('Escape')
            await page.waitForTimeout(200)
          }
        }
        violations.push(...missingKeys(await missing(page)))
        expectNoViolations(
          `app-${scenario}-${String(width)}-${text}`,
          `app ${scenario}, window ${String(width)} px, text ${text} %`,
          violations,
        )
      })
    }
  }
}

test('app: no focus outline after click and Tab', async ({ page }) => {
  await openApp(page, 'populated', '100')
  expectNoViolations('app-focus', 'app, focus', await focusViolations(page))
})

// ---- the live feed of the Rendering Studio (wave U3)

interface FeedSample {
  readonly tiles: number
  readonly entering: number
  readonly motion: boolean
  readonly running: number
  /** Properties animated on the tiles other than opacity and transform. */
  readonly otherProperties: string[]
}

/** Runs in the page: what the feed holds and animates right now. */
function sampleFeed(): FeedSample {
  const tiles = Array.from(document.querySelectorAll('.mas-studio-feed__tile'))
  const animations = tiles.flatMap((tile) => tile.getAnimations({ subtree: true }))
  const allowed = new Set(['opacity', 'transform', 'offset', 'easing', 'composite', 'computedOffset'])
  const otherProperties = new Set<string>()
  for (const animation of animations) {
    const effect = animation.effect
    if (!(effect instanceof KeyframeEffect)) continue
    for (const frame of effect.getKeyframes()) {
      for (const property of Object.keys(frame)) if (!allowed.has(property)) otherProperties.add(property)
    }
  }
  return {
    tiles: tiles.length,
    entering: tiles.filter((tile) => tile.hasAttribute('data-entering')).length,
    motion: document.querySelector('.mas-studio-feed__grid[data-motion]') !== null,
    running: animations.filter((animation) => animation.playState === 'running').length,
    otherProperties: [...otherProperties],
  }
}

/** Samples the feed every 100 ms for `ms`. */
async function sampleFor(page: Page, ms: number): Promise<FeedSample[]> {
  const samples: FeedSample[] = []
  for (let elapsed = 0; elapsed < ms; elapsed += 100) {
    samples.push(await page.evaluate(sampleFeed))
    await page.waitForTimeout(100)
  }
  return samples
}

test('feed: tiles arrive while the game renders, at most 24, in opacity and transform only', async ({ page }) => {
  await openApp(page, 'rendering', '100')
  await studioRendering(page)
  const samples = await sampleFor(page, 3000)
  expect(Math.max(...samples.map((sample) => sample.tiles))).toBeLessThanOrEqual(RECENT_MAX)
  expect(samples.some((sample) => sample.motion)).toBe(true)
  expect(samples.some((sample) => sample.running > 0)).toBe(true)
  expect(samples.flatMap((sample) => sample.otherProperties)).toEqual([])
  expect(await missing(page)).toEqual([])
})

test('feed: nothing moves under the system preference for reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openApp(page, 'rendering', '100')
  await studioRendering(page)
  const samples = await sampleFor(page, 2000)
  expect(samples.every((sample) => sample.tiles <= RECENT_MAX)).toBe(true)
  expect(samples.every((sample) => !sample.motion && sample.entering === 0 && sample.running === 0)).toBe(true)
  expect(samples.some((sample) => sample.tiles > 0)).toBe(true)
})

test('feed: nothing moves under the setting "Reduce animations"', async ({ page }) => {
  await openApp(page, 'rendering', '100')
  await page.evaluate(async () => {
    const app = (window as unknown as { masAppState: { settings: { updateDesktop(p: object): Promise<unknown> } } })
      .masAppState
    await app.settings.updateDesktop({ reduceMotion: true })
  })
  await expect(page.locator('html')).toHaveAttribute('data-reduce-motion', 'true')
  await studioRendering(page)
  const samples = await sampleFor(page, 2000)
  expect(samples.every((sample) => sample.tiles <= RECENT_MAX)).toBe(true)
  expect(samples.every((sample) => !sample.motion && sample.entering === 0 && sample.running === 0)).toBe(true)
  expect(samples.some((sample) => sample.tiles > 0)).toBe(true)
})
