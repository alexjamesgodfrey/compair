// Record the README media from the fictional demo. Needs
// `npx playwright install chromium`. Never point this at a real contest.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import sharp from 'sharp'

const port = 5189,
  origin = 'http://127.0.0.1:' + port,
  out = 'docs/images'
const temp = fs.mkdtempSync(join(os.tmpdir(), 'compair-media-'))
const server = spawn(process.execPath, ['scripts/demo.mjs'], {
  env: { ...process.env, PORT: String(port) },
  stdio: 'inherit',
})
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
for (
  let i = 0;
  !(await fetch(origin).then(
    (r) => r.ok,
    () => false
  ));
  i++
) {
  if (i > 100) throw Error('The demo did not start.')
  await wait(100)
}
const browser = await chromium.launch()
fs.mkdirSync(out, { recursive: true })

async function visit(viewport, member, options = {}) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, ...options })
  const page = await context.newPage()
  // Show where the pointer is. The page itself never sees this element.
  await page.addInitScript(() => {
    addEventListener('DOMContentLoaded', () => {
      if (matchMedia('(pointer: coarse)').matches) return
      const dot = document.createElement('div')
      dot.style.cssText =
        'position:fixed;z-index:2147483647;left:-40px;top:0;width:22px;height:22px;margin:-11px;border-radius:50%;pointer-events:none;background:#bf381d55;border:2px solid #bf381d;transition:transform .12s'
      dot.dataset.pointer = ''
      dot.popover = 'manual'
      document.body.append(dot)
      const lift = () => {
        if (dot.matches(':popover-open')) dot.hidePopover()
        dot.showPopover()
      }
      lift()
      new MutationObserver(lift).observe(document.body, { subtree: true, attributeFilter: ['open'] })
      addEventListener('pointermove', (e) => {
        dot.style.left = e.clientX + 'px'
        dot.style.top = e.clientY + 'px'
      })
      addEventListener('pointerdown', () => (dot.style.transform = 'scale(.65)'), true)
      addEventListener('pointerup', () => (dot.style.transform = ''), true)
    })
  })
  await page.goto(origin)
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = async (target) => {
    const el = typeof target === 'string' ? button(target) : target
    await el.scrollIntoViewIfNeeded()
    const box = await el.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 14 })
    await wait(140)
    await page.mouse.down()
    await wait(70)
    await page.mouse.up()
  }
  const open = async (name) => {
    if (await button('Open menu').isVisible()) await button('Open menu').click()
    await button(name).click()
  }
  const ready = () => page.locator('.choose:enabled').first().waitFor()
  await button('Start voting').waitFor()
  await page.evaluate(() => document.fonts.ready)
  if (member) {
    await button(member).click()
    await page.locator('.pod img.loaded, .choose:enabled').first().waitFor()
  }
  return { page, button, click, open, ready, close: () => context.close() }
}
const still = async (page, name) => {
  await page.mouse.move(1, 1)
  await page.evaluate(() => {
    const dot = document.querySelector('[data-pointer]')
    if (dot) dot.style.left = '-40px'
  })
  await wait(900)
  await sharp(await page.screenshot())
    .webp({ quality: 86 })
    .toFile(join(out, name + '.webp'))
}
async function clip(page, name, act) {
  const session = await page.context().newCDPSession(page)
  const frames = []
  session.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    const file = join(temp, `${name}-${String(frames.length).padStart(5, '0')}.jpg`)
    fs.writeFileSync(file, Buffer.from(data, 'base64'))
    frames.push({ file, time: metadata.timestamp })
    void session.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
  })
  await session.send('Page.startScreencast', { format: 'jpeg', quality: 95 })
  await act()
  const end = Date.now() / 1000
  await session.send('Page.stopScreencast')
  await session.detach()
  // Keep at most fifteen frames a second and hold each for its real duration.
  const kept = frames.filter((f, i) => {
    const slot = (t) => Math.floor((t - frames[0].time) * 15)
    return i === frames.length - 1 || slot(f.time) !== slot(frames[i + 1].time)
  })
  const delay = kept.map((f, i) =>
    Math.max(20, Math.round(1000 * ((kept[i + 1]?.time ?? Math.max(end, f.time + 0.1)) - f.time)))
  )
  const images = await Promise.all(
    kept.map((f) => sharp(f.file).resize({ width: 1120 }).png({ compressionLevel: 1 }).toBuffer())
  )
  await sharp(images, { join: { animated: true } })
    .webp({ quality: 72, effort: 4, delay, loop: 0, mixed: true })
    .toFile(join(out, name + '.webp'))
}
const desktop = { width: 1120, height: 700 }
const phone = { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true }

try {
  const voter = await visit(desktop)
  await clip(voter.page, 'vote', async () => {
    await wait(900)
    await voter.click('Start voting')
    await voter.ready()
    await wait(900)
    for (const i of [0, 1, 1]) {
      await voter.click(voter.page.locator('.choose').nth(i))
      await voter.page.locator('.ratingFlash').first().waitFor()
      await wait(300)
      await voter.ready()
      await wait(650)
    }
    await voter.click('Draw')
    await voter.page.locator('.ratingFlash').first().waitFor()
    await voter.ready()
    await wait(700)
  })
  await voter.close()

  const member = await visit(desktop, 'Explore rankings')
  await still(member.page, 'rankings')
  await member.click('People')
  await member.page.locator('.lane').first().waitFor()
  await wait(1200)
  await clip(member.page, 'people', async () => {
    await wait(700)
    for (const lens of ['Best plate', 'Votes', 'Garage', 'Thumbs', 'Plate GOAT']) {
      await member.click(lens)
      await wait(1250)
    }
    await member.click(member.page.locator('.lane').first())
    await member.page.locator('.driver .stripPlate img.loaded').waitFor()
    await wait(700)
    const strip = await member.page.locator('.strip').boundingBox()
    for (let i = 0; i <= 24; i++) {
      await member.page.mouse.move(strip.x + strip.width * (0.95 - i * 0.03), strip.y + 20)
      await wait(45)
    }
    await wait(700)
    await member.click('Close')
    await wait(300)
    await member.page.locator('.duel').evaluate((el) => el.scrollIntoView({ behavior: 'smooth' }))
    await wait(900)
    await member.click('Run the series')
    await member.page.locator('.score[data-over="true"]').waitFor()
    await wait(1400)
  })
  await member.page.evaluate(() => scrollTo(0, 0))
  await member.page
    .locator('.trophies')
    .evaluate((el) => el.previousElementSibling.previousElementSibling.scrollIntoView())
  await still(member.page, 'trophies')
  await member.open('Stats')
  await member.page.locator('.statThumb img.loaded').waitFor()
  await still(member.page, 'stats')
  await member.close()

  const mobile = await visit(phone.viewport, 'Start voting', phone)
  await mobile.ready()
  await still(mobile.page, 'phone-vote')
  await mobile.close()
  const pocket = await visit(phone.viewport, 'Explore rankings', phone)
  await still(pocket.page, 'phone-rankings')
  await pocket.open('People')
  await pocket.page.locator('.lane').first().waitFor()
  await still(pocket.page, 'phone-people')
  await pocket.open('Stats')
  await pocket.page.locator('.statThumb img.loaded').waitFor()
  await still(pocket.page, 'phone-stats')
  await pocket.close()
  for (const f of fs.readdirSync(out))
    console.log(f, Math.round(fs.statSync(join(out, f)).size / 1024) + ' KB')
  console.log('Review every image, then update its checksum in config/asset-hashes.json.')
} finally {
  await browser.close()
  server.kill()
  fs.rmSync(temp, { recursive: true, force: true })
}
