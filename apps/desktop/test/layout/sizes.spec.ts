// The sizes of wave U3 (D-153 to D-155) in the whole window on the simulated engine (dev/app.html,
// scenario `populated`): the render step of the new-collection wizard with several sizes and the
// warning of an uneven ratio, then the recap; the page of a collection of several sizes with its
// exports kept in step and its export panel on the collection's sizes; and the export panel of
// another collection with sizes chosen, the folder of each size and "Keep in step". Each state is
// checked at five window widths and at 100 % and 150 % text: no internal scroll, no broken word, no
// missing key; and no focus outline after click and Tab.
import { expect, test, type Page } from '@playwright/test'
import { collectLayout, expectNoViolations, focusViolations, missingKeys, type Violation } from './checks.ts'

const WIDTHS = [375, 768, 1024, 1280, 1440]

async function openApp(page: Page, text: string): Promise<void> {
  await page.goto(`/dev/app.html?scenario=populated&text=${text}`)
  await page.waitForSelector('nav.mas-rail button')
  await page.waitForTimeout(300)
}

const missing = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { masAppMissingKeys: string[] }).masAppMissingKeys)

async function collections(page: Page): Promise<void> {
  await page.locator('nav.mas-rail button', { hasText: 'Collections' }).click()
  await page.waitForTimeout(300)
}

/** The layout of the page as it stands, each violation named after the state checked. */
async function check(page: Page, state: string, violations: Violation[]): Promise<void> {
  await page.waitForTimeout(250)
  for (const v of await page.evaluate(collectLayout)) violations.push({ ...v, selector: `[${state}] ${v.selector}` })
}

/** Ticks the size checkbox whose label is exactly `label` (`64 px`), within `scope`. */
async function tick(page: Page, scope: string, label: string): Promise<void> {
  await page.locator(scope).getByRole('checkbox', { name: label, exact: true }).check()
}

async function openCollection(page: Page, name: string): Promise<void> {
  await collections(page)
  await page.getByText(name, { exact: true }).first().click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  await page.waitForTimeout(300)
}

for (const text of ['100', '150'] as const) {
  for (const width of WIDTHS) {
    test(`sizes: wizard render step at ${String(width)} px, text ${text} %`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await openApp(page, text)
      await collections(page)
      await page.getByRole('button', { name: 'New collection' }).first().click()
      await page
        .locator('label', { has: page.locator('input[type="radio"][value="26.3"]') })
        .first()
        .click()
      await page.getByRole('button', { name: 'Next', exact: true }).click()
      await page.getByRole('button', { name: 'Next', exact: true }).click()
      const sizes = 'fieldset:has(legend:text-is("Sizes of the images"))'
      await tick(page, sizes, '64 px')
      await tick(page, sizes, '48 px')
      await expect(page.locator('.mas-size-checks__warning')).toBeVisible()
      await expect(page.getByText('Rendered by Minecraft', { exact: false }).first()).toBeVisible()
      const violations: Violation[] = []
      await check(page, 'render step, three sizes', violations)
      await page.getByRole('button', { name: 'Next', exact: true }).click()
      await expect(page.getByText('48 px, 64 px, and 512 px', { exact: false }).first()).toBeVisible()
      await check(page, 'recap', violations)
      violations.push(...missingKeys(await missing(page)))
      expectNoViolations(
        `sizes-wizard-${String(width)}-${text}`,
        `wizard of several sizes, window ${String(width)} px, text ${text} %`,
        violations,
      )
    })

    test(`sizes: kept outputs and export panel at ${String(width)} px, text ${text} %`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await openApp(page, text)
      const violations: Violation[] = []

      // A collection of several sizes: its sizes, its kept outputs, the quick choice of its sizes.
      await openCollection(page, 'Vanilla (current)')
      await expect(page.getByRole('heading', { name: 'Exports kept in step' })).toBeVisible()
      await expect(page.locator('.mas-kept-output')).toHaveCount(2)
      await page.getByRole('button', { name: 'Export', exact: true }).first().click()
      await page.locator('label.mas-choice', { hasText: "The collection's sizes" }).click()
      await check(page, 'collection of several sizes, export on its sizes', violations)

      // Another collection: sizes chosen, one folder per size, kept in step.
      await openCollection(page, 'Vanilla 1.8.9')
      await page.getByRole('button', { name: 'Export', exact: true }).first().click()
      await page.locator('label.mas-choice', { hasText: 'Choose the sizes' }).click()
      const chosen = 'fieldset:has(legend:text-is("Sizes"))'
      await tick(page, chosen, '16 px')
      await tick(page, chosen, '64 px')
      await page.getByLabel('Destination folder').fill('D:\\Exports\\Vanilla 1.8.9')
      await page.getByRole('checkbox', { name: 'Keep this export in step with the collection' }).check()
      await expect(page.getByText('One folder per size').first()).toBeVisible({ timeout: 10_000 })
      await check(page, 'export of chosen sizes', violations)

      violations.push(...missingKeys(await missing(page)))
      expectNoViolations(
        `sizes-export-${String(width)}-${text}`,
        `kept outputs and export of several sizes, window ${String(width)} px, text ${text} %`,
        violations,
      )
    })
  }
}

test('sizes: no focus outline on the size choices after click and Tab', async ({ page }) => {
  await openApp(page, '100')
  await openCollection(page, 'Vanilla 1.8.9')
  await page.getByRole('button', { name: 'Export', exact: true }).first().click()
  await page.locator('label.mas-choice', { hasText: 'Choose the sizes' }).click()
  expectNoViolations('sizes-focus', 'export panel of several sizes, focus', await focusViolations(page))
})
