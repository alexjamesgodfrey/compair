import { labels, illustration } from '../demo/catalog.ts'
import sharp from 'sharp'
import { setup } from './harness.ts'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
const media = new Map<string, Uint8Array>()
for (let i = 0; i < labels.length; i++)
  for (const variant of ['crop', 'context']) {
    media.set(
      i + variant,
      await sharp(Buffer.from(illustration(i, variant === 'context')))
        .resize(variant === 'context' ? 700 : 500)
        .webp()
        .toBuffer()
    )
  }
const { env, fetchLocal, send, settle, numbers, db, ids } = setup({
  labels,
  media: (id, variant) => media.get(Number(id.slice(-12)) - 1 + variant)!,
})
async function choose(i: number) {
  const a = (await send('ballot', i, {})).json
  if (!a.id) throw Error(JSON.stringify(a))
  const res = await send('vote', i, {
    kind: 'choice',
    aid: a.id,
    winner: a.entries[(i + Math.floor(i / 2)) % 2].id,
    idem: crypto.randomUUID(),
  })
  if (res.status !== 200) throw Error(JSON.stringify(res.json))
  await settle()
}
for (let i = 0; i < 36; i++) await choose(1 + (i % 3))
// The test reader is a normal voter with an independent, server-side grant.
db.prepare(
  `INSERT INTO record_readers(year,person,account,identity_hash)
  SELECT 2026,c.person,c.sub,i.hash FROM clerk_accounts c JOIN identities i USING(person) WHERE c.person=?`
).run(ids[3])
for (const index of [15, 16]) {
  await send('me', index)
  db.prepare(
    `INSERT INTO plate_publishers(year,person,account,identity_hash)
    SELECT 2026,c.person,c.sub,i.hash FROM clerk_accounts c JOIN identities i USING(person) WHERE c.person=?`
  ).run(ids[index])
}
env.ORIGIN = 'http://localhost:4187'
const base = resolve('.cache/integration')
createServer(async (req, res) => {
  try {
    const u = new URL(req.url || '/', env.ORIGIN)
    if (u.pathname.startsWith('/fixture/')) {
      const i = Number(u.pathname.split('/').at(-1))
      if (i < 1 || i > 16 || !numbers[i]) throw Error()
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' })
      res.end(
        '<script>sessionStorage.setItem("fixture",' +
          JSON.stringify(numbers[i]) +
          ');location.replace("/")</script>'
      )
      return
    }
    if (u.pathname.startsWith('/api/')) {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const headers = new Headers(req.headers as Record<string, string>)
      const response = await fetchLocal(
        new Request(u, {
          method: req.method,
          headers,
          body: chunks.length ? Buffer.concat(chunks) : undefined,
        })
      )
      res.writeHead(response.status, Object.fromEntries(response.headers))
      res.end(Buffer.from(await response.arrayBuffer()))
      return
    }
    const name = u.pathname === '/' ? '/index.html' : u.pathname
    if (!/^\/[a-zA-Z0-9.\/_-]+$/.test(name) || name.includes('..')) throw Error()
    const types: Record<string, string> = {
      js: 'text/javascript',
      css: 'text/css',
      svg: 'image/svg+xml',
      webp: 'image/webp',
      png: 'image/png',
      html: 'text/html',
      woff2: 'font/woff2',
      webmanifest: 'application/manifest+json',
    }
    const file = readFileSync(base + name)
    res.writeHead(200, {
      'Content-Type': types[name.split('.').at(-1)!] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    })
    res.end(file)
  } catch {
    res.writeHead(404)
    res.end()
  }
}).listen(4187, '127.0.0.1', () =>
  console.log(
    'Test fixture ready\nCompair with a local server at http://localhost:4187\n' +
      'Sign in with (202) 555-0101 through 0116 and code 424242. Members 01 to 03 have unlocked results.'
  )
)
