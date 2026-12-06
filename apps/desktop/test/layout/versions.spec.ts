// The version support model and the asset changes of wave U4 in the whole window on the simulated
// engine (dev/app.html, scenario `populated`): the Versions screen with every version grouped by
// series (all four statuses and all four classes, a long engine message), its filters and pages, the
// confirmations of a check, a check running then ended with a version it could not compare, and the
// version step of the new-collection wizard. Each state is checked at five window widths and at
// 100 % and 150 % text; the blocks of the screen are also placed in widths from 280 to 900 px: no
// internal scroll, no broken word, no missing key; and no focus outline after click and Tab.
import { expect, test, type Page } from '@playwright/test'
import { collectLayout, expectNoViolations, focusViolations, missingKeys, type Violation } from './checks.ts'

const WIDTHS = [375, 768, 1024, 1280, 1440]
const BLOCK_WIDTHS = [...Array.from({ length: 16 }, (_, i) => 280 + i * 40), 900]
/** One operation step in ms: the check of series 26.4 then runs for about ten seconds. */
const SCAN_STEP_MS = 800
/** The same, long enough for the check to stay running while every block width is measured. */
const BLOCKS_STEP_MS = 5000

async function openApp(page: Page, text: string, step?: number): Promise<void> {
  await page.goto(`/dev/app.html?scenario=populated&text=${text}${step === undefined ? '' : `&step=${String(step)}`}`)
  await page.waitForSelector('nav.mas-rail button')
  await page.waitForTimeout(300)
}

const missing = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { masAppMissingKeys: string[] }).masAppMissingKeys)

/** The layout of the page as it stands, each violation named after the state checked. */
async function check(page: Page, state: string, violations: Violation[]): Promise<void> {
  await page.waitForTimeout(250)
  for (const v of await page.evaluate(collectLayout)) violations.push({ ...v, selector: `[${state}] ${v.selector}` })
}

function kind(page: Page, name: 'All' | 'Stable' | 'Snapshots') {
  return page.getByRole('group', { name: 'Kind' }).getByRole('button', { name, exact: true })
}

/** The Versions screen with every kind of version listed. */
async function openVersions(page: Page): Promise<void> {
  await page.locator('nav.mas-rail button', { hasText: 'Versions' }).click()
  await kind(page, 'All').click()
  await expect(page.getByRole('heading', { name: 'Series 26.4' })).toBeVisible()
  await page.waitForTimeout(300)
}

const series = (page: Page, name: string) => page.getByRole('region', { name: `Series ${name}` })

/**
 * Starts the check of series 26.4 and waits until it counts its versions: before the first count the
 * bar is indeterminate, its moving fill clipped by design.
 */
async function startSeriesCheck(page: Page) {
  await series(page, '26.4').getByRole('button', { name: 'Check the series' }).click()
  await page.locator('dialog[open]').getByRole('button', { name: 'Start the check' }).click()
  const panel = page.getByRole('region', { name: 'Check of asset changes' })
  await expect(panel.locator('.mas-progress__track:not([data-indeterminate])')).toHaveCount(1, { timeout: 15_000 })
  return panel
}

for (const text of ['100', '150'] as const) {
  for (const width of WIDTHS) {
    test(`versions: list and confirmations at ${String(width)} px, text ${text} %`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await openApp(page, text)
      await openVersions(page)
      const violations: Violation[] = []

      // Every status and every verdict is on the first page.
      for (const words of [
        'Partly supported',
        'Agent error',
        'Not supported yet',
        'No asset change',
        'New assets',
        'Modified assets',
        'Needs renderer adaptation',
      ]) {
        await expect(page.getByText(words, { exact: true }).first()).toBeVisible()
      }

      // A partial version names its proven renders; an agent error shows the engine's long message.
      await expect(page.getByText('Only inventory icons are proven', { exact: false }).first()).toBeVisible()
      await expect(page.getByText('was modified (SHA-256', { exact: false }).first()).toBeVisible()
      await expect(page.getByText('Signals that the capture agent may need work').first()).toBeVisible()
      await check(page, 'every kind, page 1', violations)

      // Page 2: a series continued, the longest id (an April Fools weekly snapshot) and no family.
      await page.locator('nav.mas-pages button.mas-pages__page', { hasText: '2' }).click()
      await expect(page.getByText('continued from the previous page')).toBeVisible()
      await expect(page.getByRole('heading', { name: '22w13oneblockatatime' })).toBeVisible()
      await expect(page.getByText('No capture agent family covers it', { exact: false }).first()).toBeVisible()
      await check(page, 'every kind, page 2', violations)

      await kind(page, 'Snapshots').click()
      await check(page, 'snapshots', violations)

      await series(page, '26.4').getByRole('button', { name: 'Check the series' }).click()
      await expect(page.locator('dialog[open]')).toContainText('about 40 MB each')
      await expect(page.locator('dialog[open]')).toContainText('Your own Minecraft installation')
      await check(page, 'confirmation of a series', violations)
      await page.locator('dialog[open]').getByRole('button', { name: 'Cancel' }).click()

      await page.getByRole('button', { name: 'Check changes' }).first().click()
      await expect(page.locator('dialog[open]')).toContainText('about 40 MB each')
      await check(page, 'confirmation of a version', violations)
      await page.locator('dialog[open]').getByRole('button', { name: 'Cancel' }).click()

      violations.push(...missingKeys(await missing(page)))
      expectNoViolations(
        `versions-list-${String(width)}-${text}`,
        `Versions screen, window ${String(width)} px, text ${text} %`,
        violations,
      )
    })

    test(`versions: check of asset changes at ${String(width)} px, text ${text} %`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await openApp(page, text, SCAN_STEP_MS)
      await openVersions(page)
      const violations: Violation[] = []

      const panel = await startSeriesCheck(page)
      await expect(panel.getByRole('button', { name: 'Cancel the check' })).toBeVisible()
      await expect(page.getByText('Waits for the end of the check running.').first()).toBeVisible()
      await check(page, 'check running', violations)

      const failures = panel.getByRole('list', { name: 'Versions that could not be compared' })
      await expect(failures).toContainText('26.4-snapshot-3', { timeout: 60_000 })
      await expect(panel.getByRole('list', { name: 'Results by verdict' })).toBeVisible()
      await expect(page.getByText('The last check could not compare it:').first()).toBeVisible()
      await check(page, 'check ended with a failure', violations)

      // On a narrow window the notice of the end and the activity band may cover the button.
      await panel.getByRole('button', { name: 'Put away' }).press('Enter')
      await expect(panel).toHaveCount(0)

      violations.push(...missingKeys(await missing(page)))
      expectNoViolations(
        `versions-scan-${String(width)}-${text}`,
        `check of asset changes, window ${String(width)} px, text ${text} %`,
        violations,
      )
    })

    test(`versions: wizard version step at ${String(width)} px, text ${text} %`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await openApp(page, text)
      await page.locator('nav.mas-rail button', { hasText: 'Collections' }).click()
      await page.getByRole('button', { name: 'New collection' }).first().click()
      await page.getByRole('switch', { name: 'Show the snapshots' }).click()
      await page.getByRole('switch', { name: 'Show every version' }).click()
      await expect(page.getByText('Agent error', { exact: true }).first()).toBeVisible()
      await expect(page.getByText('Partly supported', { exact: true }).first()).toBeVisible()
      const violations: Violation[] = []
      await check(page, 'version step, every version', violations)
      violations.push(...missingKeys(await missing(page)))
      expectNoViolations(
        `versions-wizard-${String(width)}-${text}`,
        `version step of the wizard, window ${String(width)} px, text ${text} %`,
        violations,
      )
    })
  }

  test(`versions: blocks from 280 to 900 px, text ${text} %`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openApp(page, text, BLOCKS_STEP_MS)
    await openVersions(page)
    const violations: Violation[] = []
    const place = async (state: string): Promise<void> => {
      for (const width of BLOCK_WIDTHS) {
        await page.evaluate((px) => {
          const blocks = '.mas-versions-latest, .mas-versions-toolbar, .mas-versions-scan, .mas-versions-series'
          for (const el of document.querySelectorAll<HTMLElement>(blocks)) el.style.maxInlineSize = `${String(px)}px`
        }, width)
        await check(page, `${state}, blocks of ${String(width)} px`, violations)
      }
    }
    await place('page 1')
    await startSeriesCheck(page)
    await place('check running')
    violations.push(...missingKeys(await missing(page)))
    expectNoViolations(`versions-blocks-${text}`, `blocks of the Versions screen, text ${text} %`, violations)
  })
}

test('versions: no focus outline after click and Tab', async ({ page }) => {
  await openApp(page, '100')
  await openVersions(page)
  expectNoViolations('versions-focus', 'Versions screen, focus', await focusViolations(page))
})

// ---- wave U7 (D-236): the comparator of two versions

/** One operation step in ms for a comparison: three steps, about a second and a half in all. */
const COMPARE_STEP_MS = 400

/** The comparator, opened from the Versions screen. */
async function openComparator(page: Page): Promise<void> {
  await page.locator('nav.mas-rail button', { hasText: 'Versions' }).click()
  await page.getByRole('button', { name: 'Compare two versions' }).click()
  await expect(page.getByRole('heading', { name: 'Compare two versions', level: 1 })).toBeVisible()
  await page.waitForTimeout(250)
}

/** Chooses the pair, confirms, and returns once the comparison has started. */
async function compare(page: Page, older: string, newer: string): Promise<void> {
  await page.getByLabel('Older version').selectOption(older)
  await page.getByLabel('Newer version').selectOption(newer)
  await page.getByRole('button', { name: 'Compare', exact: true }).click()
  await page.locator('dialog[open]').getByRole('button', { name: 'Compare', exact: true }).click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
}

for (const text of ['100', '150'] as const) {
  for (const width of WIDTHS) {
    test(`versions: comparator at ${String(width)} px, text ${text} %`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await openApp(page, text, COMPARE_STEP_MS)
      await openComparator(page)
      const violations: Violation[] = []

      await expect(page.getByText('No comparison yet')).toBeVisible()
      await check(page, 'comparator, empty', violations)

      await page.getByLabel('Older version').selectOption('26.1')
      await page.getByRole('button', { name: 'Compare', exact: true }).click()
      await expect(page.locator('dialog[open]')).toContainText('Nothing of the comparison is kept')
      await expect(page.locator('dialog[open]')).toContainText('Your own Minecraft installation')
      await check(page, 'comparator, confirmation', violations)
      await page.locator('dialog[open]').getByRole('button', { name: 'Compare', exact: true }).click()

      const running = page.getByRole('region', { name: 'Comparison of two versions' })
      await expect(running.getByRole('button', { name: 'Cancel the comparison' })).toBeVisible()
      await check(page, 'comparator, running', violations)

      await expect(page.getByRole('heading', { name: '26.1 → 26.3' })).toBeVisible({ timeout: 15_000 })
      await expect(page.getByText('could not be read on one side', { exact: false })).toBeVisible()
      await expect(page.getByText('Could not be read:', { exact: false }).first()).toBeVisible()
      await check(page, 'comparator, result page 1', violations)

      await page.getByRole('checkbox', { name: /Only dimension changes/ }).check()
      await expect(page.getByText('Changed', { exact: true }).first()).toBeVisible()
      await check(page, 'comparator, dimension changes', violations)
      await page.getByRole('checkbox', { name: /Only transparency changes/ }).check()
      await check(page, 'comparator, both filters', violations)
      await page.getByRole('button', { name: /^Removed/ }).click()
      await expect(page.getByText('No file matches these filters.')).toBeVisible()
      await check(page, 'comparator, no file matches', violations)
      await page.getByRole('button', { name: 'Show every file' }).click()
      await page.locator('nav.mas-pages button.mas-pages__page', { hasText: '2' }).first().click()
      await check(page, 'comparator, page 2', violations)

      // A pair with nothing that changes an image, then a version whose download never matches.
      await page.getByRole('button', { name: 'Put away' }).press('Enter')
      await compare(page, '26.1', '26.2')
      await expect(page.getByText('No file that can change an image differs.', { exact: true })).toBeVisible({
        timeout: 15_000,
      })
      await check(page, 'comparator, nothing differs', violations)
      await page.getByRole('button', { name: 'Put away' }).press('Enter')
      await compare(page, '26.3', '26.4-snapshot-3')
      await expect(page.getByText('The comparison did not finish')).toBeVisible({ timeout: 15_000 })
      await check(page, 'comparator, failed', violations)

      violations.push(...missingKeys(await missing(page)))
      expectNoViolations(
        `versions-compare-${String(width)}-${text}`,
        `comparator of two versions, window ${String(width)} px, text ${text} %`,
        violations,
      )
    })
  }

  test(`versions: comparator blocks from 280 to 900 px, text ${text} %`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openApp(page, text, COMPARE_STEP_MS)
    await openComparator(page)
    const violations: Violation[] = []
    const place = async (state: string): Promise<void> => {
      for (const width of BLOCK_WIDTHS) {
        await page.evaluate((px) => {
          const blocks = '.mas-compare-pick, .mas-compare-files, .mas-versions-scan, .mas-versions-changes, .mas-tiles'
          for (const el of document.querySelectorAll<HTMLElement>(blocks)) el.style.maxInlineSize = `${String(px)}px`
        }, width)
        await check(page, `${state}, blocks of ${String(width)} px`, violations)
      }
    }
    await place('pick')
    await compare(page, '26.1', '26.3')
    await expect(page.getByRole('heading', { name: '26.1 → 26.3' })).toBeVisible({ timeout: 15_000 })
    await place('result')
    violations.push(...missingKeys(await missing(page)))
    expectNoViolations(`versions-compare-blocks-${text}`, `blocks of the comparator, text ${text} %`, violations)
  })
}

test('versions: comparator, no focus outline after click and Tab', async ({ page }) => {
  await openApp(page, '100', COMPARE_STEP_MS)
  await openComparator(page)
  await compare(page, '26.1', '26.3')
  await expect(page.getByRole('heading', { name: '26.1 → 26.3' })).toBeVisible({ timeout: 15_000 })
  expectNoViolations('versions-compare-focus', 'comparator, focus', await focusViolations(page))
})
