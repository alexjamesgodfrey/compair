import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium, webkit } from 'playwright'
import AxeBuilder from '@axe-core/playwright'

const root = 'http://localhost:4187'
const screens = [
  ['phone', 320, 568],
  ['duo', 382, 580],
  ['unfolded', 951, 537],
  ['tablet', 820, 1180],
  ['desktop', 1440, 900],
]
mkdirSync('.cache/qa', { recursive: true })
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  try {
    for (const [name, width, height] of screens) {
      const context = await browser.newContext({
        viewport: { width, height },
        isMobile: width < 1024,
        hasTouch: width < 1024,
        reducedMotion: 'reduce',
        acceptDownloads: true,
      })
      const page = await context.newPage()
      page.setDefaultTimeout(8000)
      const problems = []
      const seen = []
      page.on('pageerror', (e) => problems.push(e.message))
      page.on('request', (r) => seen.push(new URL(r.url()).pathname))
      page.on('response', (r) => {
        if (r.status() >= 400 && !r.url().endsWith('/favicon.ico'))
          problems.push(r.status() + ' ' + new URL(r.url()).pathname)
      })
      const btn = (name) => page.getByRole('button', { name, exact: true }).first()
      const menu = async () => {
        if (width < 1024) await btn('Open menu').click()
      }
      const layout = async () => {
        await page.evaluate(() => document.fonts.ready)
        const excess = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
        assert(excess <= 1, name + ' overflow ' + excess)
      }
      await page.goto(root + '/fixture/3')
      await menu()
      await btn('Records').click()
      await page.getByRole('heading', { name: 'Records' }).waitFor()
      await page.locator('.recordMember').first().waitFor()
      assert.equal(await page.locator('.recordMember').count(), 17)
      assert.equal(await page.locator('.recordMember .avatar').count(), 17)
      assert.equal(await page.getByRole('switch').count(), 0)
      assert.equal(await page.locator('.records input, .records form').count(), 0)
      assert.equal(await btn('Admin').count(), 0)
      assert.equal(await page.getByText('2026 · Read only').count(), 1)
      await layout()
      await page.screenshot({ path: '.cache/qa/records-' + engine.name() + '-' + name + '.png' })
      await page.locator('.recordMember').filter({ hasText: 'Cobalt' }).click()
      await page.locator('.recordHistory .audit').first().waitFor()
      await layout()
      if (name === 'phone' || name === 'desktop') {
        const a = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
          .analyze()
        assert.deepEqual(
          a.violations.map((v) => [v.id, v.nodes[0].target, v.nodes[0].failureSummary]),
          []
        )
        await btn('Review signals').click()
        await page
          .getByText(/pt max change/)
          .first()
          .waitFor()
        await btn('Audit revisions').click()
        await page.getByText('No revisions yet.').waitFor()
        await layout()
        for (const f of ['CSV', 'JSON']) {
          const [file] = await Promise.all([page.waitForEvent('download'), btn('Export ' + f).click()])
          assert.equal(file.suggestedFilename(), 'plates-2026.' + f.toLowerCase())
          assert.equal(await file.failure(), null)
        }
      }
      await page.reload()
      await page.locator('.recordMember').first().waitFor()
      assert(!seen.some((p) => p.startsWith('/api/admin/')))
      assert(seen.includes('/api/records/summary') && seen.includes('/api/records/history'))
      assert.deepEqual(problems, [])
      await context.close()
    }
    console.log(
      'PASS',
      engine.name(),
      'read-only records, member histories, downloads, account navigation and refresh on',
      screens.length,
      'screens'
    )
  } finally {
    await browser.close()
  }
}
