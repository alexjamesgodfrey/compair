// Run only against the loopback contest. The second login simulates a live voter.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium, webkit } from 'playwright'
import { phone } from '../demo/catalog.ts'

const origin = 'http://localhost:4187'
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  const context = await browser.newContext({
    viewport: engine === chromium ? { width: 951, height: 537 } : { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  const page = await context.newPage()
  const errors = [],
    requests = []
  page.setDefaultTimeout(8500)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => requests.push(new URL(r.url()).pathname))
  const btn = (name) => page.getByRole('button', { name, exact: true }).first()
  const nav = async (name) => {
    if (await btn('Open menu').isVisible()) await btn('Open menu').click()
    await btn(name).click()
  }
  const call = async (who, path, data) => {
    const r = await context.request.fetch(origin + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      headers: { origin, authorization: 'Bearer ' + phone(who) },
      data,
    })
    assert.equal(r.status(), 200, path)
    return r.json()
  }
  const slider = page.getByRole('slider', { name: 'Plate by Elo' })
  const value = async () => Number(await slider.getAttribute('aria-valuenow'))
  const label = () => page.locator('.statIdentity strong').innerText()
  const ready = () => page.locator('.choose:enabled').first().waitFor()
  const login = 3
  const partner = engine === chromium ? 14 : 15
  const nickname = engine === chromium ? 'Skyline 77' : 'Aurora 42'
  try {
    await page.goto(origin + '/fixture/' + login)
    await ready()
    const voter = await call(login, 'me')
    assert(voter.reader && !voter.admin)
    await nav(voter.alias)
    const input = page.getByLabel('Username')
    assert.equal(await input.inputValue(), voter.alias)
    await input.fill('cobalt')
    await btn('Save changes').click()
    await page.getByRole('alert').filter({ hasText: 'username is taken' }).waitFor()
    await input.fill(nickname)
    await btn('Save changes').click()
    await ready()
    await page.reload()
    await ready()
    await nav(nickname)
    assert.equal(await input.inputValue(), nickname)
    const after = await call(login, 'me')
    assert.deepEqual(after, { ...voter, alias: nickname })
    await nav('Records')
    await page.locator('.recordMember').filter({ hasText: nickname }).waitFor()
    await nav('Activity')
    await page.locator('.byline').filter({ hasText: nickname }).first().waitFor()
    await nav('Stats')
    await page.locator('.statThumb img.loaded').waitFor()
    const board = await call(login, 'board')
    const scores = board.scores
      .filter((p) => p.games)
      .sort((a, b) => a.score - b.score || a.id.localeCompare(b.id))
    const max = scores.length
    assert.equal(Number(await slider.getAttribute('aria-valuemax')), max)
    const check = async (i) => {
      assert.equal(await value(), i)
      assert.equal(await label(), board.cards[scores[i - 1].id].label)
      assert.equal(
        await page.locator('.statElo').innerText(),
        scores[i - 1].score.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) +
          ' Elo'
      )
    }
    await slider.press('Home')
    await check(1)
    assert(await btn('Previous plate').isDisabled())
    await slider.press('ArrowRight')
    await check(2)
    await btn('Next plate').click()
    await check(3)
    await slider.press('End')
    await check(max)
    assert(await btn('Next plate').isDisabled())
    await slider.press('ArrowDown')
    await check(max - 1)
    const box = await slider.boundingBox()
    const left = box.x + 2,
      right = box.x + box.width - 2,
      y = box.y + box.height / 2
    await page.touchscreen.tap(left, y)
    await check(1)
    await page.touchscreen.tap(right, y)
    await check(max)
    await page.mouse.move(left, y)
    await check(1)
    await page.mouse.down()
    await page.mouse.move(right + 8, y, { steps: 18 })
    await page.mouse.up()
    await check(max)
    if (engine === chromium) {
      const session = await context.newCDPSession(page)
      const touch = (type, x) =>
        session.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] })
      await touch('touchStart', right)
      for (let k = 1; k <= 12; k++) await touch('touchMove', right + ((left - right) * k) / 12)
      await touch('touchEnd')
      await check(1)
      await session.detach()
    }
    await btn('±2σ').click()
    assert.equal(await page.evaluate(() => history.state.compair.statBand), 2)
    assert.equal(await btn('±2σ').getAttribute('aria-pressed'), 'true')
    const mean = scores.reduce((s, p) => s + p.score, 0) / max
    const sd = Math.sqrt(scores.reduce((s, p) => s + (p.score - mean) ** 2, 0) / max)
    const within = scores.filter((p) => Math.abs(p.score - mean) <= 2 * sd + 1e-8).length
    assert((await page.locator('.bandFacts').innerText()).includes(within + ' of ' + max))
    await slider.press('Home')
    await slider.press('ArrowRight')
    const chosen = await label()
    assert.equal(await page.evaluate(() => history.state.compair.statPlate), scores[1].id)
    requests.length = 0
    await page.reload()
    await slider.waitFor()
    await check(2)
    assert(!requests.includes('/api/board'))
    assert.equal(await btn('±2σ').getAttribute('aria-pressed'), 'true')
    await slider.press('Enter')
    await page.getByRole('dialog', { name: chosen }).waitFor()
    await page.reload()
    await page.getByRole('dialog', { name: chosen }).waitFor()
    await btn('Close').click()
    await check(2)
    const pending = await call(partner, 'ballot', {})
    const result = await call(partner, 'vote', { kind: 'draw', aid: pending.id, idem: randomUUID() })
    assert.equal(Object.keys(result.avatars).length, 2)
    await page.getByText((board.total + 1).toLocaleString('en-US') + ' votes', { exact: true }).waitFor()
    assert.equal(await label(), chosen)
    assert.equal(
      Number((await page.locator('.statOverview dd').last().innerText()).replaceAll(',', '')),
      1 + board.scores.reduce((n, x) => n + x.draws, 0) / 2
    )
    await context.setOffline(true)
    await page.locator('[data-state="Paused"]').waitFor()
    await context.setOffline(false)
    await page.locator('[data-state="Live"]').waitFor()
    await call(partner, 'vote', { kind: 'undo', aid: pending.id, idem: randomUUID() })
    await page.getByText(board.total.toLocaleString('en-US') + ' votes', { exact: true }).waitFor()
    await check(2)
    assert(!requests.includes('/api/vote'))
    await nav(nickname)
    await input.fill(voter.alias)
    await btn('Save changes').click()
    await ready()
    assert.deepEqual(await call(login, 'me'), voter)
    assert.deepEqual(errors, [])
    console.log(
      engine.name(),
      'username edit and duplicate denial, read-only grant, Elo slider, detail resume, live draw and undo passed'
    )
  } finally {
    await browser.close()
  }
}
