import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { setup } from './harness.ts'
import { fit, flags, factor, MODEL } from '../src/model.ts'
import type { Vote } from '../src/model.ts'
import { backup } from '../src/backup.ts'
import { restoreArchive } from '../scripts/restore.ts'
import config from '../config/competition.ts'

type Contest = ReturnType<typeof setup>
const request = async (h: Contest, path: string, i = 0, data?: unknown, status = 200) => {
  const response = await h.send(path, i, data)
  assert.equal(response.status, status, path + ' ' + (response.json?.error || response.status))
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  return response.json
}
type Ballot = { id: string; entries: { id: string; shots: string[] }[] }
const deal = (h: Contest, i = 0): Promise<Ballot> => request(h, 'ballot', i, {})
const vote = (h: Contest, b: Ballot, kind = 'draw', i = 0) =>
  request(h, 'vote', i, {
    kind,
    aid: b.id,
    idem: randomUUID(),
    winner: kind === 'choice' ? b.entries[0].id : null,
  })
const get = (h: Contest, sql: string, ...args: string[]) => h.db.prepare(sql).get(...args)!
const same = (a: Ballot, b: Ballot) => {
  assert.notEqual(a.id, b.id)
  assert.deepEqual(a.entries, b.entries)
}
const entry = (winner: string | null, id = 1, voter = 'A'): Vote => ({
  id,
  voter,
  a: 'left',
  b: 'right',
  winner,
  at: 1500 * id,
  duration: 800,
  probability: 0.5,
  aid: 'aid' + id,
})

test('a draw is one observation with half the outcome on each side, including in the Hessian', () => {
  const ids = ['left', 'right']
  const draw = entry(null)
  const t = fit(ids, [draw])
  for (const row of t.scores) {
    assert.equal(row.score, config.ranking.base)
    assert.equal(row.wins, 0)
    assert.equal(row.draws, 1)
    assert.equal(row.games, 1)
    assert.equal(row.voters, 1)
    assert.equal(row.rank, 1)
  }
  const precision = 1 / config.ranking.priorSD ** 2
  assert(Math.abs(t.variance('left', 'right') - 2 / (precision + 0.5)) < 1e-9)
  const before = fit(ids, [entry('left')])
  const mixed = fit(ids, [entry('left'), entry(null, 2, 'B')])
  const [a, b] = mixed.scores
  assert(a.score > config.ranking.base && a.score < before.scores[0].score)
  assert(b.score < config.ranking.base && b.score > before.scores[1].score)
  const p = 1 / (1 + Math.exp((b.score - a.score) / factor))
  assert(Math.abs(((a.score - config.ranking.base) / factor) * precision + 2 * p - 1.5) < 1e-7)
  const tied = fit(ids, [draw, entry(null, 2, 'B')])
  const opposing = fit(ids, [entry('left'), entry('right', 2, 'B')])
  assert.deepEqual(
    tied.scores.map((x) => [x.score, x.sd]),
    opposing.scores.map((x) => [x.score, x.sd])
  )
  const allDraws = Array.from({ length: 32 }, (_, i) => entry(null, i + 1))
  const signals = flags(
    [...allDraws, ...['B', 'C', 'D'].flatMap((v) => allDraws.map((r) => ({ ...r, voter: v })))],
    'A'
  )
  assert(!signals.some((x) => /agreement|support|shared pattern/i.test(x)))
})

test('draws unlock rankings, record both deltas, never invent a winner and survive exclusion and restoration', async () => {
  const h = setup(undefined, 48)
  const b = await deal(h)
  const data = { kind: 'draw', aid: b.id, idem: randomUUID() }
  await request(h, 'vote', 0, { ...data, winner: b.entries[0].id }, 400)
  await request(h, 'vote', 0, { ...data, kind: 'choice' }, 400)
  await request(h, 'vote', 1, data, 403)
  const [x, y] = await Promise.all([request(h, 'vote', 0, data), request(h, 'vote', 0, data)])
  assert.deepEqual(x, y)
  assert.equal(x.model, MODEL)
  assert.equal(x.count, 1)
  assert.deepEqual(
    x.ratings.map((r: any) => r.change),
    [0, 0]
  )
  await request(h, 'vote', 0, { ...data, kind: 'skip' }, 409)
  for (let n = 1; n < config.unlock; n++) await vote(h, await deal(h))
  await h.settle()
  const board = await request(h, 'board')
  assert.equal(board.total, config.unlock)
  assert.equal(board.divisive.length, 0)
  assert.equal(
    board.scores.reduce((n: number, r: any) => n + r.draws, 0),
    2 * config.unlock
  )
  assert(
    board.scores.every((r: any) => r.games === r.draws && r.wins === 0 && r.score === config.ranking.base)
  )
  const feed = await request(h, 'activity')
  assert.equal(feed.decided, 0)
  assert.equal(feed.picks.length, 0)
  assert(
    feed.events.every(
      (v: any) =>
        v.draw &&
        v.winner === null &&
        v.loser === null &&
        v.chance === null &&
        v.firstChange === 0 &&
        v.secondChange === 0
    )
  )
  const detail = await request(h, 'detail?id=' + b.entries[0].id)
  assert(
    detail.opponents.length > 0 && detail.opponents.every((o: any) => o.games === o.draws && o.wins === 0)
  )
  const archive = await request(h, 'admin/export', 0, { format: 'json' })
  assert(archive.sequence.every((s: any) => s.losses === 0 && s.draws === s.votes && s.wins === 0))
  const two = await deal(h, 1)
  await vote(h, two, 'draw', 1)
  await h.settle()
  for (const restore of [false, true]) {
    const group = { people: [h.ids[1]], restore }
    const { expected } = await request(h, 'admin/preview', 0, group)
    await request(h, 'admin/apply', 0, { ...group, expected, reason: 'Recompute draw results' })
    assert.equal((await request(h, 'board')).total, config.unlock + Number(restore))
  }
})

test('undo restores exact visual order, rejects stale answers, and puts the displaced pair back after revoting', async () => {
  const h = setup()
  const a = await deal(h)
  await request(h, 'ahead', 0, { aid: a.id })
  await vote(h, a, 'choice')
  const b = await deal(h)
  await vote(h, b)
  const c = await deal(h)
  await request(h, 'ahead', 0, { aid: c.id })
  const undo = { kind: 'undo', aid: b.id, idem: randomUUID() }
  await request(h, 'vote', 0, { ...undo, aid: a.id }, 409)
  await Promise.all([request(h, 'vote', 0, undo), request(h, 'vote', 0, undo)])
  const [again, other] = await Promise.all([deal(h), deal(h)])
  same(again, b)
  assert.deepEqual(again, other)
  await request(h, 'vote', 0, { kind: 'draw', aid: c.id, idem: randomUUID() }, 409)
  assert.equal((await vote(h, a, 'undo')).count, 0)
  const first = await deal(h)
  same(first, a)
  await vote(h, first)
  const second = await deal(h)
  same(second, b)
  await vote(h, second, 'choice')
  const third = await deal(h)
  same(third, c)
  await vote(h, third)
  await h.settle()
  assert.equal(get(h, 'SELECT count(*) n FROM live_votes').n, 3)
  assert.equal(get(h, 'SELECT count(*) n FROM replay_queue').n, 0)
  assert.equal(get(h, 'SELECT count(*) n FROM current_holds').n, 0)
  assert.equal(get(h, 'SELECT count(*) n FROM events WHERE is_draw=1').n, 3)
  assert.equal(get(h, 'SELECT count(*) n FROM rating_receipts').n, 5)
  assert.equal(get(h, 'SELECT count(*) n FROM events WHERE replay_of IS NOT NULL').n, 4)
})

test('an undo at a round boundary survives a reload before and after the replay is dealt', async () => {
  const h = setup()
  const hint = { scope: h.ids[0], year: 2026, page: 'Vote' }
  for (let i = 0; i < config.unlock; i++) await vote(h, await deal(h), 'choice')
  assert.equal((await request(h, 'resume', 0, hint)).round, true)
  const eleven = await deal(h)
  await vote(h, eleven)
  await vote(h, eleven, 'undo')
  const after = await request(h, 'resume', 0, hint)
  assert.equal(after.me.count, config.unlock)
  same(after.ballot, eleven)
  const next = await request(h, 'resume', 0, hint)
  assert.deepEqual(after.ballot, next.ballot)
  await vote(h, after.ballot, 'draw')
  await h.settle()
  const latest = (await request(h, 'activity')).events[0]
  assert.equal(latest.draw, true)
  assert.equal(latest.first, eleven.entries[0].id)
  assert.equal(latest.second, eleven.entries[1].id)
})

test('redoing the tenth decision still offers rankings before restoring the eleventh pair', async () => {
  const h = setup()
  for (let i = 1; i < config.unlock; i++) await vote(h, await deal(h), 'choice')
  const tenth = await deal(h)
  await vote(h, tenth)
  const next = await deal(h)
  await vote(h, tenth, 'undo')
  const replay = await deal(h)
  same(replay, tenth)
  await vote(h, replay, 'choice')
  const resume = await request(h, 'resume', 0, { page: 'Vote', scope: h.ids[0], year: 2026 })
  assert.equal(resume.round, true)
  assert.equal(resume.me.unlocked, true)
  same(next, await deal(h))
  await h.settle()
})

test('a replay is private to its requester even when a different voter is now judging that pair', async () => {
  const h = setup(undefined, 2)
  const a = await deal(h, 3)
  await vote(h, a, 'choice', 3)
  const other = await deal(h, 4)
  await vote(h, a, 'undo', 3)
  const again = await deal(h, 3)
  same(again, a)
  assert.deepEqual(other, await deal(h, 4))
  await vote(h, again, 'draw', 3)
  await vote(h, other, 'choice', 4)
  assert.equal(get(h, 'SELECT count(*) n FROM live_votes').n, 2)
  await h.settle()
})

test('upgrading a live contest preserves receipts, held ballots, previews and a pending undo', async () => {
  const h = setup(undefined, 12, '0006.sql')
  const { db, ids, entries } = h
  const assign = (user: number, i: number) => {
    const aid = randomUUID()
    db.prepare(
      `INSERT INTO events(year,voter,kind,aid,idem,a,b,policy,probability,expires)
       VALUES(2026,?,'assign',?,?,?,?,'coverage-information/3:preview',0.5,?)`
    ).run(ids[user], aid, aid, entries[i], entries[i + 1], Date.now() + 300000)
    return { id: aid, entries: entries.slice(i, i + 2).map((id) => ({ id, shots: [id] })) }
  }
  assert.throws(() => assign(1, 0), /ineligible/)
  const first = assign(0, 0)
  await vote(h, first, 'choice')
  const second = assign(0, 2)
  await vote(h, second)
  await vote(h, second, 'undo')
  const held = assign(1, 4)
  db.prepare('INSERT INTO upcoming(year,voter,lo,hi,expires) VALUES(2026,?,?,?,?)').run(
    ids[1],
    ...entries.slice(6, 8).sort(),
    Date.now() + 300000
  )
  await h.settle()
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()
  const contents = () =>
    tables.map(({ name }) => db.prepare('SELECT * FROM ' + name + ' ORDER BY rowid').all())
  const before = contents()
  db.exec(readFileSync('migrations/0007.sql', 'utf8'))
  assert.deepEqual(contents(), before)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  assert.equal(get(h, 'PRAGMA integrity_check').integrity_check, 'ok')
  assert.equal(get(h, 'SELECT count(*) n FROM rating_receipts').n, 2)
  assert.equal((await deal(h, 1)).id, held.id)
  const replay = await deal(h)
  assert.deepEqual(
    replay.entries.map((e) => e.id),
    second.entries.map((e) => e.id)
  )
  await vote(h, replay)
  await vote(h, held, 'choice', 1)
  const promoted = await deal(h, 1)
  assert.deepEqual(promoted.entries.map((e) => e.id).sort(), entries.slice(6, 8).sort())
  assign(2, 0)
  await h.settle()
  assert.equal(get(h, 'SELECT count(*) n FROM live_votes').n, 3)
  assert.equal(get(h, 'SELECT count(*) n FROM rating_receipts').n, 4)
  db.close()
})

test('an all-owned pool supports private preloading, a full-weight win, undo, a draw and replay', async () => {
  const h = setup(undefined, 12)
  h.db.prepare('UPDATE uploads SET owner=?').run(h.ids[0])
  h.db.prepare('INSERT INTO original_members VALUES(2026,?)').run(h.ids[0])
  const self = await request(h, 'avatar', 0, { pixels: Buffer.alloc(96 * 96 * 3, 118).toString('base64') })
  const a = await deal(h)
  assert(a.entries.every((e) => !('avatar' in e)))
  const { crops } = await request(h, 'ahead', 0, { aid: a.id })
  assert.equal(new Set([...crops, ...a.entries.map((e) => e.id)]).size, 8)
  for (const shot of crops) {
    for (const variant of ['crop', 'context']) {
      await request(h, 'photo/' + shot + '/' + variant)
      await request(h, 'photo/' + shot + '/' + variant, 1, undefined, 404)
    }
  }
  const win = await vote(h, a, 'choice')
  assert(a.entries.every((e) => win.avatars[e.shots[0]].pixels === self.pixels))
  const pair = a.entries.map((e) => e.id)
  const expected = fit(h.entries, [{ ...entry(pair[0]), a: pair[0], b: pair[1] }]).scores
  for (const r of win.ratings) assert(Math.abs(r.score - expected.find((s) => s.id === r.id)!.score) < 1e-7)
  const next = await deal(h)
  assert.deepEqual(next.entries.map((e) => e.id).sort(), crops.slice(0, 2).sort())
  await vote(h, a, 'undo')
  const again = await deal(h)
  same(a, again)
  const tied = await vote(h, again, 'draw')
  assert(again.entries.every((e) => tied.avatars[e.shots[0]].pixels === self.pixels))
  assert(tied.ratings.every((r: any) => r.change === 0))
  same(next, await deal(h))
  await h.settle()
  assert.equal((await request(h, 'me')).count, 1)
  assert.equal(get(h, 'SELECT count(*) n FROM live_votes WHERE is_draw=1').n, 1)
  assert.equal(get(h, 'SELECT count(*) n FROM rating_receipts').n, 2)
})

test('original media and uploader avatars require explicit group membership even with enrollment on', async () => {
  const h = setup(undefined, 40)
  const add = h.db.prepare('INSERT INTO original_members VALUES(2026,?)')
  add.run(h.ids[0])
  const pixels = Buffer.alloc(96 * 96 * 3, 137).toString('base64')
  const current = await deal(h)
  const other = current.entries.find(
    (e) => get(h, 'SELECT owner FROM uploads WHERE id=?', e.shots[0]).owner !== h.ids[0]
  )
  assert(other)
  const shot = other.shots[0]
  const owner = String(get(h, 'SELECT owner FROM uploads WHERE id=?', shot).owner)
  const i = h.ids.indexOf(owner)
  const old = await request(h, 'me', i)
  assert.match(old.avatar.seed, /^[a-f0-9]{24}$/)
  assert.equal(old.avatar.pixels, null)
  await request(h, 'avatar', 0, { pixels, person: owner }, 400)
  await request(h, 'avatar', i, { pixels: 'data:image/jpeg;base64,AAA' }, 400)
  await request(h, 'avatar', i, { pixels: pixels.slice(1) + '_' }, 400)
  await request(h, 'avatar', i, { pixels: pixels + 'AA' }, 400)
  await request(h, 'avatar', i, { pixels: 'A'.repeat(39000) }, 413)
  assert.equal((await h.send('avatar', null, { pixels })).status, 401)
  assert.equal((await h.send('avatar', i, { pixels }, 'https://outside.test')).status, 403)
  const pic = await request(h, 'avatar', i, { pixels })
  assert.equal(pic.pixels, pixels)
  assert.deepEqual((await request(h, 'me', i)).avatar, pic)
  assert(!/avatar|pixels|seed/.test(JSON.stringify(await deal(h))))
  assert.equal((await request(h, 'me')).avatar.pixels, null)
  assert(!JSON.stringify(await deal(h)).includes(owner))
  const ahead = (await request(h, 'ahead', 0, { aid: current.id })).crops
  for (const id of [shot, ...ahead]) {
    for (const variant of ['', '-context']) {
      h.blobs.set('v1/' + id + variant + '.webp', Buffer.from('redacted'))
      h.blobs.set('v2/' + id + variant + '.webp', Buffer.from('original'))
    }
    for (const type of ['crop', 'context'])
      assert.equal(await request(h, 'photo/' + id + '/' + type), 'original')
  }
  h.db.exec('UPDATE seasons SET enrollment=1')
  assert.equal(await request(h, 'photo/' + shot + '/context'), 'original')
  const newer = await h.send('me', '+12025550188')
  assert.equal(newer.status, 200)
  assert.equal(newer.json.originals, false)
  assert.match(newer.json.avatar.seed, /^[a-f0-9]{24}$/)
  h.db.exec('DELETE FROM original_members')
  assert.equal(await request(h, 'photo/' + shot + '/context'), 'redacted')
  assert.equal(await request(h, 'photo/' + shot + '/crop'), 'redacted')
  const redacted = await request(h, 'resume', 0, {})
  assert.equal(Buffer.from(redacted.crops[shot + '-context'], 'base64').toString(), 'redacted')
  assert(!/avatar|pixels|seed/.test(JSON.stringify(redacted.ballot)))
  await request(h, 'photo/' + ahead[0] + '/context', 0, undefined, 404)
  const hidden = (await vote(h, current)).avatars[shot]
  assert.equal(hidden.pixels, null)
  assert.notEqual(hidden.seed, pic.seed)
  assert.equal((await vote(h, current, 'undo')).avatars, undefined)
  add.run(h.ids[0])
  const replay = await deal(h)
  same(current, replay)
  const data = { kind: 'draw', aid: replay.id, idem: randomUUID() }
  assert.deepEqual((await request(h, 'vote', 0, data)).avatars[shot], pic)
  await vote(h, replay, 'undo')
  assert.deepEqual((await request(h, 'vote', 0, data)).avatars, {})
  const cleared = await request(h, 'avatar', i, { pixels: null })
  assert.notEqual(cleared.seed, pic.seed)
  assert.equal(cleared.pixels, null)
  assert.notEqual((await request(h, 'avatar', i, { pixels: null })).seed, cleared.seed)
})

test('named avatars follow the visible names, viewer permissions, credit setting and profile changes', async () => {
  const h = setup(undefined, 32)
  h.db.prepare('INSERT INTO original_members VALUES(2026,?)').run(h.ids[0])
  h.db.exec('UPDATE seasons SET enrollment=1')
  const pixels = Buffer.alloc(96 * 96 * 3, 82).toString('base64')
  const photo = await request(h, 'avatar', 1, { pixels })
  const alias = 'Cobalt, Jr.'
  h.db.prepare('UPDATE people SET alias=? WHERE id=?').run(alias, h.ids[1])
  const ballots = []
  for (const user of [0, 1, 2]) {
    for (let j = 0; j < config.unlock; j++) {
      const pair = await deal(h, user)
      if (user === 1) ballots.push(pair)
      await vote(h, pair, j % 2 ? 'draw' : 'choice', user)
    }
  }
  await h.settle()
  // Give this fixture a guaranteed ranked contribution, without a self vote.
  const eligible = get(
    h,
    `SELECT id FROM entries WHERE EXISTS
    (SELECT 1 FROM live_votes v WHERE entries.id IN (v.a,v.b))
    AND NOT EXISTS (SELECT 1 FROM live_votes v WHERE v.voter=? AND entries.id IN (v.a,v.b))`,
    h.ids[1]
  )
  h.db.prepare('UPDATE uploads SET owner=? WHERE id=?').run(h.ids[1], eligible.id)
  const id = ballots[0].entries[0].id
  const via = (i: number) =>
    request(h, 'resume', i, { scope: h.ids[i], year: 2026, page: 'Activity', detail: id })
  for (const i of [0, 1, 2]) {
    const { board, activity, detail } = await via(i)
    const expected = i === 2 ? { seed: photo.seed, pixels: null } : photo
    assert.deepEqual(board.avatars[alias], expected)
    assert.deepEqual(activity.avatars[alias], expected)
    assert.deepEqual(detail.avatars[alias], expected)
    assert.deepEqual(Object.keys(board.avatars).sort(), board.contributors.map((c: any) => c.alias).sort())
    assert.deepEqual(Object.keys(activity.avatars).sort(), activity.names)
    assert.deepEqual(
      Object.keys(detail.avatars).sort(),
      [...new Set(detail.votes.map((v: any) => v.alias))].sort()
    )
    assert.equal(JSON.stringify(activity).split(pixels).length, i === 2 ? 1 : 2)
    for (const response of [board, activity, detail]) {
      assert(!JSON.stringify(response).includes(h.ids[1]))
      assert(!JSON.stringify(response).includes(h.numbers[1]))
    }
  }
  const selected = await request(h, 'activity', 0, { member: alias })
  assert.equal(selected.events.length, config.unlock)
  assert.equal((await request(h, 'activity', 0, { member: 'Guest 9' })).filter, '')
  const target = await request(h, 'admin/lookup', 0, { phone: h.numbers[1] })
  assert.deepEqual(target.avatar, photo)
  assert.deepEqual(
    (await request(h, 'admin/signals', 0, {})).find((s: any) => s.alias === alias).avatar,
    photo
  )
  // The default shows a contributor to the original group only.
  await request(h, 'profile', 1, { credits: false })
  assert(Object.hasOwn((await via(0)).board.avatars, alias))
  assert(!Object.hasOwn((await via(2)).board.avatars, alias))
  await request(h, 'profile', 1, { credits: -1 })
  assert(!Object.hasOwn((await via(0)).board.avatars, alias))
  const group = { people: [h.ids[1]], restore: false }
  const { expected } = await request(h, 'admin/preview', 0, group)
  await request(h, 'admin/apply', 0, { ...group, expected, reason: 'Fixture correction' })
  const history = await request(h, 'admin/revisions', 0, {})
  assert.deepEqual(history.revisions[0].names, [alias])
  assert.deepEqual(history.avatars[alias], photo)
  assert(!Object.hasOwn((await via(0)).activity.avatars, alias))
  const reset = await request(h, 'avatar', 1, { pixels: null })
  assert.deepEqual((await request(h, 'admin/revisions', 0, {})).avatars[alias], reset)
  assert(!JSON.stringify(await request(h, 'admin/export', 0, { format: 'json' })).includes(pixels))
})

test('new photos join a running contest before the next vote without mutating history or backup replay', async () => {
  const h = setup(undefined, 12)
  for (let i = 0; i < config.unlock; i++) await vote(h, await deal(h), 'choice')
  await h.settle()
  const before = await request(h, 'board')
  const stored = h.db.prepare('SELECT * FROM snapshots ORDER BY rowid').all()
  const receipts = h.db.prepare('SELECT * FROM rating_receipts ORDER BY event').all()
  const id = randomUUID()
  h.db
    .prepare("INSERT INTO uploads VALUES(?,2026,?,99,'2026-01-02T00:00:00Z','👍','reviewed')")
    .run(id, h.ids[1])
  h.db.prepare("INSERT INTO entries VALUES(?,2026,'New plate','CA',1)").run(id)
  h.db.prepare("INSERT INTO shots VALUES(?,?,?,'[0,0,1,1]',0,1)").run(id, id, id)
  h.db.prepare("INSERT INTO reaction_events VALUES(?,0,100,'add','👍')").run(id)
  const expanded = await request(h, 'board')
  assert.equal(expanded.snapshot, before.snapshot)
  assert.equal(expanded.total, before.total)
  assert.deepEqual(expanded.scores.slice(0, -1), before.scores)
  assert.equal(expanded.scores.at(-1).score, config.ranking.base)
  assert.equal(expanded.scores.at(-1).rank, 0)
  assert.equal((await request(h, 'version')).catalogSize, 13)
  const detail = await request(h, 'detail?id=' + id)
  assert.deepEqual(detail.history, [])
  assert.deepEqual(detail.reactions, ['👍'])
  assert.equal(detail.timeline[0].emoji, '👍')
  assert.deepEqual(h.db.prepare('SELECT * FROM snapshots ORDER BY rowid').all(), stored)
  assert.deepEqual(h.db.prepare('SELECT * FROM rating_receipts ORDER BY event').all(), receipts)
  const archive = (await backup(h.env)).split('/')[2]
  const restored = new DatabaseSync(':memory:')
  const report = restoreArchive(
    restored,
    archive,
    (name) => h.blobs.get('backup/v2/' + archive + '/' + name)!,
    h.env.ARCHIVE_KEY
  )
  assert.equal(report.checked, 1)
  assert.equal(report.stale, 0)
  assert.equal(restored.prepare('SELECT count(*) n FROM entries').get()!.n, 13)
  restored.close()
  const fresh = await deal(h, 1)
  assert(fresh.entries.some((e) => e.id === id))
  await vote(h, fresh, 'draw', 1)
  await h.settle()
  const after = await request(h, 'detail?id=' + id)
  assert.equal(after.history.length, 1)
  assert.equal(after.entry.games, 1)
  assert.equal(after.entry.draws, 1)
  assert(Number.isFinite(after.history[0].score))
  assert.deepEqual(h.db.prepare('SELECT * FROM rating_receipts ORDER BY event').all().slice(0, -1), receipts)
})

test('an encrypted archive restores avatar, original membership, pending replay, held replay and mixed outcomes', async () => {
  const h = setup()
  h.db.prepare('INSERT INTO original_members VALUES(2026,?)').run(h.ids[0])
  await request(h, 'avatar', 0, { pixels: 'A'.repeat(36864) })
  await vote(h, await deal(h))
  const a = await deal(h)
  await vote(h, a, 'choice')
  const b = await deal(h)
  await vote(h, a, 'undo')
  same(a, await deal(h))
  await h.settle()
  const index = await backup(h.env)
  const id = index.split('/')[2]
  const restored = new DatabaseSync(':memory:')
  const result = restoreArchive(
    restored,
    id,
    (name) => h.blobs.get('backup/v2/' + id + '/' + name)!,
    h.env.ARCHIVE_KEY
  )
  assert.equal(result.checked, 1)
  for (const table of [
    'original_members',
    'avatars',
    'events',
    'replay_queue',
    'replay_holds',
    'rating_receipts',
    'live_votes',
  ]) {
    assert.deepEqual(
      restored.prepare('SELECT * FROM ' + table).all(),
      h.db.prepare('SELECT * FROM ' + table).all()
    )
  }
  assert.equal(
    restored.prepare('SELECT aid FROM events WHERE id=(SELECT source FROM replay_queue)').get()!.aid,
    b.id
  )
  assert.deepEqual(restored.prepare('PRAGMA foreign_key_check').all(), [])
  restored.close()
})
