// The update of the application on the simulated engine (wave U2): Settings › Updates in each state
// the development page can start in, at five window widths and 100 % and 150 % text, then what the
// states offer: the title bar's indicator leads to the section, links and the release page are asked
// for by name, a failed installation can be dismissed, a stalled download says it started again, and
// "Install and restart" is still confirmed in a dialog that Escape closes.
import { expect, test, type Page } from '@playwright/test'
import { collectLayout, expectNoViolations, focusViolations, missingKeys, type Violation } from './checks.ts'

const PRESETS = ['available', 'downloaded', 'failed', 'rate-limited', 'stalled', 'mirror', 'no-stable'] as const
const WIDTHS = [375, 768, 1024, 1280, 1440]

/** What each state shows in the section, besides the status. */
const MARKS: Readonly<Record<(typeof PRESETS)[number], string>> = {
  available: '[data-testid="updates-notes"]',
  downloaded: '[data-testid="updates-notes"]',
  failed: '[data-testid="updates-install-failure"]',
  'rate-limited': '[data-testid="updates-retry"]',
  stalled: '[data-testid="updates-retry"]',
  mirror: '[data-testid="updates-mirror"]',
  'no-stable': 'text=No stable version higher than 1.0.0-beta.1 is published yet.',
}

async function openApp(page: Page, query: string): Promise<void> {
  await page.goto(`/dev/app.html?${query}`)
  await page.waitForSelector('nav.mas-rail button')
  await page.waitForTimeout(300)
}

async function openSettings(page: Page): Promise<void> {
  await page.locator('nav.mas-rail button', { hasText: 'Settings' }).click()
  await page.waitForSelector('#settings-updates')
  await page.waitForTimeout(350)
}

const missing = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { masAppMissingKeys: string[] }).masAppMissingKeys)

interface OpenRequest {
  readonly target: string
  readonly version?: string | null
  readonly link?: number
}

const opened = (page: Page): Promise<OpenRequest[]> =>
  page.evaluate(
    () =>
      (window as unknown as { masSimulatedEngine: { appUpdate: { opened: OpenRequest[] } } }).masSimulatedEngine
        .appUpdate.opened,
  )

/** The top of the Updates section, relative to the window. */
const sectionTop = (page: Page): Promise<number> =>
  page.evaluate(() => document.getElementById('settings-updates')?.getBoundingClientRect().top ?? -1)

for (const preset of PRESETS) {
  for (const text of ['100', '150'] as const) {
    for (const width of WIDTHS) {
      test(`updates ${preset} at ${String(width)} px, text ${text} %`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 })
        await openApp(page, `update=${preset}&text=${text}`)
        await openSettings(page)
        await expect(page.locator(MARKS[preset])).toBeVisible()
        const violations: Violation[] = [...(await page.evaluate(collectLayout)), ...missingKeys(await missing(page))]
        expectNoViolations(
          `updates-${preset}-${String(width)}-${text}`,
          `updates ${preset}, window ${String(width)} px, text ${text} %`,
          violations,
        )
      })
    }
  }
}

for (const width of [375, 1280]) {
  test(`updates: the indicator leads to the Updates section at ${String(width)} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 })
    await openApp(page, 'update=failed')
    const indicator = page.getByTestId('update-indicator')
    await expect(indicator).toBeVisible()
    await expect(indicator).toHaveAccessibleName('Update did not finish')
    await indicator.click()
    await expect(page.locator('#settings-updates')).toBeVisible()
    await expect.poll(() => sectionTop(page), { timeout: 3000 }).toBeLessThan(200)
    expect(await sectionTop(page)).toBeGreaterThanOrEqual(0)
    // Already there, scrolled away: a second click brings the section back.
    await page.evaluate(() => window.scrollTo(0, 0))
    await indicator.click()
    await expect.poll(() => sectionTop(page), { timeout: 3000 }).toBeLessThan(200)
  })
}

test('updates: the indicator says what waits, and goes once nothing does', async ({ page }) => {
  await openApp(page, 'update=downloaded')
  await expect(page.getByTestId('update-indicator')).toHaveAccessibleName('Update ready to install')
  await openApp(page, 'update=rate-limited')
  await expect(page.getByTestId('update-indicator')).toHaveCount(0)
})

test('updates: links and the release page are asked for by name, never by address', async ({ page }) => {
  await openApp(page, 'update=mirror')
  await openSettings(page)
  await page.getByRole('button', { name: /the update guide/ }).click()
  await page.getByTestId('updates-notes-incomplete').getByRole('button', { name: 'Open the release page' }).click()
  await expect
    .poll(() => opened(page))
    .toEqual([
      { target: 'note-link', version: '0.10.0', link: 0 },
      { target: 'release-page', version: '0.10.0' },
    ])
  await expect(page.getByTestId('updates-not-opened')).toHaveCount(0)
})

test('updates: a stalled download offers the release page of the version and plans another attempt', async ({
  page,
}) => {
  await openApp(page, 'update=stalled')
  await openSettings(page)
  await page.getByRole('button', { name: 'Open the release page' }).click()
  await expect.poll(() => opened(page)).toEqual([{ target: 'release-page', version: '0.10.0' }])
})

test('updates: while the server asks to wait, no check can be asked for', async ({ page }) => {
  await openApp(page, 'update=rate-limited')
  await openSettings(page)
  await expect(page.getByRole('button', { name: 'Check for updates' })).toBeDisabled()
  await expect(page.getByTestId('updates-retry')).toContainText('asked to wait until')
})

test('updates: a failed installation opens the log, and goes once dismissed', async ({ page }) => {
  await openApp(page, 'update=failed')
  await openSettings(page)
  const panel = page.getByTestId('updates-install-failure')
  await expect(panel.getByTestId('updates-installer-lines')).toContainText('access denied')
  await panel.getByRole('button', { name: "Open the installer's log" }).click()
  await expect.poll(() => opened(page)).toEqual([{ target: 'installer-log' }])
  await panel.getByRole('button', { name: 'Dismiss' }).click()
  await expect(panel).toHaveCount(0)
  await expect(page.getByTestId('update-indicator')).toHaveAccessibleName('Update available')
})

test('updates: a download that stalls says it started again, then ends', async ({ page }) => {
  await openApp(page, 'update=available&step=200')
  await openSettings(page)
  await page.locator('#settings-updates').getByRole('button', { name: 'Download' }).click()
  await expect(page.getByTestId('updates-resumes')).toContainText('started again', { timeout: 8000 })
  await expect(page.locator('.mas-frame__activity')).toContainText('started again after a stall')
  await expect(page.getByRole('button', { name: 'Install and restart' })).toBeVisible({ timeout: 8000 })
  await expect(page.getByTestId('update-indicator')).toHaveAccessibleName('Update ready to install')
})

test('updates: "Install and restart" is confirmed, and Escape closes the dialog', async ({ page }) => {
  await openApp(page, 'update=downloaded')
  await openSettings(page)
  await page.locator('#settings-updates').getByRole('button', { name: 'Install and restart' }).click()
  const dialog = page.locator('dialog[open]')
  await expect(dialog).toHaveCount(1)
  await expect(dialog).toContainText('Install version 0.10.0 and restart?')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('updates: no focus outline in the Updates section after click and Tab', async ({ page }) => {
  await openApp(page, 'update=failed')
  await page.getByTestId('update-indicator').click()
  await expect.poll(() => sectionTop(page), { timeout: 3000 }).toBeLessThan(200)
  expectNoViolations('updates-focus', 'updates, focus', await focusViolations(page))
})

// ---- wave U7 (D-235): the shared render cache in Settings › Cache, and its use in an update review

for (const text of ['100', '150'] as const) {
  for (const width of WIDTHS) {
    test(`render cache: Settings › Cache and a preview that used it at ${String(width)} px, text ${text} %`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      await openApp(page, `scenario=populated&text=${text}&step=120`)
      const violations: Violation[] = []
      const check = async (state: string): Promise<void> => {
        await page.waitForTimeout(250)
        for (const v of await page.evaluate(collectLayout))
          violations.push({ ...v, selector: `[${state}] ${v.selector}` })
      }

      await page.locator('nav.mas-rail button', { hasText: 'Settings' }).click()
      const cache = page.locator('#settings-cache')
      await expect(cache.getByText('Rendering contexts')).toBeVisible()
      await expect(cache.getByText('Contexts refused after a check')).toBeVisible()
      await cache.scrollIntoViewIfNeeded()
      await check('settings, render cache')
      await cache.getByRole('checkbox', { name: 'Shared render cache' }).check()
      await cache.getByRole('button', { name: 'Clean the selection' }).click()
      await expect(page.locator('dialog[open]')).toContainText('rendered by the game again')
      await check('settings, cleaning the render cache confirmed')
      await page.locator('dialog[open]').getByRole('button', { name: 'Cancel' }).click()

      // A preview of the current collection takes part of its images from the cache.
      await page.locator('nav.mas-rail button', { hasText: 'Updates' }).click()
      await page.getByRole('button', { name: 'Vanilla (current)' }).first().click()
      await page.getByRole('button', { name: 'Preview Minecraft 26.3' }).first().click()
      await page.locator('dialog[open]').getByRole('button', { name: 'Preview Minecraft 26.3' }).click()
      const used = page.getByTestId('plan-cache-use')
      await expect(used).toContainText('taken from the shared render cache', { timeout: 30_000 })
      await expect(used).toContainText('checked again by the game')
      // The elements taken from the cache carry their badge (M-5 of the U7 review).
      await expect(page.getByText('From the render cache').first()).toBeVisible()
      await check('update review, cache use')

      violations.push(...missingKeys(await missing(page)))
      expectNoViolations(
        `render-cache-${String(width)}-${text}`,
        `render cache, window ${String(width)} px, text ${text} %`,
        violations,
      )
    })
  }
}

// A check of the served images that found other bytes: the warning of the review (M-5 of the U7 review).
for (const text of ['100', '150'] as const) {
  for (const width of WIDTHS) {
    test(`render cache: a check that found other bytes at ${String(width)} px, text ${text} %`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await openApp(page, `scenario=populated&cache=mismatch&text=${text}&step=120`)
      const violations: Violation[] = []
      await page.locator('nav.mas-rail button', { hasText: 'Updates' }).click()
      await page.getByRole('button', { name: 'Vanilla (current)' }).first().click()
      await page.getByRole('button', { name: 'Preview Minecraft 26.3' }).first().click()
      await page.locator('dialog[open]').getByRole('button', { name: 'Preview Minecraft 26.3' }).click()
      const warning = page.getByText('The shared render cache was not used')
      await expect(warning).toBeVisible({ timeout: 30_000 })
      await expect(page.getByText('came out different')).toBeVisible()
      await expect(page.getByText('From the render cache')).toHaveCount(0)
      await page.waitForTimeout(250)
      violations.push(...(await page.evaluate(collectLayout)), ...missingKeys(await missing(page)))
      expectNoViolations(
        `render-cache-mismatch-${String(width)}-${text}`,
        `render cache mismatch, window ${String(width)} px, text ${text} %`,
        violations,
      )
    })
  }
}

test('render cache: refused while an operation renders with it', async ({ page }) => {
  await openApp(page, 'scenario=generating')
  await page.locator('nav.mas-rail button', { hasText: 'Settings' }).click()
  const cache = page.locator('#settings-cache')
  await expect(cache.getByText('An operation renders with this cache', { exact: false })).toBeVisible()
  await expect(cache.getByRole('checkbox', { name: 'Shared render cache' })).toBeDisabled()
  expectNoViolations('render-cache-focus', 'Settings › Cache, focus', await focusViolations(page))
})
