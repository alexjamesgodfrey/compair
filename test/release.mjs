import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { staticFiles } from '../scripts/static.mjs'
import { strict as assert } from 'node:assert'
import spec from '../infra/deployment.json' with { type: 'json' }
const hash = (b) => createHash('sha256').update(Buffer.from(b)).digest('hex')
const cfg = process.env.COMPAIR_DEPLOYMENT
  ? JSON.parse(fs.readFileSync(process.env.COMPAIR_DEPLOYMENT))
  : spec
const site = 'https://' + cfg.domain
const script = fs.readFileSync('.build/worker.js', 'utf8')
const mf = new Miniflare(
  convertV4MiniflareOptions({
    workers: [
      {
        name: 'production-like',
        modules: true,
        script,
        compatibilityDate: cfg.compatibilityDate,
        bindings: { CLERK_URL: 'https://' + cfg.clerk.domain, ORIGIN: site },
        r2Buckets: ['MEDIA'],
      },
    ],
  })
)
try {
  const http = 'http://' + cfg.domain
  for (const [method, from, path] of [
    ['GET', http, '/'],
    ['HEAD', http, '/?from=chat&start=1'],
    ['GET', http, '/index.html?next=%2Fvote'],
    ['GET', 'http://untrusted.test', '//outside.test/path'],
  ]) {
    const r = await mf.dispatchFetch(from + path, { method, redirect: 'manual' })
    assert.equal(r.status, 308)
    assert.equal(r.headers.get('Location'), site + path)
    assert.equal(await r.text(), '')
  }
  for (const path of ['/api/phone', '/api/resume', '/api/vote']) {
    const r = await mf.dispatchFetch(http + path, {
      method: 'POST',
      redirect: 'manual',
      headers: { origin: http, 'Content-Type': 'application/json' },
      body: '{}',
    })
    assert.equal(r.status, 403)
    assert.equal(r.headers.get('Location'), null)
    assert.equal(r.headers.get('Cache-Control'), 'private, no-store')
    assert.deepEqual(await r.json(), { error: 'Open ' + site + '/ to continue securely.' })
  }
  const dist = staticFiles('dist'),
    bucket = await mf.getR2Bucket('MEDIA')
  const manifest = JSON.parse(fs.readFileSync('.build/manifest.json', 'utf8'))
  assert.deepEqual(Object.keys(manifest).sort(), Object.keys(dist).sort())
  const backdrop = dist['/assets/backdrop.webp'].body
  if (fs.existsSync('private/plate-rows.webp')) {
    assert.equal(hash(backdrop), hash(fs.readFileSync('private/plate-rows.webp')))
    assert(!script.includes(backdrop.toString('base64')))
    assert.equal((await mf.dispatchFetch(site + '/assets/backdrop.webp')).status, 404)
    await bucket.put(manifest['/assets/backdrop.webp'].key, backdrop)
  } else assert.equal(hash(backdrop), hash(fs.readFileSync('web/plate-rows.webp')))
  for (const [path, file] of Object.entries(dist)) {
    const r = await mf.dispatchFetch(site + path)
    assert.equal(r.status, 200, path)
    assert.equal(hash(await r.arrayBuffer()), hash(file.body))
    assert.equal(r.headers.get('Content-Type'), file.type)
    assert.equal(r.headers.get('Strict-Transport-Security'), 'max-age=31536000')
    assert.equal(r.headers.get('X-Robots-Tag'), 'noindex, nofollow, noarchive')
    assert(r.headers.get('Content-Security-Policy').includes('https://' + cfg.clerk.domain))
  }
  const html = await (await mf.dispatchFetch(site + '/')).text()
  assert(html.includes('href="' + site + '/"'))
  assert(!html.includes('__META_'))
  assert(!html.includes('private/'))
  assert(Object.values(dist).some((item) => item.body.includes(cfg.clerk.publishableKey)))
  for (const path of [
    '/private/',
    '/.env',
    '/.git/config',
    '/src/index.ts',
    '/config/competition.json',
    '/v1/test.webp',
    '/v2/test.webp',
    '/v2/test-context.webp',
    '/backup/v2/',
    '/site/a',
    '/assets/backdrop.webp/extra',
  ]) {
    const r = await mf.dispatchFetch(site + path)
    assert.equal(r.status, 404, path)
    assert.equal(r.headers.get('Cache-Control'), 'private, no-store')
  }
  console.log('Verified', Object.keys(dist).length, 'release assets and metadata in workerd.')
} finally {
  await mf.dispose()
}
