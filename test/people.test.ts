import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setup } from './harness.ts'
import config from '../config/competition.ts'
import { anchor, garage } from '../src/garage.ts'
import {
  awards,
  chase,
  duel,
  lenses,
  movement,
  percentiles,
  racers,
  series,
  standings,
} from '../web/garages.ts'

async function contest(voters = [0, 1, 2]) {
  const h = setup(undefined, 34)
  const ok = async (path: string, who: number, data?: unknown) => {
    const r = await h.send(path, who, data)
    assert.equal(r.status, 200, path + ' ' + JSON.stringify(r.json))
    return r.json
  }
  for (const i of [0, 1, 2]) h.db.prepare('INSERT INTO original_members VALUES(2026,?)').run(h.ids[i])
  h.db.exec('UPDATE people SET credits=0')
  for (const who of voters)
    for (let j = 0; j < config.unlock + who; j++) {
      const b = await ok('ballot', who, {})
      await ok('vote', who, {
        kind: j % 4 === 3 ? 'draw' : 'choice',
        aid: b.id,
        winner: j % 4 === 3 ? undefined : b.entries[j % 2].id,
        idem: randomUUID(),
      })
      await h.settle()
    }
  return { ...h, ok }
}

test('plate credit follows each member’s setting for the group, guests and themselves', async () => {
  const h = await contest([0, 1, 2, 5])
  const find = async (who: number, alias: string) =>
    (await h.ok('people', who)).people.find((p: any) => p.alias === alias)
  const visible = async (who: number, alias = 'Canyon') => !!(await find(who, alias))?.plates.length
  // Canyon is an original member. Guest 5 votes but is outside the group.
  assert.deepEqual([await visible(0), await visible(2), await visible(5)], [true, true, false])
  const outside = await find(5, 'Canyon')
  assert.equal(outside.shown, false)
  assert.equal(outside.votes, config.unlock + 2)
  assert.deepEqual([outside.own, outside.upset, outside.was], [[0, 0], null, null])
  assert(outside.key.startsWith('v'))
  await h.ok('profile', 2, { credits: 1 })
  assert.deepEqual([await visible(0), await visible(2), await visible(5)], [true, true, true])
  await h.ok('profile', 2, { credits: -1 })
  assert.deepEqual([await visible(0), await visible(2), await visible(5)], [false, true, false])
  assert.equal((await find(2, 'Canyon')).hidden, true)
  assert(!(await h.ok('board', 0)).contributors.some((c: any) => c.alias === 'Canyon'))
  // A tab opened before the update still sends an unchecked box.
  await h.ok('profile', 2, { credits: false })
  assert.equal((await h.ok('me', 2)).credits, -1)
  for (const credits of [2, '1', null]) assert.equal((await h.send('profile', 2, { credits })).status, 400)
})

test('the people view is locked, private and matches the ledger', async () => {
  const h = await contest()
  assert.equal((await h.send('people', 6)).status, 403)
  assert.equal((await h.send('people', null)).status, 401)
  const board = await h.ok('board', 1),
    view = await h.ok('people', 1)
  const text = JSON.stringify(view)
  for (const secret of [...h.ids, ...h.numbers]) assert(!text.includes(secret))
  assert.equal(new Set(view.people.map((p: any) => p.key)).size, view.people.length)
  assert.equal(
    view.people.reduce((n: number, p: any) => n + p.votes, 0),
    board.total
  )
  assert.equal(view.people.filter((p: any) => p.self).length, 1)
  view.people.forEach((p: any, i: number) => {
    assert.deepEqual(p.against[i], [0, 0, 0])
    p.against.forEach(([w, d, n]: number[], j: number) => {
      const [w2, d2, n2] = view.people[j].against[i]
      assert.deepEqual([n, d, w], [n2, d2, n2 - d2 - w2])
    })
  })
  const mine = await h.ok('activity', 1, { member: 'Cobalt' })
  const me = view.people.find((p: any) => p.self)
  assert.deepEqual([me.agree, me.decided, me.votes], [mine.agree, mine.decided, mine.count])
  const boot = await h.ok('resume', 1, { scope: h.ids[1], year: 2026, page: 'People' })
  assert.equal(boot.page, 'People')
  assert.deepEqual(boot.people, view)
  assert.equal((await h.ok('resume', 6, { scope: h.ids[6], year: 2026, page: 'People' })).page, 'Vote')

  const list = racers(view.people, board)
  for (const lens of lenses) {
    const rows = standings(list, lens.value)
    assert.equal(rows.length, list.length)
    rows.slice(1).forEach((r, i) => assert(r.value === null || r.value <= rows[i].value!))
  }
  const trophies = awards(list, board)
  // Tied plates share first place, and any of their owners can hold the trophy.
  const top = new Set(board.scores.filter((x: any) => x.rank === 1).map((x: any) => x.id))
  assert(trophies.find((t) => t.name === 'Pole position')!.winner.plates.some((p) => top.has(p.id)))
  assert.equal(trophies.find((t) => t.name === 'Iron thumb')!.winner.alias, 'Canyon')
})

test('garage ratings reward depth, ties share a place and new garages cannot demote anyone', () => {
  const base = config.ranking.base
  assert.equal(garage([]), base)
  assert.equal(garage([{ score: base + 100, games: anchor }]), base + 50)
  const lucky = garage(Array(2).fill({ score: base + 180, games: 4 }))
  assert(garage(Array(20).fill({ score: base + 60, games: 4 })) > lucky)
  const racer = (index: number, rating: number | null, was: number | null = rating) =>
    ({ index, rating, was, alias: String(index) }) as any
  const rows = standings([racer(0, null), racer(1, 1500), racer(2, 1600), racer(3, 1500)], (r) => r.rating)
  assert.deepEqual(
    rows.map((r) => [r.racer.index, r.rank]),
    [
      [2, 1],
      [1, 2],
      [3, 2],
      [0, 0],
    ]
  )
  assert.equal(chase(rows, racer(3, 1500))!.gap, 100)
  assert.equal(chase(rows, racer(2, 1600)), null)
  const moved = movement([racer(0, 1700, null), racer(1, 1600, 1500), racer(2, 1550, 1580)])
  assert.deepEqual([...moved].sort(), [
    [1, 1],
    [2, -1],
  ])
})

test('a series uses an odd number of seeds and stops at the clinching win', () => {
  const racer = (n: number, s: number) =>
    ({ rated: Array.from({ length: n }, (_, i) => ({ id: s + '-' + i, s: s - i / 10 })) }) as any
  const even = duel(racer(6, 1), racer(9, 1))
  assert.equal(even.games, 5)
  assert.equal(even.needed, 3)
  assert.deepEqual(
    series(even, () => 0),
    [true, true, true]
  )
  assert.deepEqual(
    series(even, () => 0.999),
    [false, false, false]
  )
  let i = 0
  assert.equal(series(even, () => i++ % 2).length, 5)
  assert(duel(racer(7, 2), racer(7, 0)).chance > 0.8)
  assert.equal(duel(racer(1, 0), racer(4, 0)).games, 1)
})

test('Plate GOAT balances quality, output, aces and the three Thumbs measures', () => {
  const person = (alias: string, reactions: number[]) =>
    ({
      alias,
      plates: reactions.map((n, i) => ({ id: alias + '-' + i, reactions: n })),
    }) as any
  const a = person('Alpha', [4, 4, 4, 4, 4])
  const b = person('Bravo', Array(10).fill(3))
  const hidden = person('Private', [])
  const cards = Object.fromEntries([...a.plates, ...b.plates].map((p: any) => [p.id, { region: 'DEMO' }]))
  const scores = [a, b].flatMap((p, i) =>
    p.plates.map(({ id }: any) => ({ id, games: 4, wins: 2, draws: 0, score: i ? 1500 : 1600 }))
  )
  const [alpha, bravo, privatePerson] = racers([a, b, hidden], { cards, scores } as any)
  assert.deepEqual(
    [alpha.reactions, alpha.thumbRate, alpha.thumbHits, alpha.thumbscore, alpha.goat],
    [20, 4, 20, 75, 75]
  )
  assert.deepEqual(
    [bravo.reactions, bravo.thumbRate, bravo.thumbHits, bravo.thumbscore, bravo.goat],
    [30, 3, 15, 25, 25]
  )
  assert.deepEqual(
    [privatePerson.thumbRate, privatePerson.thumbHits, privatePerson.thumbscore, privatePerson.goat],
    [null, null, null, null]
  )
  const noVotes = racers([a, b], { cards, scores: [] } as any)
  assert.deepEqual(
    noVotes.map((r) => r.goat),
    [null, null]
  )
  assert.deepEqual(
    noVotes.map((r) => r.thumbscore),
    [75, 25]
  )
  const singleton = racers([a], { cards, scores } as any)[0]
  assert.equal(singleton.thumbscore, 50)
  assert.equal(singleton.goat, 50)
})

test('percentiles share midranks, ignore missing values and are independent of input order', () => {
  const list = [0, 10, 10, 20, null].map((rating, index) => ({ index, rating }) as any)
  const actual = percentiles(list, (r) => r.rating)
  assert.deepEqual(
    [...actual],
    [
      [0, 0],
      [1, 50],
      [2, 50],
      [3, 100],
    ]
  )
  assert.deepEqual(
    percentiles(list.slice().reverse(), (r) => r.rating),
    actual
  )
  assert.deepEqual([...percentiles(list, () => 0).values()], [50, 50, 50, 50, 50])
})
