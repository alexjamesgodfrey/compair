import config from '../config/competition.ts'
import { sql, many, requireThat, closed } from './core.ts'
import { fit, pair, pick, sigmoid } from './model.ts'
import type { Vote, Hold } from './model.ts'
import type { Member, Season } from './types.ts'

export const watermark =
  "SELECT coalesce(max(id),0) FROM events WHERE kind IN('choice','undo','exclude','restore') AND year=?"
export const votesQuery =
  'SELECT id,voter,at,a,b,winner,duration,probability,aid FROM live_votes WHERE year=? ORDER BY id'
export const idsQuery = 'SELECT id FROM entries WHERE live=1 AND year=? ORDER BY id'

const depth = 3

// Take one coherent view of the ledger. Previews count only as temporary
// reservations, never as decisions or as pairs the voter has already seen.
export async function schedule(db: D1Database, s: Season, v: string, now: number) {
  const y = s.year
  const [catalog, active, held, history, own, restricted, provenance, pending, replay] = await db.batch<
    Record<string, unknown>
  >([
    // Pair by the uploader of the photo that the ballot actually displays.
    // The separate self-vote check below still covers every alternate shot.
    sql(
      db,
      `SELECT e.id,(SELECT u.owner FROM shots sh JOIN uploads u ON u.id=sh.upload
        WHERE sh.entry=e.id AND sh.approved=1 ORDER BY sh.ordinal,sh.id LIMIT 1) uploader
       FROM entries e WHERE e.live=1 AND e.year=? ORDER BY e.id`,
      y
    ),
    sql(db, votesQuery, y),
    sql(db, 'SELECT aid,lo,hi,voter FROM current_holds WHERE year=? AND expires>?', y, now),
    sql(
      db,
      "SELECT a,b FROM events WHERE year=? AND voter=? AND kind='assign' AND replay_of IS NULL ORDER BY id",
      y,
      v
    ),
    sql(
      db,
      'SELECT DISTINCT entry FROM shots s JOIN uploads u ON u.id=s.upload WHERE u.year=? AND u.owner=?',
      y,
      v
    ),
    sql(db, 'SELECT 1 FROM excluded WHERE year=? AND voter=?', y, v),
    sql(
      db,
      'SELECT (' +
        watermark +
        ') mark,s.id,s.cutoff FROM seasons y LEFT JOIN snapshots s ON y.current_snapshot=s.id WHERE y.year=?',
      y,
      y
    ),
    sql(db, 'SELECT lo,hi,voter FROM upcoming WHERE year=? AND expires>? ORDER BY seq', y, now),
    sql(
      db,
      `SELECT id,a,b FROM eligible_replays WHERE year=? AND voter=? ORDER BY priority DESC LIMIT 1`,
      y,
      v
    ),
  ])
  requireThat(!restricted.results.length, 403, 'Voting is unavailable for this account.')
  const ids = catalog.results.map((r) => String(r.id)),
    uploaders = new Map(
      catalog.results.filter((r) => r.uploader).map((r) => [String(r.id), String(r.uploader)])
    ),
    votes = active.results as unknown as Vote[],
    mine = history.results as unknown as { a: string; b: string }[],
    authored = new Set(own.results.map((r) => String(r.entry))),
    seen = new Set(mine.map((r) => pair(r.a, r.b))),
    valid = new Set(ids),
    holds = held.results as unknown as (Hold & { aid: string })[],
    reserved = new Set(holds.map((r) => pair(r.lo, r.hi))),
    previews = (pending.results as unknown as Hold[]).filter((r) => valid.has(r.lo) && valid.has(r.hi)),
    queue = previews.filter(
      (r) =>
        r.voter === v &&
        !authored.has(r.lo) &&
        !authored.has(r.hi) &&
        !reserved.has(pair(r.lo, r.hi)) &&
        !seen.has(pair(r.lo, r.hi))
    ),
    final = s.closes - now <= config.ranking.finalHours * 3600000
  let model: ReturnType<typeof fit> | undefined
  function select(reservations: Hold[]) {
    model ??= fit(ids, votes)
    return pick(ids, votes, reservations, mine, authored, final, Math.random, model, uploaders)
  }
  function promote() {
    const back = replay.results[0] as { id: number; a: string; b: string } | undefined
    if (!back && !queue.length)
      return select([...holds, ...previews]) ?? (previews.length ? select(holds) : null)
    // Keep the original orientation on undo. Never count the displaced ballot
    // as a new vote. Recompute its prediction at the new ledger watermark.
    const [a, b] = back
      ? [back.a, back.b]
      : Math.random() < 0.5
        ? [queue[0].lo, queue[0].hi]
        : [queue[0].hi, queue[0].lo]
    const scores = fit(ids, votes, [], false).scores
    return {
      a,
      b,
      probability: sigmoid(scores.find((x) => x.id === a)!.s - scores.find((x) => x.id === b)!.s),
      phase: back ? 'replay' : 'preview',
      replay: back?.id,
    }
  }
  function fill() {
    const proposed: Hold[] = []
    const reservations: Hold[] = [...holds, ...previews]
    // Existing previews will be displayed before the new ones. Include
    // them in the sequence even when only the last slot needs refilling.
    for (const { lo, hi } of queue) mine.push({ a: lo, b: hi })
    for (let i = queue.length; i < depth; i++) {
      const x = select(reservations)
      if (!x) break
      const [lo, hi] = [x.a, x.b].sort()
      const slot = { lo, hi, voter: v }
      proposed.push(slot)
      reservations.push(slot)
      mine.push(x)
    }
    return proposed
  }
  return { promote, fill, holds, source: provenance.results[0] }
}

export async function ahead(db: D1Database, s: Season, m: Member, aid: unknown) {
  requireThat(!closed(s), 409, 'Voting has closed.')
  requireThat(typeof aid === 'string' && aid.length === 36)
  const now = Date.now(),
    y = s.year,
    v = m.id
  const plan = await schedule(db, s, v, now)
  if (!plan.holds.some((h) => h.voter === v && h.aid === aid)) return { crops: [] }
  const additions = plan.fill()
  if (additions.length) {
    // Check the anchor and cap again at write time for overlapping tabs.
    const t = Date.now()
    await db.batch([
      sql(db, 'DELETE FROM upcoming WHERE expires<=?', t),
      ...additions.map(({ lo, hi }) =>
        sql(
          db,
          `INSERT OR IGNORE INTO upcoming(year,voter,lo,hi,expires)
      SELECT h.year,h.voter,?,?,h.expires FROM current_holds h
      WHERE h.aid=? AND h.voter=? AND h.year=? AND h.expires>?
      AND (SELECT count(*) FROM upcoming q WHERE q.year=h.year AND q.voter=h.voter)<?
      AND NOT EXISTS(SELECT 1 FROM current_holds x WHERE x.year=h.year AND x.lo=? AND x.hi=? AND x.expires>?)
      AND NOT EXISTS(SELECT 1 FROM shots sh JOIN uploads u ON u.id=sh.upload WHERE u.owner=h.voter AND sh.entry IN (?,?))`,
          lo,
          hi,
          aid,
          v,
          y,
          t,
          depth,
          lo,
          hi,
          t,
          lo,
          hi
        )
      ),
    ])
  }
  const rows = await many<{ first: string; second: string }>(
    db,
    `SELECT
    (SELECT id FROM shots WHERE entry=q.lo AND approved=1 ORDER BY ordinal,id LIMIT 1) AS first,
    (SELECT id FROM shots WHERE entry=q.hi AND approved=1 ORDER BY ordinal,id LIMIT 1) AS second
    FROM upcoming q JOIN current_holds h ON h.year=q.year AND h.voter=q.voter
    WHERE h.aid=? AND q.year=? AND q.voter=? AND h.expires>? AND q.expires>?
    ORDER BY q.seq LIMIT ?`,
    aid,
    y,
    v,
    Date.now(),
    Date.now(),
    depth
  )
  return { crops: rows.flatMap((r) => (r.first && r.second ? [r.first, r.second] : [])) }
}
