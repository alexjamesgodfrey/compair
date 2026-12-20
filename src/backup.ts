import { enc, sql } from './core.ts'
import type { Env } from './types.ts'

// The mutable rows and the high water marks of the immutable logs are read
// in one D1 transaction. Subsequent pages cannot include later outcomes.
export const mutable = [
  'seasons',
  'people',
  'identities',
  'clerk_accounts',
  'memberships',
  'uploads',
  'entries',
  'shots',
  'reaction_events',
  'holds',
  'avatars',
  'original_members',
  'replay_queue',
  'replay_holds',
]
export const pages = { events: 900, audit: 500, snapshots: 24, rating_history: 160, rating_receipts: 1000 }
export const tables = [...mutable, ...Object.keys(pages)]
export const version = 2

export async function backup(env: Env) {
  if (!env.ARCHIVE_KEY) throw Error('Missing archive key.')
  const key = await crypto.subtle.importKey(
    'raw',
    await crypto.subtle.digest('SHA-256', enc.encode(env.ARCHIVE_KEY)),
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  )
  const id = new Date().toISOString().slice(0, 10) + '-' + crypto.randomUUID()
  const prefix = 'backup/v2/' + id + '/'
  const counts: Record<string, number> = {}
  let parts = 0
  async function seal(name: string, value: unknown) {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const bytes = enc.encode(JSON.stringify(value))
    const zipped = await new Response(
      new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))
    ).arrayBuffer()
    const sealed = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: enc.encode(id + '/' + name) },
      key,
      zipped
    )
    const file = new Uint8Array(12 + sealed.byteLength)
    file.set(iv)
    file.set(new Uint8Array(sealed), 12)
    await env.MEDIA.put(prefix + name, file)
  }
  const logs = Object.entries(pages)
  const batch = await env.DB.batch<Record<string, unknown>>([
    ...mutable.map((t) => sql(env.DB, 'SELECT * FROM ' + t + ' ORDER BY rowid')),
    ...logs.map(([t]) => sql(env.DB, 'SELECT coalesce(max(rowid),0) AS last,count(*) AS n FROM ' + t)),
  ])
  for (const [i, t] of mutable.entries()) counts[t] = batch[i].results.length
  await seal(String(parts++) + '.enc', Object.fromEntries(mutable.map((t, i) => [t, batch[i].results])))
  for (const [i, [table, pageSize]] of logs.entries()) {
    const high = batch[mutable.length + i].results[0]
    let start = 0,
      count = 0
    while (start < Number(high.last)) {
      const { results } = await sql(
        env.DB,
        'SELECT rowid AS _cursor,* FROM ' + table + ' WHERE rowid>? AND rowid<=? ORDER BY rowid LIMIT ?',
        start,
        high.last,
        pageSize
      ).all<Record<string, unknown>>()
      if (!results.length) throw Error('Archive log changed.')
      start = Number(results.at(-1)!._cursor)
      count += results.length
      for (const value of results) delete value._cursor
      await seal(String(parts++) + '.enc', { [table]: results })
    }
    if (count !== Number(high.n)) throw Error('Incomplete archive log.')
    counts[table] = count
  }
  // Readers ignore interrupted uploads. The authenticated index is written last.
  await seal('manifest.enc', { id, version, counts, parts })
  return prefix + 'manifest.enc'
}
