import { createServer } from 'node:http'
import fs from 'node:fs'
import { build } from 'vite'
import { staticFiles, demoHeaders } from './static.mjs'

let files = {},
  version = 0,
  pending
async function refresh() {
  if (pending) return pending
  const mtime = (file) => fs.statSync(file).mtimeMs
  const stamp = Math.max(
    ...[
      'index.html',
      'vite.config.ts',
      ...['migrations', 'web', 'demo', 'src', 'public', 'config'].flatMap((folder) =>
        fs.existsSync(folder) ? [folder, ...fs.readdirSync(folder).map((f) => folder + '/' + f)] : []
      ),
    ].map(mtime)
  )
  if (stamp === version) return
  pending = (async () => {
    await build({ mode: 'demo', logLevel: 'error', build: { outDir: '.build/demo', emptyOutDir: true } })
    files = staticFiles('.build/demo')
    version = stamp
  })()
  try {
    await pending
  } finally {
    pending = null
  }
}
await refresh()
const port = Number(process.env.PORT || 5173)
createServer(async (req, res) => {
  try {
    if (!['localhost:' + port, '127.0.0.1:' + port].includes(req.headers.host))
      return res.writeHead(403).end()
    const u = new URL(req.url, 'http://localhost:' + port)
    if (u.pathname === '/' || u.pathname === '/index.html') await refresh()
    const key = u.pathname === '/' ? '/index.html' : u.pathname
    const asset = Object.hasOwn(files, key) ? files[key] : null
    if (!asset || !['GET', 'HEAD'].includes(req.method)) return res.writeHead(404, demoHeaders).end()
    res.writeHead(200, { 'Content-Type': asset.type, ...demoHeaders })
    res.end(req.method === 'GET' ? asset.body : undefined)
  } catch (e) {
    console.error(e.message)
    res.writeHead(500, demoHeaders).end('Unable to build the demo. Check the terminal.')
  }
}).listen(port, process.env.HOST || '127.0.0.1', () =>
  console.log('Compair sample contest at http://127.0.0.1:' + port)
)
