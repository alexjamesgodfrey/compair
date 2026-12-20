import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID, createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, statSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setup } from './harness.ts'
import { backup, completeBackups, scheduledBackup } from '../src/backup.ts'
import { restoreArchive, restoreDirectory } from '../scripts/restore.ts'

const minute = 60000
const start = Date.UTC(2030, 1, 1, 3, 15)
function clock() {
  const h = setup()
  const when = new Map<string, Date>()
  const bucket = h.env.MEDIA,
    put = bucket.put.bind(bucket),
    list = bucket.list.bind(bucket)
  let now = start
  bucket.put = (async (...args: Parameters<typeof put>) => {
    const result = await put(...args)
    if (result) when.set(args[0], new Date(now))
    return result
  }) as typeof put
  bucket.list = async (options) => {
    const page = await list({ ...options, limit: 3 })
    for (const item of page.objects) Object.assign(item, { uploaded: when.get(item.key) ?? item.uploaded })
    return page
  }
  const tick = async (offset: number, cron = '*/5 * * * *') => {
    now = start + offset * minute
    return scheduledBackup(h.env, { cron, scheduledTime: now })
  }
  const check = () => completeBackups(h.env)
  return { ...h, tick, check, bucket }
}
type H = ReturnType<typeof clock>
test('upgrade preserves existing rows, offline recovery exports grant history privately and never reactivates access', async (t) => {
  const h = setup(undefined, 24, '0008.sql')
  const { db, env, ids } = h
  const root = mkdtempSync(join(tmpdir(), 'compair-archive-'))
  t.after(() => {
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  for (let i = 1; i <= 2; i++) {
    const hash = db.prepare('SELECT hash FROM identities WHERE person=?').get(ids[i])?.hash
    assert(hash)
    db.prepare('INSERT INTO clerk_accounts(sub,person) VALUES(?,?)').run('user_restore_' + i, ids[i])
    db.prepare('INSERT OR IGNORE INTO memberships VALUES(2026,?)').run(ids[i])
    db.prepare('INSERT INTO record_readers(year,person,account,identity_hash) VALUES(2026,?,?,?)').run(
      ids[i],
      'user_restore_' + i,
      hash
    )
  }
  db.prepare('UPDATE record_readers SET revoked=granted WHERE person=?').run(ids[2])
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()
  const before = () => tables.map(({ name }) => db.prepare('SELECT * FROM ' + name + ' ORDER BY rowid').all())
  const original = before()
  db.exec(readFileSync('migrations/0009.sql', 'utf8'))
  assert.deepEqual(before(), original)
  assert.equal(db.prepare('SELECT count(*) n FROM plate_publishers').get()?.n, 0)
  db.prepare(
    'INSERT INTO plate_publishers(year,person,account,identity_hash,device,expires) SELECT year,person,account,identity_hash,?,? FROM record_readers WHERE revoked IS NULL'
  ).run(randomBytes(32).toString('hex'), Date.now() + 3600000)
  const id = (await backup(env)).split('/')[2]
  const directory = join(root, id),
    output = join(root, 'restored.db'),
    review = join(root, 'review.json')
  mkdirSync(directory)
  for (const [key, bytes] of h.blobs) writeFileSync(join(directory, key.split('/')[3]), bytes)
  restoreDirectory(directory, output, env.ARCHIVE_KEY, review)
  const records = JSON.parse(readFileSync(review, 'utf8'))
  assert.equal(records.length, 3)
  assert.equal(records.filter((r: { revoked: number | null }) => r.revoked !== null).length, 1)
  assert.equal(records.filter((r: { permission: string }) => r.permission === 'publish').length, 1)
  assert(!/device|expires/.test(JSON.stringify(records)))
  assert.equal(statSync(review).mode & 0o777, 0o600)
  const restored = new DatabaseSync(output, { readOnly: true })
  for (const table of ['record_readers', 'plate_publishers'])
    assert.equal(restored.prepare('SELECT count(*) n FROM ' + table).get()?.n, 0)
  restored.close()
  const second = join(root, 'another.db')
  assert.throws(() => restoreDirectory(directory, second, env.ARCHIVE_KEY, review), /EEXIST/)
  assert(!existsSync(second))
  assert.deepEqual(JSON.parse(readFileSync(review, 'utf8')), records)
})
async function vote(h: H) {
  const a = (await h.send('ballot', 1, {})).json
  assert.equal((await h.send('vote', 1, { kind: 'draw', aid: a.id, idem: randomUUID() })).status, 200)
  await h.settle()
}
function recover(h: H, index: string) {
  const name = index.split('/')[2],
    p = index.slice(0, -12)
  const restored = new DatabaseSync(':memory:')
  try {
    const report = restoreArchive(restored, name, (n) => h.blobs.get(p + n)!, h.env.ARCHIVE_KEY)
    assert.equal(report.stale, 0)
    assert.equal(restored.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok')
    return report.counts.rating_receipts
  } finally {
    restored.close()
  }
}
test('daily and recovery schedules fill three slots then rotate every six hours with verified restores', async (t) => {
  const h = clock()
  t.after(() => h.db.close())
  assert.equal(await h.tick(0), undefined)
  const first = await h.tick(0, '15 3 * * *')
  assert(first)
  assert.equal(await h.tick(0, '15 3 * * *'), undefined)
  await vote(h)
  assert(await h.tick(5))
  assert.equal(await h.tick(5), undefined)
  await vote(h)
  assert(await h.tick(10))
  assert.deepEqual(
    (await h.check()).map((x) => recover(h, x.manifest)),
    [2, 1, 0]
  )
  assert.equal(await h.tick(355), undefined)
  assert.equal(await h.tick(360, '0 2 * * *'), undefined)
  const unrelated = [
    'v1/image.webp',
    'v2/image.webp',
    'site/key',
    'backup/v1/older',
    'backup/v2/manual/manifest.enc',
    first.replace('manifest.enc', 'operator.txt'),
  ]
  for (const name of unrelated) await h.bucket.put(name, new Uint8Array([42]))
  for (let i = 1; i <= 9; i++) {
    await vote(h)
    const now = i * 360
    assert(await h.tick(now, i % 4 === 0 ? '15 3 * * *' : '*/5 * * * *'))
    assert.equal(await h.tick(now + 5), undefined)
    const latest = await h.check()
    assert.equal(latest.length, 3)
    assert.deepEqual(
      latest.map((x) => recover(h, x.manifest)),
      [i + 2, i + 1, i]
    )
    assert.equal(h.blobs.size, latest.reduce((sum, g) => sum + g.keys.length, 0) + unrelated.length)
    for (const key of unrelated) assert.equal(h.blobs.get(key)?.[0], 42)
    assert(!h.blobs.has(first))
  }
})

test('failed writes, corrupt archives, incomplete pages and unrelated files cannot evict the last three good versions', async (t) => {
  const h = clock()
  t.after(() => h.db.close())
  const good: string[] = []
  for (let i = 1; i <= 3; i++) {
    await vote(h)
    good.push((await h.tick(i * 5))!)
  }
  const expectGood = async () => {
    assert.deepEqual(
      (await h.check()).map((x) => x.manifest),
      good.slice().reverse()
    )
    assert.deepEqual(
      good.map((m) => recover(h, m)),
      [1, 2, 3]
    )
  }
  const put = h.bucket.put.bind(h.bucket)
  h.bucket.put = (async (...args: Parameters<typeof put>) => {
    if (args[0].endsWith('/manifest.enc')) throw Error('Interrupted manifest')
    return put(...args)
  }) as typeof put
  await assert.rejects(h.tick(360), /Interrupted/)
  h.bucket.put = put
  await expectGood()
  const broken = await backup(h.env)
  h.blobs.delete(broken.replace('manifest', '0'))
  await expectGood()
  const tampered = await backup(h.env)
  h.blobs.get(tampered.replace('manifest', '0'))![16] ^= 1
  await expectGood()
  const invalid = await backup(h.env)
  h.blobs.get(invalid)![30] ^= 1
  await expectGood()
  const collision = await backup(h.env)
  h.blobs.set(collision, h.blobs.get(good[1])!)
  await expectGood()
  const list = h.env.MEDIA.list.bind(h.env.MEDIA)
  h.env.MEDIA.list = async (options) => {
    if (options?.cursor) throw Error('Listing interrupted')
    return list(options)
  }
  await assert.rejects(h.tick(365), /Listing interrupted/)
  h.env.MEDIA.list = list
  await expectGood()
  await vote(h)
  assert(await h.tick(370))
  assert.deepEqual(
    (await h.check()).map((x) => recover(h, x.manifest)),
    [4, 3, 2]
  )
  for (const key of [invalid, broken, tampered, collision]) assert(h.blobs.has(key))
})

test('retry a failed rotation without creating another backup or pruning a concurrent upload', async (t) => {
  const h = clock()
  t.after(() => h.db.close())
  for (const minutes of [5, 10, 15]) await h.tick(minutes)
  const remove = h.bucket.delete.bind(h.bucket)
  h.bucket.delete = async () => {
    throw Error('Delete unavailable')
  }
  await assert.rejects(h.tick(360), /Delete unavailable/)
  const before = await h.check()
  assert.equal(before.length, 4)
  h.bucket.delete = remove
  assert.equal(await h.tick(365), undefined)
  assert.deepEqual(
    (await h.check()).map((x) => x.manifest),
    before.slice(0, 3).map((x) => x.manifest)
  )
  assert(before[3].keys.every((k) => !h.blobs.has(k)))
})

test('previous v2 manifests have authenticated parts and can safely age out', async (t) => {
  const h = clock()
  t.after(() => h.db.close())
  const index = (await h.tick(5))!,
    id = index.split('/')[2]
  const data = h.blobs.get(index)!
  const key = createHash('sha256').update(h.env.ARCHIVE_KEY).digest()
  const aad = Buffer.from(id + '/manifest.enc')
  const d = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
  d.setAAD(aad)
  d.setAuthTag(data.subarray(-16))
  const old = JSON.parse(gunzipSync(Buffer.concat([d.update(data.subarray(12, -16)), d.final()])).toString())
  delete old.objects
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  c.setAAD(aad)
  h.blobs.set(index, Buffer.concat([iv, c.update(gzipSync(JSON.stringify(old))), c.final(), c.getAuthTag()]))
  assert.equal((await h.check()).length, 1)
  assert.equal(recover(h, index), 0)
  const page = h.blobs.get(index.replace('manifest', '0'))!
  page[30] ^= 1
  assert.equal((await h.check()).length, 0)
  page[30] ^= 1
  await h.tick(10)
  await h.tick(15)
  await h.tick(360)
  assert.equal((await h.check()).length, 3)
  assert(!h.blobs.has(index))
})
