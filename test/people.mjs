// Run only against the loopback contest. Covers the race, profiles and series.
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'
import { phone } from '../demo/catalog.ts'

const origin = 'http://localhost:4187'
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  const context = await browser.newContext({
    viewport: engine === chromium ? { width: 1280, height: 800 } : { width: 390, height: 844 },
    hasTouch: engine === webkit,
    isMobile: engine === webkit,
  })
  const page = await context.newPage()
  page.setDefaultTimeout(8500)
  const errors = [],
    requests = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => requests.push(new URL(r.url()).pathname))
  const btn = (name) => page.getByRole('button', { name, exact: true }).first()
  const nav = async (name) => {
    if (await btn('Open menu').isVisible()) await btn('Open menu').click()
    await btn(name).click()
  }
  const call = async (path) => {
    const r = await context.request.get(origin + '/api/' + path, {
      headers: { authorization: 'Bearer ' + phone(1) },
    })
    assert.equal(r.status(), 200)
    return r.json()
  }
  try {
    await page.goto(origin + '/fixture/1')
    await page.locator('.choose:enabled').first().waitFor()
    await nav('People')
    await page.locator('.lane').first().waitFor()
    const { people } = await call('people')
    assert.equal(await page.locator('.lane').count(), people.length)
    assert.equal(await btn('Plate GOAT').getAttribute('aria-pressed'), 'true')
    assert.match(await page.locator('.lane > strong').first().innerText(), /^\d+(\.\d)?$/)
    await btn('Thumbs').click()
    assert.equal(await btn('Thumbscore').getAttribute('aria-pressed'), 'true')
    for (const mode of ['Total', 'Rate', 'Hits', 'Thumbscore']) {
      await btn(mode).click()
      assert.equal(await btn(mode).getAttribute('aria-pressed'), 'true')
      assert.equal(await btn('Thumbs').getAttribute('aria-pressed'), 'true')
      assert.equal(await page.locator('.lane').count(), people.length)
    }
    await btn('Total').click()
    await page.reload()
    await btn('Total').waitFor()
    assert.equal(await btn('Total').getAttribute('aria-pressed'), 'true')
    for (const lens of ['Garage', 'Best plate', 'Aces', 'Output', 'Taste']) {
      await btn(lens).click()
      assert.equal(await btn(lens).getAttribute('aria-pressed'), 'true')
    }
    await btn('Votes').click()
    const most = Math.max(...people.map((p) => p.votes))
    assert.equal(await page.locator('.lane > strong').first().innerText(), String(most))
    assert.equal(await btn('Votes').getAttribute('aria-pressed'), 'true')
    await btn('One per person').click()
    assert.equal(
      await page.locator('.showPlate').count(),
      await page.locator('.corners select').first().locator('option').count()
    )
    // Choosing the opponent swaps the corners. Nobody can face themselves.
    const selects = page.locator('.corners select')
    const [a, b] = [await selects.nth(0).inputValue(), await selects.nth(1).inputValue()]
    assert.notEqual(a, b)
    await selects.nth(0).selectOption(b)
    assert.deepEqual([await selects.nth(0).inputValue(), await selects.nth(1).inputValue()], [b, a])
    await btn('Run the series').click()
    await page.locator('.score[data-over="true"]').waitFor()
    assert.match(await page.locator('.score').innerText(), / wins \d–\d$/)
    // A profile and its race survive a reload with one request.
    await page.locator('.lane').first().click()
    const dialog = page.locator('dialog[open]').first()
    const title = await dialog.locator('h2').innerText()
    await btn('Next person').click()
    await page.waitForFunction((t) => document.querySelector('dialog h2').textContent !== t, title)
    const next = await dialog.locator('h2').innerText()
    requests.length = 0
    await page.reload()
    await page.getByRole('dialog', { name: next, exact: true }).waitFor()
    for (const route of ['board', 'people', 'me']) assert(!requests.includes('/api/' + route))
    assert.equal(await btn('Votes').getAttribute('aria-pressed'), 'true')
    await btn('Previous person').click()
    await page.getByRole('dialog', { name: title, exact: true }).waitFor()
    // Plates open above the profile and Escape returns to it.
    const strip = page.getByRole('slider', { name: 'Plates by Elo' })
    await strip.press('Home')
    assert.equal(await strip.getAttribute('aria-valuenow'), '1')
    const plate = await page.locator('.stripPlate strong').innerText()
    await page.locator('.stripPlate').click()
    await page.getByRole('dialog', { name: plate, exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog', { name: plate, exact: true }).waitFor({ state: 'detached' })
    await page.getByRole('dialog', { name: title, exact: true }).waitFor()
    await btn('Compare head-to-head').click()
    await page.locator('dialog').waitFor({ state: 'detached' })
    assert.equal(await selects.nth(0).locator('option:checked').innerText(), title)
    assert(!requests.includes('/api/vote'))
    await page.locator('.myPlace .primary').click()
    await page.locator('.choose:enabled').first().waitFor()
    // Hiding plates is saved, explained to the member and can be undone.
    const choose = async (value) => {
      await nav('Cobalt')
      await page.getByLabel('Show my plates on People').selectOption(value)
      await btn('Save changes').click()
      await page.locator('.choose:enabled').first().waitFor()
    }
    const before = String((await call('me')).credits)
    await choose('-1')
    assert.equal((await call('me')).credits, -1)
    await nav('People')
    await page.locator('.lane[data-self="true"]').click()
    await page.getByText('Only you can see your plates here.').waitFor()
    await page.keyboard.press('Escape')
    await choose(before)
    assert.equal(String((await call('me')).credits), before)
    assert.deepEqual(errors, [])
    console.log(engine.name(), 'race, trophies, profiles, series, reload and plate visibility passed')
  } finally {
    await browser.close()
  }
}
