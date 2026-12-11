// D-249: decide by difference, on the simulated engine (the large library: a preview of 26.3 waiting
// with hundreds of modified elements). The plan's list of Updates ordered by the share of differing
// pixels, the review in that order, a threshold decision confirmed then undone, and the review walking
// only the elements over the threshold: at five window widths, 100 and 150 % text, with no internal
// scroll, no broken word, no missing key; then the order and the decision checked on what they show.
import { expect, test, type Page } from '@playwright/test'
import { collectLayout, expectNoViolations, focusViolations, missingKeys, type Violation } from './checks.ts'

const WIDTHS = [375, 768, 1024, 1280, 1440]

async function openPlan(page: Page, text: string): Promise<void> {
  await page.goto(`/dev/app.html?scenario=large-library&text=${text}`)
  await page.waitForSelector('nav.mas-rail button')
  await page.locator('nav.mas-rail button', { hasText: 'Updates' }).click()
  await page.getByRole('button', { name: 'Everything (current)' }).first().click()
  await page.getByRole('button', { name: /^Modified · / }).click()
}

const missing = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { masAppMissingKeys: string[] }).masAppMissingKeys)

/** The shares shown in the "Pixels" cells, in order; null for an element without a measure. */
const shares = (page: Page): Promise<(number | null)[]> =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll('main *'))
      .filter((el) => el.children.length === 0 && /% of the pixels differ$|^Not comparable/.test(el.textContent ?? ''))
      .map((el) => {
        const match = /^([0-9.,]+) %/.exec(el.textContent ?? '')
        return match === null ? null : Number((match[1] ?? '').replaceAll(',', ''))
      }),
  )

for (const text of ['100', '150'] as const) {
  for (const width of WIDTHS) {
    test(`review by difference at ${String(width)} px, text ${text} %`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      const violations: Violation[] = []
      const check = async (state: string): Promise<void> => {
        await page.waitForTimeout(250)
        for (const v of await page.evaluate(collectLayout))
          violations.push({ ...v, selector: `[${state}] ${v.selector}` })
      }

      await openPlan(page, text)
      await page.getByRole('button', { name: 'Most different first' }).click()
      await check('plan, most different first')

      await page.getByRole('button', { name: /^Review [0-9,]+ elements$/ }).click()
      const card = page.getByTestId('review-by-difference')
      await expect(card).toBeVisible()
      await expect(page.getByRole('button', { name: 'Most different first' })).toHaveAttribute('aria-pressed', 'true')
      await check('review, most different first')

      await card.getByRole('button', { name: '5 %', exact: true }).click()
      await card.getByRole('button', { name: /^Accept these [0-9,]+$/ }).click()
      await expect(page.locator('dialog[open]')).toContainText('within 5 %')
      await check('review, threshold decision confirmed')
      await page.locator('dialog[open]').getByRole('button', { name: 'Apply' }).click()
      await expect(page.getByRole('button', { name: /^Undo: [0-9,]+ elements within 5 % accepted$/ })).toBeVisible()
      await expect(card).toContainText('No pending modified element differs by at most 5 %')
      await check('review, threshold decision applied')

      await card.getByRole('button', { name: /^Review only these [0-9,]+$/ }).click()
      await expect(page.getByRole('button', { name: /^Over 5 % · / })).toHaveAttribute('aria-pressed', 'true')
      await check('review, only over the threshold')

      violations.push(...missingKeys(await missing(page)))
      expectNoViolations(
        `review-by-difference-${String(width)}-${text}`,
        `review by difference, window ${String(width)} px, text ${text} %`,
        violations,
      )
    })
  }
}

test('review by difference: the plan and the review follow the order, a threshold decision is undone', async ({
  page,
}) => {
  await openPlan(page, '100')
  const planOrder = await shares(page)
  expect(planOrder.length).toBeGreaterThan(5)
  await page.getByRole('button', { name: 'Least different first' }).click()
  const ascending = (await shares(page)).filter((share): share is number => share !== null)
  expect(ascending).toEqual([...ascending].sort((a, b) => a - b))
  await page.getByRole('button', { name: 'Most different first' }).click()
  const descending = (await shares(page)).filter((share): share is number => share !== null)
  expect(descending).toEqual([...descending].sort((a, b) => b - a))
  const [largest] = descending

  // "Review N elements" opens the review in the same order, on the most different element.
  await page.getByRole('button', { name: /^Review [0-9,]+ elements$/ }).click()
  const facts = page.locator('.mas-facts')
  await expect(facts).toContainText(`${String(largest)} % of the pixels differ`)
  await expect(page.getByText(/^1 of [0-9,]+$/)).toBeVisible()

  // The threshold decision says its count, is confirmed, and the undo takes it back.
  const card = page.getByTestId('review-by-difference')
  await card.getByRole('button', { name: '5 %', exact: true }).click()
  const within = await card.getByText(/pending modified elements differ by at most 5 %/).textContent()
  const count = Number(/^([0-9,]+)/.exec(within ?? '')?.[1]?.replaceAll(',', '') ?? 'NaN')
  expect(count).toBeGreaterThan(0)
  const counts = page.locator('.mas-updates-review-bar p')
  const before = await counts.textContent()
  await card.getByRole('button', { name: `Accept these ${String(count)}` }).click()
  const dialog = page.locator('dialog[open]')
  await expect(dialog).toContainText(`${String(count)} elements marked accepted`)
  await expect(dialog).toContainText('Decisions already taken, and the elements without a pixel measure')
  await dialog.getByRole('button', { name: 'Apply' }).click()
  await expect(counts).toContainText(`${String(count)} accepted`)
  await page.getByRole('button', { name: `Undo: ${String(count)} elements within 5 % accepted` }).click()
  await expect(counts).toHaveText(before ?? '')

  // Only the elements over the threshold: the first is the most different one.
  await card.getByRole('button', { name: /^Review only these [0-9,]+$/ }).click()
  await expect(page.getByText(/^1 of [0-9,]+$/)).toBeVisible()
  await expect(facts).toContainText(`${String(largest)} % of the pixels differ`)
  expectNoViolations('review-by-difference-focus', 'review by difference, focus', await focusViolations(page))
})
