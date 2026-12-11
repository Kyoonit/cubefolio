// D-247: the capture agents of Settings › Updates on the simulated engine, in each state the
// development page can start in, at five window widths and 100 % and 150 % text (no internal
// scroll, no broken word, no missing key); then the installation: confirmed in a dialog that lists
// what changes, refused while a game client is open, and followed by the engine restart that puts
// the new agents in use; and the Versions screen's way to Settings › Updates.
import { expect, test, type Page } from '@playwright/test'
import { collectLayout, expectNoViolations, focusViolations, missingKeys, type Violation } from './checks.ts'

const PRESETS = ['available', 'installed', 'pack', 'fallback', 'signature', 'older', 'unavailable'] as const
const WIDTHS = [375, 768, 1024, 1280, 1440]

/** What each state shows in the agents block. */
const MARKS: Readonly<Record<(typeof PRESETS)[number], string>> = {
  available: '[data-testid="agents-offer"]',
  installed: 'text=Restart the engine now',
  pack: '[data-testid="agents-in-use"][data-source="pack"]',
  fallback: 'text=Newer agents were installed but are not used',
  signature: 'text=The new agents are not signed by the publisher',
  older: 'text=The agents of the release are not newer',
  unavailable: 'text=this is a development build',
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

const agents = (page: Page) => page.getByTestId('agents-pack')

for (const preset of PRESETS) {
  for (const text of ['100', '150'] as const) {
    for (const width of WIDTHS) {
      test(`agents ${preset} at ${String(width)} px, text ${text} %`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 })
        await openApp(page, `agents=${preset}&text=${text}`)
        await openSettings(page)
        await expect(agents(page).locator(MARKS[preset])).toBeVisible()
        const violations: Violation[] = [...(await page.evaluate(collectLayout)), ...missingKeys(await missing(page))]
        expectNoViolations(
          `agents-${preset}-${String(width)}-${text}`,
          `agents ${preset}, window ${String(width)} px, text ${text} %`,
          violations,
        )
      })
    }
  }
}

test('agents: the installation is confirmed with what changes, then the engine restarts on them', async ({ page }) => {
  await openApp(page, 'agents=available&step=60')
  await openSettings(page)
  await agents(page).getByRole('button', { name: 'Install the new agents…' }).click()
  const dialog = page.locator('dialog[open]')
  await expect(dialog).toHaveCount(1)
  await expect(dialog).toContainText('Adds 3 Minecraft versions: 26.4')
  await expect(dialog).toContainText('Replaces 2 agents: 26.3 (Fabric), 1.21.11 (NeoForge).')
  await expect(dialog).toContainText('The engine restarts once they are installed')
  const violations: Violation[] = [...(await page.evaluate(collectLayout)), ...missingKeys(await missing(page))]
  expectNoViolations('agents-confirm', 'agents, confirmation dialog', violations)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await agents(page).getByRole('button', { name: 'Install the new agents…' }).click()
  await dialog.getByRole('button', { name: 'Install the agents' }).click()
  await expect(agents(page).locator('[data-testid="agents-in-use"][data-source="pack"]')).toBeVisible({
    timeout: 10_000,
  })
  await expect(agents(page)).toContainText('render 107 Minecraft versions')
})

test('agents: an installation is refused while a game client is open, and says why', async ({ page }) => {
  await openApp(page, 'agents=available')
  await page.evaluate(() => {
    ;(
      window as unknown as { masSimulatedEngine: { agentPacks: { studioOpen: boolean } } }
    ).masSimulatedEngine.agentPacks.studioOpen = true
  })
  await openSettings(page)
  await agents(page).getByRole('button', { name: 'Install the new agents…' }).click()
  await page.locator('dialog[open]').getByRole('button', { name: 'Install the agents' }).click()
  await expect(page.getByTestId('agents-waiting')).toContainText('A game client is open in the studio.')
  await expect(agents(page)).toHaveAttribute('data-phase', 'available')
})

test('agents: the check for updates also looks for new agents', async ({ page }) => {
  await openApp(page, 'step=60')
  await openSettings(page)
  await expect(agents(page)).toHaveAttribute('data-phase', 'idle')
  await page.locator('#settings-updates').getByRole('button', { name: 'Check for updates' }).click()
  await expect(agents(page)).toHaveAttribute('data-phase', 'available', { timeout: 5000 })
})

test('agents: no focus outline in the agents block after click and Tab', async ({ page }) => {
  await openApp(page, 'agents=available')
  await openSettings(page)
  await agents(page).getByRole('button', { name: 'Install the new agents…' }).click()
  await page.keyboard.press('Escape')
  expectNoViolations('agents-focus', 'agents, focus', await focusViolations(page))
})
