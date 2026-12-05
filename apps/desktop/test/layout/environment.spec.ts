// The Environment screen of wave U6A in the whole window on the simulated engine (dev/app.html,
// scenario `populated`): the priority list of a collection with two packs (one partial and
// accepted), a pack's details, a move and the confirmation before saving (I-6, D-216), a compatible
// pack accepted ahead for a later version (its confirmation and banner: nothing rendered again), a pack
// imported and a folder refused; the conflicts and the view of one element beside its vanilla twin
// (D-218); the limits of 1.6.4 (one pack) and 1.5.2 (texture packs) and the locks (frozen, staged)
// and an unknown pack format. Each state is checked at five window widths and at 100 % and 150 %
// text: no internal scroll, no broken word, no missing key; and no focus outline after click and Tab.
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

async function check(page: Page, state: string, violations: Violation[]): Promise<void> {
  await page.waitForTimeout(250)
  for (const v of await page.evaluate(collectLayout)) violations.push({ ...v, selector: `[${state}] ${v.selector}` })
}

/** The Environment screen of a collection, through its page. */
async function openEnvironment(page: Page, name: string): Promise<void> {
  await page.locator('nav.mas-rail button', { hasText: 'Collections' }).click()
  await page.waitForTimeout(200)
  await page.getByText(name, { exact: true }).first().click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  await page.getByRole('button', { name: 'Environment', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: `Environment of ${name}` })).toBeVisible()
  await page.waitForTimeout(300)
}

for (const text of ['100', '150'] as const) {
  for (const width of WIDTHS) {
    test(`environment: list, confirmation and import at ${String(width)} px, text ${text} %`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await openApp(page, text)
      const violations: Violation[] = []
      await openEnvironment(page, 'Crisp 26.2')
      await expect(page.getByText('Partially compatible').first()).toBeVisible()
      await expect(page.getByText('The packs changed since the integrated images were drawn')).toBeVisible()
      await check(page, 'environment of Crisp 26.2', violations)

      await page.locator('.mas-env-details__summary').first().click()
      await check(page, 'details of a pack', violations)

      await page.getByRole('button', { name: 'Move Crisp Edges 32x up' }).click()
      await expect(page.getByText('The list has changes that are not saved.')).toBeVisible()
      await check(page, 'list changed', violations)
      await page.getByRole('button', { name: 'Save the list…' }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await check(page, 'confirmation', violations)
      await page.getByRole('dialog').getByRole('button', { name: 'Save the list', exact: true }).click()
      await expect(page.getByText('The list is saved', { exact: true })).toBeVisible()
      await check(page, 'list saved', violations)

      // A compatible pack accepted ahead (D-216): the confirmation and the banner say nothing is rendered again.
      await page
        .getByRole('checkbox', { name: 'Load Crisp Edges 32x even on a version that says it was made for another' })
        .check()
      await expect(page.getByText('The list has changes that are not saved.')).toBeVisible()
      await check(page, 'acceptance ahead', violations)
      await page.getByRole('button', { name: 'Save the list…' }).click()
      await expect(page.getByRole('dialog').getByText('Crisp Edges 32x accepted ahead', { exact: false })).toBeVisible()
      await expect(page.getByRole('dialog').getByText('No element is rendered again', { exact: false })).toBeVisible()
      await check(page, 'confirmation of an acceptance', violations)
      await page.getByRole('dialog').getByRole('button', { name: 'Save the list', exact: true }).click()
      await expect(page.getByText('nothing will be rendered again for this change', { exact: false })).toBeVisible()
      await check(page, 'acceptance saved', violations)

      await page.getByRole('button', { name: 'Import a ZIP' }).click()
      await expect(page.getByText('Soft Light 1.4 is kept', { exact: true })).toBeVisible({ timeout: 10_000 })
      await check(page, 'pack imported', violations)
      await page.getByRole('button', { name: 'Import a folder' }).click()
      await expect(page.getByText('The pack was not imported').first()).toBeVisible({ timeout: 10_000 })
      await check(page, 'folder refused', violations)

      violations.push(...missingKeys(await missing(page)))
      expectNoViolations(
        `environment-list-${String(width)}-${text}`,
        `environment list, window ${String(width)} px, text ${text} %`,
        violations,
      )
    })

    test(`environment: conflicts and one element at ${String(width)} px, text ${text} %`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await openApp(page, text)
      const violations: Violation[] = []
      await openEnvironment(page, 'Crisp 26.2')
      const overrides = page.locator('.mas-env-overrides')
      await expect(overrides.locator('.mas-datalist button').first()).toBeVisible()
      await check(page, 'conflicts', violations)
      await overrides.getByRole('button', { name: 'Next page' }).click()
      await check(page, 'conflicts, page 2', violations)
      await overrides.locator('.mas-datalist button').first().click()
      await expect(page.getByRole('heading', { name: 'Vanilla compared with the packs' })).toBeVisible()
      await page.waitForTimeout(400)
      await check(page, 'element and vanilla', violations)
      violations.push(...missingKeys(await missing(page)))
      expectNoViolations(
        `environment-conflicts-${String(width)}-${text}`,
        `environment conflicts, window ${String(width)} px, text ${text} %`,
        violations,
      )
    })

    test(`environment: limits and locks at ${String(width)} px, text ${text} %`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await openApp(page, text)
      const violations: Violation[] = []
      const states = [
        ['Classic 1.6.4', 'applies one resource pack at a time'],
        ['Beta 1.5.2', 'use texture packs'],
        ['Vanilla 1.8.9', 'This collection is frozen: its packs cannot change'],
        ['Plants 1.21.11', 'Images wait in the staging area'],
        ['Snapshot preview', 'Not known yet'],
      ] as const
      for (const [name, says] of states) {
        await openEnvironment(page, name)
        await expect(page.getByText(says, { exact: false }).first()).toBeVisible()
        await check(page, `environment of ${name}`, violations)
      }
      violations.push(...missingKeys(await missing(page)))
      expectNoViolations(
        `environment-limits-${String(width)}-${text}`,
        `environment limits and locks, window ${String(width)} px, text ${text} %`,
        violations,
      )
    })
  }
}

test('environment: no focus outline on the list, the details and the dialog after click and Tab', async ({ page }) => {
  await openApp(page, '100')
  await openEnvironment(page, 'Crisp 26.2')
  // The dialog first: the sweep below clicks the page's buttons, "Back" among them.
  await page.getByRole('button', { name: 'Move Crisp Edges 32x up' }).click()
  await page.getByRole('button', { name: 'Save the list…' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Tab')
  const outline = await page.evaluate(() => {
    const active = document.activeElement
    return active === null ? 'none' : getComputedStyle(active).outlineStyle
  })
  expect(outline).toBe('none')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeHidden()
  await page.locator('.mas-env-details__summary').first().click()
  expectNoViolations('environment-focus', 'environment screen, focus', await focusViolations(page))
})
