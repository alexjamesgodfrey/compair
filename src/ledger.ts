import config from '../config/competition.ts'
import { sql, one, many, uid, requireThat, closed, Problem } from './core.ts'
import { fit, pick, POLICY, MODEL } from './model.ts'
import type { Vote, Score, Hold } from './model.ts'
import type { Assignment, Member, Season, Snapshot } from './types.ts'
export const watermark =
  "SELECT coalesce(max(id),0) FROM events WHERE kind IN('choice','undo','exclude','restore') AND year=?"
export const countVotes = async (db: D1Database, y: number, voter: string) =>
  Number(
    (await sql(db, 'SELECT count(*) AS n FROM live_votes WHERE year=? AND voter=?', y, voter).first('n')) || 0
  )
export const votesQuery =
  'SELECT id,voter,at,a,b,winner,duration,probability,aid FROM live_votes WHERE year=? ORDER BY id'
export const idsQuery = 'SELECT id FROM entries WHERE live=1 AND year=? ORDER BY id'
export async function ballot(db: D1Database, s: Season, m: Member) {
  requireThat(!closed(s), 409, 'Voting has closed.')
  const y = s.year,
    v = m.id
  for (let attempt = 0; attempt < 7; attempt++) {
    const now = Date.now()
    let event = await one<Assignment>(
      db,
      "SELECT e.* FROM holds h JOIN events e ON e.aid=h.aid AND e.kind='assign' WHERE h.year=? AND h.voter=? AND h.expires>?",
      y,
      v,
      now + 500
    )
    if (!event) {
      const [catalog, active, held, history, own, restricted, provenance] = await db.batch<
        Record<string, unknown>
      >([
        sql(db, idsQuery, y),
        sql(db, votesQuery, y),
        sql(db, 'SELECT lo,hi,voter FROM holds WHERE year=? AND expires>?', y, now),
        sql(db, "SELECT a,b FROM events WHERE year=? AND voter=? AND kind='assign' ORDER BY id", y, v),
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
      ])
      requireThat(!restricted.results.length, 403, 'Voting is unavailable for this account.')
      const ids = catalog.results.map((r) => String(r.id))
      const x = pick(
        ids,
        active.results as unknown as Vote[],
        held.results as unknown as Hold[],
        history.results as unknown as { a: string; b: string }[],
        new Set(own.results.map((r) => String(r.entry))),
        s.closes - now <= config.ranking.finalHours * 3600000
      )
      if (!x) return { done: true }
      const aid = uid(),
        source = provenance.results[0]
      try {
        event = await one<Assignment>(
          db,
          `INSERT INTO events(year,voter,kind,aid,idem,a,b,policy,probability,predicted_by,expires,fit_through,model)
     VALUES(?,?,'assign',?,?,?,?,?,?,?,?,?,?) RETURNING *`,
          y,
          v,
          aid,
          aid,
          x.a,
          x.b,
          POLICY + ':' + x.phase,
          x.probability,
          source.cutoff === source.mark ? source.id : null,
          Math.min(s.closes, now + 300000),
          source.mark,
          MODEL
        )
      } catch (e) {
        if (/UNIQUE/.test(String(e))) continue
        throw e
      }
    }
    if (!event) continue
    const rows = await many<{ id: string; entry: string }>(
      db,
      'SELECT id,entry FROM shots WHERE entry IN (?,?) AND approved=1 ORDER BY ordinal,id',
      event.a,
      event.b
    )
    const entries = [event.a, event.b].map((id) => ({
      id,
      shots: rows.filter((r) => r.entry === id).map((r) => r.id),
    }))
    requireThat(
      entries.every((x) => x.shots.length),
      409,
      'These photos are unavailable.'
    )
    return { id: event.aid, expires: event.expires, entries }
  }
  throw new Problem(409, 'A ballot changed. Please try again.')
}
export async function respond(
  db: D1Database,
  s: Season,
  m: Member,
  kind: 'choice' | 'skip' | 'undo',
  aid: string,
  winner: string | null,
  idem: string
) {
  requireThat(
    typeof idem === 'string' && /^[\w-]{12,64}$/.test(idem) && typeof aid === 'string' && aid.length === 36
  )
  const previous = () =>
    one<{ id: number; kind: string; aid: string; winner: string | null }>(
      db,
      'SELECT id,kind,aid,winner FROM events WHERE year=? AND voter=? AND idem=?',
      s.year,
      m.id,
      idem
    )
  const prev = await previous()
  if (prev) {
    requireThat(
      prev.kind === kind && prev.aid === aid && prev.winner === winner,
      409,
      'That request was already used.'
    )
    return prev.id
  }
  const a = await one<Assignment>(
    db,
    "SELECT * FROM events WHERE year=? AND voter=? AND kind='assign' AND aid=?",
    s.year,
    m.id,
    aid
  )
  requireThat(a, 403, 'Unknown ballot.')
  requireThat(
    kind === 'choice' ? winner === a.a || winner === a.b : winner === null,
    400,
    'Choose a plate on this ballot.'
  )
  try {
    const row = await one<{ id: number }>(
      db,
      `INSERT INTO events(year,voter,kind,aid,idem,a,b,winner,policy,probability,predicted_by,fit_through,model,duration)
  VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,max(0,CAST((julianday('now')-2440587.5)*86400000+0.5 AS INTEGER)-?)) RETURNING id`,
      s.year,
      m.id,
      kind,
      aid,
      idem,
      a.a,
      a.b,
      winner,
      a.policy,
      a.probability,
      a.predicted_by,
      a.fit_through ?? null,
      a.model ?? null,
      a.at
    )
    return row!.id
  } catch (e) {
    const result = await previous()
    if (result && result.aid === aid && result.kind === kind && result.winner === winner) return result.id
    throw e
  }
}
export async function state(db: D1Database, y: number) {
  const [ids, votes, stamp, prior] = await db.batch<Record<string, unknown>>([
    sql(db, idsQuery, y),
    sql(db, votesQuery, y),
    sql(db, 'SELECT (' + watermark + ') AS mark,closes FROM seasons WHERE year=?', y, y),
    sql(db, 'SELECT * FROM snapshots WHERE id=(SELECT current_snapshot FROM seasons WHERE year=?)', y),
  ])
  return {
    ids: ids.results.map((r) => String(r.id)),
    votes: votes.results as unknown as Vote[],
    cutoff: Number(stamp.results[0].mark),
    final: Number(Number(stamp.results[0].closes) <= Date.now()),
    prior: prior.results[0] as unknown as Snapshot | undefined,
  }
}
type State = Awaited<ReturnType<typeof state>>
export function snapshotInsert(db: D1Database, y: number, data: State, id: string, correction = false) {
  const { ids, votes, prior, cutoff, final } = data
  const { scores, meta } = fit(ids, votes, prior ? JSON.parse(prior.scores) : [])
  const stamp = correction ? '(' + watermark + ')' : '?'
  return sql(
    db,
    `INSERT INTO snapshots (id,year,cutoff,previous,final,version,policy,meta,scores,active_ids) VALUES(?,?,${stamp},?,?,?,?,?,?,?)`,
    id,
    y,
    correction ? y : cutoff,
    prior?.id ?? null,
    final,
    MODEL,
    POLICY,
    JSON.stringify(meta),
    JSON.stringify(scores),
    JSON.stringify(votes.map((r) => r.id))
  )
}
export async function rebuild(db: D1Database, y: number) {
  for (let i = 0; i < 4; i++) {
    const data = await state(db, y)
    if (data.prior && data.cutoff === data.prior.cutoff && data.final === data.prior.final) return data.prior
    const id = uid()
    try {
      await snapshotInsert(db, y, data, id).run()
      return (await one<Snapshot>(db, 'SELECT * FROM snapshots WHERE id=?', id))!
    } catch (e) {
      if (!/stale|UNIQUE/.test(String(e))) throw e
    }
  }
  throw new Problem(409, 'Results are being refreshed.')
}
export async function replay(db: D1Database, y: number, changed: string[], restore: boolean) {
  const base = await rebuild(db, y)
  const data = await state(db, y)
  requireThat(
    data.prior?.id === base.id && data.cutoff === base.cutoff,
    409,
    'New votes arrived. Preview again.'
  )
  const ids = [...new Set(changed)]
  requireThat(
    ids.length > 0 && ids.length <= 30 && ids.every((i) => typeof i === 'string' && i.length === 36)
  )
  const rows = await many<{ person: string; out: number }>(
    db,
    `SELECT m.person, EXISTS(SELECT 1 FROM excluded e WHERE e.year=m.year AND e.voter=m.person) AS out FROM memberships m WHERE m.year=? AND m.person IN (${ids.map(() => '?')})`,
    y,
    ...ids
  )
  requireThat(
    rows.length === ids.length && rows.every((r) => Boolean(r.out) === restore),
    409,
    'Check voter eligibility before applying.'
  )
  let votes = data.votes.filter((v) => !ids.includes(v.voter))
  if (restore) {
    const extra = await many<Vote>(
      db,
      `SELECT * FROM events e WHERE year=? AND kind='choice' AND voter IN (${ids.map(() => '?')}) AND NOT EXISTS(SELECT 1 FROM events u WHERE u.aid=e.aid AND u.kind='undo')`,
      y,
      ...ids
    )
    const owned = await many<{ entry: string; owner: string }>(
      db,
      `SELECT s.entry,u.owner FROM shots s JOIN uploads u ON u.id=s.upload WHERE u.year=? AND u.owner IN (${ids.map(() => '?')})`,
      y,
      ...ids
    )
    const conflicts = new Set(owned.map((o) => o.owner + '|' + o.entry))
    requireThat(
      extra.every((x) => !conflicts.has(x.voter + '|' + x.a) && !conflicts.has(x.voter + '|' + x.b)),
      409,
      'This history contains votes on the member’s own plates. Resolve the attribution before restoring.'
    )
    votes.push(...extra)
    votes.sort((a, b) => a.id - b.id)
  }
  return { ...data, votes, prior: base, changed: ids, restore }
}
export async function correct(
  db: D1Database,
  s: Season,
  actor: Member,
  data: Awaited<ReturnType<typeof replay>>,
  note: string
) {
  const id = uid(),
    kind = data.restore ? 'restore' : 'exclude'
  const update = data.changed.map((person) =>
    sql(
      db,
      `INSERT INTO events(year,voter,kind,idem,actor,reason,prior,revision,policy) VALUES(?,?,?,?,?,?,?,?,?)`,
      s.year,
      person,
      kind,
      uid(),
      actor.id,
      note,
      data.prior.id,
      id,
      POLICY
    )
  )
  await db.batch<Record<string, unknown>>([...update, snapshotInsert(db, s.year, data, id, true)])
  return id
}
export function summary(scores: Score[], total: number) {
  return {
    podium: scores.filter((x) => x.rank > 0 && x.rank <= 3),
    total,
    seen: scores.filter((x) => x.games).length,
    meanSD: scores.reduce((n, r) => n + r.sd, 0) / Math.max(1, scores.length),
  }
}
