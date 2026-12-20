import config from '../config/competition.ts'
const settings = config.ranking
const precision = 1 / settings.priorSD ** 2
export const previousModel = 'bradley-terry-map/2'
export const MODEL = 'bradley-terry-map/3',
  POLICY = 'coverage-information/5',
  TOL = settings.tolerance
export const factor = settings.scale / Math.LN10
export const sigmoid = (x: number) => (x < 0 ? Math.exp(x) / (1 + Math.exp(x)) : 1 / (1 + Math.exp(-x)))
export const softplus = (x: number) => Math.max(0, x) + Math.log1p(Math.exp(-Math.abs(x)))
export type Vote = {
  id: number
  voter: string
  a: string
  b: string
  winner: string | null
  at: number
  duration: number
  probability: number
  aid: string
  delta_a?: number
  delta_b?: number
}
export type Score = {
  id: string
  s: number
  score: number
  sd: number
  wins: number
  draws: number
  games: number
  voters: number
  rank: number
  provisional: boolean
  change: number
}
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const vec = (n: number) => new Float64Array(n)
const matrix = (n: number) => Array.from({ length: n }, () => vec(n))
export const loser = (v: Vote) => (v.a === v.winner ? v.b : v.a)
// H = I + a weighted graph Laplacian. Factor once, solve Hx=e_i for all i.
function invert(H: Float64Array[]) {
  const n = H.length,
    L = matrix(n),
    inv = matrix(n)
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let t = H[i][j]
      for (let k = 0; k < j; k++) t -= L[i][k] * L[j][k]
      L[i][j] = i === j ? Math.sqrt(t) : t / L[j][j]
    }
  }
  for (let i = 0; i < n; i++) {
    const y = vec(n)
    for (let j = i; j < n; j++) {
      let t = Number(j === i)
      for (let k = i; k < j; k++) t -= L[j][k] * y[k]
      y[j] = t / L[j][j]
    }
    for (let j = n - 1; j >= i; j--) {
      let t = y[j]
      for (let k = j + 1; k < n; k++) t -= L[k][j] * inv[i][k]
      inv[j][i] = inv[i][j] = t / L[j][j]
    }
  }
  return inv
}
export function fit(ids: string[], votes: Vote[], previous: Score[] = [], uncertainty = true) {
  const names = ids.slice().sort(compare),
    n = names.length,
    ix = new Map(names.map((id, i) => [id, i]))
  if (ix.size !== n) throw Error('Duplicate entry')
  const games = vec(n),
    wins = vec(n),
    draws = vec(n),
    voters = names.map(() => new Set<string>())
  const groups = new Map<number, number>()
  // A draw supplies half the likelihood in each direction. It is one
  // observation for the Hessian, coverage and voter counts, and zero wins.
  function add(i: number, j: number, weight: number) {
    const key = i * n + j
    groups.set(key, (groups.get(key) || 0) + weight)
  }
  for (const v of votes) {
    const i = ix.get(v.a),
      j = ix.get(v.b)
    if (i == null || j == null || i === j || (v.winner !== null && v.winner !== v.a && v.winner !== v.b))
      throw Error('Invalid outcome')
    games[i]++
    games[j]++
    voters[i].add(v.voter)
    voters[j].add(v.voter)
    if (v.winner === null) {
      draws[i]++
      draws[j]++
      add(i, j, 0.5)
      add(j, i, 0.5)
    } else {
      const first = v.winner === v.a
      wins[first ? i : j]++
      add(first ? i : j, first ? j : i, 1)
    }
  }
  const pairs = [...groups].sort((a, b) => a[0] - b[0]).map(([k, c]) => [Math.floor(k / n), k % n, c])
  // Minimize the negative log posterior by damped Newton steps. Use the
  // graph Laplacian directly for conjugate gradients (no dense factor per step).
  const s = vec(n),
    g = vec(n),
    diag = vec(n),
    step = vec(n),
    r = vec(n),
    dir = vec(n),
    q = vec(n)
  const edges = pairs.length,
    weight = vec(edges),
    left = new Int32Array(edges),
    right = new Int32Array(edges),
    mass = vec(edges)
  pairs.forEach(([a, b, c], k) => {
    left[k] = a
    right[k] = b
    mass[k] = c
  })
  let iteration = 0,
    residual = 0,
    objective = 0
  for (; iteration < 128; iteration++) {
    diag.fill(precision)
    objective = 0
    for (let i = 0; i < n; i++) {
      g[i] = -precision * s[i]
      objective += 0.5 * precision * s[i] * s[i]
    }
    for (let k = 0; k < edges; k++) {
      const i = left[k],
        j = right[k],
        c = mass[k],
        diff = s[j] - s[i],
        p = sigmoid(diff),
        w = c * p * (1 - p)
      weight[k] = w
      objective += c * softplus(diff)
      g[i] += c * p
      g[j] -= c * p
      diag[i] += w
      diag[j] += w
    }
    residual = 0
    for (let i = 0; i < n; i++) residual = Math.max(residual, Math.abs(g[i]))
    if (residual < TOL) break
    step.fill(0)
    let energy = 0
    for (let i = 0; i < n; i++) {
      r[i] = g[i]
      dir[i] = g[i] / diag[i]
      energy += r[i] * dir[i]
    }
    const target = energy * Math.min(1e-4, residual * residual)
    for (let solve = 0; solve < 2 * n && energy > target; solve++) {
      for (let i = 0; i < n; i++) q[i] = precision * dir[i]
      for (let k = 0; k < edges; k++) {
        const a = left[k],
          b = right[k],
          v = weight[k] * (dir[a] - dir[b])
        q[a] += v
        q[b] -= v
      }
      let denom = 0
      for (let i = 0; i < n; i++) denom += dir[i] * q[i]
      const scale = energy / denom
      let next = 0
      for (let i = 0; i < n; i++) {
        step[i] += scale * dir[i]
        r[i] -= scale * q[i]
        next += (r[i] * r[i]) / diag[i]
      }
      for (let i = 0; i < n; i++) dir[i] = r[i] / diag[i] + (next / energy) * dir[i]
      energy = next
    }
    let len = 1
    while (len > 1 / 4096 && residual > 1e-4) {
      let next = 0
      for (let i = 0; i < n; i++) next += 0.5 * precision * (s[i] + len * step[i]) ** 2
      for (let k = 0; k < edges; k++)
        next += mass[k] * softplus(s[right[k]] - s[left[k]] + len * (step[right[k]] - step[left[k]]))
      if (next <= objective) break
      len *= 0.5
    }
    for (let i = 0; i < n; i++) s[i] += len * step[i]
  }
  if (!(residual < TOL)) throw Error('Solver failed to converge')
  const cov = uncertainty ? matrix(n) : []
  if (uncertainty) {
    // Disconnected components are independent. This also keeps the first
    // few hundred assignments cheap when almost every component is tiny.
    const roots = Array.from({ length: n }, (_, k) => k)
    function find(k: number) {
      while (roots[k] !== k) {
        roots[k] = roots[roots[k]]
        k = roots[k]
      }
      return k
    }
    for (let i = 0; i < n; i++) cov[i][i] = diag[i]
    for (let k = 0; k < edges; k++) {
      const a = left[k],
        b = right[k]
      roots[find(a)] = find(b)
      cov[a][b] -= weight[k]
      cov[b][a] -= weight[k]
    }
    const clusters = new Map<number, number[]>()
    for (let k = 0; k < n; k++) {
      const parent = find(k)
      let group = clusters.get(parent)
      if (!group) {
        group = []
        clusters.set(parent, group)
      }
      group.push(k)
    }
    for (const group of clusters.values()) {
      if (group.length < 2) continue
      const sub = group.length === n ? cov : group.map((i) => Float64Array.from(group, (j) => cov[i][j]))
      const inverse = invert(sub)
      for (let i = 0; i < group.length; i++) {
        const row = cov[group[i]]
        if (group.length === n) row.set(inverse[i])
        else for (let j = 0; j < group.length; j++) row[group[j]] = inverse[i][j]
      }
    }
  }
  const prev = new Map(previous.map((r) => [r.id, r.score]))
  const scores = names
    .map((id, i) => {
      const score = settings.base + factor * s[i]
      return {
        id,
        s: s[i],
        score,
        sd: uncertainty ? Math.sqrt(cov[i][i]) * factor : NaN,
        wins: wins[i],
        draws: draws[i],
        games: games[i],
        voters: voters[i].size,
        rank: 0,
        provisional: games[i] < settings.provisionalGames || voters[i].size < settings.provisionalVoters,
        change: score - (prev.get(id) ?? settings.base),
      }
    })
    .sort((a, b) => Number(!a.games) - Number(!b.games) || b.s - a.s || compare(a.id, b.id))
  for (let i = 0; i < n; i++)
    scores[i].rank = !scores[i].games
      ? 0
      : i && Math.abs(scores[i].score - scores[scores[i - 1].rank - 1].score) < settings.tiePoints
        ? scores[i - 1].rank
        : i + 1
  const variance = (a: string, b: string) => {
    if (!uncertainty) throw Error('Fit did not request covariance')
    const i = ix.get(a)!,
      j = ix.get(b)!
    return cov[i][i] + cov[j][j] - 2 * cov[i][j]
  }
  return {
    scores,
    variance,
    meta: {
      version: MODEL,
      solver: 'Newton-PCG',
      prior: settings.priorSD,
      settings,
      tolerance: TOL,
      iteration,
      residual,
      objective,
      policy: POLICY,
    },
  }
}
export type Hold = { voter: string; lo: string; hi: string }
export const pair = (a: string, b: string) => (a < b ? a + '|' + b : b + '|' + a)
export function pick(
  ids: string[],
  votes: Vote[],
  holds: Hold[],
  mine: { a: string; b: string }[],
  uploaders: ReadonlyMap<string, string>,
  finalDay: boolean,
  rand: () => number = Math.random,
  model = fit(ids, votes)
) {
  const n = ids.length,
    ix = new Map(ids.map((id, i) => [id, i]))
  const pending = vec(n),
    seen = vec(n),
    blocked = new Uint8Array(n * n)
  const parents = Int32Array.from({ length: n }, (_, i) => i)
  function root(i: number) {
    while (parents[i] !== i) {
      parents[i] = parents[parents[i]]
      i = parents[i]
    }
    return i
  }
  for (const { a, b } of votes) parents[root(ix.get(a)!)] = root(ix.get(b)!)
  for (const { lo, hi } of holds) {
    const a = ix.get(lo)!,
      b = ix.get(hi)!
    pending[a]++
    pending[b]++
    blocked[a * n + b] = blocked[b * n + a] = 1
    parents[root(a)] = root(b)
  }
  for (const game of mine) {
    const a = ix.get(game.a)!,
      b = ix.get(game.b)!
    seen[a]++
    seen[b]++
    blocked[a * n + b] = blocked[b * n + a] = 1
  }
  const last = mine.at(-1),
    previous = mine.at(-2),
    recentEntries = new Set([last?.a, last?.b, previous?.a, previous?.b])
  const appeared = (uploader: string, game: (typeof mine)[number] | undefined) =>
    !!game && (uploaders.get(game.a) === uploader || uploaders.get(game.b) === uploader)
  // Use a sliding round so crossing the rankings screen never resets the mix.
  // Base the target on distinct entries, including any that belong to the
  // voter. A contributor with one entry still has room for one appearance.
  const catalogShare = new Map<string, number>()
  const appearances = new Map<string, number>()
  for (const id of ids) {
    const who = uploaders.get(id)
    if (who) catalogShare.set(who, (catalogShare.get(who) ?? 0) + 1)
  }
  for (const game of mine.slice(Math.max(0, mine.length + 1 - config.unlock))) {
    for (const id of [game.a, game.b]) {
      const who = uploaders.get(id)
      if (who) appearances.set(who, (appearances.get(who) ?? 0) + 1)
    }
  }
  function excess(who?: string) {
    if (!who) return 0
    const target = Math.ceil((2 * config.unlock * (catalogShare.get(who) ?? 0)) / n)
    return Math.max(0, (appearances.get(who) ?? 0) + 1 - target)
  }
  const explore = (votes.length + holds.length + 1) % settings.exploreEvery === 0
  const podium = model.scores[2]?.score ?? settings.base,
    ten = model.scores[9]?.score ?? settings.base
  // Everyone gets the same pool, including photos they submitted. Uploader
  // identity is used only to vary matchups, never to adjust a rating.
  const rows = model.scores.map((r) => {
    const i = ix.get(r.id)!,
      degree = r.games + pending[i],
      uploader = uploaders.get(r.id),
      recent = uploader !== undefined && appeared(uploader, last)
    const boundary =
      Math.exp(-Math.abs(r.score - podium) / (r.sd + 10)) +
      0.8 * Math.exp(-Math.abs(r.score - ten) / (r.sd + 10))
    return {
      r,
      i,
      degree,
      boundary,
      uploader,
      thirdInRow: Number(recent && appeared(uploader, previous)),
      recentEntry: Number(recentEntries.has(r.id)),
      component: root(i),
      discount: 0.2 * seen[i] + 0.6 * pending[i],
      coverage:
        (degree < settings.provisionalGames ? 1 + settings.provisionalGames - degree : 0) +
        2 / (degree + 1) +
        1 / (1 + r.voters),
      bias:
        (!degree ? 80 : 0) -
        0.38 * pending[i] -
        1.5 * excess(uploader) -
        0.4 * Number(recent) -
        0.32 * Number(last?.a === r.id || last?.b === r.id) -
        0.06 * seen[i],
    }
  })
  let bestRepeatPenalty = Infinity,
    best = -Infinity,
    choice: null | { a: string; b: string; probability: number; phase: string } = null
  const fresh = rows.some((x) => x.degree === 0),
    cover = rows.some((x) => x.degree < settings.provisionalGames)
  const phase = fresh
    ? 'discovery'
    : explore
      ? 'explore'
      : cover
        ? 'coverage'
        : finalDay
          ? 'finals'
          : 'information'
  for (let i = 0; i < rows.length; i++) {
    const x = rows[i]
    for (let j = i + 1; j < rows.length; j++) {
      const y = rows[j]
      if (blocked[x.i * n + y.i]) continue
      // A pair has at most two repeats per criterion. Base three orders
      // these preferences without ever exhausting a small contest early.
      const sameUploader = x.uploader !== undefined && x.uploader === y.uploader
      const penalty =
        9 * Number(sameUploader) + 3 * (x.thirdInRow + y.thirdInRow) + x.recentEntry + y.recentEntry
      if (penalty > bestRepeatPenalty) continue
      let score = (x.component !== y.component ? 24 : 0) + x.bias + y.bias
      if (cover || explore) score += x.coverage + y.coverage
      const p = sigmoid(x.r.s - y.r.s),
        info = Math.log1p(p * (1 - p) * model.variance(x.r.id, y.r.id))
      score +=
        (info *
          (1 +
            (finalDay ? settings.finalBoundaryWeight : settings.boundaryWeight) *
              (x.boundary + y.boundary))) /
        (1 + x.discount + y.discount)
      score += rand() * 0.025
      if (penalty < bestRepeatPenalty || score > best) {
        bestRepeatPenalty = penalty
        best = score
        const reverse = rand() < 0.5
        choice = {
          a: reverse ? y.r.id : x.r.id,
          b: reverse ? x.r.id : y.r.id,
          probability: reverse ? 1 - p : p,
          phase,
        }
      }
    }
  }
  return choice
}
export function sensitivity(ids: string[], votes: Vote[], scores: Score[], who: string) {
  const reduced = fit(
    ids,
    votes.filter((x) => x.voter !== who),
    [],
    false
  ).scores
  const base = new Map(scores.map((r) => [r.id, r]))
  return {
    maxPoints: Math.max(0, ...reduced.map((r) => Math.abs(r.score - base.get(r.id)!.score))),
    podium: reduced.filter((r) => r.rank > 0 && r.rank <= 3).map((r) => r.id),
  }
}
export function flags(votes: Vote[], who: string) {
  const own = votes.filter((v) => v.voter === who).sort((a, b) => a.at - b.at)
  const hits: string[] = [],
    picks = new Map<string, number>(),
    peers = new Map<string, [number, number]>()
  const choices = new Map(own.filter((v) => v.winner !== null).map((v) => [pair(v.a, v.b), v.winner]))
  if (own.filter((v) => v.duration < 320).length >= 3) hits.push('Repeated sub-320 ms responses')
  if (own.some((v, i) => i >= 9 && v.at - own[i - 9].at < 9000)) hits.push('Ten votes in under nine seconds')
  for (const v of own) if (v.winner !== null) picks.set(v.winner, (picks.get(v.winner) || 0) + 1)
  let support = 0
  for (const n of picks.values()) support = Math.max(support, n)
  if (own.length >= 10 && support / own.length > 0.45) hits.push('Concentrated support')
  const turnout = new Set(votes.map((v) => v.voter)).size
  if (
    turnout >= 8 &&
    own.length >= 24 &&
    own.length / votes.length >= 0.18 &&
    own.length * turnout > votes.length * 2
  )
    hits.push('Large share of all choices')
  if (own.length >= 30 && turnout >= 4) {
    // Two voters can support the same plates without seeing identical pairs.
    // Compare each against the rest of the group, excluding both from the reference.
    const byMember = new Map<string, Map<string, number>>(),
      all = new Map<string, number>()
    for (const v of votes) {
      if (v.winner === null) continue
      let record = byMember.get(v.voter)
      if (!record) {
        record = new Map()
        byMember.set(v.voter, record)
      }
      const lost = loser(v)
      record.set(v.winner, (record.get(v.winner) ?? 0) + 1)
      record.set(lost, (record.get(lost) ?? 0) - 1)
      all.set(v.winner, (all.get(v.winner) ?? 0) + 1)
      all.set(lost, (all.get(lost) ?? 0) - 1)
    }
    const mine = byMember.get(who) ?? new Map<string, number>()
    for (const [id, record] of byMember) {
      if (id === who) continue
      let unusual = 0,
        compared = 0
      for (const [plate, value] of record) {
        const me = mine.get(plate) ?? 0,
          others = all.get(plate)! - me - value
        if (Math.abs(value) < 3 || Math.abs(me) < 3 || Math.abs(others) < 4) continue
        compared++
        if (value * me > 0 && value * others < 0) unusual++
      }
      if (unusual >= 4 && unusual * 3 >= compared) {
        hits.push('Shared pattern across different matchups')
        break
      }
    }
  }
  for (const v of votes)
    if (v.winner !== null && v.voter !== who && choices.has(pair(v.a, v.b))) {
      const row = peers.get(v.voter) ?? [0, 0]
      row[0]++
      row[1] += Number(choices.get(pair(v.a, v.b)) === v.winner)
      peers.set(v.voter, row)
    }
  if ([...peers.values()].some(([n, k]) => n >= 12 && k / n > 0.95))
    hits.push('High agreement on shared pairs')
  return hits
}
