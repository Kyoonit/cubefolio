// The Environment screen of wave U6A in the whole window on the simulated engine (dev/app.html,
// scenario `populated`): the priority list of a collection with two packs (one partial and
// accepted), a pack's details, a move and the confirmation before saving (I-6, D-216), a compatible
// pack accepted ahead for a later version (its confirmation and banner: nothing rendered again), a pack
// imported and a folder refused; the conflicts and the view of one element beside its vanilla twin
// (D-218); the limits of 1.6.4 (one pack) and 1.5.2 (texture packs) and the locks (frozen, staged)
// and an unknown pack format. Wave U6C: a NeoForge collection (its loaders, badges, dependencies, the
// `wrong-loader` check and the NeoForge checks) and the Forge and two-loader refusals. Each state is checked at five window widths and at 100 % and 150 %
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
      await expect(page.getByText('The packs or mods changed since the integrated images were drawn')).toBeVisible()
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

    test(`environment: mods at ${String(width)} px, text ${text} %`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await openApp(page, text)
      const violations: Violation[] = []

      // No support (D-219): a version whose agent runs Ornithe says why, and offers nothing else.
      await openEnvironment(page, 'Vanilla 1.8.9')
      await expect(page.getByText('runs on Ornithe, not on Fabric Loader', { exact: false })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Import mods (.jar)' })).toHaveCount(0)
      await check(page, 'mods: no support', violations)

      await openEnvironment(page, 'Icons 26.3')
      await expect(page.getByText('No mod in the list', { exact: false })).toBeVisible()
      await check(page, 'mods: empty', violations)

      // The list, its checks, the elements of a mod by class (D-226).
      await openEnvironment(page, 'Crisp 26.2')
      const mods = page.locator('[data-mod-drop]')
      await expect(mods.getByText('Ruby Tools', { exact: true }).first()).toBeVisible()
      await expect(mods.getByText('No problem found', { exact: false })).toBeVisible()
      await mods.locator('[data-mod] .mas-env-details__summary').first().click()
      await check(page, 'mods: list', violations)

      // A mod added: errors, warnings and notes after the checks (D-222).
      await mods.getByRole('button', { name: 'Add Copper Pipes to the list' }).click()
      await expect(mods.locator('[data-check="missing-dependency"]')).toBeVisible()
      await expect(mods.locator('[data-check="missing-recommended"]')).toBeVisible()
      await expect(mods.locator('[data-check="missing-suggested"]')).toBeVisible()
      await check(page, 'mods: checks at each level', violations)

      // The first launch is asked first (D-225), then the list is saved.
      await mods.getByRole('button', { name: 'Save the mods…' }).click()
      await expect(page.getByRole('dialog').locator('[data-mod-warning]')).toBeVisible()
      await check(page, 'mods: first-launch warning', violations)
      await page.getByRole('dialog').getByRole('button', { name: 'Accept and save', exact: true }).click()
      await expect(page.getByText('The list is saved', { exact: true })).toBeVisible()
      await check(page, 'mods: saved', violations)

      // An import (D-220, D-229): a NeoForge jar is kept but not added to this Fabric list, a Forge jar and a
      // jar of two loaders are refused.
      await mods.getByRole('button', { name: 'Import mods (.jar)' }).click()
      await expect(mods.locator('[data-refusal="loader-not-supported"]')).toBeVisible({ timeout: 10_000 })
      await expect(mods.getByText('is a Forge mod (ironchests)', { exact: false })).toBeVisible()
      await expect(mods.locator('[data-refusal="several-loaders"]')).toBeVisible()
      await expect(
        mods.locator('[data-mod-import-result]').getByText('NeoForge mod', { exact: false }).first(),
      ).toBeVisible()
      await check(page, 'mods: import with refusals', violations)

      // Files dropped on the part: the jar is imported, the text file is refused with a message.
      await page.evaluate(() => {
        const zone = document.querySelector('[data-mod-drop]')
        const files = new DataTransfer()
        files.items.add(new File(['jar'], 'glow-torches-1.0.jar'))
        files.items.add(new File(['text'], 'notes.txt'))
        zone?.dispatchEvent(new DragEvent('drop', { dataTransfer: files, bubbles: true, cancelable: true }))
      })
      await expect(mods.getByText('notes.txt is not a .jar file', { exact: false })).toBeVisible()
      await expect(mods.getByText('Glow Torches', { exact: false }).first()).toBeVisible({ timeout: 10_000 })
      await check(page, 'mods: files dropped', violations)

      // The elements of the last generation: one more page, then a mod's elements failed to render.
      const elements = page.locator('[data-elements]')
      await elements.getByRole('button', { name: 'Show more' }).click()
      await expect(elements.getByText('40 of', { exact: false })).toBeVisible()
      await elements.getByLabel('Namespace').selectOption('rubytools')
      await elements.getByLabel('Class', { exact: true }).selectOption('not-renderable')
      await expect(elements.getByText('Failure: render_timeout', { exact: true })).toBeVisible()
      await check(page, 'mods: elements by class', violations)
      // U6B R-3: a reason holding a long texture path wraps after its separators, never past the page.
      await elements.getByLabel('Class', { exact: true }).selectOption('registered')
      await expect(elements.getByText('ruby_lens_leggings_trim_quartz', { exact: false })).toBeVisible()
      await check(page, 'mods: a reason with a long path', violations)

      await page.getByRole('button', { name: 'Copy diagnostics' }).click()
      await expect(page.getByText(/The diagnostics are copied|The clipboard refused the copy/).first()).toBeVisible()
      await check(page, 'mods: diagnostics', violations)

      violations.push(...missingKeys(await missing(page)))
      expectNoViolations(
        `environment-mods-${String(width)}-${text}`,
        `environment mods, window ${String(width)} px, text ${text} %`,
        violations,
      )
    })

    test(`environment: NeoForge mods at ${String(width)} px, text ${text} %`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await openApp(page, text)
      const violations: Violation[] = []

      // A NeoForge collection (D-228, D-230): both loaders offered, its loader, badges, the NeoForge launch.
      await openEnvironment(page, 'Golems 1.21.11')
      const mods = page.locator('[data-mod-drop]')
      await expect(mods.locator('[data-mod-loader-offer]')).toHaveCount(2)
      await expect(page.getByText('NeoForge 21.11.48, with the NeoForge mods of this collection')).toBeVisible()
      await expect(mods.locator('[data-mod] [data-mod-loader]').first()).toHaveText('NeoForge')
      await expect(mods.getByText('No problem found', { exact: false })).toBeVisible()
      await check(page, 'neoforge: list', violations)
      // The details of Copper Golems: its dependencies and its Jar-in-Jar mod.
      await mods.locator('[data-mod]', { hasText: 'Copper Golems' }).locator('.mas-env-details__summary').click()
      await expect(mods.getByText('golemcore', { exact: false }).first()).toBeVisible()
      await check(page, 'neoforge: details and dependencies', violations)

      // A kept Fabric mod says it is of the other loader; added, it gives wrong-loader and blocks the save.
      await expect(mods.locator('[data-kept-mod-note]').first()).toBeVisible()
      await mods.getByRole('button', { name: 'Add Ruby Tools to the list' }).click()
      await expect(mods.locator('[data-check="wrong-loader"]')).toBeVisible()
      await expect(mods.getByText('The list holds Fabric mods and NeoForge mods', { exact: false })).toBeVisible()
      await check(page, 'neoforge: wrong loader', violations)
      await mods.getByRole('button', { name: 'Undo the changes to the mods' }).click()

      // Quarrel Tweaks: the NeoForge checks at each level.
      await mods.getByRole('button', { name: 'Add Quarrel Tweaks to the list' }).click()
      await expect(mods.locator('[data-check="incompatible"]')).toBeVisible()
      await expect(mods.locator('[data-check="dependency-cycle"]')).toBeVisible()
      await expect(mods.locator('[data-check="discouraged"]')).toBeVisible()
      await expect(mods.locator('[data-check="loader-version"]').first()).toBeVisible()
      await check(page, 'neoforge: checks', violations)

      violations.push(...missingKeys(await missing(page)))
      expectNoViolations(
        `environment-neoforge-${String(width)}-${text}`,
        `environment NeoForge mods, window ${String(width)} px, text ${text} %`,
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
