import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { restoreArchive, restoreDirectory } from '../scripts/restore.ts'
import { join } from 'node:path'
import { mkdtempSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { setup } from './harness.ts'
import { fit, sigmoid, factor, pick, softplus, flags } from '../src/model.ts'
import type { Vote } from '../src/model.ts'
import { rebuild, state, snapshotInsert } from '../src/ledger.ts'
import { backup } from '../src/backup.ts'
import { canonical } from '../src/core.ts'
type H = ReturnType<typeof setup>
function get(h: H, q: string, ...args: any[]) {
  return h.db.prepare(q).get(...args)!
}
const vote = (a: string, b: string, i: number): Vote => ({
  id: i,
  voter: 'voter' + i,
  a,
  b,
  winner: a,
  at: 10,
  duration: 3000,
  aid: 'a' + i,
  probability: 0.5,
})
async function deal(h: H, i = 0) {
  const r = await h.send('ballot', i, {})
  assert.equal(r.status, 200, JSON.stringify(r.json))
  return r.json
}
async function cast(h: H, i = 0, side = 0) {
  const b = await deal(h, i)
  const data = { kind: 'choice', idem: randomUUID(), aid: b.id, winner: b.entries[side].id }
  const r = await h.send('vote', i, data)
  assert.equal(r.status, 200, JSON.stringify(r.json))
  await h.settle()
  return { b, data, response: r.json }
}
async function round(h: H, i = 0) {
  for (let j = 0; j < 10; j++) await cast(h, i, j % 2)
}
test('deterministic regularized fit, exact two-node inverse, finite perfect record, disconnected prior', () => {
  const ids = ['a', 'b', 'c'],
    v = [vote('b', 'a', 1), vote('a', 'b', 2)]
  const t = fit(ids, v)
  assert.equal(t.scores[0].score, 1500)
  assert.equal(t.scores[1].rank, 1)
  assert.equal(t.scores[2].rank, 0)
  assert.ok(Math.abs(t.variance('a', 'b') - 1) < 1e-10)
  assert.equal(t.scores[2].sd, factor)
  assert.ok(Math.abs(sigmoid(400 / factor) - 10 / 11) < 1e-10)
  assert.equal(softplus(1200), 1200)
  for (let i = 0; i < 500; i++) v.push(vote('a', 'b', i + 3))
  const a = fit(ids, v),
    b = fit(ids.reverse(), v.reverse())
  assert.deepEqual(a.scores, b.scores)
  assert.ok(a.meta.residual < 1e-8)
  assert.ok(a.scores[0].score < 3000)
})
test('scheduler covers all plates, blocks reservations and prior pairs and handles exhaustion', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'],
    votes: Vote[] = [],
    seen = new Set<string>()
  for (let i = 0; i < 3; i++) {
    const p = pick(ids, votes, [], [], new Map(), false, () => 0.1)!
    votes.push(vote(p.a, p.b, i))
    seen.add(p.a)
    seen.add(p.b)
  }
  assert.equal(seen.size, 6)
  assert.equal(pick(ids.slice(0, 2), [], [], [{ a: 'b', b: 'a' }], new Map(), true), null)
  assert.equal(pick(ids.slice(0, 2), [], [{ lo: 'a', hi: 'b', voter: '1' }], [], new Map(), true), null)
  assert(
    pick(
      ids.slice(0, 2),
      [],
      [],
      [],
      new Map([
        ['a', 'me'],
        ['b', 'me'],
      ]),
      true
    )
  )
})
test('matchups rotate contributors when the least-seen entries all belong to one person', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
  const uploaders = new Map(ids.map((id, i) => [id, i < 4 ? 'prolific' : id]))
  const votes = [vote('e', 'f', 1), vote('g', 'h', 2)]
  const model = fit(ids, votes)
  const pickNext = (history: { a: string; b: string }[]) =>
    pick(ids, votes, [], history, uploaders, false, () => 0.25, model)!
  const fresh = pickNext([])
  assert.notEqual(uploaders.get(fresh.a), uploaders.get(fresh.b))
  assert([fresh.a, fresh.b].some((id) => uploaders.get(id) === 'prolific'))
  const afterTwo = pickNext([
    { a: 'a', b: 'e' },
    { a: 'f', b: 'b' },
  ])
  assert([afterTwo.a, afterTwo.b].every((id) => uploaders.get(id) !== 'prolific'))
  // The scheduler may only choose a repeated contributor if needed. It must
  // never relax a prior-pair or reservation constraint.
  const tiny = ['a', 'b', 'e']
  const seen = [{ a: 'e', b: 'a' }]
  const held = [{ lo: 'b', hi: 'e', voter: 'elsewhere' }]
  const remaining = pick(tiny, [], held, seen, uploaders, false, () => 0.25)!
  assert.deepEqual([remaining.a, remaining.b].sort(), ['a', 'b'])
  assert.equal(pick(tiny, [], held, [...seen, { a: 'a', b: 'b' }], uploaders, false), null)
})
test('a rolling round rotates contributors in proportion to entries and gives recently shown plates a break', () => {
  const ids = Array.from({ length: 30 }, (_, i) => String(i).padStart(2, '0'))
  const authors = new Map(ids.map((id, i) => [id, i < 3 ? 'frequent' : id]))
  const previous = [
    { a: '01', b: '03' },
    { a: '02', b: '04' },
  ]
  const rest = Array.from({ length: 9 }, (_, i) => ({ a: ids[5 + i * 2], b: ids[6 + i * 2] }))
  const select = (history: { a: string; b: string }[]) => {
    const p = pick(ids, [], [], history, authors, false, () => 0)!
    return [p.a, p.b]
  }
  // Three out of thirty entries get two slots in twenty. The third
  // equally fresh photo waits until one appearance leaves the window.
  assert(!select([...previous, ...rest.slice(0, 7)]).includes('00'))
  assert(select([...previous, ...rest]).includes('00'))
  const small = ids.slice(0, 6)
  const p = pick(
    small,
    [],
    [],
    [
      { a: '00', b: '03' },
      { a: '04', b: '05' },
    ],
    new Map(),
    false,
    () => 0
  )!
  assert.deepEqual([p.a, p.b].sort(), ['01', '02'])
})
test('private access, profile, server-side image authorization, origin, role and result gates', async () => {
  const h = setup()
  assert.equal((await h.send('me', null)).status, 401)
  assert.equal((await h.send('me', '+12025550199')).status, 403)
  assert.equal((await h.send('phone', null, { phone: '+12025550199' })).status, 403)
  assert.equal(
    (await h.send('profile', 0, { alias: '+12025550100', consent: true, credits: true })).status,
    400
  )
  assert.equal((await h.send('ballot', 0, {}, 'https://other.example')).status, 403)
  for (const q of ['board', 'activity', 'detail', 'version']) assert.equal((await h.send(q)).status, 403)
  for (const q of ['export', 'signals', 'revisions', 'preview'])
    assert.equal((await h.send('admin/' + q, 0, {})).status, 403)
  assert.equal((await h.send('admin/settings', 1, {})).status, 403)
  const b = await deal(h)
  assert.ok(!JSON.stringify(b).match(/owner|alias|score|reactor|sender|incoming|phone|timestamp|uploaded/))
  assert.deepEqual(
    b.entries.map((e: any) => e.reactions),
    [[], []]
  )
  for (const e of b.entries) {
    for (const kind of ['crop', 'context']) {
      const path = 'photo/' + e.shots[0] + '/' + kind
      const allowed = await h.send(path)
      assert.equal(allowed.status, 200)
      assert.equal(allowed.headers.get('cache-control'), 'private, no-store')
      assert.equal((await h.send(path, 1)).status, 404)
    }
  }
  const other = h.entries.find((x) => !b.entries.some((y: any) => y.id === x))
  assert.equal((await h.send('photo/' + other + '/crop')).status, 404)
  assert.equal(
    (await h.send('vote', 0, { kind: 'choice', aid: b.id, winner: other, idem: randomUUID() })).status,
    400
  )
  assert.equal((await h.send('vote', 1, { kind: 'skip', aid: b.id, idem: randomUUID() })).status, 403)
})
test('duplicate taps, simultaneous ballots, conflicts, expiry and undo compensation', async () => {
  const h = setup()
  const [a, b, c] = await Promise.all([deal(h, 0), deal(h, 0), deal(h, 1)])
  assert.deepEqual(a, b)
  assert.notDeepEqual(a.entries.map((r: any) => r.id).sort(), c.entries.map((r: any) => r.id).sort())
  const data = { kind: 'choice', aid: a.id, winner: a.entries[0].id, idem: randomUUID() }
  const [x, y, other] = await Promise.all([
    h.send('vote', 0, data),
    h.send('vote', 0, data),
    h.send('vote', 1, { kind: 'choice', aid: c.id, winner: c.entries[1].id, idem: randomUUID() }),
  ])
  assert.equal(x.json.id, y.json.id)
  assert.equal(other.status, 200)
  assert.equal(get(h, 'SELECT count(*) n FROM live_votes').n, 2)
  assert.equal((await h.send('vote', 0, { ...data, winner: a.entries[1].id })).status, 409)
  assert.equal((await h.send('vote', 0, { ...data, idem: randomUUID() })).status, 409)
  const undo = { aid: a.id, kind: 'undo', idem: randomUUID() }
  assert.equal((await h.send('vote', 0, undo)).json.count, 0)
  assert.equal((await h.send('vote', 0, undo)).json.count, 0)
  assert.equal(get(h, "SELECT count(*) n FROM events WHERE kind='choice'").n, 2)
  assert.throws(() => h.db.exec('DELETE FROM events'), /immutable/)
  assert.throws(() => h.db.exec("UPDATE events SET voter='x'"), /immutable/)
  const next = await deal(h)
  assert.deepEqual(next.entries, a.entries)
  h.db.exec('UPDATE holds SET expires=0; UPDATE replay_holds SET expires=0')
  assert.equal((await h.send('vote', 0, { kind: 'skip', aid: next.id, idem: randomUUID() })).status, 409)
  const again = await deal(h)
  assert.notEqual(next.id, again.id)
  assert.equal((await h.send('vote', 0, { kind: 'skip', aid: again.id, idem: randomUUID() })).json.count, 0)
  await h.settle()
})
test('ten decisions unlock a clean board, detail and activity, then undo relocks all', async () => {
  const h = setup()
  await round(h)
  const board = await h.send('board')
  assert.equal(board.status, 200)
  assert.equal(board.json.total, 10)
  assert.ok(!JSON.stringify(board.json).includes(h.numbers[0]))
  const id = board.json.scores[0].id
  assert.equal((await h.send('detail?id=' + id)).json.history.length, 10)
  assert.equal((await h.send('activity')).json.events.length, 10)
  assert.equal((await h.send('admin/export', 0, { format: 'csv' })).status, 200)
  assert.equal((await h.send('admin/export', 0, { format: 'json' })).json.sequence.length, 24)
  const a = await h.send('me')
  await h.send('vote', 0, { kind: 'undo', aid: a.json.last, idem: randomUUID() })
  await h.settle()
  for (const q of ['board', 'detail?id=' + id, 'activity']) assert.equal((await h.send(q)).status, 403)
})
test('private switch, canonical number, fresh Clerk identity, audited invite and number recovery', async () => {
  const h = setup(),
    temp = '+12025550199',
    next = '+12025550198'
  assert.equal(canonical('(202) 555-0100'), h.numbers[0])
  assert.equal((await h.send('admin/enrollment', 0, { open: true })).status, 200)
  let a = await h.send('me', temp)
  assert.equal(a.status, 200)
  assert.equal(a.json.consent, false)
  assert.equal((await h.send('ballot', temp, {})).status, 403)
  assert.equal((await h.send('profile', temp, { consent: true, credits: false })).status, 200)
  await h.send('admin/enrollment', 0, { open: false })
  assert.equal((await h.send('me', temp + ':recreated')).json.id, a.json.id)
  assert.equal((await h.send('me', next)).status, 403)
  await h.send('admin/recover', 0, { phone: temp, newPhone: next, reason: 'Identity verified in person' })
  assert.equal((await h.send('me', temp)).status, 403)
  assert.equal((await h.send('me', next)).json.id, a.json.id)
  assert.equal(get(h, 'SELECT count(*) n FROM audit').n, 3)
})
test('exclusions rebuild the actual ledger, stale and unreasoned previews fail, restore matches original', async () => {
  const h = setup()
  await round(h)
  await cast(h, 1)
  await cast(h, 2)
  await cast(h, 1)
  const action = async (name: string, args: object) => h.send('admin/' + name, 0, args)
  const group = { people: [h.ids[1], h.ids[2]], restore: false }
  const stale = await action('preview', group)
  assert.equal(stale.json.after.total, 10)
  await cast(h, 0)
  const why = 'Verified duplicate identity'
  assert.equal((await action('apply', { ...group, expected: stale.json.expected, reason: why })).status, 409)
  const fresh = await action('preview', group),
    expected = fresh.json.expected
  assert.equal((await action('apply', { ...group, expected, reason: '' })).status, 400)
  assert.equal((await action('apply', { ...group, people: [h.ids[1]], expected, reason: why })).status, 409)
  assert.equal((await action('apply', { ...group, expected: fresh.json.before, reason: why })).status, 409)
  const prior = await state(h.env.DB, 2026)
  const result = await action('apply', { ...group, expected, reason: why })
  assert.equal(result.status, 200, JSON.stringify(result.json))
  const clean = fit(
    h.entries,
    prior.votes.filter((v) => v.voter === h.ids[0])
  ).scores
  const after = await state(h.env.DB, 2026)
  assert.deepEqual(
    JSON.parse(after.prior!.scores).map((r: any) => r.score),
    clean.map((r) => r.score)
  )
  assert.equal(after.votes.length, 11)
  assert.equal((await h.send('ballot', 1, {})).status, 403)
  const back = await action('preview', { ...group, restore: true })
  assert.equal(
    (
      await action('apply', {
        ...group,
        restore: true,
        expected: back.json.expected,
        reason: 'Reviewed and accepted',
      })
    ).status,
    200
  )
  const restored = await state(h.env.DB, 2026)
  assert.deepEqual(prior.votes, restored.votes)
  assert.deepEqual(
    JSON.parse(prior.prior!.scores).map((r: any) => r.score),
    JSON.parse(restored.prior!.scores).map((r: any) => r.score)
  )
  assert.equal(get(h, "SELECT count(*) n FROM events WHERE kind IN('exclude','restore')").n, 4)
})
test('cutoff rejects issued choices, skips and undo, snapshots refuse late writes and freeze once', async () => {
  const h = setup()
  const earlier = await cast(h)
  const stale = await state(h.env.DB, 2026)
  await cast(h, 1)
  await assert.rejects(snapshotInsert(h.env.DB, 2026, stale, randomUUID()).run(), /stale/)
  const b = await deal(h)
  h.db.exec('UPDATE seasons SET closes=unixepoch()*1000-1')
  for (const k of ['choice', 'skip', 'undo'])
    assert.equal(
      (
        await h.send('vote', 0, {
          kind: k,
          aid: k === 'undo' ? earlier.b.id : b.id,
          idem: randomUUID(),
          winner: k === 'choice' ? b.entries[0].id : null,
        })
      ).status,
      409
    )
  assert.equal((await h.send('ballot', 0, {})).status, 409)
  const first = await rebuild(h.env.DB, 2026)
  assert.equal(first.final, 1)
  assert.equal((await rebuild(h.env.DB, 2026)).id, first.id)
})
test('anti-abuse signals do not remove outcomes, SMS rate limiting and duplicate requests', async () => {
  const h = setup(),
    v = Array.from({ length: 12 }, (_, i) => ({
      ...vote('w', 'other' + i, i),
      at: 100 * i,
      duration: 120,
      voter: 'm',
    }))
  assert.equal(flags(v, 'm').length, 3)
  for (let i = 0; i < 4; i++) assert.equal((await h.send('phone', null, { phone: h.numbers[4] })).status, 200)
  assert.equal((await h.send('phone', null, { phone: h.numbers[4] })).status, 429)
})
test('authenticated paged archive restores with its original triggers, receipts and history', async () => {
  const h = setup()
  await round(h)
  await round(h, 1)
  await round(h, 2)
  await deal(h, 3)
  h.db.prepare("INSERT INTO reaction_events VALUES(?,0,?,'add','👍')").run(h.entries[0], Date.now())
  const index = await backup(h.env),
    id = index.split('/')[2],
    temp = mkdtempSync(join(tmpdir(), 'compair-'))
  const dir = join(temp, id),
    output = join(temp, 'restored.db'),
    read = (name: string) => h.blobs.get('backup/v2/' + id + '/' + name)!
  assert(h.blobs.size >= 7)
  const blank = new DatabaseSync(':memory:')
  assert.throws(() => restoreArchive(blank, id, read, 'wrong key'))
  assert.throws(() =>
    restoreArchive(blank, id, (file) => (file === '0.enc' ? read('1.enc') : read(file)), h.env.ARCHIVE_KEY)
  )
  assert.throws(() =>
    restoreArchive(
      blank,
      id,
      (file) => (file === '2.enc' ? read(file).subarray(1) : read(file)),
      h.env.ARCHIVE_KEY
    )
  )
  assert.equal(blank.prepare('SELECT count(*) n FROM sqlite_master').get()?.n, 0)
  blank.close()
  try {
    const { mkdirSync } = await import('node:fs')
    mkdirSync(dir)
    for (const [name, data] of h.blobs) {
      assert(!Buffer.from(data).includes(h.numbers[0]))
      writeFileSync(join(dir, name.split('/').at(-1)!), data)
    }
    assert.throws(() => restoreDirectory(dir, output, 'wrong'), /authenticate|bad decrypt/i)
    assert(!existsSync(output))
    const result = restoreDirectory(dir, output, h.env.ARCHIVE_KEY)
    assert.equal(result.checked, 1)
    assert.equal(result.stale, 0)
    assert.equal(result.counts.rating_receipts, 30)
    assert.equal(result.counts.reaction_events, 1)
    assert.equal(statSync(output).mode & 0o777, 0o600)
    assert.throws(() => restoreDirectory(dir, output, h.env.ARCHIVE_KEY), /EEXIST/)
    const db = new DatabaseSync(output)
    for (const table of [
      'snapshots',
      'events',
      'holds',
      'audit',
      'rating_history',
      'rating_receipts',
      'reaction_events',
    ]) {
      assert.deepEqual(
        db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all(),
        h.db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()
      )
    }
    assert.equal(db.prepare('SELECT count(*) n FROM signals').get()?.n, 0)
    assert.throws(() => db.exec('DELETE FROM events'), /immutable/)
    assert.throws(() => db.exec('UPDATE snapshots SET cutoff=0'), /immutable/)
    db.close()
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})
test('choice receipts use the exact ledger at each event even across late recovery, undo and moderation', async () => {
  const h = setup()
  await round(h)
  await cast(h, 1)
  const a = await deal(h, 1),
    b = await deal(h, 2)
  const respond = (i: number, x: any) =>
    h.send('vote', i, { kind: 'choice', aid: x.id, winner: x.entries[0].id, idem: randomUUID() })
  const outcomes = await Promise.all([respond(1, a), respond(2, b)])
  await h.settle()
  const eventRows = h.db
    .prepare("SELECT * FROM events WHERE kind='choice' ORDER BY id")
    .all() as unknown as Vote[]
  for (const result of outcomes) {
    assert.equal(result.status, 200)
    const rows = eventRows.filter((v) => v.id <= result.json.id)
    const current = fit(h.entries, rows).scores,
      before = fit(h.entries, rows.slice(0, -1)).scores
    assert.equal(result.json.ratings.length, 2)
    for (const r of result.json.ratings) {
      assert.equal(r.score, current.find((x) => x.id === r.id)?.score)
      assert.equal(r.change, r.score - before.find((x) => x.id === r.id)!.score)
    }
  }
  const first = outcomes[0].json
  const activity = (await h.send('activity')).json.events.find((v: any) => v.id === first.id)
  assert.equal(activity.winnerChange, first.ratings[0].change)
  assert.equal(activity.loserChange, first.ratings[1].change)
  await h.send('vote', 1, { kind: 'undo', aid: a.id, idem: randomUUID() })
  await h.settle()
  const change = { people: [h.ids[2]], restore: false }
  const token = (await h.send('admin/preview', 0, change)).json.expected
  assert.equal(
    (await h.send('admin/apply', 0, { ...change, expected: token, reason: 'Review history' })).status,
    200
  )
  // Mimic a network interruption between the accepted event and its receipt.
  h.db.exec('DROP TRIGGER keep_receipt')
  h.db.prepare('DELETE FROM rating_receipts WHERE event=?').run(first.id)
  const { receipt } = await import('../src/receipts.ts')
  assert.deepEqual((await receipt(h.env.DB, 2026, first.id)).ratings, first.ratings)
})
test('a change in credit preserves choices and exclusion, restoration and self-moderation rules', async () => {
  const h = setup()
  await round(h)
  const { b } = await cast(h, 1)
  const upload = b.entries[0].id
  const stored = h.db.prepare('SELECT * FROM live_votes ORDER BY id').all()
  const receipts = h.db.prepare('SELECT * FROM rating_receipts ORDER BY event').all()
  h.db.prepare('UPDATE uploads SET owner=? WHERE id=?').run(h.ids[1], upload)
  assert.deepEqual(h.db.prepare('SELECT * FROM live_votes ORDER BY id').all(), stored)
  const change = { people: [h.ids[1]], restore: false }
  const token = (await h.send('admin/preview', 0, change)).json.expected
  const attempt = () => h.send('admin/apply', 0, { ...change, expected: token, reason: 'Verify attribution' })
  assert.deepEqual((await Promise.all([attempt(), attempt()])).map((r) => r.status).sort(), [200, 409])
  const back = { ...change, restore: true }
  const preview = await h.send('admin/preview', 0, back)
  assert.equal(preview.status, 200)
  assert.equal(
    (
      await h.send('admin/apply', 0, {
        ...back,
        expected: preview.json.expected,
        reason: 'Restore reviewed choices',
      })
    ).status,
    200
  )
  assert.deepEqual(h.db.prepare('SELECT * FROM live_votes ORDER BY id').all(), stored)
  assert.deepEqual(h.db.prepare('SELECT * FROM rating_receipts ORDER BY event').all(), receipts)
  assert.equal(get(h, "SELECT count(*) n FROM events WHERE kind='exclude'").n, 1)
  assert.equal((await h.send('admin/preview', 0, { people: [h.ids[0]], restore: false })).status, 403)
})
test('cross-opponent coordination needs repeated support and independent contrary outcomes', () => {
  const votes: Vote[] = []
  for (let p = 0; p < 4; p++) {
    for (let k = 0; k < 3; k++)
      for (const voter of ['one', 'two']) {
        votes.push({
          ...vote('target' + p, 'other' + votes.length, votes.length),
          at: votes.length * 3000,
          voter,
        })
      }
    for (let k = 0; k < 4; k++)
      votes.push({
        ...vote('neutral' + votes.length, 'target' + p, votes.length),
        at: votes.length * 3000,
        voter: 'rest' + k,
      })
  }
  for (let k = 0; k < 22; k++)
    for (const voter of ['one', 'two'])
      votes.push({
        ...vote('other' + votes.length, 'next' + votes.length, votes.length),
        at: votes.length * 3000,
        voter,
      })
  const flagged = (list: Vote[]) => flags(list, 'one').includes('Shared pattern across different matchups')
  assert(flagged(votes))
  assert(!flagged(votes.filter((v) => v.a !== 'target3')))
  assert(!flagged(votes.filter((v) => v.voter !== 'two')))
})
