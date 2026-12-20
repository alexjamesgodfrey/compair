import fs from 'node:fs'
import path from 'node:path'

export const types = {
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.html': 'text/html; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.wasm': 'application/wasm',
}
export function staticFiles(root) {
  const files = {}
  for (const name of fs.readdirSync(root, { recursive: true })) {
    const p = path.join(root, name)
    const stat = fs.lstatSync(p)
    if (stat.isDirectory()) continue
    if (!stat.isFile() || !types[path.extname(p)] || /(^|[/\\\\])[.]/.test(name))
      throw Error('Unexpected asset ' + name)
    const url = '/' + name.split(path.sep).join('/')
    files[url] = { type: types[path.extname(p)], body: fs.readFileSync(p) }
  }
  return files
}
export const demoHeaders = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
}
