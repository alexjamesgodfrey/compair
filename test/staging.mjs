import fs from 'node:fs'
import assert from 'node:assert/strict'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { staticFiles } from '../scripts/static.mjs'
import { createHash } from 'node:crypto'
const hash = (b) => createHash('sha256').update(Buffer.from(b)).digest('hex')
const source = fs.readFileSync('.build/staging.js', 'utf8')
const mf = new Miniflare(
  convertV4MiniflareOptions({
    workers: [{ name: 'staging', script: source, modules: true, compatibilityDate: '2026-12-10' }],
  })
)
try {
  const files = staticFiles('.build/demo')
  for (const [key, value] of Object.entries(files)) {
    const r = await mf.dispatchFetch('https://stage.test' + key)
    assert.equal(r.status, 200)
    assert.equal(hash(await r.arrayBuffer()), hash(value.body))
    assert.match(r.headers.get('Content-Security-Policy'), /connect-src 'self';/)
    assert.equal(r.headers.get('Content-Type'), value.type)
  }
  for (const path of [
    '/private/',
    '/api/me',
    '/api/ballot',
    '/api/admin/export',
    '/v1/sample.webp',
    '/v2/sample.webp',
    '/api/avatar',
    '/.env',
  ]) {
    const r = await mf.dispatchFetch('https://stage.test' + path)
    assert.equal(r.status, 404)
  }
  console.log('Isolated staging Worker verified', Object.keys(files).length, 'assets, no bindings')
} finally {
  await mf.dispose()
}
