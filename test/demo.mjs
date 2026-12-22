import { chromium, webkit } from 'playwright'
import assert from 'node:assert/strict'
const origin = process.env.DEMO_ORIGIN || 'http://127.0.0.1:5173'
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  const context = await browser.newContext({
    viewport: engine === chromium ? { width: 1440, height: 900 } : { width: 390, height: 844 },
    hasTouch: engine === webkit,
    isMobile: engine === webkit,
    acceptDownloads: true,
  })
  const page = await context.newPage(),
    issues = []
  page.setDefaultTimeout(11000)
  page.on('pageerror', (e) => issues.push(e.message))
  page.on('console', (e) => {
    if (e.type() === 'error') issues.push(e.text().slice(0, 150))
  })
  page.on('request', (req) => {
    if (req.url().startsWith('http') && (!req.url().startsWith(origin + '/') || req.url().includes('/api/')))
      issues.push('External/API request: ' + new URL(req.url()).host)
  })
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const nav = async (name) => {
    if (await button('Open menu').isVisible()) await button('Open menu').click()
    await button(name).click()
  }
  const ready = () => page.locator('.choose:enabled').first().waitFor()
  const home = async () => {
    if (page.url() === 'about:blank') await page.goto(origin)
    else {
      if (await button('Open menu').isVisible()) await button('Open menu').click()
      else await page.locator('.alias').click()
      await button('Sign out').click()
    }
    await button('Try admin').waitFor()
  }
  try {
    await home()
    await button('Explore rankings').click()
    await page.locator('.pod .loaded').first().waitFor()
    assert(
      (await page
        .locator('.pod .loaded')
        .first()
        .evaluate((i) => i.naturalWidth)) > 0
    )
    await nav('Cobalt')
    await page.getByLabel('Avatar photo').setInputFiles('public/icon-192.png')
    const picture = '.memberName canvas.avatar'
    const pixels = (locator) => locator.evaluate((el) => el.toDataURL())
    await button('Remove photo').waitFor()
    const expected = await pixels(page.locator('.avatarEditor canvas.avatar'))
    await nav('Rankings')
    await page.getByLabel('Standings view').selectOption({ label: 'Contributors' })
    const contribution = page.locator('.contributor').filter({ hasText: 'Cobalt' })
    assert.equal(await pixels(contribution.locator(picture)), expected)
    await nav('Activity')
    await page.locator('.event .thumb img.loaded').first().waitFor()
    assert.equal(await page.locator('.event').first().locator('.gain,.loss').count(), 2)
    const picker = page.getByRole('combobox', { name: 'Filter by member' })
    await picker.click()
    const me = page.getByRole('option', { name: /Me · Cobalt/ })
    assert.equal(await pixels(me.locator(picture)), expected)
    await me.click()
    await page.getByText('Member history').waitFor()
    assert.equal(await pixels(picker.locator(picture)), expected)
    assert.equal(await page.locator('.event').count(), await page.locator('.event ' + picture).count())
    await page.locator('.event .outcome button').first().click()
    const byline = page.locator('dialog .byline').filter({ hasText: 'Cobalt' }).first()
    assert.equal(await pixels(byline.locator(picture)), expected)
    await button('Close').click()
    await nav('Stats')
    const curve = page.getByRole('slider', { name: 'Plate by Elo' })
    await curve.press('End')
    await page.locator('.statThumb img.loaded').waitFor()
    assert.equal(await curve.getAttribute('aria-valuenow'), await curve.getAttribute('aria-valuemax'))
    await button('±2σ').click()
    assert.equal(await button('±2σ').getAttribute('aria-pressed'), 'true')
    await nav('Cobalt')
    await button('Remove photo').click()
    await button('Upload photo').waitFor()
    await page.getByLabel('Username').fill('Cobalt Blue')
    await button('Save changes').click()
    await ready()
    await nav('Activity')
    await page.locator('.event .byline').filter({ hasText: 'Cobalt Blue' }).first().waitFor()
    assert.equal(await page.locator('.event ' + picture).count(), 0)
    await home()
    await button('Start voting').click()
    await ready()
    assert.equal(await page.locator('.uploader .mystery').count(), 2)
    assert.equal(await page.getByLabel(/I understand/).count(), 0)
    await button('Choose first plate').click()
    await page.locator('.ratingFlash').first().waitFor()
    assert.equal(await page.locator('.uploader .avatar:not(.mystery)').count(), 2)
    await ready()
    const pair = await page.evaluate(() => history.state.compair.pair)
    await page.reload()
    // Leave room for a long session within the usual 5 MB tab limit.
    const size = await page.evaluate(() => sessionStorage.getItem('compair-demo')?.length)
    assert(size > 0 && size < 2_500_000, 'Saved demo is ' + size)
    await ready()
    assert.equal(await page.evaluate(() => history.state.compair.pair), pair)
    await page.getByText(/9 more choices/).waitFor()
    await button('Undo').click()
    await page.getByText(/10 more choices/).waitFor()
    await ready()
    assert.equal(await page.locator('.choose img.loaded').count(), 4)
    await button('Draw').click()
    await page.getByText(/9 more choices/).waitFor()
    await ready()
    await page.reload()
    await ready()
    await page.getByText(/9 more choices/).waitFor()
    await home()
    await button('Try admin').click()
    await button('Export CSV').waitFor()
    const sw = page.getByRole('switch')
    await sw.click()
    await page.getByText('Enrollment is open.', { exact: true }).waitFor()
    await sw.click()
    await page.getByText('Enrollment is private.', { exact: true }).waitFor()
    await page.getByLabel('Phone number', { exact: true }).fill('+12025550101')
    await button('Look up').click()
    await button('Add to exclusion preview').click()
    await button('Preview recalculation').click()
    await page.getByText('After', { exact: true }).waitFor()
    assert.deepEqual(issues, [])
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
    for (const path of ['/api/me', '/private/', '/.env', '/.git/config', '/migrations/0001.sql'])
      assert.equal((await context.request.get(origin + path)).status(), 404)
    console.log(engine.name(), 'demo passed with no external requests')
  } catch (e) {
    console.log(issues.slice(0, 5), (await page.locator('body').innerText()).slice(0, 240))
    throw e
  } finally {
    await browser.close()
  }
}
