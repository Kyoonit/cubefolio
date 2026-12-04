// The checker checks itself: each rule is seen when broken and not seen when kept (no false positive).
import { expect, test } from '@playwright/test'
import { collectLayout } from './checks.ts'

const PAGE = `<style>
  .box { inline-size: 120px; block-size: 40px }
  .sr { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap }
  .rail { position: fixed; inset-block: 0; inset-inline-start: 0; inline-size: 50px; overflow-y: auto }
</style>
<div id="scroll-y" class="box" style="overflow: auto"><div style="block-size: 200px">tall</div></div>
<div id="scroll-x" class="box" style="overflow-x: scroll"><div style="inline-size: 400px">wide</div></div>
<div id="clip" class="box" style="overflow: hidden"><div style="inline-size: 400px">wide</div></div>
<div id="ellipsis" class="box" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap">a very long line of text that is cut</div>
<div id="broken" class="box" style="inline-size: 40px; overflow-wrap: anywhere">Extraordinarily</div>
<div id="kept" class="box">Whole words wrap between words only</div>
<code id="code" style="display: block; inline-size: 40px; overflow-wrap: anywhere">abcdefghijklmnopqrstuvwxyz</code>
<span class="sr">visually hidden text that is much longer than one pixel</span>
<nav class="mas-frame__rail rail"><div style="block-size: 3000px">rail</div></nav>`

test('the checker sees broken rules and ignores allowed ones', async ({ page }) => {
  await page.setContent(PAGE)
  const found = await page.evaluate(collectLayout)
  const text = found.map((v) => `${v.kind} ${v.selector}`).join('\n')
  expect(text).toContain('scroll-y div.box')
  expect(found.filter((v) => v.kind === 'scroll-y')).toHaveLength(1)
  expect(found.filter((v) => v.kind === 'scroll-x')).toHaveLength(1)
  expect(found.filter((v) => v.kind === 'clipped-x')).toHaveLength(1)
  expect(found.filter((v) => v.kind === 'broken-word').map((v) => v.detail)).toEqual([
    'word "Extraordinarily" broken across lines',
  ])
  expect(found.filter((v) => v.kind === 'page-scroll-x')).toHaveLength(0)
  expect(found).toHaveLength(4)
})
