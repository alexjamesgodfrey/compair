import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { setup } from './harness.ts'
import { backup } from '../src/backup.ts'
import { restoreArchive } from '../scripts/restore.ts'
import config from '../config/competition.ts'

type H = ReturnType<typeof setup>
async function read(
  h: H,
  action: string,
  body: unknown = {},
  expected = 200,
  who: number | string | null = 1
) {
  const r = await h.send('records/' + action, who, body)
  assert.equal(r.status, expected, action + ' ' + (r.json?.error || r.status))
  assert.equal(r.headers.get('cache-control'), 'private, no-store')
  return r.json
}
async function grant(h: H) {
  const { db, ids } = h
  await h.send('me', 1)
  db.prepare('INSERT INTO original_members VALUES(2026,?)').run(ids[1])
  const change = db
    .prepare(
      `INSERT INTO record_readers(year,person,account,identity_hash)
   SELECT 2026,c.person,c.sub,i.hash FROM clerk_accounts c JOIN identities i USING(person) WHERE c.person=?`
    )
    .run(ids[1])
  assert.equal(change.changes, 1)
}
async function round(h: H, who = 1) {
  for (let i = 0; i < config.unlock; i++) {
    const a = (await h.send('ballot', who, {})).json
    const r = await h.send('vote', who, {
      kind: i ? 'choice' : 'draw',
      winner: i ? a.entries[0].id : null,
      aid: a.id,
      idem: randomUUID(),
    })
    assert.equal(r.status, 200)
    await h.settle()
  }
}
const state = (db: DatabaseSync) =>
  db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT IN ('limits','sqlite_sequence') ORDER BY name"
    )
    .all()
    .map(({ name }) => [name, db.prepare('SELECT * FROM ' + name + ' ORDER BY rowid').all()])

test('private reports match the actual season without exposing authentication data or granting admin', async () => {
  const h = setup()
  const { db, ids, send, numbers } = h
  await grant(h)
  const locked = await send('me', 1)
  assert.equal(locked.json.reader, true)
  assert.equal(locked.json.admin, false)
  for (const p of ['summary', 'history', 'revisions', 'revision', 'export', 'signals'])
    await read(h, p, {}, 403)
  await round(h)
  await round(h, 2)
  const hint = { scope: ids[1], year: 2026, page: 'Records' }
  const resumed = (await send('resume', 1, hint)).json
  assert.equal(resumed.page, 'Records')
  assert.equal(resumed.me.admin, false)
  assert.equal(resumed.me.reader, true)
  assert.equal(resumed.board.total, config.unlock * 2)
  const before = state(db)
  const out = await read(h, 'summary')
  assert.equal(out.members.length, ids.length)
  assert.equal(out.members.find((v: any) => v.id === ids[1]).votes, config.unlock)
  assert(out.avatars.Cobalt.seed)
  const events = await read(h, 'history', { id: ids[2] })
  assert.equal(events.length, config.unlock * 2)
  assert(events.some((e: any) => e.kind === 'draw'))
  const revisions = await read(h, 'revisions')
  const version = await read(h, 'revision', { id: resumed.board.snapshot })
  assert.equal(JSON.parse(version.active_ids).length, config.unlock * 2)
  const archive = await read(h, 'export', { format: 'json' })
  assert.equal(archive.receipts.length, config.unlock * 2)
  assert.equal(archive.sequence.length, h.entries.length)
  assert.equal(archive.events.length, config.unlock * 4)
  const csv = await read(h, 'export', { format: 'csv' })
  assert.equal(csv.split('\r\n').length, h.entries.length + 1)
  const flags = await read(h, 'signals')
  assert.equal(flags.length, 2)
  const serialized = JSON.stringify([out, events, revisions, version, archive, csv, flags])
  for (const { secret } of db
    .prepare(
      'SELECT hash AS secret FROM identities UNION SELECT sub FROM clerk_accounts UNION SELECT net FROM signals'
    )
    .all())
    assert(!serialized.includes(String(secret)))
  for (const phone of numbers) assert(!serialized.includes(phone))
  for (const name of ['identity_hash', 'account', 'clerk_accounts', 'PHONE_KEY', 'ARCHIVE_KEY', 'pixels":"'])
    assert(!serialized.includes(name))
  assert.deepEqual(state(db), before)
  assert.equal((await send('resume', 1, { ...hint, page: 'Admin' })).json.page, 'Vote')
  assert.equal(
    (await send('resume', 2, { ...hint, scope: ids[2], reader: true, admin: true })).json.page,
    'Vote'
  )
  await read(h, 'summary', {}, 403, 2)
  await read(h, 'summary', {}, 401, null)
  assert.equal((await send('records/summary', 1)).status, 405)
  assert.equal((await send('records/summary', 1, {}, 'https://outside.test')).status, 403)
  await read(h, 'export', { format: 'sql' }, 400)
  db.close()
})

test('a reader cannot use or tunnel organizer writes, phone lookup, recovery, grants or moderation', async () => {
  const h = setup()
  await grant(h)
  await round(h)
  const { db, send, ids, numbers } = h
  const before = state(db)
  const forged = {
    role: 'admin',
    admin: true,
    reader: true,
    open: true,
    phone: numbers[2],
    newPhone: '+12025550198',
    reason: 'Untrusted request',
    source: ids[3],
    people: [ids[2]],
    restore: false,
    id: ids[2],
    actor: ids[0],
    format: 'json',
  }
  for (const action of [
    'settings',
    'lookup',
    'enrollment',
    'invite',
    'link',
    'recover',
    'apply',
    'preview',
    'delete',
    'grant',
    'revoke',
    'revisions',
    'revision',
    'export',
    'signals',
  ]) {
    assert.equal((await send('admin/' + action, 1, forged)).status, 403, action)
  }
  for (const action of [
    'lookup',
    'enrollment',
    'invite',
    'link',
    'recover',
    'apply',
    'preview',
    'delete',
    'grant',
    'revoke',
    '__proto__',
    'constructor',
    'admin/apply',
    'summary/extra',
    'export/sql',
  ])
    await read(h, action, forged, 404)
  await read(h, 'history', { id: "' OR 1=1 --" }).then((rows) => assert.deepEqual(rows, []))
  await read(h, 'revision', { id: "' OR 1=1 --" }, 404)
  assert.deepEqual(state(db), before)
  assert.equal((await send('admin/settings', 0, {})).status, 200)
  assert.equal((await send('admin/enrollment', 0, { open: true })).status, 200)
  assert.equal((await read(h, 'summary')).open, true)
  db.close()
})

test('access follows only the granted year, verified login and phone and stops immediately on revocation', async () => {
  const h = setup()
  await grant(h)
  await round(h)
  const { db, ids, numbers, send } = h
  const me = (await send('me', 1)).json
  assert.equal(me.reader, true)
  db.exec('INSERT INTO seasons(year,opens,closes) SELECT 2027,opens,closes FROM seasons WHERE year=2026')
  assert.equal((await send('me?year=2027', 1)).json.reader, false)
  await read(h, 'summary?year=2027', {}, 403)
  await read(h, 'summary', {}, 403, numbers[1] + ':user_replacement')
  assert.equal((await send('me', numbers[1] + ':user_replacement')).json.reader, false)
  db.prepare('UPDATE people SET alias=? WHERE id=?').run('Changed name', ids[1])
  assert.equal((await send('me', 1)).json.reader, true)
  db.prepare('UPDATE people SET alias=? WHERE id=?').run(me.alias, ids[2])
  assert.equal((await send('me', 2)).json.reader, false)
  db.prepare('DELETE FROM original_members WHERE person=?').run(ids[1])
  await read(h, 'export', { format: 'json' }, 403)
  db.prepare('INSERT INTO original_members VALUES(2026,?)').run(ids[1])
  const original = db.prepare('SELECT * FROM record_readers').get()!
  db.prepare('UPDATE record_readers SET identity_hash=(SELECT hash FROM identities WHERE person=?)').run(
    ids[2]
  )
  await read(h, 'summary', {}, 403)
  db.prepare('UPDATE record_readers SET identity_hash=?').run(original.identity_hash)
  await read(h, 'summary')
  const prefix = (await backup(h.env)).replace('manifest.enc', '')
  const restored = new DatabaseSync(':memory:')
  restoreArchive(restored, prefix.split('/')[2], (file) => h.blobs.get(prefix + file)!, h.env.ARCHIVE_KEY)
  assert.equal(restored.prepare('SELECT count(*) n FROM record_readers').get()?.n, 0)
  restored.close()
  db.exec('UPDATE record_readers SET revoked=granted')
  await read(h, 'summary', {}, 403)
  assert.equal((await send('resume', 1, { page: 'Records', scope: me.id, year: 2026 })).json.page, 'Vote')
  db.close()
})

test('upgrading leaves all existing rows intact and grants no reports by default', async () => {
  const h = setup(undefined, 24, '0007.sql')
  await round(h)
  const before = state(h.db)
  h.db.exec(readFileSync('migrations/0008.sql', 'utf8'))
  assert.deepEqual(
    state(h.db).filter(([name]) => name !== 'record_readers'),
    before
  )
  assert.deepEqual(h.db.prepare('PRAGMA foreign_key_check').all(), [])
  assert.equal(h.db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok')
  await read(h, 'summary', {}, 403)
  h.db.close()
})
