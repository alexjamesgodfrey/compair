import config from '../config/competition.ts'
import { garage } from '../src/garage.ts'
import { sigmoid } from '../src/model.ts'
import type { Score } from '../src/model.ts'
import type { People, Person } from '../src/people.ts'
import type { Board } from './common.tsx'

const base = config.ranking.base
export const comparable = 10
const whole = (n: number) => Math.round(n).toLocaleString('en-US')
const percent = (n: number) => Math.round(n * 100) + '%'
const sum = <T>(list: T[], f: (x: T) => number) => list.reduce((n, x) => n + f(x), 0)
export const ordinal = (n: number) =>
  n + ([11, 12, 13].includes(n % 100) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th')

export type Racer = Person & {
  index: number
  rated: Score[]
  rating: number | null
  reactions: number
  wins: number
  losses: number
  draws: number
  regions: number
  thumbRate: number | null
  thumbHits: number | null
  thumbscore: number | null
  goat: number | null
}
export function racers(people: People['people'], board: Pick<Board, 'scores' | 'cards'>): Racer[] {
  const scores = new Map(board.scores.map((s) => [s.id, s]))
  const list = people.map((p, index): Racer => {
    const plates = p.plates.filter((x) => board.cards[x.id])
    const rated = plates
      .map((x) => scores.get(x.id)!)
      .filter((s) => s?.games)
      .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
    const wins = sum(rated, (s) => s.wins),
      draws = sum(rated, (s) => s.draws)
    const reactions = sum(plates, (x) => x.reactions)
    return {
      ...p,
      index,
      plates,
      rated,
      rating: rated.length ? garage(rated) : null,
      reactions,
      thumbRate: plates.length ? reactions / plates.length : null,
      thumbHits: plates.length
        ? sum(
            plates
              .map((p) => p.reactions)
              .sort((a, b) => b - a)
              .slice(0, 5),
            (n) => n
          )
        : null,
      thumbscore: null,
      goat: null,
      wins,
      draws,
      losses: sum(rated, (s) => s.games) - wins - draws,
      regions: new Set(plates.map((x) => board.cards[x.id].region).filter(Boolean)).size,
    }
  })
  const total = percentiles(list, (r) => (r.plates.length ? r.reactions : null))
  const rate = percentiles(list, (r) => r.thumbRate)
  const hits = percentiles(list, (r) => r.thumbHits)
  for (const r of list)
    if (r.plates.length)
      r.thumbscore = 0.25 * total.get(r.index)! + 0.25 * rate.get(r.index)! + 0.5 * hits.get(r.index)!

  const ranked = list.filter((r) => r.rating !== null)
  const quality = percentiles(ranked, (r) => r.rating)
  const output = percentiles(ranked, (r) => r.plates.length)
  const aces = percentiles(ranked, bestFive)
  for (const r of ranked)
    r.goat =
      0.35 * quality.get(r.index)! +
      0.2 * output.get(r.index)! +
      0.25 * aces.get(r.index)! +
      0.2 * r.thumbscore!
  return list
}

// Inclusive, tie-aware midrank on a 0–100 scale. Equal scores receive the
// same midpoint, including the singleton or all-tied case (50).
export function percentiles(list: Racer[], value: (r: Racer) => number | null) {
  const rows = list
    .flatMap((r) => {
      const n = value(r)
      return n === null ? [] : [{ index: r.index, value: n }]
    })
    .sort((a, b) => a.value - b.value)
  const result = new Map<number, number>()
  for (let i = 0; i < rows.length;) {
    let j = i + 1
    while (j < rows.length && Math.abs(rows[j].value - rows[i].value) < 1e-8) j++
    const percentile = rows.length === 1 ? 50 : (100 * (i + j - 1)) / (2 * (rows.length - 1))
    for (let k = i; k < j; k++) result.set(rows[k].index, percentile)
    i = j
  }
  return result
}

const bestFive = (r: Racer) =>
  r.rated.length
    ? (sum(r.rated.slice(0, 5), (s) => s.score) + base * Math.max(0, 5 - r.rated.length)) / 5
    : null

export type Lens = {
  id: string
  name: string
  note: string
  // Counts start at zero. Ratings only make sense relative to each other.
  zero: boolean
  maximum?: number
  value: (r: Racer) => number | null
  show: (n: number) => string
  gap: (n: number) => string
}
const elo = {
  zero: false,
  show: whole,
  gap: (n: number) =>
    n < 0.95 ? 'less than a point' : whole(n) + (Math.round(n) === 1 ? ' point' : ' points'),
}
const count = (one: string, many: string) => ({
  zero: true,
  show: whole,
  gap: (n: number) => whole(n) + ' ' + (n === 1 ? one : many),
})
const composite = {
  zero: true,
  maximum: 100,
  show: (n: number) => n.toFixed(1),
  gap: (n: number) => (n < 0.05 ? 'less than 0.1 point' : n.toFixed(1) + ' points'),
}
export const lenses: Lens[] = [
  {
    id: 'goat',
    name: 'Plate GOAT',
    note: 'Garage 35% · Output 20% · Aces 25% · Thumbs 20%. Scores use relative percentiles, not raw totals; at least one rated plate is needed.',
    value: (r) => r.goat,
    ...composite,
  },
  {
    id: 'garage',
    name: 'Garage',
    note: 'The average Elo of all your plates, weighted by votes. Small garages start closer to 1,500.',
    value: (r) => r.rating,
    ...elo,
  },
  {
    id: 'best',
    name: 'Best plate',
    note: 'Everyone’s single highest-rated plate.',
    value: (r) => r.rated[0]?.score ?? null,
    ...elo,
  },
  {
    id: 'five',
    name: 'Aces',
    note: 'The average of your top five plates. Empty spots count as 1,500.',
    value: bestFive,
    ...elo,
  },
  {
    id: 'plates',
    name: 'Output',
    note: 'Plates spotted and entered this season.',
    value: (r) => r.plates.length || null,
    ...count('plate', 'plates'),
  },
  {
    id: 'reactions',
    name: 'Total',
    note: 'Messages reactions across all of your plates.',
    value: (r) => (r.plates.length ? r.reactions : null),
    ...count('reaction', 'reactions'),
  },
  {
    id: 'reaction-rate',
    name: 'Rate',
    note: 'Average Messages reactions per plate.',
    value: (r) => r.thumbRate,
    zero: true,
    show: (n) => n.toFixed(2),
    gap: (n) => n.toFixed(2) + ' reactions per plate',
  },
  {
    id: 'reaction-hits',
    name: 'Hits',
    note: 'Total reactions on your five most-reacted-to plates. Empty spots count as zero.',
    value: (r) => r.thumbHits,
    ...count('reaction', 'reactions'),
  },
  {
    id: 'thumbscore',
    name: 'Thumbscore',
    note: '25% Total · 25% Rate · 50% Hits, combined as percentiles. This supplies 20% of Plate GOAT.',
    value: (r) => r.thumbscore,
    ...composite,
  },
  {
    id: 'votes',
    name: 'Votes',
    note: 'Matchups judged so far.',
    value: (r) => r.votes || null,
    ...count('vote', 'votes'),
  },
  {
    id: 'taste',
    name: 'Taste',
    note: `How often your picks match everyone else’s ratings. Needs ${comparable} comparable votes.`,
    value: (r) => (r.decided >= comparable ? r.agree / r.decided : null),
    zero: true,
    show: percent,
    gap: (n) => Math.max(1, Math.round(n * 100)) + (Math.round(n * 100) > 1 ? ' points' : ' point'),
  },
]

export const thumbLenses = lenses.filter((l) =>
  ['reactions', 'reaction-rate', 'reaction-hits', 'thumbscore'].includes(l.id)
)
export const garageLens = lenses.find((l) => l.id === 'garage')!
export const thumbscoreLens = lenses.find((l) => l.id === 'thumbscore')!

export type Place = { racer: Racer; value: number | null; rank: number }
export function standings(list: Racer[], value: Lens['value']): Place[] {
  const rows = list
    .map((racer) => ({ racer, value: value(racer), rank: 0 }))
    .sort(
      (a, b) =>
        (b.value ?? -Infinity) - (a.value ?? -Infinity) || a.racer.alias.localeCompare(b.racer.alias) || 0
    )
  rows.sort((a, b) => Number(a.value === null) - Number(b.value === null))
  rows.forEach((row, i) => {
    if (row.value !== null)
      row.rank = i && Math.abs(rows[i - 1].value! - row.value) < 1e-8 ? rows[i - 1].rank : i + 1
  })
  return rows
}
// Places gained in the garage race over the last day, among garages that
// were already rated then. A newcomer never makes someone look like they fell.
export function movement(list: Racer[]) {
  const both = list.filter((r) => r.was !== null && r.rating !== null)
  const then = new Map(standings(both, (r) => r.was).map((p) => [p.racer.index, p.rank]))
  return new Map(
    standings(both, (r) => r.rating).map((p) => [p.racer.index, then.get(p.racer.index)! - p.rank])
  )
}
// The nearest person with a strictly better value.
export function chase(rows: Place[], racer: Racer) {
  const at = rows.findIndex((p) => p.racer.index === racer.index)
  const mine = rows[at]
  if (!mine || mine.value === null) return null
  for (let i = at - 1; i >= 0; i--)
    if (rows[i].rank < mine.rank) return { ahead: rows[i].racer, gap: rows[i].value! - mine.value }
  return null
}

export type Award = {
  name: string
  note: string
  value: string
  winner: Racer
  tied: number
  next?: { racer: Racer; value: string }
  plate?: string
}
export function awards(list: Racer[], board: Pick<Board, 'scores' | 'cards'>): Award[] {
  const found: Award[] = []
  function give(
    name: string,
    note: string,
    value: (r: Racer) => number | null | undefined | false,
    show: (n: number) => string,
    plate?: (r: Racer) => string | undefined
  ) {
    const rows = standings(list, (r) => {
      const n = value(r)
      return typeof n === 'number' ? n : null
    }).filter((p) => p.rank)
    if (!rows.length) return
    const next = rows.find((p) => p.rank > 1)
    found.push({
      name,
      note,
      value: show(rows[0].value!),
      winner: rows[0].racer,
      tied: rows.filter((p) => p.rank === 1).length - 1,
      next: next && { racer: next.racer, value: show(next.value!) },
      plate: plate?.(rows[0].racer),
    })
  }
  const total = board.scores.filter((s) => s.games).length
  const cut = Math.min(50, Math.ceil(total / 4))
  const quiet = (r: Racer) => {
    const silent = new Set(r.plates.filter((p) => !p.reactions).map((p) => p.id))
    return r.rated.find((s) => silent.has(s.id))
  }
  const rank = (n: number) => '#' + -n
  give('Best garage', 'Highest garage rating', (r) => r.rating, whole)
  give(
    'Pole position',
    'Owns the top plate',
    (r) => r.rated[0] && -r.rated[0].rank,
    rank,
    (r) => r.rated[0]?.id
  )
  give(
    'Deep bench',
    `Most plates in the top ${cut}`,
    (r) => r.rated.filter((s) => s.rank <= cut).length || null,
    (n) => n + (n === 1 ? ' plate' : ' plates')
  )
  give(
    'Giant slayer',
    'Won against the longest odds',
    (r) => r.upset && -r.upset.chance,
    (n) => percent(-n) + ' chance',
    (r) => r.upset?.winner
  )
  give(
    'Crowd favorite',
    'Most reactions per plate, with at least three plates',
    (r) => r.plates.length >= 3 && r.reactions > 0 && r.reactions / r.plates.length,
    (n) => n.toFixed(1) + ' each'
  )
  give(
    'Sleeper hit',
    'Best plate nobody reacted to',
    (r) => quiet(r) && -quiet(r)!.rank,
    rank,
    (r) => quiet(r)?.id
  )
  give(
    'Road tripper',
    'Plates from the most places',
    (r) => r.regions || null,
    (n) => n + (n === 1 ? ' place' : ' places')
  )
  give('Iron thumb', 'Most votes', (r) => r.votes || null, whole)
  const taste = (r: Racer) => r.decided >= comparable && r.agree / r.decided
  give('Sharp eye', 'Agrees most with the group', taste, percent)
  give(
    'Contrarian',
    'Agrees least with the group',
    (r) => {
      const t = taste(r)
      return typeof t === 'number' && -t
    },
    (n) => percent(-n)
  )
  give(
    'Own biggest fan',
    'Picks their own plate most often, with at least five chances',
    (r) => r.own[1] >= 5 && r.own[0] / r.own[1],
    percent
  )
  give(
    'On the move',
    'Biggest garage rating gain in the last day',
    (r) => r.was !== null && r.rating !== null && r.rating - r.was >= 0.5 && r.rating - r.was,
    (n) => '+' + n.toFixed(1)
  )
  return found
}

// How voters treat a garage, and how it fares against the others. A few
// results are needed before anyone gets called a fan or a rival.
export function relations(r: Racer, list: Racer[]) {
  const rate = ([w, d, n]: Person['judged'][number]) => (w + d / 2) / n
  const rank = (rows: Person['judged']) =>
    rows
      .map((tally, i) => ({ racer: list[i], tally, rate: rate(tally) }))
      .filter((x) => x.racer && x.tally[2] >= 3)
      .sort((a, b) => b.rate - a.rate || b.tally[2] - a.tally[2])
  const judges = rank(r.judged),
    rivals = rank(r.against)
  return {
    fan: judges.find((x) => x.rate > 0.5),
    critic: judges.findLast((x) => x.rate < 0.5),
    beats: rivals.find((x) => x.rate > 0.5),
    trails: rivals.findLast((x) => x.rate < 0.5),
  }
}

export function duel(a: Racer, b: Racer) {
  const chance =
    sum(a.rated, (x) => sum(b.rated, (y) => sigmoid(x.s - y.s))) / (a.rated.length * b.rated.length)
  const length = Math.min(7, a.rated.length, b.rated.length)
  const games = length % 2 ? length : length - 1
  return {
    chance,
    games,
    needed: (games + 1) / 2,
    seeds: Array.from({ length: games }, (_, i) => ({
      a: a.rated[i],
      b: b.rated[i],
      chance: sigmoid(a.rated[i].s - b.rated[i].s),
    })),
  }
}
export function series(match: ReturnType<typeof duel>, random = Math.random) {
  const wins: boolean[] = []
  for (const seed of match.seeds) {
    wins.push(random() < seed.chance)
    if (wins.filter(Boolean).length === match.needed || wins.filter((w) => !w).length === match.needed) break
  }
  return wins
}
