import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'

const origin = 'http://localhost:4187'
const displayed = (n) => Math.round(n).toLocaleString('en-US')

for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  const context = await browser.newContext({
    viewport: engine === chromium ? { width: 951, height: 537 } : { width: 382, height: 580 },
    isMobile: true,
    hasTouch: true,
  })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const errors = [],
    requests = [],
    queued = []
  let votes = 0
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (path.startsWith('/api/')) requests.push(path)
    if (path === '/api/vote' && r.postDataJSON().kind === 'choice') votes++
  })
  page.on('response', async (res) => {
    const path = new URL(res.url()).pathname
    if (path === '/api/ahead' && res.ok()) {
      const data = await res.json().catch(() => null)
      if (data) queued.push(data.crops)
    }
  })
  await page.addInitScript(() => {
    window.probe = { login: false, decodes: 0, frames: [], gaps: 0 }
    const decode = HTMLImageElement.prototype.decode
    HTMLImageElement.prototype.decode = async function () {
      await decode.call(this)
      if (this.src.startsWith('blob:')) window.probe.decodes++
    }
    const observer = new MutationObserver(() => {
      if (document.querySelector('.login')) window.probe.login = true
      const values = [...document.querySelectorAll('.ratingFlash strong')].map((x) => x.textContent)
      if (values.length === 2) window.probe.frames.push(values)
      if (window.probe.frames.length && document.querySelector('.choose .loading,.choose .pulse'))
        window.probe.gaps++
    })
    observer.observe(document, { childList: true, subtree: true, characterData: true })
  })
  const btn = (s) => page.getByRole('button', { name: s, exact: true }).first()
  const nav = async (name) => {
    if (await btn('Open menu').isVisible()) await btn('Open menu').click()
    await btn(name).click()
  }
  const ready = () => page.locator('.choose:enabled').first().waitFor()
  const state = () => page.evaluate(() => history.state?.compair)
  const reload = async (then) => {
    requests.length = 0
    const at = Date.now()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await then()
    assert.equal(await page.evaluate(() => window.probe.login), false, 'sign-in flashed')
    assert.equal(requests.filter((x) => x === '/api/resume').length, 1)
    for (const route of ['me', 'info', 'ballot', 'board', 'detail', 'activity'])
      assert(!requests.includes('/api/' + route), 'extra startup request to ' + route)
    return Date.now() - at
  }
  try {
    await page.goto(origin + '/fixture/' + (engine === chromium ? 6 : 7))
    await ready()
    assert.equal(await page.locator('.tapbacks').count(), 2)
    assert.equal(await page.getByText('Before you vote').count(), 0)
    const first = (await state()).pair
    assert.equal(await page.locator('.choose .scene img.loaded').count(), 2)
    assert.equal(await page.locator('.choose .plateFrame img.loaded').count(), 2)
    await reload(ready)
    assert.equal((await state()).pair, first)
    await ready()
    const time = await reload(ready)
    assert.equal((await state()).pair, first)
    assert.equal(await page.locator('.choose img[src^="data:image/webp;"]').count(), 4)
    await page.waitForFunction(() => window.probe.decodes >= 12)
    const preloaded = queued.at(-1)
    assert.equal(preloaded.length, 6)
    for (const shot of preloaded)
      for (const kind of ['crop', 'context']) assert(requests.includes('/api/photo/' + shot + '/' + kind))
    for (let i = 0; i < 3; i++) {
      const answer = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/vote')
      const next = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/ballot')
      await page
        .locator('.choose')
        .nth(i % 2)
        .click()
      const receipt = await (await answer).json()
      const pair = await (await next).json()
      assert.deepEqual(pair.entries.map((e) => e.shots[0]).sort(), preloaded.slice(i * 2, i * 2 + 2).sort())
      await page.locator('.ratingFlash').first().waitFor()
      await page.waitForFunction(
        (values) =>
          [...document.querySelectorAll('.ratingFlash strong')].map((x) => x.textContent).join('/') ===
          values,
        receipt.ratings.map((r) => displayed(r.score)).join('/')
      )
      const positions = await page.evaluate(() =>
        [...document.querySelectorAll('.choice')].map((x, i) => {
          const frame = x.querySelector('.plateFrame').getBoundingClientRect(),
            value = x.querySelector('.ratingFlash').getBoundingClientRect(),
            reaction = x.querySelector('.tapbacks').getBoundingClientRect(),
            card = x.getBoundingClientRect()
          const overlaps = (a, b) =>
            a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
          return [
            Math.min(value.left - card.left, card.right - value.right),
            card.bottom - value.bottom,
            reaction.top - card.top,
            card.right - reaction.right,
            overlaps(frame, value) || overlaps(frame, reaction),
            overlaps(value, reaction),
          ]
        })
      )
      for (const [x, y, top, side, covered, clash] of positions)
        assert(
          x > 0 &&
            x < 20 &&
            y > 0 &&
            y < 20 &&
            top > 0 &&
            top < 25 &&
            side > 0 &&
            side < 25 &&
            !covered &&
            !clash,
          JSON.stringify(positions)
        )
      await ready()
      const samples = await page.evaluate(() => window.probe)
      if (i === 0) {
        for (const j of [0, 1])
          assert(new Set(samples.frames.map((x) => x[j])).size > 3, 'missing count animation')
      }
      assert.equal(samples.gaps, 0, 'blank image during transition')
      for (const id of preloaded.slice(i * 2, i * 2 + 2))
        for (const variant of ['crop', 'context'])
          assert.equal(
            requests.filter((p) => p === '/api/photo/' + id + '/' + variant).length,
            1,
            'duplicate ' + variant + ' download'
          )
    }
    for (let i = 3; i < 10; i++) {
      await ready()
      await page
        .locator('.choose')
        .nth(i % 2)
        .click()
      await page.locator('.ratingFlash').first().waitFor()
    }
    // Reload during the tenth confirmed receipt. No extra vote or assignment.
    await reload(() => btn('Keep voting').waitFor())
    assert.equal(votes, 10)
    assert(await btn('View rankings').isVisible())
    await btn('Keep voting').click()
    await ready()
    const continued = (await state()).pair
    await reload(ready)
    assert.equal((await state()).pair, continued)
    await page.getByText(/10 choices made/).waitFor()
    await btn('See rankings').click()
    await page.locator('.podLabel strong').first().waitFor()
    const term = await page.locator('.podLabel strong').first().innerText()
    const find = page.getByLabel('Find a plate')
    await find.fill(term)
    await page.evaluate(() => window.scrollTo(0, 420))
    await page.waitForTimeout(250)
    const y = await page.evaluate(() => scrollY)
    await reload(() => find.waitFor())
    assert.equal(await find.inputValue(), term)
    assert(Math.abs((await page.evaluate(() => scrollY)) - y) < 20, 'standings scroll lost')
    await page.locator('.pod').first().click()
    await page.getByText('Rating history').waitFor()
    const detail = (await state()).detail
    await reload(() => page.getByText('Rating history').waitFor())
    assert.equal((await state()).detail, detail)
    await btn('Close').click()
    await nav('Activity')
    const filter = page.getByLabel('Filter by member')
    await filter.focus()
    await filter.press('ArrowDown')
    await filter.press('Escape')
    assert.equal(await filter.getAttribute('aria-expanded'), 'false')
    await filter.press('ArrowDown')
    await filter.press('Enter')
    await page.getByText('Member history').waitFor()
    const selected = await filter.innerText()
    assert.equal(await filter.locator('.avatar').count(), 1)
    await reload(() => page.getByText('Member history').waitFor())
    assert.equal(await filter.innerText(), selected)
    await filter.press('Home')
    await filter.press('Enter')
    await page.getByText('Latest votes').waitFor()
    await nav('Vote')
    await ready()
    await btn('Undo').click()
    await page.getByText(/1 more choice/).waitFor()
    await reload(ready)
    await page.getByText(/1 more choice/).waitFor()
    assert.equal(votes, 10)
    // Send the shortcut at the first instant the controls become enabled,
    // before a passive effect has a chance to update its event listener.
    await page.addInitScript(() => {
      const watch = new MutationObserver(() => {
        if (document.querySelectorAll('.choose:enabled').length !== 2) return
        watch.disconnect()
        document.body.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
        )
      })
      watch.observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['disabled'],
      })
    })
    await page.reload()
    await btn('Keep voting').waitFor()
    assert.equal(votes, 11)
    assert.deepEqual(errors, [])
    console.log(
      engine.name(),
      'resume',
      time +
        'ms on loopback, twelve predecoded scenes and crops, no repeated downloads or blank frames, animated receipts, reload at unlock, round, details, filters, scroll, undo and immediate keyboard vote passed'
    )
  } catch (e) {
    console.log(engine.name(), errors.slice(0, 3), requests.map((x) => x.split('/')[2]).slice(-18))
    await page.screenshot({ path: '.cache/qa/resume-failed-' + engine.name() + '.png' })
    throw e
  } finally {
    await browser.close()
  }
}
