import fs from 'node:fs'
import config from '../config/competition.ts'
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'
import AxeBuilder from '@axe-core/playwright'
const root = 'http://localhost:4187',
  out = '.cache/qa'
fs.mkdirSync(out, { recursive: true })
const report = []
const screens = [
  ['small', 320, 568],
  ['mobile', 390, 844],
  ['small-landscape', 568, 320],
  ['phone-landscape', 667, 375],
  ['landscape', 844, 390],
  ['duo-folded', 382, 594],
  ['duo-safari-closed', 382, 580],
  ['duo-safari-open', 951, 537],
  ['duo', 540, 720],
  ['duo-open', 720, 540],
  ['duo-wide', 1114, 744],
  ['tablet', 820, 1180],
  ['tablet-landscape', 1180, 820],
  ['laptop', 1024, 768],
  ['desktop', 1440, 900],
  ['wide', 1920, 1080],
]
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  try {
    for (const [key, width, height] of screens) {
      const name = engine.name() + '-' + key,
        errors = []
      const context = await browser.newContext({
        viewport: { width, height },
        isMobile: width < 1000,
        hasTouch: width < 1000,
        reducedMotion: 'reduce',
        deviceScaleFactor: 1,
        acceptDownloads: true,
      })
      const page = await context.newPage()
      page.setDefaultTimeout(6500)
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('response', (res) => {
        if (res.status() >= 400 && !res.url().includes('/favicon.ico'))
          errors.push(res.status() + ' ' + new URL(res.url()).pathname)
      })
      const button = (s) => page.getByRole('button', { name: s, exact: true }).first()
      const open = async (s) => {
        if (width < 1024) await button('Open menu').click()
        await button(s).click()
      }
      async function capture(stage) {
        await page.evaluate(() => document.fonts.ready)
        await page.waitForTimeout(110)
        const metrics = await page.evaluate(() => {
          const pair = [...document.querySelectorAll('.choose')].map((x) => [x.clientWidth, x.clientHeight])
          return {
            footer: Math.ceil(
              (document.querySelector('footer')?.getBoundingClientRect().bottom || 0) -
                (visualViewport?.height || innerHeight)
            ),
            scroll: document.documentElement.scrollHeight - innerHeight,
            countdown: Math.ceil(
              (document.querySelector('footer time')?.getBoundingClientRect().bottom || 0) - innerHeight
            ),
            width: innerWidth,
            over: document.documentElement.scrollWidth - innerWidth,
            pair,
            below: Math.round(
              (document.querySelector('.vote .actions')?.getBoundingClientRect().bottom || 0) - innerHeight
            ),
            badImage: [...document.querySelectorAll('img')].filter(
              (x) => x.src && x.complete && !x.naturalWidth
            ).length,
            dialogOverflow: [...document.querySelectorAll('dialog[open]')].some(
              (x) => x.scrollWidth > x.clientWidth + 1
            ),
          }
        })
        const findings = []
        if (metrics.over > 1 || metrics.dialogOverflow || metrics.badImage || metrics.width !== width)
          findings.push(metrics)
        if (stage === 'signin' && metrics.countdown > 0) findings.push(metrics)
        if (['signin', 'vote', 'ratings'].includes(stage) && (metrics.footer > 1 || metrics.scroll > 1))
          findings.push(metrics)
        if (
          stage === 'vote' &&
          (metrics.pair.length !== 2 ||
            metrics.below > 0 ||
            JSON.stringify(metrics.pair[0]) !== JSON.stringify(metrics.pair[1]))
        )
          findings.push(metrics)
        if (['mobile', 'duo', 'tablet', 'desktop'].includes(key) && engine === chromium) {
          const audit = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
            .analyze()
          for (const v of audit.violations)
            findings.push({
              issue: v.id,
              count: v.nodes.length,
              detail: v.nodes[0].failureSummary?.slice(0, 240),
              target: v.nodes[0].target,
            })
        }
        await page.screenshot({ path: out + '/' + name + '-' + stage + '.png' })
        report.push({ name, stage, metrics, findings })
        if (findings.length) console.log('Findings', name, stage, JSON.stringify(findings).slice(0, 400))
      }
      try {
        await page.goto(root)
        await page.getByLabel('Mobile number').waitFor()
        await capture('signin')
        assert.equal(await page.getByText(config.privateLabel).count(), 1)
        assert.equal(await page.getByText('How it works').count(), 0)
        assert.equal(await page.locator('h1').innerText(), config.headline.toLowerCase())
        assert.equal(await page.locator('input[type=tel]').getAttribute('placeholder'), '(555) 555-0100')
        assert.match(await page.locator('.countdown').innerText(), /[0-9]+[dms]/)
        await page.goto(root + '/fixture/3')
        await page.locator('.choose:enabled').first().waitFor()
        assert.equal(await page.locator('.vote h1').innerText(), config.ballotHeadline)
        await capture('vote')
        await button('Expand first photo').click()
        await page.locator('.context img.loaded').waitFor()
        await capture('context')
        await page.keyboard.press('Escape')
        await open('Rankings')
        await page.locator('.pod .loaded').first().waitFor()
        await capture('board')
        await page.locator('.pod').first().click()
        await page.getByText('Rating history').waitFor()
        await capture('detail')
        await page.keyboard.press('Escape')
        const search = await page.locator('.podLabel strong').first().innerText()
        await page.getByLabel('Find a plate').fill(search)
        await page.locator('.full .boardRow:not(.labels)').filter({ hasText: search }).waitFor()
        await page.getByRole('combobox', { name: 'Standings view' }).selectOption({ label: 'Contributors' })
        await page.getByText(/Average rating/).waitFor()
        await open('Activity')
        await page.getByText('Latest votes').waitFor()
        await page.locator('.event .thumb .loaded').first().waitFor()
        assert.equal(await page.locator('.event').first().locator('.thumb').count(), 2)
        assert.equal(await page.locator('.event').first().locator('.gain,.loss').count(), 2)
        await capture('activity')
        await page.getByLabel('Filter by member').selectOption({ index: 1 })
        await page.getByText('Member history').waitFor()
        await open('Vote')
        await page.locator('.choose:enabled').first().waitFor()
        await page.keyboard.press('ArrowRight')
        await page.locator('.ratingFlash').first().waitFor()
        assert.equal(await page.locator('.ratingFlash').count(), 2)
        assert.equal(await page.locator('.ratingFlash .gain').count(), 1)
        assert.equal(await page.locator('.ratingFlash .loss').count(), 1)
        await capture('ratings')
        await page.locator('.hint').filter({ hasText: '13 choices' }).waitFor()
        await page.locator('.choose:enabled').first().waitFor()
        await page.keyboard.press('u')
        await page.locator('.hint').filter({ hasText: '12 choices' }).waitFor()
        await page.locator('.choose:enabled').first().waitFor()
        await page.keyboard.press('s')
        await page.locator('.choose:enabled').first().waitFor()
        if (errors.length) throw Error(errors.join('; '))
        console.log('PASS', name)
      } catch (e) {
        console.log('FAIL', name, e.message.slice(0, 300), errors.slice(0, 3))
        report.push({ name, stage: 'flow', findings: [e.message] })
        await page.screenshot({ path: out + '/' + name + '-failure.png' }).catch(() => {})
      } finally {
        await context.close()
        fs.writeFileSync(out + '/report.json', JSON.stringify(report, null, 2))
      }
    }
  } finally {
    await browser.close()
  }
}
assert.equal(report.filter((r) => r.findings.length).length, 0)
console.log(report.length, 'screens checked')
