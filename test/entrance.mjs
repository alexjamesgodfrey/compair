import { chromium, webkit } from 'playwright'
import assert from 'node:assert/strict'
import config from '../config/competition.json' with { type: 'json' }

const root = process.env.DEMO_ORIGIN || 'http://127.0.0.1:5173'
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  try {
    for (const mode of ['pointer', 'granted', 'denied', 'reduce']) {
      const mobile = mode !== 'pointer'
      const page = await browser.newPage({
        viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
        hasTouch: mobile,
        isMobile: mobile,
        reducedMotion: mode === 'reduce' ? 'reduce' : 'no-preference',
      })
      page.setDefaultTimeout(9500)
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      if (mobile)
        await page.addInitScript((permission) => {
          window.permissionRequests = 0
          Object.defineProperty(window, 'DeviceOrientationEvent', {
            configurable: true,
            value: class extends Event {
              static async requestPermission() {
                window.permissionRequests++
                return permission
              }
            },
          })
        }, mode)
      await page.goto(root)
      const hero = page.locator('.heroArt')
      await hero.waitFor()
      assert.equal(await page.locator('.brandIcon img').getAttribute('src'), '/icon-192.png')
      assert.equal(await page.locator('.wordmark').getAttribute('alt'), config.title)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
      const bg = await page.locator('.plateTracks').evaluate((el) =>
        ['::before', '::after'].map((which) => {
          const style = getComputedStyle(el, which)
          return [style.animationName, style.animationDirection, style.backgroundImage.startsWith('url(')]
        })
      )
      assert.equal(bg[0][2], true)
      assert.equal(bg[0][0], mode === 'reduce' ? 'none' : 'plateStream')
      const enable = page.getByRole('button', { name: 'Enable phone tilt for the plate' })
      if (mode === 'pointer') {
        const box = await hero.boundingBox()
        const x = box.x + box.width / 4,
          y = box.y + box.height / 2
        await page.mouse.move(x, y)
        await page.waitForFunction(
          () => parseFloat(document.querySelector('.heroArt').style.getPropertyValue('--yaw')) < 0
        )
        assert.equal(
          await page.locator('.plateFace').evaluate((el) => getComputedStyle(el, '::after').animationName),
          'enamelGlint'
        )
        await page.mouse.move(x + box.width / 2, y)
        await page.waitForFunction(
          () => parseFloat(document.querySelector('.heroArt').style.getPropertyValue('--yaw')) > 0
        )
        assert.deepEqual(
          bg.map((x) => x[1]),
          ['normal', 'reverse']
        )
      } else {
        assert.equal(await page.evaluate(() => window.permissionRequests), 0)
        if (mode !== 'reduce') {
          await enable.tap()
          await enable.waitFor({ state: 'hidden' })
          assert.equal(await page.evaluate(() => window.permissionRequests), 1)
        } else assert.equal(await enable.count(), 0)
        for (const gamma of [0, 14]) {
          await page.evaluate(
            (g) =>
              window.dispatchEvent(Object.assign(new Event('deviceorientation'), { gamma: g, beta: 30 })),
            gamma
          )
          await page.waitForTimeout(110)
        }
        const motion = await hero.evaluate((el) => ({
          enabled: el.hasAttribute('data-sensor'),
          yaw: parseFloat(el.style.getPropertyValue('--yaw')),
          pitch: parseFloat(el.style.getPropertyValue('--pitch')),
          shine: Number(el.style.getPropertyValue('--shine')),
        }))
        assert.equal(motion.enabled, mode === 'granted')
        if (mode === 'granted') {
          const angle = await page.evaluate(() => screen.orientation?.angle ?? window.orientation ?? 0)
          assert(Math.abs(motion.yaw) <= 9 && Math.abs(motion.pitch) <= 7 && motion.shine > 0)
          assert(angle % 180 === 0 ? Math.abs(motion.yaw) > 4 : Math.abs(motion.pitch) > 4)
        }
      }
      assert.deepEqual(errors, [])
      await page.close()
    }
    console.log(
      engine.name(),
      'cursor, alternating rows, motion permission, denial and reduced motion passed'
    )
  } finally {
    await browser.close()
  }
}
