// The same fit and scheduler used by the Worker. No private catalog or credentials.
import { Worker, parentPort, isMainThread } from 'node:worker_threads'
import { availableParallelism } from 'node:os'
import { writeFileSync, mkdirSync, existsSync, readFileSync, renameSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fit, pick, sigmoid, flags, sensitivity, pair, POLICY, MODEL } from '../src/model.ts'
import assert from 'node:assert/strict'
const count = 195,
  stops = [130, 450, 1300, 2600],
  modes = ['Shared', 'Individual', 'Skewed', 'Fatigue', 'Coordinated']
const ids = Array.from({ length: count }, (_, i) => String(i).padStart(3, '0'))
const uploaders = new Map(ids.map((id, i) => [id, 'v' + (i % 13)]))
const rand = (s) => () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
const gaussian = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r())
const root = '.cache/benchmark',
  stamp = createHash('sha256')
    .update(readFileSync('src/model.ts'))
    .update(JSON.stringify(JSON.parse(readFileSync('config/competition.json', 'utf8')).ranking))
    .update(readFileSync(new URL(import.meta.url)))
    .digest('hex')
    .slice(0, 12)
const path = (i) => root + '/' + stamp + '-' + i + '.json'
const mean = (x) => x.reduce((a, b) => a + b, 0) / x.length
const stderr = (x) => Math.sqrt(mean(x.map((a) => (a - mean(x)) ** 2)) / Math.max(1, x.length - 1))
function simulate(index, mode, adaptive) {
  const input = rand(49513 + 7919 * index),
    strategy = rand(8811 + 7919 * index),
    decide = rand(4221 + 7919 * index)
  const truth = ids.map(() => gaussian(input)),
    best = ids
      .slice()
      .sort((a, b) => truth[Number(b)] - truth[Number(a)])
      .slice(0, 10)
  const target = ids.slice().sort((a, b) => truth[Number(b)] - truth[Number(a)])[50]
  const mixed = mode !== 'Shared',
    skew = mode === 'Skewed',
    attack = mode === 'Coordinated',
    fatigue = mode === 'Fatigue'
  const profiles = [],
    seat = [],
    votes = [],
    holds = [],
    out = []
  let skips = 0,
    dropped = 0,
    clock = 0
  function profile(i) {
    profiles[i] = {
      bias: ids.map(() => (mixed ? 0.55 * gaussian(input) : 0)),
      own: new Set(ids.filter((_, k) => i < 13 && k % 13 === i)),
      pairs: new Set(),
      history: [],
      n: 0,
    }
  }
  for (let i = 0; i < 13; i++) profile(i)
  let cursor = 0
  while (seat.length < stops.at(-1) + 500) {
    if (skew) {
      const u = cursor++
      if (!profiles[u]) profile(u)
      const n = [1, 1, 2, 3, 5, 10, 20, 50, 100][Math.floor(input() * 9)]
      for (let i = 0; i < n; i++) seat.push(u)
    } else seat.push(attack && input() < 0.34 ? Math.floor(input() * 2) : Math.floor(input() * 13))
  }
  cursor = 0
  const top = (s) =>
    s
      .filter((x) => x.games)
      .slice(0, 10)
      .map((x) => x.id)
  const recovered = (s) => top(s).filter((x) => best.includes(x)).length
  while (votes.length < stops.at(-1)) {
    const u = seat[cursor++],
      p = profiles[u],
      voter = 'v' + u
    const finalDay = votes.length >= stops.at(-1) * 0.85
    // A second outstanding reservation can occasionally be abandoned.
    for (let i = holds.length - 1; i >= 0; i--)
      if (holds[i].release <= clock || holds[i].voter === voter) holds.splice(i, 1)
    let a, b
    if (adaptive) {
      const item = pick(ids, votes, holds, p.history, p.own, finalDay, strategy, undefined, uploaders)
      assert(item)
      a = item.a
      b = item.b
    } else {
      do {
        a = ids[Math.floor(strategy() * count)]
        b = ids[Math.floor(strategy() * count)]
      } while (
        a === b ||
        p.own.has(a) ||
        p.own.has(b) ||
        p.pairs.has(pair(a, b)) ||
        holds.some((h) => pair(h.lo, h.hi) === pair(a, b))
      )
    }
    assert(
      !p.pairs.has(pair(a, b)) &&
        !p.own.has(a) &&
        !p.own.has(b) &&
        !holds.some((h) => pair(h.lo, h.hi) === pair(a, b))
    )
    p.history.push({ a, b })
    p.pairs.add(pair(a, b))
    clock++
    const interrupted = decide()
    if (interrupted < 0.021) {
      holds.push({ lo: a < b ? a : b, hi: a < b ? b : a, voter, release: clock + 6 })
      dropped++
      continue
    }
    if (interrupted < 0.047) {
      skips++
      continue
    }
    const diff = truth[Number(a)] - truth[Number(b)] + p.bias[Number(a)] - p.bias[Number(b)]
    const probability = sigmoid(fatigue ? diff / (1 + p.n / 100) + 0.38 : diff)
    assert(Number.isFinite(probability) && probability > 0 && probability < 1)
    let winner = decide() < probability ? a : b
    // Coordinating voters always boost a middle-ranked plate and downvote true contenders.
    if (attack && u < 2) {
      if ([a, b].includes(target)) winner = target
      else if (best.includes(a) !== best.includes(b)) winner = best.includes(a) ? b : a
    }
    votes.push({
      id: clock,
      a,
      b,
      voter,
      winner,
      at: clock * 2800,
      aid: 'a' + clock,
      duration: 1700,
      probability: 0.5,
    })
    p.n++
    if (!stops.includes(votes.length)) continue
    const m = fit(ids, votes)
    const row = {
      index,
      mode,
      policy: adaptive ? 'Adaptive' : 'Uniform',
      n: votes.length,
      recovered: recovered(m.scores),
      unseen: m.scores.filter((x) => !x.games).length,
      provisional: m.scores.filter((x) => x.provisional).length,
      first: Number(best[0] === m.scores[0].id),
      voters: profiles.filter((x) => x.n > 0).length,
      skips,
      dropped,
    }
    const voters = new Set(votes.map((v) => v.voter))
    const notes = new Map([...voters].map((id) => [id, flags(votes, id)]))
    const reviews = [...voters].filter((id) => notes.get(id).length > 0)
    row.patternShare =
      [...notes.values()].filter((row) => row.some((note) => note.startsWith('Shared pattern'))).length /
      voters.size
    row.reviewShare = reviews.length / voters.size
    if (attack) {
      const clean = fit(
        ids,
        votes.filter((v) => v.voter !== 'v0' && v.voter !== 'v1')
      )
      const rev = fit(ids, votes.slice().reverse())
      assert.deepEqual(rev.scores, m.scores)
      row.restored = recovered(clean.scores)
      row.influence = sensitivity(ids, votes, m.scores, 'v0').maxPoints
      row.detected = Number(['v0', 'v1'].some((v) => reviews.includes(v)))
      row.uninvolved = reviews.filter((v) => v !== 'v0' && v !== 'v1').length / Math.max(1, voters.size - 2)
    }
    out.push(row)
  }
  return out
}
if (!isMainThread) {
  parentPort.on('message', (i) => {
    const batch = modes.flatMap((mode) => [true, false].flatMap((adaptive) => simulate(i, mode, adaptive)))
    writeFileSync(path(i) + '.tmp', JSON.stringify(batch))
    renameSync(path(i) + '.tmp', path(i))
    parentPort.postMessage(i)
  })
} else {
  mkdirSync(root, { recursive: true })
  const n = Number(process.argv[2] || 48),
    parallel = Math.min(availableParallelism(), Number(process.argv[3] || 4), n)
  const pending = Array.from({ length: n }, (_, i) => i).filter((i) => !existsSync(path(i)))
  await Promise.all(
    Array.from(
      { length: parallel },
      () =>
        new Promise((resolve, reject) => {
          const w = new Worker(new URL(import.meta.url), { workerData: stamp })
          w.on('error', reject)
          function advance() {
            const i = pending.shift()
            if (i === undefined) {
              w.terminate().then(resolve)
              return
            }
            w.postMessage(i)
          }
          w.on('message', (i) => {
            console.log('Seed', i + 1, 'of', n, 'complete')
            advance()
          })
          advance()
        })
    )
  )
  const result = Array.from({ length: n }, (_, i) => JSON.parse(readFileSync(path(i)))).flat()
  const summary = []
  for (const mode of modes)
    for (const step of stops)
      for (const policy of ['Adaptive', 'Uniform']) {
        const set = result.filter((r) => r.n === step && r.mode === mode && r.policy === policy)
        const fields = Object.keys(set[0]).slice(4)
        summary.push({
          mode,
          n: step,
          policy,
          ...Object.fromEntries(fields.map((k) => [k, +mean(set.map((x) => x[k])).toFixed(3)])),
          se: +stderr(set.map((x) => x.recovered)).toFixed(3),
        })
      }
  mkdirSync('docs', { recursive: true })
  writeFileSync(
    'docs/benchmark.json',
    JSON.stringify({ seasons: n, entries: count, model: MODEL, policy: POLICY, summary }, null, 2) + '\n'
  )
  console.table(summary.filter((x) => x.n === 1300))
}
