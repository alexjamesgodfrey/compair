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

const root = 'backup/v2/'
const keep = 3
async function archiveKey(env: Env) {
  if (!env.ARCHIVE_KEY) throw Error('Missing archive key.')
  return crypto.subtle.importKey(
    'raw',
    await crypto.subtle.digest('SHA-256', enc.encode(env.ARCHIVE_KEY)),
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt']
  )
}

type Part = { size: number; etag: string }
export async function backup(env: Env) {
  const key = await archiveKey(env)
  const id = new Date().toISOString().slice(0, 10) + '-' + crypto.randomUUID()
  const prefix = root + id + '/'
  const counts: Record<string, number> = {}
  const objects: Part[] = []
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
    const sha256 = await crypto.subtle.digest('SHA-256', file)
    const stored = await env.MEDIA.put(prefix + name, file, { sha256, onlyIf: { etagDoesNotMatch: '*' } })
    if (!stored || stored.size !== file.length || !stored.etag)
      throw Error('Backup write failed verification.')
    if (name !== 'manifest.enc') objects.push({ size: stored.size, etag: stored.etag })
  }
  const logs = Object.entries(pages)
  const batch = await env.DB.batch<Record<string, unknown>>([
    ...mutable.map((t) => sql(env.DB, 'SELECT * FROM ' + t + ' ORDER BY rowid')),
    ...logs.map(([t]) => sql(env.DB, 'SELECT coalesce(max(rowid),0) AS last,count(*) AS n FROM ' + t)),
    // Keep durable grants for private review, never pairing material. A
    // restore must not give a revoked account access to a later contest.
    sql(
      env.DB,
      `SELECT 'records' AS permission,year,person,account,identity_hash,granted,revoked FROM record_readers
      UNION ALL SELECT 'publish',year,person,account,identity_hash,granted,revoked FROM plate_publishers
      ORDER BY year,person,permission`
    ),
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
  await seal('manifest.enc', { id, version, counts, parts, objects, accessReview: batch.at(-1)!.results })
  return prefix + 'manifest.enc'
}

// Only a fully authenticated, complete generation may displace a backup.
// An object listing is strongly consistent in R2. Bind every numbered
// part's ETag and size to the encrypted index at creation. Old v2 archives
// have no such inventory, so verify each of their AES-GCM tags directly.
type Complete = { manifest: string; time: number; keys: string[] }
const archivePath =
  /^backup\/v2\/(\d{4}-\d\d-\d\d-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/(manifest|0|[1-9]\d*)\.enc$/
async function open(bucket: R2Bucket, key: CryptoKey, id: string, name: string) {
  const part = await bucket.get(root + id + '/' + name)
  if (!part) throw Error('Missing archive part.')
  const file = new Uint8Array(await part.arrayBuffer())
  return await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: file.slice(0, 12), additionalData: enc.encode(id + '/' + name) },
    key,
    file.subarray(12)
  )
}

export async function completeBackups(env: Env) {
  const key = await archiveKey(env)
  const groups = new Map<string, Map<string, R2Object>>()
  let cursor: string | undefined
  for (;;) {
    const list = await env.MEDIA.list({ prefix: root, cursor })
    for (const o of list.objects) {
      const match = archivePath.exec(o.key)
      if (!match) continue
      const [, id, name] = match
      if (!groups.has(id)) groups.set(id, new Map())
      groups.get(id)!.set(name, o)
    }
    if (!list.truncated) break
    if (!list.cursor || list.cursor === cursor) throw Error('Incomplete backup listing.')
    cursor = list.cursor
  }
  const complete: Complete[] = []
  for (const [id, items] of groups) {
    const index = items.get('manifest')
    if (!index || index.size < 28 || !Number.isFinite(index.uploaded.getTime())) continue
    try {
      const zipped = await open(env.MEDIA, key, id, 'manifest.enc')
      const record = (await new Response(
        new Blob([zipped]).stream().pipeThrough(new DecompressionStream('gzip'))
      ).json()) as {
        id: string
        version: number
        parts: number
        counts: Record<string, number>
        objects?: Part[]
      }
      const { parts, objects, counts } = record
      if (
        record.id !== id ||
        record.version !== version ||
        !Number.isSafeInteger(parts) ||
        parts < 1 ||
        parts + 1 !== items.size ||
        !counts ||
        !Number.isSafeInteger(counts.events) ||
        !Number.isSafeInteger(counts.seasons) ||
        counts.seasons < 1 ||
        (objects !== undefined && (!Array.isArray(objects) || objects.length !== parts))
      )
        continue
      const keys = [index.key]
      for (let i = 0; i < parts; i++) {
        const part = items.get(String(i))
        if (!part || part.size < 28) break
        if (objects) {
          if (!part.etag || part.etag !== objects[i]?.etag || part.size !== objects[i].size) break
        } else await open(env.MEDIA, key, id, i + '.enc')
        keys.push(part.key)
      }
      if (keys.length === parts + 1)
        complete.push({ manifest: index.key, time: index.uploaded.getTime(), keys })
    } catch (e) {
      // Do not count corrupt archives. Propagate storage/transport errors
      // instead of deleting anything based on an unreliable inventory.
      if (!(e instanceof DOMException && e.name === 'OperationError') && !(e instanceof SyntaxError)) throw e
    }
  }
  return complete.sort((a, b) => b.time - a.time || b.manifest.localeCompare(a.manifest))
}
async function trim(bucket: R2Bucket, verified: Complete[]) {
  for (const expired of verified.slice(keep)) {
    // Keys come exclusively from a matched, authenticated manifest. Never
    // recurse on bucket prefixes or include unrelated objects in deletes.
    for (let i = 0; i < expired.keys.length; i += 1000) await bucket.delete(expired.keys.slice(i, i + 1000))
  }
}

// Reuse the existing five-minute recovery clock. Fill a new bucket one
// generation per tick, then catch up once per six-hour UTC slot. The daily
// trigger owns 03:15 so it cannot race the regular recovery tick.
export async function scheduledBackup(env: Env, event: Pick<ScheduledController, 'cron' | 'scheduledTime'>) {
  const daily = event.cron === '15 3 * * *'
  if (!daily && event.cron !== '*/5 * * * *') return
  const now = event.scheduledTime
  const minute = Math.floor(now / 60000)
  if (!daily && minute % 1440 === 195) return
  const existing = await completeBackups(env)
  const slot = (Math.floor((minute - 195) / 360) * 360 + 195) * 60000
  const tick = Math.floor(minute / 5) * 300000
  if (existing[0] && existing[0].time >= (existing.length >= keep ? slot : tick)) {
    // Also retry cleanup after a successful backup whose deletion was interrupted.
    await trim(env.MEDIA, existing)
    return
  }
  const created = await backup(env)
  const after = await completeBackups(env)
  if (!after.some((g) => g.manifest === created)) throw Error('Could not verify the new archive in R2.')
  await trim(env.MEDIA, after)
  return created
}
