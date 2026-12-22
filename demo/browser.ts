import config from '../config/competition.ts'
import init from 'sql.js'
import wasm from 'sql.js/dist/sql-wasm-browser.wasm?url'
import { serve } from '../src/index.ts'
import { Problem, phoneHash } from '../src/core.ts'
import type { Env } from '../src/types.ts'
import { key, labels, names, phone, illustration } from './catalog.ts'

const migrations = import.meta.glob('../migrations/*.sql', {
  eager: true,
  query: '?raw',
  import: 'default',
}) as Record<string, string>
async function start() {
  const SQL = await init({ locateFile: () => wasm })
  // Demo only. Save the fictional contest within this tab on a reload.
  // A fresh navigation or sign-out starts over. Production never loads SQL.js.
  const version = config.year + '-' + Object.keys(migrations).sort().join(',')
  let saved: Uint8Array | undefined
  try {
    const record = JSON.parse(sessionStorage.getItem('compair-demo') || 'null')
    if (history.state?.compair?.scope && record?.version === version)
      saved = Uint8Array.from(atob(record.data), (c) => c.charCodeAt(0))
    else sessionStorage.removeItem('compair-demo')
  } catch {}
  const db = new SQL.Database(saved)
  if (!saved) for (const name of Object.keys(migrations).sort()) db.run(migrations[name])
  db.run('PRAGMA foreign_keys=ON')
  const now = Date.now()
  const year = config.year,
    from = Date.parse(config.opens),
    to = Date.parse(config.closes)
  const inSeason = from <= now && now + 3600000 < to
  if (!saved)
    db.run('UPDATE seasons SET year=?,opens=?,closes=? WHERE active=1', [
      year,
      inSeason ? from : now - 86400000,
      inSeason ? to : now + 604800000,
    ])
  class Statement {
    query: string
    params: any[] = []
    constructor(q: string) {
      this.query = q
    }
    bind(...params: unknown[]) {
      this.params = params
      return this
    }
    execute() {
      const s = db.prepare(this.query)
      try {
        s.bind(this.params)
        const results = []
        while (s.step()) results.push(s.getAsObject())
        return { results, success: true, meta: {} }
      } finally {
        s.free()
      }
    }
    async run() {
      return this.execute()
    }
    async all() {
      return this.execute()
    }
    async first(col?: string) {
      const row = this.execute().results[0]
      return row ? (col ? row[col] : row) : null
    }
  }
  const DB = {
    prepare(q: string) {
      return new Statement(q)
    },
    async batch(list: Statement[]) {
      db.run('BEGIN IMMEDIATE')
      try {
        const values = list.map((s) => s.execute())
        db.run('COMMIT')
        return values
      } catch (e) {
        db.run('ROLLBACK')
        throw e
      }
    },
  }
  const media = new Map<string, Promise<Blob>>()
  async function render(path: string) {
    const index = Number(path.split('/')[1].slice(24, 36)) - 1
    const svg = illustration(index, path.endsWith('-context.webp'))
    const image = new Image()
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    canvas.getContext('2d')!.drawImage(image, 0, 0)
    return new Promise<Blob>((ok, no) =>
      canvas.toBlob((b) => (b ? ok(b) : no(Error('Image unavailable.'))), 'image/webp', 0.95)
    )
  }
  const env = {
    DB,
    ORIGIN: location.origin,
    PHONE_KEY: 'fictional-members-only',
    NETWORK_KEY: crypto.randomUUID(),
    MEDIA: {
      async get(path: string) {
        if (!media.has(path)) media.set(path, render(path))
        return { body: await media.get(path) }
      },
    },
  } as unknown as Env
  if (!saved)
    for (let i = 0; i < names.length; i++) {
      const id = key(500 + i),
        hash = await phoneHash(env, phone(i))
      db.run('INSERT INTO people(id,alias,role,invited,consent,credits) VALUES(?,?,?,?,?,?)', [
        id,
        names[i],
        i === 0 ? 'admin' : 'member',
        1,
        i === 4 ? 0 : 1,
        i === 1 ? 1 : 0,
      ])
      db.run('INSERT INTO identities(hash,person) VALUES(?,?)', [hash, id])
      db.run('INSERT INTO memberships VALUES(?,?)', [year, id])
      db.run('INSERT INTO original_members VALUES(?,?)', [year, id])
    }
  if (!saved)
    for (let i = 0; i < labels.length; i++) {
      const id = key(i)
      db.run("INSERT INTO entries VALUES(?,?,?,'Demo',1)", [id, year, labels[i]])
      const emoji = ['👍', '❤️', '🔥 🔥', '😂 ❤️', '👍 ❤️ 👍', '👏', '😂', ''][i % 8]
      db.run("INSERT INTO uploads VALUES(?,?,?,?,?,?,'reviewed')", [
        id,
        year,
        key(500 + (i % names.length)),
        i + 1,
        config.opens,
        emoji,
      ])
      db.run("INSERT INTO shots VALUES(?,?,?,'[0,0,1,1]',0,1)", [id, id, id])
      if (emoji)
        emoji
          .split(' ')
          .forEach((glyph, n) =>
            db.run("INSERT INTO reaction_events VALUES(?,?,?,'add',?)", [id, n, now - i * 300000 + n, glyph])
          )
    }
  const invoke = async (request: Request) => {
    // Browsers remove the Origin header from constructed Requests. This
    // adapter stays in process, so explicitly model the same-origin header.
    const headers = new Headers(request.headers)
    headers.set('Origin', location.origin)
    Object.defineProperty(request, 'headers', { value: headers })
    const jobs: Promise<unknown>[] = []
    const ctx = {
      waitUntil(p: Promise<unknown>) {
        jobs.push(p)
      },
    } as ExecutionContext
    const response = await serve(request, env, ctx, async () => {
      const num = request.headers.get('authorization')?.slice(7)
      if (!num || !names.some((_, i) => phone(i) === num)) throw new Problem(401, 'Choose a demo member.')
      return { sub: 'synthetic_' + num.slice(-2), phone: num }
    })
    await Promise.all(jobs)
    return response
  }
  // A believable season. Members vote in turn, with a shared sense of which
  // plates are good and some personal taste. Oriole has not voted yet, so
  // Start voting shows the first round.
  const casts = [18, 34, 27, 38, 0, 22, 30, 16].map((n) => Math.max(n, n && config.unlock))
  const turns = casts
    .flatMap((n, who) => Array.from({ length: n }, (_, k) => ({ who, at: (k + 0.5) / n })))
    .sort((a, b) => a.at - b.at || a.who - b.who)
  const noise = (n: number) => {
    const x = Math.sin(n * 12.9898) * 43758.5453
    return x - Math.floor(x)
  }
  const appeal = (id: string, who: number) => {
    const plate = Number(id.slice(-12))
    return noise(plate) + 0.35 * noise(plate * 31 + who * 7)
  }
  if (!saved)
    for (const { who } of turns) {
      async function call(route: string, data: unknown) {
        const r = await invoke(
          new Request(location.origin + '/api/' + route, {
            method: 'POST',
            headers: {
              Origin: location.origin,
              'Content-Type': 'application/json',
              Authorization: 'Bearer ' + phone(who),
            },
            body: JSON.stringify(data),
          })
        )
        if (!r.ok)
          throw Error('Could not seed demonstration. ' + route + ' ' + r.status + ' ' + (await r.text()))
        return r.json() as any
      }
      const b = await call('ballot', {})
      const [first, second] = b.entries.map((e: { id: string }) => appeal(e.id, who))
      const draw = Math.abs(first - second) < 0.04
      await call('vote', {
        kind: draw ? 'draw' : 'choice',
        aid: b.id,
        winner: draw ? undefined : b.entries[first > second ? 0 : 1].id,
        idem: crypto.randomUUID(),
      })
    }
  // Each vote keeps a full copy of the standings. A tab can only save about
  // 5 MB, so the sample keeps the current copy and the compact rating history.
  if (!saved) {
    const [[guard]] = db.exec("SELECT sql FROM sqlite_master WHERE name='fixed_snapshots'")[0].values
    db.run(`DROP TRIGGER fixed_snapshots;
      UPDATE snapshots SET scores='[]' WHERE id NOT IN (SELECT current_snapshot FROM seasons WHERE current_snapshot IS NOT NULL);
      ${guard}; VACUUM`)
  }
  window.addEventListener('pagehide', () => {
    if (!history.state?.compair?.scope) return
    try {
      const bytes = db.export()
      db.run('PRAGMA foreign_keys=ON')
      let raw = ''
      for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192))
      sessionStorage.setItem('compair-demo', JSON.stringify({ version, data: btoa(raw) }))
    } catch {
      sessionStorage.removeItem('compair-demo')
    }
  })
  return invoke
}
let runtime: ReturnType<typeof start> | undefined
export async function localRequest(url: URL, init: RequestInit) {
  runtime ??= start()
  const request = new Request(url, init)
  if (request.method === 'POST') request.headers.set('Origin', location.origin)
  return (await runtime)(request)
}
