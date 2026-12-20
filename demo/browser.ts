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
  const db = new SQL.Database()
  for (const name of Object.keys(migrations).sort()) db.run(migrations[name])
  const now = Date.now()
  const year = config.year,
    from = Date.parse(config.opens),
    to = Date.parse(config.closes)
  const inSeason = from <= now && now + 3600000 < to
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
    PHONE_KEY: crypto.randomUUID(),
    NETWORK_KEY: crypto.randomUUID(),
    MEDIA: {
      async get(path: string) {
        if (!media.has(path)) media.set(path, render(path))
        return { body: await media.get(path) }
      },
    },
  } as unknown as Env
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
  }
  for (let i = 0; i < labels.length; i++) {
    const id = key(i)
    db.run("INSERT INTO entries VALUES(?,?,?,'Demo',1)", [id, year, labels[i]])
    db.run("INSERT INTO uploads VALUES(?,?,?,?,?,'👍','reviewed')", [
      id,
      year,
      key(500 + (i % names.length)),
      i + 1,
      config.opens,
    ])
    db.run("INSERT INTO shots VALUES(?,?,?,'[0,0,1,1]',0,1)", [id, id, id])
    db.run("INSERT INTO reaction_events VALUES(?,0,?,'add','👍')", [id, now - i * 300000])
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
  const seed = Math.max(12, config.unlock) * 3
  for (let i = 0; i < seed + config.unlock; i++) {
    async function call(route: string, data: unknown) {
      const r = await invoke(
        new Request(location.origin + '/api/' + route, {
          method: 'POST',
          headers: {
            Origin: location.origin,
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + phone(i >= seed ? 0 : 1 + (i % 3)),
          },
          body: JSON.stringify(data),
        })
      )
      if (!r.ok)
        throw Error('Could not seed demonstration. ' + route + ' ' + r.status + ' ' + (await r.text()))
      return r.json() as any
    }
    const b = await call('ballot', {})
    await call('vote', { kind: 'choice', aid: b.id, winner: b.entries[i % 2].id, idem: crypto.randomUUID() })
  }
  return invoke
}
let runtime: ReturnType<typeof start> | undefined
export async function localRequest(url: URL, init: RequestInit) {
  runtime ??= start()
  const request = new Request(url, init)
  if (request.method === 'POST') request.headers.set('Origin', location.origin)
  return (await runtime)(request)
}
