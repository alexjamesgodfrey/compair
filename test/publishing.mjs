import { chromium, webkit } from 'playwright'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { illustration, labels } from '../demo/catalog.ts'
import { pair, request, preparePhoto } from '../scripts/plates.ts'
import AxeBuilder from '@axe-core/playwright'

const origin = 'http://localhost:4187'
const send = async (url, init) => {
  const target = new URL(url)
  return fetch(origin + target.pathname + target.search, {
    ...init,
    headers: { ...init.headers, Origin: origin },
  })
}
mkdirSync('.cache/qa', { recursive: true })
for (const engine of [chromium, webkit]) {
  const root = mkdtempSync(join(tmpdir(), 'compair-check-'))
  const browser = await engine.launch()
  try {
    const index = engine === webkit ? 16 : 15
    const context = await browser.newContext({
      viewport: { width: 382, height: 580 },
      isMobile: true,
      hasTouch: true,
    })
    const page = await context.newPage()
    page.setDefaultTimeout(9000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.name))
    page.on('request', (r) => {
      const u = new URL(r.url())
      if (u.protocol.startsWith('http') && u.origin !== origin) errors.push('Unexpected external request')
    })
    const btn = (name) => page.getByRole('button', { name, exact: true }).first()
    const account = async (i) => {
      await page.goto(origin + '/fixture/' + i)
      await page.locator('.choose:enabled').first().waitFor()
      if (await btn('Open menu').isVisible()) await btn('Open menu').click()
      await page.locator('.alias:visible').first().click()
      await page.getByLabel('Username').waitFor()
    }
    await account(3)
    assert.equal(await page.locator('.publisher').count(), 0, 'Records alone must not grant publishing')
    await account(index)
    await page.getByText('Plate uploads', { exact: true }).click()
    const input = page.getByLabel('Pairing code')
    await input.fill(pair(root))
    await btn('Connect computer').click()
    await btn('Disconnect computer').waitFor()
    await page.reload()
    await page.getByText('Plate uploads', { exact: true }).click()
    await btn('Disconnect computer').waitFor()
    assert.equal((await request('status', undefined, root, send)).year, 2026)
    const photo = join(root, 'example.jpg')
    const label = 'RALLY ' + index
    await sharp(Buffer.from(illustration(index, true).replace(labels[index], label)))
      .resize(840)
      .jpeg()
      .toFile(photo)
    const bundle = await preparePhoto({
      photo,
      label,
      region: 'CA',
      box: [0.362, 0.52, 0.276, 0.111],
      uploaded: '2026-01-01T00:00:00Z',
      reactions: [{ emoji: '❤️', at: '2026-01-01T00:01:00Z' }],
    })
    const pick = page.getByLabel('Prepared plate')
    const choose = async (data) =>
      pick.setInputFiles({
        name: 'photo.compair',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from(JSON.stringify(data)),
      })
    await choose({ ...bundle, scene: 'bad' })
    await page.getByText('Choose a valid review file for this competition.').waitFor()
    await choose(bundle)
    const confirm = btn('Publish plate')
    await confirm.waitFor()
    assert(await confirm.isDisabled())
    for (const [w, h] of [
      [320, 568],
      [382, 580],
      [951, 537],
      [402, 714],
      [834, 1078],
      [1440, 900],
    ]) {
      await page.setViewportSize({ width: w, height: h })
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(80)
      assert(
        await page.evaluate(() => {
          const dialog = document.querySelector('dialog[open]')
          const imgs = Array.from(dialog.querySelectorAll('img'))
          return (
            dialog.scrollWidth <= dialog.clientWidth + 1 &&
            dialog.querySelector('.publishReview .primary').getBoundingClientRect().bottom <=
              dialog.getBoundingClientRect().bottom &&
            document.documentElement.scrollWidth <= innerWidth + 1 &&
            imgs.length === 3 &&
            imgs.every((img) => img.complete && img.naturalWidth > 0)
          )
        }),
        'Review images or overflow at ' + w
      )
      await page.screenshot({ path: '.cache/qa/publisher-' + engine.name() + '-' + w + '.png' })
    }
    const report = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze()
    assert.deepEqual(
      report.violations.map((v) => [v.id, v.nodes[0].target]),
      []
    )
    await page.getByRole('checkbox', { name: /checked the photos/ }).check()
    await confirm.click()
    await page.getByText('Plate added to voting.').waitFor()
    assert.equal((await request('add', bundle, root, send)).added, false)
    await btn('Disconnect computer').click()
    await input.waitFor()
    await assert.rejects(request('status', undefined, root, send), /disconnected/)
    assert.deepEqual(errors, [])
    console.log(
      engine.name(),
      'pairing, reload, review, six sizes, accessibility, publication, retry and revocation passed'
    )
  } finally {
    await browser.close()
    rmSync(root, { recursive: true, force: true })
  }
}
