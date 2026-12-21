import fs from 'node:fs'
import config from '../config/competition.ts'
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'
import AxeBuilder from '@axe-core/playwright'
const root = 'http://localhost:4187',
  out = '.cache/qa'
fs.mkdirSync(out, { recursive: true })
const report = []
let fixture = 0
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
        if (
          ['signin', 'vote', 'ratings', 'draw'].includes(stage) &&
          (metrics.footer > 1 || metrics.scroll > 1)
        )
          findings.push(metrics)
        if (stage === 'stats' && key.startsWith('duo') && (metrics.footer > 1 || metrics.scroll > 1))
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
        // Spread the intensive repeated voting checks over the three unlocked members.
        await page.goto(root + '/fixture/' + (1 + (fixture++ % 3)))
        await page.locator('.choose:enabled').first().waitFor()
        assert.equal(await page.locator('.vote h1').innerText(), config.ballotHeadline)
        await capture('vote')
        assert.equal(await page.locator('.choose .scene img.loaded').count(), 2)
        assert.equal(await page.locator('.choose .plateFrame img.loaded').count(), 2)
        assert.equal(await page.locator('.choose .uploader .avatar').count(), 2)
        assert.equal(await page.locator('.choose .mystery').count(), 2)
        assert.equal(
          await page
            .locator('.mystery')
            .first()
            .evaluate((e) => getComputedStyle(e).animationName),
          'none'
        )
        assert.equal(await page.getByRole('button', { name: /expand|skip/i }).count(), 0)
        const cards = await page.evaluate(() =>
          [...document.querySelectorAll('.choose')].map((card) => {
            const box = (el) => {
              const { x, y, width, height } = el.getBoundingClientRect()
              return { x, y, width, height }
            }
            const scene = card.querySelector('.scene img'),
              plate = card.querySelector('.plateFrame img')
            return {
              full: box(scene),
              crop: box(plate),
              fit: getComputedStyle(scene).objectFit,
              card: box(card),
            }
          })
        )
        for (const { full, crop, fit, card } of cards) {
          assert.equal(fit, 'contain')
          assert(
            full.width >= 72 && full.height >= 68 && crop.width >= 52 && crop.height >= 24,
            JSON.stringify(cards)
          )
          assert(crop.x >= card.x && crop.x + crop.width <= card.x + card.width + 1)
          assert(
            full.x + full.width <= crop.x + 1 ||
              crop.x + crop.width <= full.x + 1 ||
              full.y + full.height <= crop.y + 1
          )
        }
        const [left, right] = cards
        if (Math.abs(left.card.y - right.card.y) < 1) {
          assert(left.full.x + left.full.width / 2 < left.crop.x + left.crop.width / 2)
          assert(right.full.x + right.full.width / 2 > right.crop.x + right.crop.width / 2)
        } else assert(left.card.y + left.card.height < right.card.y)
        await button('Draw').click()
        await page.locator('.choice[data-draw="true"] .ratingFlash').first().waitFor()
        assert.equal(await page.locator('.uploader .avatar:not(.mystery)').count(), 2)
        await capture('draw')
        await page.locator('.choose:enabled').first().waitFor()
        await button('Undo').click()
        await page.getByText(/12 choices made/).waitFor()
        await page.locator('.choose:enabled').first().waitFor()
        await open('Stats')
        await page.locator('.statThumb img.loaded').waitFor()
        await capture('stats')
        assert((await page.getByRole('slider', { name: 'Plate by Elo' }).boundingBox()).width > 250)
        await open('People')
        await page.locator('.lane').first().waitFor()
        await capture('people')
        await page.locator('.trophy').nth(1).scrollIntoViewIfNeeded()
        await page.locator('.trophyArt img.loaded').first().waitFor()
        await capture('trophies')
        await button('Votes').click()
        await button('Run the series').click()
        await page.locator('.score[data-over="true"]').waitFor()
        await page.locator('.duel').scrollIntoViewIfNeeded()
        await capture('duel')
        await page.locator('.lane').first().click()
        await page.locator('.driver .stripPlate img.loaded').waitFor()
        await capture('person')
        await page.keyboard.press('Escape')
        await open('Rankings')
        await page.locator('.pod .loaded').first().waitFor()
        await capture('board')
        await page.locator('.pod').first().click()
        await page.getByText('Rating history').waitFor()
        await page.locator('.detailPair img.loaded').nth(1).waitFor()
        await page.locator('dialog .event .byline .avatar').first().waitFor()
        await capture('detail')
        await page.keyboard.press('Escape')
        const search = await page.locator('.podLabel strong').first().innerText()
        await page.getByLabel('Find a plate').fill(search)
        await page.locator('.full .boardRow:not(.labels)').filter({ hasText: search }).waitFor()
        await page.getByRole('combobox', { name: 'Standings view' }).selectOption({ label: 'Contributors' })
        await page.getByText(/Average rating/).waitFor()
        await page.locator('.contributor .avatar').first().waitFor()
        assert.equal(
          await page.locator('.contributor').count(),
          await page.locator('.contributor .avatar').count()
        )
        await page.locator('.contributor').first().scrollIntoViewIfNeeded()
        await capture('contributors')
        await open('Activity')
        await page.getByText('Latest votes').waitFor()
        await page.locator('.event .thumb .loaded').first().waitFor()
        assert.equal(await page.locator('.event').first().locator('.thumb').count(), 2)
        assert.equal(await page.locator('.event').first().locator('.gain,.loss').count(), 2)
        assert.equal(
          await page.locator('.event .byline .avatar').count(),
          await page.locator('.event').count()
        )
        await capture('activity')
        const filter = page.getByRole('combobox', { name: 'Filter by member' })
        await filter.click()
        const options = page.getByRole('option')
        assert.equal(await options.locator('.avatar').count(), (await options.count()) - 1)
        await capture('member-filter')
        await options
          .filter({ hasNotText: /Everyone|Me ·/ })
          .first()
          .click()
        await page.getByText('Member history').waitFor()
        await page.locator('h2 .memberName .avatar').waitFor()
        assert.equal(await filter.locator('.avatar').count(), 1)
        await capture('member-history')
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
        await page.keyboard.press('d')
        await page.getByText(/13 choices made/).waitFor()
        await page.locator('.choose:enabled').first().waitFor()
        await page.keyboard.press('u')
        await page.getByText(/12 choices made/).waitFor()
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
