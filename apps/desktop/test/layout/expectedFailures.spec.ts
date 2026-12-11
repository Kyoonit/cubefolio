// D-248: the failures of a waiting preview split on the simulated engine (scenario expected-failures):
// the new failures first, each with "Mark as expected…" and one action for a code that failed several
// times, then the failure the collection acknowledged as expected, quieter, with "No longer expected…";
// the confirmation says no image is produced or replaced. Five window widths, 100 % and 150 % text: no
// internal scroll, no broken word, no missing key; then no focus outline.
import { expect, test, type Page } from '@playwright/test'
import { collectLayout, expectNoViolations, focusViolations, missingKeys, type Violation } from './checks.ts'

const WIDTHS = [375, 768, 1024, 1280, 1440]

async function openFailures(page: Page, text: string): Promise<void> {
  await page.goto(`/dev/app.html?scenario=expected-failures&text=${text}`)
  await page.waitForSelector('nav.mas-rail button')
  await page.locator('nav.mas-rail button', { hasText: 'Updates' }).click()
  await page.getByRole('button', { name: 'Everything (current)' }).first().click()
  await page.getByRole('button', { name: /^Failed · / }).click()
  await expect(page.getByTestId('failures-new')).toBeVisible({ timeout: 30_000 })
}

const missing = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { masAppMissingKeys: string[] }).masAppMissingKeys)

for (const text of ['100', '150'] as const) {
  for (const width of WIDTHS) {
    test(`expected failures: a preview's failures split at ${String(width)} px, text ${text} %`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await openFailures(page, text)
      const violations: Violation[] = []
      const check = async (state: string): Promise<void> => {
        await page.waitForTimeout(250)
        for (const v of await page.evaluate(collectLayout))
          violations.push({ ...v, selector: `[${state}] ${v.selector}` })
      }

      const fresh = page.getByTestId('failures-new')
      const expected = page.getByTestId('failures-expected')
      await expect(fresh).toContainText('2 new failures')
      await expect(expected).toContainText('1 expected failure, acknowledged')
      await expect(page.getByText('Expected failures', { exact: true }).first()).toBeVisible()
      await check('plan, failures split')

      await fresh.getByRole('button', { name: 'Mark as expected…' }).first().click()
      const dialog = page.locator('dialog[open]')
      await expect(dialog).toContainText('No image is produced or replaced')
      await check('mark as expected, confirmation')
      await dialog.getByRole('button', { name: 'Mark as expected' }).click()
      await expect(fresh).toContainText('1 new failure')
      await expect(expected).toContainText('2 expected failures, acknowledged')
      await check('plan, after marking')

      await expected.getByRole('button', { name: 'No longer expected…' }).first().click()
      await expect(dialog).toContainText('No image is produced or replaced')
      await check('no longer expected, confirmation')
      await dialog.getByRole('button', { name: 'No longer expected' }).click()
      await expect(expected).toContainText('1 expected failure, acknowledged')

      violations.push(...missingKeys(await missing(page)))
      expectNoViolations(
        `expected-failures-${String(width)}-${text}`,
        `expected failures, window ${String(width)} px, text ${text} %`,
        violations,
      )
    })
  }
}

test('expected failures: no focus outline on the split failures after click and Tab', async ({ page }) => {
  await openFailures(page, '100')
  expectNoViolations('expected-failures-focus', 'expected failures, focus', await focusViolations(page))
})
