import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { distribution } from '../web/distribution.ts'
import { setup } from './harness.ts'
import config from '../config/competition.ts'
import type { Score } from '../src/model.ts'

const scores = (values: number[]): Score[] =>
  values.map((score, i) => ({
    id: String(i),
    score,
    s: 0,
    games: 2,
    wins: 1,
    draws: 0,
    voters: 2,
    sd: 47,
    rank: i + 1,
    provisional: true,
    change: 0,
  }))
const almost = (a: number, b: number) => assert(Math.abs(a - b) < 1e-8, a + ' != ' + b)

test('Elo distribution uses one value per seen plate, population spread and observed midranks', () => {
  const input = scores([1800, 1300, 1400, 1400, 1600, 1500])
  input[4].games = 0
  input[0].draws = input[2].draws = 1
  const d = distribution(input)!
  assert.equal(d.plates.length, 5)
  assert.deepEqual(
    d.plates.map((p) => p.score),
    [1300, 1400, 1400, 1500, 1800]
  )
  assert.equal(input[0].score, 1800)
  assert.equal(d.mean, 1480)
  assert.equal(d.median, 1400)
  assert.equal(d.draws, 1)
  almost(d.sd, Math.sqrt(29600))
  almost(d.z(1800)!, 320 / Math.sqrt(29600))
  assert.deepEqual(d.percentiles, [10, 40, 40, 70, 90])
  assert.deepEqual(
    d.bands.map((b) => b.count),
    [3, 5, 5]
  )
  almost(d.fraction(d.mean), 0.5)
  almost(d.curve(0.25), d.curve(0.75))
  assert(d.curve(0.5) > d.curve(0.25))
  const n = 2000
  const area = Array.from(
    { length: n },
    (_, i) => (d.curve((i + 0.5) / n) * d.height * d.counts.length) / n
  ).reduce((a, b) => a + b, 0)
  assert(area > 4.98 && area <= 5.0001)
  for (const [v, expected] of [
    [1200, 1300],
    [1351, 1400],
    [1499, 1500],
    [1799, 1800],
    [3000, 1800],
  ])
    assert.equal(d.plates[d.nearest(d.fraction(v))].score, expected)
})
test('bands align exactly at either edge, even median, tied ratings, no ratings and distant outliers', () => {
  const equal = distribution(scores([1555, 1555, 1555]))!
  assert.equal(equal.sd, 0)
  assert.equal(equal.z(1555), null)
  assert.equal(equal.curve(0.5), 0)
  assert.deepEqual(equal.percentiles, [50, 50, 50])
  assert.deepEqual(equal.counts, [3])
  assert.equal(distribution([]), null)
  assert.equal(distribution([{ ...scores([1500])[0], games: 0 }]), null)
  const pair = distribution(scores([1300, 1700]))!
  assert.equal(pair.median, 1500)
  assert.equal(pair.mean, 1500)
  assert.equal(pair.sd, 200)
  assert.equal(pair.bands[0].count, 2)
  for (const input of [
    [1300, 1700],
    [...Array(200).fill(1500), 900],
    [900, ...Array(91).fill(1500), 3100],
    Array.from({ length: 301 }, (_, i) => Math.sin(i) * 150 + 1500),
  ]) {
    const d = distribution(scores(input))!
    assert.equal(
      d.counts.reduce((a, b) => a + b),
      input.length
    )
    assert(d.plates.every((p) => d.fraction(p.score) > 0 && d.fraction(p.score) < 1))
    for (const band of d.bands) {
      const shaded = d.counts.reduce(
        (n, count, i) =>
          n + (Math.abs((((i + 0.5) / d.counts.length) * 2 - 1) * d.extent) <= band.k ? count : 0),
        0
      )
      assert.equal(shaded, band.count)
    }
  }
})

test('only the signed-in member can rename, without changing grants, scores or history', async () => {
  const h = setup(undefined, 28)
  h.db.prepare('INSERT INTO original_members VALUES(2026,?)').run(h.ids[1])
  h.db.prepare('UPDATE uploads SET owner=?').run(h.ids[1])
  const before = (await h.send('me', 1)).json
  const other = (await h.send('me', 2)).json
  const save = (alias: unknown, extra: Record<string, unknown> = {}) =>
    h.send('profile', 1, { alias, credits: true, ...extra })
  const entry = (await h.send('resume', 1, { scope: before.id, year: 2026, page: 'Stats' })).json
  assert.equal(entry.page, 'Vote')
  assert(!entry.board && !entry.detail)
  assert(!/avatar|pixels|seed/.test(JSON.stringify(entry.ballot)))
  h.db
    .prepare(
      `INSERT INTO record_readers(year,person,account,identity_hash)
    SELECT 2026,c.person,c.sub,i.hash FROM clerk_accounts c JOIN identities i USING(person) WHERE c.person=?`
    )
    .run(before.id)
  for (let i = 0; i < config.unlock; i++) {
    const ballot = (await h.send('ballot', 1, {})).json
    const result = await h.send('vote', 1, {
      kind: 'choice',
      winner: ballot.entries[0].id,
      aid: ballot.id,
      idem: randomUUID(),
    })
    assert.equal(result.status, 200)
    await h.settle()
  }
  const page = { scope: before.id, year: 2026, page: 'Stats', detail: entry.ballot.entries[0].id }
  const boot = (await h.send('resume', 1, page)).json
  assert.equal(boot.page, 'Stats')
  assert.equal(boot.detail.entry.id, page.detail)
  assert.equal(boot.board.directory, (await h.send('version', 1)).json.directory)
  const first = (await h.send('activity', 1)).json.memberVotes[0]
  assert.equal((await save(other.alias.toUpperCase(), { credits: false })).status, 409)
  for (const extra of [{ id: other.id }, { role: 'admin' }, { reader: true }, { person: other.id }])
    assert.equal((await save('Fine Name', extra)).status, 400)
  for (const bad of [
    null,
    1,
    ['yes'],
    '',
    '   ',
    'x'.repeat(25),
    'mail@example.test',
    'a202-555-0100',
    'a１２３４５６７',
    'abc\nUS',
    'abc\u202e',
    '\u3164',
    '<tag>',
    '__proto__',
    before.id.startsWith('abcdef') ? 'Member 123456' : 'Member ABCDEF',
  ])
    assert.equal((await save(bad)).status, 400)
  assert.equal((await h.send('me', 1)).json.alias, before.alias)
  assert.equal((await h.send('me', 1)).json.credits, true)
  assert.equal((await save('  Montre\u0301al   42 ')).status, 200)
  const label = 'Montréal 42'
  const me = (await h.send('me', 1)).json
  assert.equal(me.alias, label)
  assert.equal(me.id, before.id)
  assert.equal(me.reader, true)
  assert.equal(me.admin, false)
  assert.equal(me.count, config.unlock)
  assert.equal((await h.send('records/summary', 1, {})).status, 200)
  assert.equal((await h.send('admin/settings', 1, {})).status, 403)
  assert.deepEqual((await h.send('me', 2)).json, other)
  const v = (await h.send('version', 1)).json
  assert.equal(v.version, boot.board.snapshot)
  assert.notEqual(v.directory, boot.board.directory)
  assert(!JSON.stringify(v).includes(label))
  const after = (await h.send('resume', 1, page)).json
  assert.deepEqual(after.board.scores, boot.board.scores)
  assert.equal(after.board.directory, v.directory)
  assert.deepEqual(after.board.avatars[label], me.avatar)
  assert(after.board.contributors.some((x: any) => x.alias === label))
  const history = (await h.send('activity', 1, { member: before.alias, memberVote: first })).json
  assert.equal(history.filter, label)
  assert.equal(history.events.length, config.unlock)
  assert(history.events.every((v: any) => v.alias === label))
  assert(after.detail.votes.every((v: any) => v.alias === label))
  assert.equal((await h.send('profile', 1, { credits: false })).status, 200)
  assert.equal((await h.send('me', 1)).json.alias, label)
  assert.notEqual((await h.send('version', 1)).json.directory, v.directory)
  const ownLabel = 'Member ' + before.id.slice(0, 6).toUpperCase()
  assert.equal((await save(ownLabel.toLowerCase())).status, 200)
  assert.equal((await h.send('me', 1)).json.alias, ownLabel)
  assert.equal((await save(label)).status, 200)
  if (before.id.slice(0, 6) !== other.id.slice(0, 6))
    assert.equal((await h.send('profile', 2, { alias: ownLabel, credits: true })).status, 400)
  assert.equal((await h.send('profile', null, { alias: 'Somebody', credits: true })).status, 401)
  assert.equal(
    (await h.send('profile', 1, { alias: 'Somebody', credits: true }, 'https://outside.test')).status,
    403
  )
  h.db.close()
})
