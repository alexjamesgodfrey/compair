import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { setup } from './harness.ts'
import { reactionGlyphs } from '../src/ledger.ts'
import config from '../config/competition.ts'

type Contest = ReturnType<typeof setup>
async function ok(h: Contest, path: string, who: number, body?: object) {
  const res = await h.send(path, who, body)
  assert.equal(res.status, 200, path + ' ' + JSON.stringify(res.json))
  assert.equal(res.headers.get('cache-control'), 'private, no-store')
  return res.json
}
const deal = (h: Contest, i = 0) => ok(h, 'ballot', i, {})
const warm = (h: Contest, aid: string, i = 0) => ok(h, 'ahead', i, { aid })
const choose = (h: Contest, b: any, i = 0) =>
  ok(h, 'vote', i, { kind: 'choice', aid: b.id, winner: b.entries[0].id, idem: randomUUID() })
const ids = (b: any) => b.entries.map((e: any) => e.shots[0]).sort()

test('both sides and all three preview slots rotate uploaders and keep each photo credited correctly', async () => {
  const h = setup(undefined, 60)
  h.db.prepare('INSERT INTO original_members VALUES(2026,?)').run(h.ids[0])
  const owner = new Map<string, number>()
  for (const [i, entry] of h.entries.entries()) {
    const member = i < 30 ? 0 : 2 + (i % 6)
    owner.set(entry, member)
    h.db.prepare('UPDATE uploads SET owner=? WHERE id=?').run(h.ids[member], entry)
  }
  const avatars = new Map()
  for (const member of new Set(owner.values())) {
    const pixels = Buffer.alloc(96 * 96 * 3, member * 30).toString('base64')
    avatars.set(member, await ok(h, 'avatar', member, { pixels }))
  }
  const history: number[][] = []
  const recentShots: string[][] = []
  const inspect = (slots: string[], previous: number[][]) => {
    const who = slots.map((id) => owner.get(id)!)
    assert.equal(new Set(who).size, 2)
    for (const u of who)
      assert(!(previous.at(-1)?.includes(u) && previous.at(-2)?.includes(u)), 'three turns in a row')
    return who
  }
  let expected: string[] = []
  for (let i = 0; i < 20; i++) {
    const b = await deal(h)
    const shots = ids(b)
    if (expected.length) assert.deepEqual(shots, expected.slice(0, 2).sort())
    assert(shots.every((id: string) => !recentShots.slice(-2).flat().includes(id)))
    recentShots.push(shots)
    history.push(inspect(shots, history))
    for (const entry of b.entries) {
      assert.deepEqual(Object.keys(entry).sort(), ['id', 'reactions', 'shots'])
      assert(!Object.hasOwn(entry, 'uploader') && !Object.hasOwn(entry, 'owner'))
    }
    const { crops } = await warm(h, b.id)
    assert.equal(crops.length, 6)
    if (expected.length) assert.deepEqual(crops.slice(0, 4), expected.slice(2))
    const planned = history.slice()
    for (let j = 0; j < 6; j += 2) planned.push(inspect(crops.slice(j, j + 2), planned))
    expected = crops
    const saved = await choose(h, b)
    assert.deepEqual(Object.keys(saved.avatars).sort(), shots)
    for (const shot of shots) assert.deepEqual(saved.avatars[shot], avatars.get(owner.get(shot)))
    await h.settle()
  }
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM live_votes').get()!.n, 20)
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM rating_receipts').get()!.n, 20)
  assert(history.some((pair) => pair.includes(0)))
})

test('both the primary and alternate uploaders can vote and the displayed photo sets the avatar', async () => {
  const h = setup(undefined, 2)
  h.db.prepare('INSERT INTO original_members VALUES(2026,?)').run(h.ids[0])
  const [first, other] = h.entries
  h.db.prepare('UPDATE uploads SET owner=? WHERE id=?').run(h.ids[0], other)
  // The original preview and the alternate share an entry, but have different senders.
  h.db.prepare('UPDATE shots SET ordinal=1 WHERE id=?').run(first)
  const primary = randomUUID()
  h.db.prepare("INSERT INTO uploads VALUES(?,2026,?,100,'now','','reviewed')").run(primary, h.ids[2])
  h.db.prepare("INSERT INTO shots VALUES(?,?,?,'[0,0,1,1]',0,1)").run(primary, first, primary)
  const b = await deal(h)
  assert.deepEqual(ids(b), [primary, other].sort())
  const saved = await choose(h, b)
  assert.deepEqual(Object.keys(saved.avatars).sort(), ids(b))
  for (const e of b.entries) {
    const member = e.shots[0] === primary ? 2 : 0
    assert(!('avatar' in e))
    assert.deepEqual(saved.avatars[e.shots[0]], (await ok(h, 'me', member)).avatar)
  }
  for (const member of [1, 2]) {
    const next = await deal(h, member)
    assert.deepEqual(ids(next), ids(b))
    await ok(h, 'vote', member, { kind: 'choice', aid: next.id, winner: first, idem: randomUUID() })
  }
  await h.settle()
  assert.equal(h.db.prepare('SELECT COUNT(*) n FROM live_votes').get()!.n, 3)
})

test('three private crop pairs roll forward without exposing new context or recording a preview as a vote', async () => {
  const h = setup(undefined, 64)
  let b = await deal(h)
  const [a, c] = await Promise.all([warm(h, b.id), warm(h, b.id)])
  assert.deepEqual(a, c)
  assert.equal(a.crops.length, 6)
  assert.equal(new Set([...ids(b), ...a.crops]).size, 8)
  assert.equal(h.db.prepare('SELECT count(*) n FROM upcoming').get()!.n, 3)
  assert.equal(h.db.prepare('SELECT count(*) n FROM events').get()!.n, 1)
  assert.equal(h.db.prepare('SELECT count(*) n FROM holds').get()!.n, 1)
  for (const shot of a.crops) {
    assert.equal((await h.send('photo/' + shot + '/crop')).status, 200)
    assert.equal((await h.send('photo/' + shot + '/context')).status, 404)
    assert.equal((await h.send('photo/' + shot + '/crop', 1)).status, 404)
  }
  assert.equal(
    (await h.send('vote', 0, { kind: 'choice', aid: b.id, winner: a.crops[0], idem: randomUUID() })).status,
    400
  )
  const other = await deal(h, 1)
  const others = await warm(h, other.id, 1)
  assert.equal(others.crops.length, 6)
  assert.deepEqual((await warm(h, other.id)).crops, [])
  for (let i = 0; i < 4; i++) {
    const expected = (await warm(h, b.id)).crops
    assert.equal(expected.length, 6)
    const result = await choose(h, b)
    assert.equal(result.count, i + 1)
    for (const r of result.ratings) assert.equal(r.score - r.before, r.change)
    assert.deepEqual((await warm(h, b.id)).crops, [])
    assert.equal((await h.send('photo/' + expected[0] + '/crop')).status, 404)
    b = await deal(h)
    assert.deepEqual(ids(b), expected.slice(0, 2).sort())
    const refill = await warm(h, b.id)
    assert.deepEqual(refill.crops.slice(0, 4), expected.slice(2))
    assert.equal(refill.crops.length, 6)
  }
  assert.equal(
    h.db.prepare("SELECT count(*) n FROM events WHERE kind='assign' AND voter=?").get(h.ids[0])!.n,
    5
  )
  await h.settle()
})

test('queued entries expire, are rechecked after an attribution change, and cannot be used at cutoff', async () => {
  const h = setup()
  const b = await deal(h)
  const { crops } = await warm(h, b.id)
  const oldOwner = h.db.prepare('SELECT owner FROM uploads WHERE id=?').get(crops[0])!.owner
  h.db.prepare('UPDATE uploads SET owner=? WHERE id=?').run(
    h.ids.find((id) => id !== oldOwner)!,
    crops[0]
  )
  assert.equal((await h.send('photo/' + crops[0] + '/crop')).status, 404)
  await ok(h, 'vote', 0, { kind: 'skip', aid: b.id, idem: randomUUID() })
  const next = await deal(h)
  assert.deepEqual(ids(next), crops.slice(2, 4).sort())
  const refill = await warm(h, next.id)
  assert.deepEqual(refill.crops.slice(0, 2), crops.slice(4))
  h.db.exec('UPDATE upcoming SET expires=0')
  assert.equal((await h.send('photo/' + refill.crops[0] + '/crop')).status, 404)
  assert.equal((await warm(h, next.id)).crops.length, 6)
  h.db.exec('UPDATE seasons SET closes=unixepoch()*1000-1000')
  assert.equal((await h.send('ahead', 0, { aid: next.id })).status, 409)
  assert.equal((await h.send('photo/' + refill.crops[0] + '/crop')).status, 404)
  const end = await ok(h, 'resume', 0, {})
  assert(end.me.closed && !end.ballot && !end.crops)
})

test('private invites skip acknowledgement without manufacturing consent or contributor credit', async () => {
  const h = setup()
  h.db.exec('UPDATE people SET consent=0,credits=0')
  const profile = await ok(h, 'me', 1)
  assert.equal(profile.requiresConsent, false)
  assert.equal(profile.consent, false)
  assert.equal(profile.credits, false)
  await ok(h, 'profile', 1, { credits: true })
  assert.deepEqual(
    [...Object.values(h.db.prepare('SELECT consent,credits FROM people WHERE id=?').get(h.ids[1])!)],
    [0, 1]
  )
  const b = await deal(h, 1)
  await choose(h, b, 1)
  await h.settle()
  assert.equal(h.db.prepare('SELECT consent FROM people WHERE id=?').get(h.ids[1])!.consent, 0)
  try {
    config.requirePrivateConsent = true
    assert.equal((await ok(h, 'me', 1)).requiresConsent, true)
    assert.equal((await h.send('ballot', 1, {})).status, 403)
  } finally {
    config.requirePrivateConsent = false
  }
  h.db.exec('UPDATE seasons SET enrollment=1')
  const open = await ok(h, 'resume', 1, { page: 'Vote', scope: h.ids[1], year: 2026 })
  assert(open.me.requiresConsent && open.page === 'Account' && !open.ballot)
  assert.equal((await h.send('profile', 1, { credits: true })).status, 400)
  assert.equal((await h.send('ballot', 1, {})).status, 403)
  assert.throws(
    () =>
      h.db
        .prepare("INSERT INTO events(year,voter,kind,aid,idem,a,b,expires) VALUES(2026,?,'assign',?,?,?,?,?)")
        .run(h.ids[1], randomUUID(), randomUUID(), h.entries[1], h.entries[2], Date.now() + 50000),
    /ineligible/
  )
  await ok(h, 'profile', 1, { consent: true, credits: false })
  assert.equal((await ok(h, 'me', 1)).requiresConsent, false)
  await deal(h, 1)
})

test('verified bootstrap restores the current pair, completed round, activity, rankings and role checks', async () => {
  const h = setup()
  const v = { scope: h.ids[1], year: 2026, page: 'Vote' }
  for (const x of ['resume', 'ahead']) {
    assert.equal((await h.send(x, null, {})).status, 401)
    assert.equal((await h.send(x, 1, {}, 'https://foreign.test')).status, 403)
  }
  const state = await ok(h, 'resume', 1, { ...v, page: 'Admin' })
  assert.equal(state.page, 'Vote')
  assert(!state.board && !state.activity)
  assert.equal(state.me.count, 0)
  assert.deepEqual(
    Object.keys(state.crops).sort(),
    ids(state.ballot)
      .flatMap((id: string) => [id, id + '-context'])
      .sort()
  )
  const again = await ok(h, 'resume', 1, { ...v, page: 'Rankings', detail: h.entries[0] })
  assert.equal(again.page, 'Vote')
  assert.deepEqual(again.ballot, state.ballot)
  const entry = state.ballot.entries[0].id
  for (let i = 0; i < 10; i++) await choose(h, await deal(h, 1), 1)
  await h.settle()
  const round = await ok(h, 'resume', 1, v)
  assert(round.round && !round.ballot)
  assert.equal(round.me.count, 10)
  const results = await ok(h, 'resume', 1, { ...v, page: 'Rankings', detail: entry })
  assert.equal(results.page, 'Rankings')
  assert.equal(results.detail.entry.id, entry)
  assert.equal(results.board.total, 10)
  assert(!results.crops && !results.ballot)
  const feed = await ok(h, 'activity', 1)
  const act = await ok(h, 'resume', 1, { ...v, page: 'Activity', memberVote: feed.memberVotes[0] })
  assert.equal(act.activity.filter, state.me.alias)
  assert.equal(act.activity.events.length, 10)
  const other = await ok(h, 'resume', 2, { ...v, page: 'Activity', detail: entry })
  assert(other.page === 'Vote' && !other.activity && !other.board && !other.detail)
  const continued = await ok(h, 'resume', 1, { ...v, continued: round.me.last })
  assert(continued.ballot && !continued.round)
  assert.equal(h.db.prepare('SELECT count(*) n FROM live_votes').get()!.n, 10)
})

test('only active reaction glyphs for the primary shot appear on a ballot', async () => {
  const h = setup()
  const b = await deal(h)
  h.db
    .prepare('UPDATE uploads SET reactions=? WHERE id=?')
    .run('❤️ 🧙‍♀️ ❤️ [sticker: private name] unsafe', b.entries[0].shots[0])
  const alternate = randomUUID()
  h.db
    .prepare("INSERT INTO uploads VALUES(?,2026,?,1000,?,?,'reviewed')")
    .run(alternate, h.ids[1], 'now', '👏')
  h.db.prepare("INSERT INTO shots VALUES(?,?,?,'[0,0,1,1]',1,1)").run(alternate, b.entries[0].id, alternate)
  const back = await deal(h)
  assert.deepEqual(back.entries[0].reactions, ['❤️', '🧙‍♀️', '❤️', 'Sticker'])
  assert(!JSON.stringify(back).match(/private name|unsafe|👏|owner|phone|alias|uploaded|reactor/))
  assert.deepEqual(reactionGlyphs('🇺🇸 👨🏻‍💻 👍 🫶🏽'), ['🇺🇸', '👨🏻‍💻', '👍', '🫶🏽'])
  assert.deepEqual(reactionGlyphs('2️⃣ 3️⃣ #️⃣ 23 555-0100'), ['2️⃣', '3️⃣', '#️⃣'])
})

test('a refresh racing a pending write checks the idempotency key and never replays the vote', async () => {
  const h = setup()
  const b = await deal(h),
    pending = randomUUID()
  const body = { scope: h.ids[0], page: 'Vote', year: 2026, pending }
  assert.deepEqual(await ok(h, 'resume', 0, body), { pending: true })
  assert.equal(h.db.prepare('SELECT count(*) n FROM live_votes').get()!.n, 0)
  const vote = { kind: 'choice', winner: b.entries[0].id, idem: pending, aid: b.id }
  await ok(h, 'vote', 0, vote)
  await h.settle()
  const next = await ok(h, 'resume', 0, body)
  assert.equal(next.me.count, 1)
  assert.notEqual(next.ballot.id, b.id)
  assert.equal((await ok(h, 'resume', 0, body)).ballot.id, next.ballot.id)
  assert.deepEqual(await ok(h, 'resume', 1, { ...body, scope: h.ids[1] }), { pending: true })
  assert.equal(h.db.prepare('SELECT count(*) n FROM live_votes').get()!.n, 1)
})
