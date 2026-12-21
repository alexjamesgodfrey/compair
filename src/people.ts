import { namedAvatars } from './avatar.ts'
import { agreement, contributes } from './board.ts'
import type { Results } from './board.ts'
import { one } from './core.ts'
import { garage } from './garage.ts'
import { reactionGlyphs } from './ledger.ts'
import { loser } from './model.ts'
import type { Score } from './model.ts'
import type { Member, Season } from './types.ts'

type Tally = [wins: number, draws: number, games: number]
export type Person = {
  // An opaque handle already visible to this viewer. Never a person ID.
  key: string
  alias: string
  self: boolean
  // Plate credit is visible to this viewer. Voting activity always is.
  shown: boolean
  // Only the viewer can see their own plates because they hid their credit.
  hidden: boolean
  plates: { id: string; reactions: number }[]
  was: number | null
  votes: number
  recent: number
  agree: number
  decided: number
  own: [picked: number, decided: number]
  upset: { winner: string; loser: string; chance: number } | null
  // This garage against each garage, and how each voter treats it.
  against: Tally[]
  judged: Tally[]
}
export type People = {
  snapshot: string
  people: Person[]
  avatars: Awaited<ReturnType<typeof namedAvatars>>
}

const day = 86400000
export async function people(db: D1Database, s: Season, r: Results, viewer: Member): Promise<People> {
  const roster = new Map([...r.owners, ...r.members].map((m) => [m.id, m]))
  const firstVote = new Map<string, number>()
  for (const v of r.votes) if (!firstVote.has(v.voter)) firstVote.set(v.voter, v.id)
  const glyphs = new Map<string, Map<string, number>>()
  for (const row of r.cat.rows) {
    const mine = glyphs.get(row.owner) ?? new Map<string, number>()
    mine.set(row.id, (mine.get(row.id) ?? 0) + reactionGlyphs(row.reactions).length)
    glyphs.set(row.owner, mine)
  }
  const list = [...roster.values()]
    .map((m) => {
      const self = m.id === viewer.id,
        open = contributes(m, viewer)
      return { ...m, self, hidden: self && !open, shown: self || open }
    })
    .filter((m) => m.self || firstVote.has(m.id) || (m.shown && glyphs.has(m.id)))
    .sort((a, b) => a.alias.localeCompare(b.alias))
  const index = new Map(list.map((m, i) => [m.id, i]))
  const owners = new Map<string, number[]>()
  list.forEach((m, i) => {
    if (m.shown)
      for (const id of glyphs.get(m.id)?.keys() ?? []) owners.set(id, [...(owners.get(id) ?? []), i])
  })
  const now = Date.now()
  const before = await one<{ scores: string }>(
    db,
    'SELECT scores FROM snapshots WHERE year=? AND created<=? ORDER BY cutoff DESC,final DESC LIMIT 1',
    s.year,
    now - day
  )
  const earlier = new Map<string, Score>(
    before && now < s.closes ? JSON.parse(before.scores).map((x: Score) => [x.id, x]) : []
  )
  const empty = (): Tally[] => list.map(() => [0, 0, 0])
  const result = list.map((m): Person => {
    const plates = m.shown
      ? [...(glyphs.get(m.id) ?? [])]
          .map(([id, reactions]) => ({ id, reactions }))
          .sort((a, b) => (a.id < b.id ? -1 : 1))
      : []
    const past = plates.flatMap((p) => earlier.get(p.id) ?? [])
    const votes = r.votes.filter((v) => v.voter === m.id)
    return {
      key: plates[0]?.id ?? (firstVote.has(m.id) ? 'v' + firstVote.get(m.id) : 'me'),
      alias: m.alias,
      self: m.self,
      shown: m.shown,
      hidden: m.hidden,
      plates,
      was: past.some((p) => p.games) ? garage(past) : null,
      votes: votes.length,
      recent: votes.filter((v) => v.at > now - day).length,
      ...(votes.length ? agreement(r, (v) => v.voter === m.id) : { agree: 0, decided: 0 }),
      own: [0, 0],
      upset: null,
      against: empty(),
      judged: empty(),
    }
  })
  const add = (t: Tally, winner: string | null, id: string) => {
    if (winner === null) t[1]++
    else if (winner === id) t[0]++
    t[2]++
  }
  for (const v of r.votes) {
    const a = owners.get(v.a) ?? [],
      b = owners.get(v.b) ?? [],
      judge = index.get(v.voter)
    const chance = v.winner === v.a ? v.probability : 1 - v.probability
    for (const i of v.winner === null ? [] : v.winner === v.a ? a : b) {
      const best = result[i].upset
      if (chance < 0.5 && (!best || chance < best.chance))
        result[i].upset = { winner: v.winner!, loser: loser(v), chance }
    }
    // A matchup inside one garage says nothing about rivals or favorites.
    if (a.some((i) => b.includes(i))) continue
    for (const [mine, theirs, id] of [
      [a, b, v.a],
      [b, a, v.b],
    ] as const)
      for (const i of mine) {
        for (const j of theirs) add(result[i].against[j], v.winner, id)
        if (judge === i) {
          if (v.winner !== null) {
            result[i].own[1]++
            if (v.winner === id) result[i].own[0]++
          }
        } else if (judge !== undefined) add(result[i].judged[judge], v.winner, id)
      }
  }
  return {
    snapshot: r.snap.id,
    people: result,
    avatars: await namedAvatars(
      db,
      viewer,
      list.map((m) => m.alias)
    ),
  }
}
