import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, statSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { setup } from './harness.ts'
import { backup } from '../src/backup.ts'
import { restoreArchive } from '../scripts/restore.ts'
import { prepareBatch, preparePhoto, readReview, pair, request } from '../scripts/plates.ts'
import { illustration } from '../demo/catalog.ts'
import deployment from '../infra/deployment.json' with { type: 'json' }

async function suite() {
  const h = setup()
  const dir = mkdtempSync(join(tmpdir(), 'photo-publishing-'))
  const path = join(dir, 'image.jpg')
  await sharp(Buffer.from(illustration(2, true)))
    .resize(800)
    .withExif({ IFD0: { Artist: 'Never include' } })
    .jpeg()
    .toFile(path)
  const input = {
    photo: path,
    box: [0.3, 0.52, 0.36, 0.15],
    label: 'CLOUD 9',
    region: 'BC',
    uploaded: '2026-01-01T00:00:00Z',
    reactions: [{ emoji: '❤️', at: '2026-01-01T00:01:00Z' }],
  }
  const review = await preparePhoto(input)
  h.env.ORIGIN = 'https://' + deployment.domain
  const send: typeof fetch = async (url, init) => h.fetchLocal(new Request(url, init))
  const grant = async (i = 1) => {
    await h.send('me', i)
    h.db.prepare('INSERT OR IGNORE INTO original_members VALUES(2026,?)').run(h.ids[i])
    h.db
      .prepare(
        `INSERT INTO plate_publishers(year,person,account,identity_hash)
    SELECT 2026,c.person,c.sub,i.hash FROM clerk_accounts c JOIN identities i USING(person) WHERE c.person=?`
      )
      .run(h.ids[i])
  }
  const code = pair(dir)
  const connect = async () => {
    const r = await h.send('publisher/connect', 1, { code })
    assert.equal(r.status, 200)
    assert(r.json.expires > Date.now() && r.json.expires <= Date.now() + 86400000)
  }
  const publish = (photo = review) => request('add', photo, dir, send)
  const status = () => request('status', undefined, dir, send)
  return {
    h,
    dir,
    input,
    review,
    code,
    grant,
    connect,
    publish,
    status,
    close: () => {
      h.db.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

test('a clean clone can prepare a batch, strip metadata and pair without printing an upload secret', async (t) => {
  const f = await suite()
  t.after(f.close)
  const { dir, input, code, h } = f
  const tokens = join(dir, '.config', 'compair')
  const file = join(tokens, readdirSync(tokens)[0])
  assert.equal(statSync(file).mode & 0o777, 0o600)
  const key = readFileSync(file, 'utf8')
  assert.match(code, /^PAIR-[0-9a-f]{64}$/)
  assert(!code.includes(key))
  assert.equal(pair(dir), code)
  const batch = await prepareBatch([input, { ...input, box: [80, 210, 290, 110] }], dir, join(dir, 'private'))
  const review = await readReview(join(batch, '001', 'photo.compair'))
  assert(!JSON.stringify(review).includes(dir))
  for (const field of ['scene', 'crop', 'redacted'] as const) {
    const { format, exif, icc, xmp, hasAlpha } = await sharp(Buffer.from(review[field], 'base64')).metadata()
    assert.equal(format, 'webp')
    assert(!exif && !xmp && !icc && !hasAlpha)
  }
  assert.equal(statSync(join(batch, '002', 'photo.compair')).mode & 0o777, 0o600)
  writeFileSync(join(batch, '001', 'crop.webp'), 'changed')
  await assert.rejects(readReview(join(batch, '001', 'photo.compair')), /differ/)
  await assert.rejects(preparePhoto({ ...input, box: [0, 0, 1, 1] }), /tight/)
  await assert.rejects(preparePhoto({ ...input, box: [-2, 0, 400, 300] }), /tight/)
  await assert.rejects(
    preparePhoto({ ...input, contributor: 'Wrong option' } as typeof input),
    /Unknown manifest field/
  )
  assert.equal((await preparePhoto({ ...input, region: 'unknown' })).region, '')
  assert.equal(h.blobs.size, 0)
  assert.equal((await h.send('publisher/connect', 2, { code })).status, 403)
  assert.equal((await h.send('publisher/add', null, review)).status, 401)
  await f.grant()
  assert.equal((await h.send('publisher/connect', 1, { code }, 'https://untrusted.example')).status, 403)
  assert.equal((await h.send('publisher/connect', 1, { code: 'invalid' })).status, 400)
  await assert.rejects(f.status(), /disconnected/)
  await f.connect()
  assert.equal((await f.status()).year, 2026)
  assert.equal((await h.send('publisher/add', 2, review)).status, 403)
  assert.equal((await h.send('admin/settings', 1, {})).status, 403)
  assert.equal((await h.send('records/summary', 1, {})).status, 403)
  for (const route of [
    'me',
    'admin/settings',
    'records/summary',
    'publisher/connect',
    'vote',
    'uploader/delete',
    'uploader/list',
  ]) {
    const r = await h.fetchLocal(
      new Request(h.env.ORIGIN + '/api/' + route + '?year=2026', {
        method: 'POST',
        headers: {
          Origin: h.env.ORIGIN,
          Authorization: 'CompairUpload ' + key,
          'Content-Type': 'application/json',
        },
        body: '{}',
      })
    )
    assert([401, 403, 404].includes(r.status), route + ' ' + r.status)
  }
  assert.equal((await h.send('publisher/disconnect', 1, {})).status, 200)
  await assert.rejects(f.publish(), /disconnected/)
  assert.equal(h.blobs.size, 0)
})

test('a publication is additive, verified, properly credited, idempotent and immediately playable', async (t) => {
  const f = await suite()
  t.after(f.close)
  const { h, review } = f,
    { db, ids } = h
  await f.grant()
  await f.connect()
  db.prepare('INSERT INTO original_members VALUES(2026,?)').run(ids[2])
  const before = await h.send('ballot', 2, {})
  const win = await h.send('vote', 2, {
    kind: 'choice',
    aid: before.json.id,
    idem: randomUUID(),
    winner: before.json.entries[0].id,
  })
  assert.equal(win.status, 200)
  await h.settle()
  const prior = () =>
    JSON.stringify(
      [
        'events',
        'rating_receipts',
        'snapshots',
        'people',
        'memberships',
        'original_members',
        'identities',
      ].map((s) => db.prepare('SELECT * FROM ' + s + ' ORDER BY rowid').all())
    )
  const saved = prior()
  const credited = { ...review, credit: 'Canyon' }
  const results = await Promise.all([f.publish(credited), f.publish(credited)])
  assert.deepEqual(results.map((r) => r.added).sort(), [false, true])
  const { entry, shot } = results[0]
  assert(entry && shot)
  assert.equal((await f.publish(credited)).added, false)
  assert.equal(h.blobs.size, 4)
  assert.equal(prior(), saved)
  assert.equal(db.prepare("SELECT count(*) n FROM audit WHERE action='add plate'").get()?.n, 1)
  assert.equal(db.prepare("SELECT actor FROM audit WHERE action='add plate'").get()?.actor, ids[1])
  const upload = db.prepare('SELECT u.* FROM uploads u JOIN shots s ON s.upload=u.id WHERE s.id=?').get(shot)!
  assert.equal(upload.owner, ids[2])
  assert.equal(upload.reactions, '❤️')
  assert.equal(upload.uploaded, '2026-01-01T00:00:00.000Z')
  assert.equal(db.prepare('SELECT count(*) n FROM reaction_events WHERE upload=?').get(upload.id)?.n, 1)
  assert.equal(db.prepare('SELECT count(*) n FROM entries WHERE live=1').get()?.n, 25)
  assert.equal(db.prepare('SELECT count(*) n FROM live_votes').get()?.n, 1)
  for (const [key, value] of [
    ['v1/' + shot, review.crop],
    ['v2/' + shot, review.crop],
    ['v1/' + shot + '-context', review.redacted],
    ['v2/' + shot + '-context', review.scene],
  ]) {
    assert(Buffer.from(h.blobs.get(key + '.webp')!).equals(Buffer.from(value, 'base64')))
  }
  await assert.rejects(f.publish({ ...review, label: 'CLOUD9' }), /already/)
  await assert.rejects(f.publish({ ...review, label: 'OTHER' }), /already/)
  assert.equal((await h.send('publisher/add', 1, credited)).json.added, false)
  assert.equal(h.blobs.size, 4)
  const dir = (await backup(h.env)).replace('manifest.enc', '')
  const fresh = new DatabaseSync(':memory:')
  let accessCount = 0
  restoreArchive(
    fresh,
    dir.split('/')[2],
    (name) => h.blobs.get(dir + name)!,
    h.env.ARCHIVE_KEY,
    (grants) => {
      accessCount = grants.length
      assert.equal(grants[0].permission, 'publish')
      assert.equal(grants[0].person, ids[1])
      assert(!('device' in grants[0]) && !('expires' in grants[0]))
    }
  )
  assert.equal(accessCount, 1)
  assert.equal(fresh.prepare('SELECT count(*) n FROM plate_publishers').get()?.n, 0)
  assert.equal(fresh.prepare('SELECT count(*) n FROM entries WHERE live=1').get()?.n, 25)
  fresh.close()
  for (let i = 0; i < 10; i++) {
    const b = (await h.send('ballot', 1, {})).json
    assert.equal((await h.send('vote', 1, { kind: 'draw', aid: b.id, idem: randomUUID() })).status, 200)
    await h.settle()
  }
  const board = (await h.send('board', 1)).json
  assert.deepEqual(board.cards[entry].shots, [shot])
  assert.equal(board.total, 11)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('bad metadata, private file paths, large or unsupported images and forged attribution fail closed', async (t) => {
  const f = await suite()
  t.after(f.close)
  await f.grant()
  const { h, review } = f
  for (const patch of [
    { key: 'backup/v2/any' },
    { id: randomUUID() },
    { owner: h.ids[2] },
    { year: 2027 },
    { label: '<tag>' },
    { credit: 'unknown' },
    { uploaded: '2026-02-30T12:00:00Z' },
    { reactions: [{ emoji: '❤️', at: '2026-01-01T00:01:00Z', name: 'unneeded' }] },
    { reactions: [{ emoji: 'words', at: '2026-01-01T00:00:00Z' }] },
    { box: [0, 0, 1, 1] },
    { scene: review.redacted },
    { crop: 'not an image' },
    { crop: 'X'.repeat(650000) },
    { crop: Buffer.concat([Buffer.from(review.crop, 'base64'), Buffer.from('EXIF')]).toString('base64') },
    { scene: readFileSync(f.input.photo).toString('base64') },
  ])
    assert.equal(
      (await h.send('publisher/add', 1, { ...review, ...patch })).status,
      400,
      Object.keys(patch)[0]
    )
  assert.equal((await h.send('publisher/add', 1, { ...review, crop: 'x'.repeat(1600000) })).status, 413)
  assert.equal(h.blobs.size, 0)
  assert.equal((await h.send('publisher/add', 1, review)).json.added, true)
  assert.equal((await h.send('publisher/add', 1, review)).json.added, false)
  assert.equal(h.blobs.size, 4)
})

test('concurrent submissions for a plate with and without a known region cannot both activate', async (t) => {
  const f = await suite()
  t.after(f.close)
  await f.grant()
  await f.connect()
  const other = join(f.dir, 'second.jpg')
  await sharp(Buffer.from(illustration(3, true)))
    .resize(700)
    .jpeg()
    .toFile(other)
  const unknown = await preparePhoto({ ...f.input, photo: other, label: 'CLOUD-9', region: 'UNKNOWN' })
  const results = await Promise.allSettled([f.publish(), f.publish(unknown)])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  const failure = results.find((r) => r.status === 'rejected')
  assert.match(String(failure?.reason), /already|changed/)
  assert.equal(f.h.db.prepare('SELECT count(*) n FROM entries WHERE live=1').get()?.n, 25)
  assert.equal(f.h.db.prepare("SELECT count(*) n FROM audit WHERE action='add plate'").get()?.n, 1)
})

test('a partial upload, a changed grant or an expired device cannot activate photos', async (t) => {
  const f = await suite()
  t.after(f.close)
  await f.grant()
  await f.connect()
  const { h } = f,
    db = h.db
  const unchanged = () => {
    assert.equal(db.prepare('SELECT count(*) n FROM entries').get()?.n, 24)
    assert.equal(db.prepare('SELECT count(*) n FROM uploads').get()?.n, 24)
    assert.equal(db.prepare('SELECT count(*) n FROM shots').get()?.n, 24)
    assert.equal(db.prepare("SELECT count(*) n FROM audit WHERE action='add plate'").get()?.n, 0)
  }
  assert.equal((await h.send('me', h.numbers[1] + ':user_other')).json.publisher, undefined)
  db.exec('UPDATE plate_publishers SET expires=0')
  await assert.rejects(f.publish(), /expired/)
  await f.connect()
  db.prepare('UPDATE people SET alias=? WHERE id=?').run('Renamed', h.ids[1])
  assert((await f.status()).expires)
  const put = h.env.MEDIA.put.bind(h.env.MEDIA)
  let writes = 0
  h.env.MEDIA.put = (async (...args: Parameters<typeof put>) => {
    if (++writes === 3) throw Error('Storage offline')
    return put(...args)
  }) as typeof put
  await assert.rejects(f.publish())
  unchanged()
  assert.equal(h.blobs.size, 3)
  const key = h.blobs.keys().next().value!
  const original = h.blobs.get(key)!
  h.blobs.set(key, new Uint8Array([2, 3, 4]))
  await assert.rejects(f.publish(), /media check/)
  assert.equal(h.blobs.get(key)?.length, 3)
  h.blobs.set(key, original)
  unchanged()
  h.env.MEDIA.put = (async (...args: Parameters<typeof put>) => {
    db.exec('UPDATE plate_publishers SET revoked=granted')
    return put(...args)
  }) as typeof put
  await assert.rejects(f.publish(), /access required/)
  unchanged()
  assert.equal((await h.send('me', 1)).json.publisher, undefined)
  assert.equal((await h.send('publisher/connect', 1, { code: f.code })).status, 403)
  db.exec('UPDATE plate_publishers SET revoked=NULL')
  db.prepare('DELETE FROM original_members WHERE person=?').run(h.ids[1])
  await assert.rejects(f.status(), /disconnected/)
  db.prepare('INSERT INTO original_members VALUES(2026,?)').run(h.ids[1])
  db.prepare('UPDATE identities SET disabled=1 WHERE person=?').run(h.ids[1])
  await assert.rejects(f.status(), /disconnected/)
  db.prepare('UPDATE identities SET disabled=0 WHERE person=?').run(h.ids[1])
  db.exec('UPDATE seasons SET closes=(unixepoch()-10)*1000')
  await assert.rejects(f.publish(), /disconnected/)
  unchanged()
})
