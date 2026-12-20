import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'
import sharp from 'sharp'
import { phone } from '../demo/catalog.ts'

// A count alone cannot prove that undo actually put the user back on the
// correct pair. Compare the four rendered pictures, in their visual order.
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage({
      viewport: engine === webkit ? { width: 382, height: 580 } : { width: 951, height: 537 },
      isMobile: true,
      hasTouch: true,
    })
    page.setDefaultTimeout(9000)
    const errors = [],
      posts = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (req) => {
      if (new URL(req.url()).pathname === '/api/avatar') posts.push(req.postDataJSON())
    })
    const button = (name) => page.getByRole('button', { name, exact: true }).first()
    const ready = () => page.locator('.choose:enabled').nth(1).waitFor()
    const showPair = async () => {
      await ready()
      const images = await page.locator('.choose img.loaded').evaluateAll((els) =>
        Promise.all(
          els.map(async (img) => {
            if (!img.complete || !img.naturalWidth) throw Error('Photo did not finish loading')
            // Hash the displayed sources directly. Canvas re-encoding can use
            // different interpolation when WebKit decodes a data URL vs a blob.
            const data = await (await fetch(img.src)).arrayBuffer()
            const digest = await crypto.subtle.digest('SHA-256', data)
            return Array.from(new Uint8Array(digest)).join('.')
          })
        )
      )
      assert.equal(images.length, 4)
      assert.deepEqual(await page.locator('.choose .mystery').allTextContents(), ['?', '?'])
      assert.equal(await page.locator('.uploader canvas,.uploader svg').count(), 0)
      return images
    }
    const check = async (expected) =>
      assert(
        (await showPair()).every((v, i) => v === expected[i]),
        'The previous photo, crop or side changed'
      )
    const hint = async (count) =>
      page
        .locator('.vote .hint')
        .filter({ hasText: new RegExp('^' + count + ' more choice') })
        .waitFor()
    // Paint the first pair's uploaders in contrasting colors. Read back
    // each canvas to catch a reused avatar even when both images are present.
    const origin = 'http://localhost:4187'
    const voter = engine === webkit ? 9 : 8
    const post = async (member, path, data) => {
      const res = await page.request.post(origin + '/api/' + path, {
        headers: { origin, authorization: 'Bearer ' + phone(member) },
        data,
      })
      assert.equal(res.status(), 200, path)
      return res.json()
    }
    const { entries } = await post(voter, 'ballot', {})
    assert(!/avatar|pixels|seed/.test(JSON.stringify(entries)))
    const owners = entries.map((e) => Number(e.shots[0].slice(-12)) % 17)
    assert.notEqual(owners[0], owners[1])
    const colors = [
      [25, 90, 199],
      [228, 75, 37],
    ]
    for (const [side, member] of owners.entries()) {
      const pixels = Buffer.alloc(96 * 96 * 3, Buffer.from(colors[side])).toString('base64')
      await post(member, 'avatar', { pixels })
    }
    const checkAvatars = async () => {
      await page.locator('.choice .ratingFlash').nth(1).waitFor()
      assert.equal(await page.locator('.choose .mystery').count(), 0)
      const actual = await page
        .locator('.choose .uploader canvas')
        .evaluateAll((images) =>
          images.map((image) => [...image.getContext('2d').getImageData(48, 48, 1, 1).data])
        )
      assert.deepEqual(
        actual,
        colors.map((rgb) => [...rgb, 255])
      )
    }
    await page.goto(origin + '/fixture/' + voter)
    const first = await showPair()
    await page.route('**/api/vote*', (r) => r.fulfill({ status: 503, json: { error: 'Try again.' } }), {
      times: 1,
    })
    await page.locator('.choose').first().tap()
    await page.getByRole('alert').filter({ hasText: 'Try again.' }).waitFor()
    await check(first)
    await page.locator('.choose').first().tap()
    await checkAvatars()
    assert.equal(await page.locator('.selectedMark').count(), 1)
    await hint(9)
    const next = await showPair()
    assert(first.some((x, i) => x !== next[i]))
    await button('Undo').tap()
    await hint(10)
    await check(first)
    await page.reload()
    await check(first)
    await button('Draw').tap()
    await page.locator('.choice[data-draw=true] .ratingFlash').nth(1).waitFor()
    await checkAvatars()
    assert.equal(await page.locator('.selectedMark').count(), 0)
    await hint(9)
    await check(next)
    await page.locator('.choose').last().tap()
    await hint(8)
    await ready()
    await button('Undo').tap()
    await hint(9)
    await check(next)
    await page.keyboard.press('u')
    await hint(10)
    await check(first)
    assert(await button('Undo').isDisabled())
    await page.keyboard.press('d')
    await checkAvatars()
    await hint(9)
    await check(next)
    await page.keyboard.press('s')
    await page.waitForTimeout(120)
    await check(next)
    // The synthetic voter can also be one of the first photo contributors.
    if (owners.includes(voter)) {
      await post(voter, 'avatar', { pixels: null })
      await page.reload()
      await check(next)
    }
    await button('Open menu').tap()
    await page.locator('.panel .alias').tap()
    const random = page.locator('.avatarEditor svg.avatar')
    const seed = await random.innerHTML()
    await button('Shuffle').tap()
    await page.getByText('Avatar saved', { exact: true }).waitFor()
    assert.notEqual(await random.innerHTML(), seed)
    const input = page.locator('.avatarEditor input[type=file]')
    await input.setInputFiles({ name: 'invalid.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('invalid') })
    await page.getByRole('alert').filter({ hasText: 'couldn’t be read' }).waitFor()
    assert.equal(posts.length, 1)
    const pic = await sharp({ create: { width: 320, height: 144, channels: 3, background: '#195ac7' } })
      .withMetadata()
      .png()
      .toBuffer()
    await input.setInputFiles({ name: 'personal-file.png', mimeType: 'image/png', buffer: pic })
    await button('Remove photo').waitFor()
    assert.deepEqual(Object.keys(posts[1]), ['pixels'])
    const raw = Buffer.from(posts[1].pixels, 'base64')
    assert.equal(raw.byteLength, 96 * 96 * 3)
    assert(raw.every((byte, i) => Math.abs(byte - [25, 90, 199][i % 3]) <= 2))
    assert(!(await page.evaluate(() => JSON.stringify(history.state))).includes(posts[1].pixels))
    await page.reload()
    await page.locator('.avatarEditor canvas.avatar').waitFor()
    const rgb = await page
      .locator('.avatarEditor canvas.avatar')
      .evaluate((c) => Array.from(c.getContext('2d').getImageData(48, 48, 1, 1).data))
    assert.deepEqual(rgb, [...raw.subarray(0, 3), 255])
    await button('Remove photo').tap()
    await random.waitFor()
    await button('Open menu').tap()
    await button('Vote').tap()
    await check(next)
    assert.equal(posts.length, 3)
    assert.deepEqual(posts[2], { pixels: null })
    for (const member of owners) await post(member, 'avatar', { pixels: null })
    assert.deepEqual(errors, [])
    console.log(
      engine.name(),
      'four photos and both avatar colors verified through undo and reload, re-vote, avatar upload, persistence and removal passed'
    )
  } finally {
    await browser.close()
  }
}
