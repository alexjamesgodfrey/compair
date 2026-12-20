import { DatabaseSync } from 'node:sqlite'
import { readFileSync, readdirSync } from 'node:fs'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { serve } from '../src/index.ts'
import type { Env } from '../src/types.ts'
export const syntheticId = (i: number) => '00000000-0000-4000-8000-' + String(i + 1).padStart(12, '0')
export type SyntheticContest = {
  labels: string[]
  media: (id: string, variant: 'context' | 'crop') => Uint8Array
}
export function setup(demo?: SyntheticContest, n = 24, through?: string) {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys=ON')
  for (const f of readdirSync('migrations').sort()) {
    db.exec(readFileSync('migrations/' + f, 'utf8'))
    if (f === through) break
  }
  // The local contest stays usable when the configured production season has ended.
  db.prepare('UPDATE seasons SET opens=?,closes=? WHERE active=1').run(
    Date.now() - 86400000,
    Date.now() + 604800000
  )
  const blobs = new Map<string, Uint8Array>()
  const times = new Map<string, Date>()
  let timestamp = Date.now()
  const etag = (key: string) => createHash('sha256').update(blobs.get(key)!).digest('hex')
  class Statement {
    query: string
    params: any[] = []
    constructor(q: string) {
      this.query = q
    }
    bind(...params: any[]) {
      this.params = params
      return this
    }
    exec() {
      return { results: db.prepare(this.query).all(...this.params), success: true, meta: {} }
    }
    async all() {
      return this.exec()
    }
    async run() {
      return this.exec()
    }
    async first(col?: string) {
      const row = this.exec().results[0]
      return row ? (col ? row[col] : row) : null
    }
  }
  const adapter = {
    prepare(q: string) {
      return new Statement(q)
    },
    async batch(statements: Statement[]) {
      db.exec('BEGIN IMMEDIATE')
      try {
        const result = statements.map((s) => s.exec())
        db.exec('COMMIT')
        return result
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    },
  }
  const env = {
    DB: adapter,
    MEDIA: {
      async get(key: string) {
        if (blobs.has(key)) {
          const data = blobs.get(key)!
          return { body: data, size: data.length, arrayBuffer: async () => new Uint8Array(data).buffer }
        }
        const match = key.match(/^v[12]\/([0-9a-f-]{36})(-context)?[.]webp$/)
        if (demo && match) return { body: demo.media(match[1], match[2] ? 'context' : 'crop') }
        return key.includes('absent') ? null : { body: new Uint8Array([1, 2, 3]) }
      },
      async put(key: string, file: Uint8Array, options?: R2PutOptions) {
        if ((options?.onlyIf as R2Conditional)?.etagDoesNotMatch === '*' && blobs.has(key)) return null
        blobs.set(key, file)
        times.set(key, new Date(++timestamp))
        return { key, size: file.length, uploaded: times.get(key), etag: etag(key) }
      },
      async list({ prefix = '', cursor = '', limit = 1000 } = {}) {
        const keys = [...blobs.keys()].filter((k) => k.startsWith(prefix) && k > cursor).sort()
        const objects = keys.slice(0, limit).map((key) => ({
          key,
          uploaded: times.get(key) || new Date(),
          size: blobs.get(key)!.length,
          etag: etag(key),
        }))
        return { objects, truncated: keys.length > limit, cursor: objects.at(-1)?.key }
      },
      async delete(keys: string | string[]) {
        for (const key of [keys].flat()) {
          blobs.delete(key)
          times.delete(key)
        }
      },
    },
    ORIGIN: 'http://127.0.0.1:4187',
    PHONE_KEY: 'test-secret',
    NETWORK_KEY: 'test-net',
    ARCHIVE_KEY: 'test-archive',
  } as unknown as Env
  const numbers = Array.from({ length: 17 }, (_, i) => '+120255501' + String(i).padStart(2, '0'))
  const ids: string[] = numbers.map(() => randomUUID()),
    entries: string[] = []
  numbers.forEach((p, i) => {
    const hash = createHmac('sha256', env.PHONE_KEY)
      .update('phone:v1:' + p)
      .digest('hex')
    db.prepare('INSERT INTO people(id,alias,role,invited,consent,credits) VALUES(?,?,?,?,?,?)').run(
      ids[i],
      ['Bluebird', 'Cobalt', 'Canyon', 'Pomelo', 'Oriole'][i] || 'Guest ' + i,
      i === 0 ? 'admin' : 'member',
      1,
      demo && i === 0 ? 0 : 1,
      demo && i === 0 ? 0 : 1
    )
    db.prepare('INSERT INTO identities(hash,person) VALUES(?,?)').run(hash, ids[i])
    db.prepare('INSERT INTO memberships(year,person) VALUES(2026,?)').run(ids[i])
    if (demo) db.prepare('INSERT INTO original_members VALUES(2026,?)').run(ids[i])
  })
  for (let i = 0; i < (demo?.labels.length ?? n); i++) {
    const id = demo ? syntheticId(i) : randomUUID()
    entries.push(id)
    db.prepare("INSERT INTO entries VALUES(?,2026,?,'CA',1)").run(id, demo?.labels[i] ?? 'Entry ' + i)
    db.prepare("INSERT INTO uploads VALUES(?,2026,?,?,'2026-01-01T00:00:00Z',?, 'reviewed')").run(
      id,
      ids[(i + 1) % ids.length],
      i + 1,
      demo ? '👍' : ''
    )
    db.prepare("INSERT INTO shots VALUES(?,?,?,'[0,0,1,1]',0,1)").run(id, id, id)
    if (demo)
      db.prepare("INSERT INTO reaction_events VALUES(?,0,?,'add','👍')").run(
        id,
        Date.UTC(2026, 0, 2) + i * 60000
      )
  }
  const pending: Promise<any>[] = []
  const ctx = {
    waitUntil(p: Promise<any>) {
      pending.push(p)
    },
  } as ExecutionContext
  async function fetchLocal(req: Request) {
    const { Problem } = await import('../src/core.ts')
    return serve(req, env, ctx, async (_env, req) => {
      const auth = req.headers.get('authorization')?.slice(7)
      if (!auth || !/^\+120255501\d\d/.test(auth)) throw new Problem(401, 'Sign in required.')
      return {
        phone: auth.split(':')[0],
        sub:
          auth.split(':')[1] ||
          'user_' + createHmac('sha256', 'fixture').update(auth).digest('hex').slice(0, 22),
      }
    })
  }
  async function send(path: string, who: number | string | null = 0, data?: unknown, origin = env.ORIGIN) {
    const t = typeof who === 'number' ? numbers[who] : who
    const res = await fetchLocal(
      new Request(env.ORIGIN + '/api/' + path, {
        method: data === undefined ? 'GET' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          origin,
          ...(t ? { Authorization: 'Bearer ' + t } : {}),
        },
        body: JSON.stringify(data),
      })
    )
    const json = res.headers.get('Content-Type')?.includes('json') ? await res.json() : await res.text()
    return { status: res.status, json: json as any, headers: res.headers }
  }
  const settle = async () => {
    await Promise.all(pending)
    pending.length = 0
  }
  return { db, env, ids, entries, numbers, send, fetchLocal, settle, blobs }
}
