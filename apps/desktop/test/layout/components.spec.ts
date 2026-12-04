// Components page (dev/components.html): every specimen in a container whose width steps from 280 to
// 900 px, at 100 % and 150 % text.
import { expect, test } from '@playwright/test'
import { collectLayout, expectNoViolations, focusViolations, missingKeys } from './checks.ts'

const WIDTHS = [...Array.from({ length: 16 }, (_, i) => 280 + i * 40), 900]

for (const text of ['100', '150'] as const) {
  for (const width of WIDTHS) {
    test(`components at ${String(width)} px, text ${text} %`, async ({ page }) => {
      await page.goto(`/dev/components.html?text=${text}&theme=dark`)
      await page.waitForSelector('[data-demo-specimen]')
      await page.evaluate((px) => {
        for (const el of document.querySelectorAll<HTMLElement>('[data-demo-specimen]')) {
          el.style.maxInlineSize = `${String(px)}px`
        }
      }, width)
      await page.waitForTimeout(150)
      const violations = [
        ...(await page.evaluate(collectLayout)),
        ...missingKeys(
          await page.evaluate(() => (window as unknown as { masDemoMissingKeys: string[] }).masDemoMissingKeys),
        ),
      ]
      expectNoViolations(
        `components-${String(width)}-${text}`,
        `components, specimen ${String(width)} px, text ${text} %`,
        violations,
      )
    })
  }
}

test('components: no focus outline after click and Tab', async ({ page }) => {
  await page.goto('/dev/components.html')
  await page.waitForSelector('[data-demo-specimen]')
  expectNoViolations('components-focus', 'components, focus', await focusViolations(page))
})

test('components: a busy confirm dialog survives two Escape presses and the lock follows the state', async ({
  page,
}) => {
  await page.goto('/dev/components.html')
  await page.waitForSelector('[data-demo-specimen]')
  const opener = page.getByRole('button', { name: 'Integrate the update' }).first()
  await opener.click()
  const dialog = page.locator('dialog[open]')
  await expect(dialog).toHaveCount(1)
  await dialog.getByRole('button', { name: 'Integrate', exact: true }).click()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  // Still busy: the dialog is open and the page is still locked.
  await expect(dialog).toHaveCount(1)
  expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe('hidden')
  // The operation ends (1.2 s): the owner closes it, the lock is released, focus is back.
  await expect(dialog).toHaveCount(0, { timeout: 5000 })
  expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe('')
  await expect(opener).toBeFocused()
})

test('components: cancelling a confirm dialog releases the page lock and returns focus to the opener', async ({
  page,
}) => {
  await page.goto('/dev/components.html')
  await page.waitForSelector('[data-demo-specimen]')
  const opener = page.getByRole('button', { name: 'Clean the cache' }).first()
  await opener.click()
  const dialog = page.locator('dialog[open]')
  await expect(dialog).toHaveCount(1)
  expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe('hidden')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe('')
  await expect(opener).toBeFocused()
})
