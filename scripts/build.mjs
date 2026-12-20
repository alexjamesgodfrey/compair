import fs from 'node:fs'
import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { staticFiles } from './static.mjs'

// Include public code and artwork with the release. A Worker-specific CI
// editor needs no direct access to D1, R2, domain management or auth.
const hash = (b) => createHash('sha256').update(b).digest('hex')
const local = 'private/plate-rows.webp'
const requested = process.env.COMPAIR_LANDING_DIGEST
const localDigest = fs.existsSync(local) ? hash(fs.readFileSync(local)) : undefined
if (localDigest && requested && localDigest !== requested) throw Error('Unreviewed landing image.')
const landing = localDigest || requested
if (landing && !/^[0-9a-f]{64}$/.test(landing)) throw Error('Invalid public backdrop digest.')
if (process.env.COMPAIR_REQUIRE_LANDING === '1' && !landing) throw Error('Missing reviewed landing image.')
const manifest = {},
  embedded = {}
for (const [name, { type, body }] of Object.entries(staticFiles('dist'))) {
  if (
    type.includes('javascript') &&
    /fixture|424242|sk[_]live_|@gmail\.com|\/Users\/[^/]+\/|\/Library\/Messages/.test(body.toString())
  )
    throw Error('Unexpected test or local data.')
  const remote = name === '/assets/backdrop.webp' && landing
  if (remote && localDigest && hash(body) !== localDigest) throw Error('Incorrect landing image.')
  const key = 'site/' + (remote || hash(body))
  manifest[name] = { type, key }
  if (!remote) embedded[key] = body.toString('base64')
}
if (!manifest['/assets/backdrop.webp']) throw Error('Landing image missing.')
fs.mkdirSync('.build', { recursive: true })
fs.writeFileSync('.build/manifest.json', JSON.stringify(manifest, null, 2))
await build({
  entryPoints: ['src/index.ts'],
  outfile: '.build/worker.js',
  define: {
    __STATIC_MANIFEST__: JSON.stringify(manifest),
    __STATIC_BODY__: JSON.stringify(embedded),
  },
  format: 'esm',
  target: 'es2022',
  platform: 'browser',
  minify: true,
  bundle: true,
  legalComments: 'none',
})
const output = fs.readFileSync('.build/worker.js'),
  gzip = gzipSync(output)
if (gzip.length >= 3 * 1024 * 1024) throw Error('Release exceeds 3 MiB compressed')
fs.writeFileSync('.build/worker.js.gz', gzip)
console.log('Checked', Object.keys(manifest).length, 'release assets. Worker compressed bytes', gzip.length)
