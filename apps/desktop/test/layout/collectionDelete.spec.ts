// D-243: deleting a collection on the simulated engine (dev/app.html). The confirmation dialog of a
// frozen historical collection, its confirmation (back to the list, a notice), and Windows' refusal
// shown under the header, at five window widths and 100 % and 150 % text: no internal scroll, no
// broken word, no missing key.
import { expect, test, type Page } from '@playwright/test'
import { collectLayout, expectNoViolations, missingKeys, type Violation } from './checks.ts'

const WIDTHS = [375, 768, 1024, 1280, 1440]

async function sweep(page: Page, state: string, violations: Violation[]): Promise<void> {
  await page.waitForTimeout(300)
  for (const v of await page.evaluate(collectLayout)) violations.push({ ...v, selector: `[${state}] ${v.selector}` })
}

async function openCollection(page: Page, name: string): Promise<void> {
  await page.locator('nav.mas-rail button', { hasText: 'Collections' }).click()
  await page.waitForTimeout(200)
  await page.getByText(name, { exact: true }).first().click()
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
}

for (const text of ['100', '150'] as const) {
  for (const width of WIDTHS) {
    test(`collection delete: dialog, notice and refusal at ${String(width)} px, text ${text} %`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`/dev/app.html?scenario=populated&text=${text}`)
      await page.waitForSelector('nav.mas-rail button')
      const violations: Violation[] = []

      await openCollection(page, 'Vanilla 1.8.9')
      await page.getByRole('button', { name: 'Delete the collection' }).click()
      const dialog = page.locator('dialog[open]')
      await expect(dialog.getByRole('heading', { name: 'Delete the collection "Vanilla 1.8.9"?' })).toBeVisible()
      await expect(dialog).toContainText('Recycle Bin')
      await expect(dialog).toContainText('historical collection')
      // Cancel is first and has the focus: Escape or Enter on it deletes nothing.
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
      await sweep(page, 'dialog', violations)
      await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
      await expect(page.locator('dialog[open]')).toHaveCount(0)
      await expect(page.getByText('Vanilla 1.8.9 deleted')).toBeVisible()
      await expect(page.getByText('Vanilla 1.8.9', { exact: true })).toHaveCount(0)
      await sweep(page, 'list after deletion', violations)

      // Windows keeps the snapshot's folder: the refusal is shown, and the collection stays.
      await openCollection(page, 'Snapshot preview')
      await page.getByRole('button', { name: 'Delete the collection' }).click()
      await page.locator('dialog[open]').getByRole('button', { name: 'Delete', exact: true }).click()
      await expect(page.getByText('The collection was not deleted')).toBeVisible()
      await sweep(page, 'refusal', violations)

      const missing = await page.evaluate(
        () => (window as unknown as { masAppMissingKeys: string[] }).masAppMissingKeys,
      )
      violations.push(...missingKeys(missing))
      expectNoViolations(
        `collection-delete-${String(width)}-${text}`,
        `collection delete, window ${String(width)} px, text ${text} %`,
        violations,
      )
    })
  }
}
