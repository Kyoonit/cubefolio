// The whole window on the simulated engine (dev/app.html): every screen reachable from the navigation
// rail, at five window widths, at 100 % and 150 % text, in three scenarios.
import { test, type Page } from '@playwright/test'
import { collectLayout, expectNoViolations, focusViolations, missingKeys, type Violation } from './checks.ts'

const SCENARIOS = ['populated', 'large-library', 'long-text'] as const
const WIDTHS = [375, 768, 1024, 1280, 1440]

async function openApp(page: Page, scenario: string, text: string): Promise<void> {
  await page.goto(`/dev/app.html?scenario=${scenario}&text=${text}`)
  await page.waitForSelector('nav.mas-rail button')
  await page.waitForTimeout(300)
}

const missing = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { masAppMissingKeys: string[] }).masAppMissingKeys)

for (const scenario of SCENARIOS) {
  for (const text of ['100', '150'] as const) {
    for (const width of WIDTHS) {
      test(`app ${scenario} at ${String(width)} px, text ${text} %`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 })
        await openApp(page, scenario, text)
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
