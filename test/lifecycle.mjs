// Run against the loopback fixture only. All member data and outcomes here are synthetic.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { chromium } from 'playwright'
import AxeBuilder from '@axe-core/playwright'
import sharp from 'sharp'
const root = 'http://localhost:4187'
fs.mkdirSync('.cache/qa', { recursive: true })
const browser = await chromium.launch()
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 1,
  acceptDownloads: true,
})
const p = await ctx.newPage(),
  errors = [],
  checks = []
const capture = async (name) => {
  await p.evaluate(() => document.fonts.ready)
  await p.screenshot({ path: '.cache/qa/flow-' + name + '.png' })
  const m = await p.evaluate(() => ({
    over: document.documentElement.scrollWidth - innerWidth,
    dialog: [...document.querySelectorAll('dialog[open]')].some((x) => x.scrollWidth > x.clientWidth + 1),
  }))
  assert(m.over <= 1 && !m.dialog, name + ' overflow ' + JSON.stringify(m))
  const a = await new AxeBuilder({ page: p })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze()
  for (const v of a.violations) errors.push([name, v.id, v.nodes[0].target, v.nodes[0].failureSummary])
  checks.push(name)
}
p.setDefaultTimeout(5500)
p.on('pageerror', (e) => errors.push(e.message))
const btn = (name) => p.getByRole('button', { name, exact: true }).first()
const nav = async (name) => {
  if (await btn('Open menu').isVisible()) await btn('Open menu').click()
  await btn(name).click()
}
const visible = (t) => p.getByText(t, { exact: true }).first().waitFor()
const ready = () => p.locator('.choose:enabled').first().waitFor()
const body = () => p.evaluate(() => document.body.innerText)
const poll = async (cond) => p.waitForFunction(cond)
let count = 0
const tally = () =>
  p.on('request', (r) => {
    if (r.url().includes('/api/vote') && r.postDataJSON()?.kind === 'choice') count++
  })
try {
  await p.goto(root)
  await p.getByLabel('Mobile number').fill('+12025550199')
  await btn('Text me a code').click()
  await p.getByText(/This season is private/).waitFor()
  await p.getByLabel('Mobile number').fill('+12025550100')
  await btn('Text me a code').click()
  const otp = p.getByLabel('Verification code')
  await otp.fill('000000')
  await btn('Verify number').click()
  await p.getByText(/Incorrect code/).waitFor()
  await capture('wrong-otp')
  let blocked = true
  await p.route('**/api/photo/**', (r) => (blocked ? r.fulfill({ status: 503 }) : r.continue()))
  await otp.fill('424242')
  await btn('Verify number').click()
  await btn('Retry photos').waitFor()
  assert.equal(await p.getByLabel(/I understand/).count(), 0)
  assert.equal(await p.locator('.choose:enabled').count(), 0)
  await capture('failed-photo')
  blocked = false
  await btn('Retry photos').click()
  await ready()
  await nav('Bluebird')
  await capture('account')
  assert.equal(await p.getByLabel('Username').inputValue(), 'Bluebird')
  assert.equal(await p.locator('.avatarEditor .avatar').count(), 1)
  await nav('Vote')
  await ready()
  await btn('Open menu').click()
  assert(await btn('Rankings').isDisabled())
  assert(await btn('Stats').isDisabled())
  assert(await btn('People').isDisabled())
  assert(await btn('Activity').isDisabled())
  await btn('Admin').click()
  let sw = p.getByRole('switch', { name: 'Open enrollment' })
  await poll(() => !document.querySelector('[role=switch]')?.disabled)
  assert.equal(await sw.isChecked(), false)
  await capture('private')
  await sw.click()
  await visible('Before you vote')
  assert((await (await p.request.get(root + '/api/info')).json()).open)
  await p.reload()
  await visible('Before you vote')
  await capture('consent')
  await p.getByLabel(/I understand/).check()
  await btn('Start voting').click()
  await ready()
  await nav('Admin')
  await poll(() => document.querySelector('[role=switch]')?.checked)
  await sw.click()
  await visible('Enrollment is private.')
  assert(!(await sw.isChecked()))
  assert(!(await (await p.request.get(root + '/api/info')).json()).open)
  assert.equal(await btn('Export CSV').count(), 0)
  await nav('Vote')
  await ready()
  await btn('Draw').click()
  await p.getByText(/9 more choices/).waitFor()
  await ready()
  await btn('Undo').click()
  await ready()
  await p.getByText(/10 more choices/).waitFor()
  tally()
  await p
    .locator('.choose')
    .first()
    .evaluate((x) => {
      x.click()
      x.click()
    })
  await p.getByText(/9 more choices/).waitFor()
  await ready()
  assert.equal(count, 1)
  await btn('Undo').click()
  await p.getByText(/10 more choices/).waitFor()
  for (let i = 0; i < 10; i++) {
    await ready()
    await p
      .locator('.choose')
      .nth(i % 2)
      .click()
    if (i < 9) await p.getByText(new RegExp(9 - i + ' more choice')).waitFor()
  }
  await visible('Round complete!')
  assert.equal(count, 11)
  await capture('unlocked')
  await btn('Keep voting').click()
  await ready()
  await p.getByText(/10 choices made/).waitFor()
  await btn('Undo').click()
  await p.getByText(/1 more choice/).waitFor()
  await btn('Open menu').click()
  assert(await btn('Rankings').isDisabled())
  await p.keyboard.press('Escape')
  await ready()
  await p.locator('.choose').nth(1).click()
  await visible('Round complete!')
  await btn('View rankings').click()
  await p.locator('.pod').first().click()
  await btn('Save card').waitFor()
  const dl = async (button) => {
    const [file] = await Promise.all([p.waitForEvent('download'), btn(button).click()])
    return fs.readFileSync(await file.path())
  }
  const card = await sharp(await dl('Save card')).metadata()
  assert.equal(card.width, 1200)
  assert.equal(card.height, 630)
  await p.keyboard.press('Escape')
  await nav('Admin')
  await btn('Review signals').click()
  await p
    .getByText(/max change/)
    .first()
    .waitFor()
  await capture('admin')
  assert((await p.locator('.audit .memberName .avatar').count()) > 0)
  const csv = await dl('Export CSV')
  assert(csv.toString().startsWith('"position"'))
  let data = JSON.parse(await dl('Export JSON'))
  assert(data.sequence.length >= 24)
  assert(data.reactions.length > 0)
  assert(data.receipts.length >= data.summary.total)
  assert(!JSON.stringify(data).includes('+120255501'))
  assert(
    data.events.some((x) => x.kind === 'choice' && x.is_draw === 1 && x.winner === null) &&
      data.events.some((x) => x.kind === 'undo')
  )
  fs.writeFileSync('.cache/qa/fixture-export.json', JSON.stringify(data), { mode: 0o600 })
  const lookup = async (excluded) => {
    await p.getByLabel('Phone number', { exact: true }).fill('+12025550101')
    await btn('Look up').click()
    await p.locator('.sectionStack h3 .avatar').waitFor()
    await btn('Add to ' + (excluded ? 'restoration' : 'exclusion') + ' preview').click()
    await p.locator('.sectionStack .actions .memberName .avatar').waitFor()
    await btn('Preview recalculation').click()
    await visible('After')
  }
  await lookup(false)
  await capture('preview')
  assert(await btn('Apply exclusion').isDisabled())
  await p.getByLabel('Reason for changes').fill('Fixture history check')
  await btn('Apply exclusion').click()
  await visible('Saved to the audit log.')
  const excluded = JSON.parse(await dl('Export JSON'))
  assert(excluded.summary.total < data.summary.total)
  await lookup(true)
  await p.getByLabel('Reason for changes').fill('Fixture reviewed')
  await btn('Apply restoration').click()
  await visible('Saved to the audit log.')
  const restored = JSON.parse(await dl('Export JSON'))
  assert.deepEqual(
    JSON.parse(restored.snapshot.scores).map((x) => x.score),
    JSON.parse(data.snapshot.scores).map((x) => x.score)
  )
  await btn('Audit revisions').click()
  const revision = p.locator('.revision').filter({ hasText: 'Cobalt' }).filter({ hasText: 'restore' }).first()
  await revision.waitFor()
  assert.equal(await revision.locator('.memberName .avatar').count(), 2)
  await revision.click()
  await p.getByText(/Snapshot through event/).waitFor()
  await capture('restored')
  await p.evaluate(() => sessionStorage.removeItem('fixture'))
  await nav('Vote')
  await p.getByLabel('Mobile number').waitFor()
  assert(!(await body()).includes('Cobalt'))
  await capture('expired')
  assert.deepEqual(errors, [])
  console.log(
    'PASS',
    checks.join(', '),
    '— card, CSV, JSON, privacy, enrollment, duplicate taps, gate, replay, sign-out and recovery'
  )
} catch (e) {
  console.log((await body()).slice(0, 450), checks, errors.slice(0, 4))
  await p.screenshot({ path: '.cache/qa/lifecycle-failed.png' })
  throw e
} finally {
  await browser.close()
}
