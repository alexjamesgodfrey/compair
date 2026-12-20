import { sql, one, many, requireThat } from './core.ts'
import { fit, MODEL } from './model.ts'
import { idsQuery } from './ledger.ts'
import type { Vote } from './model.ts'
type Stored = {
  event: number
  a: string
  b: string
  before_a: number
  after_a: number
  before_b: number
  after_b: number
  model: string
}
const publicReceipt = (r: Stored) => ({
  model: r.model,
  ratings: [
    { id: r.a, before: r.before_a, score: r.after_a, change: r.after_a - r.before_a },
    { id: r.b, before: r.before_b, score: r.after_b, change: r.after_b - r.before_b },
  ],
})
// All later events are ignored, including later undos and corrections. Only
// the two affected entries' values are disclosed to the voter.
export async function receipt(db: D1Database, year: number, id: number) {
  const find = () =>
    one<Stored>(
      db,
      `SELECT r.*,v.a,v.b FROM rating_receipts r JOIN events v ON r.event=v.id WHERE r.event=? AND v.year=?`,
      id,
      year
    )
  const stored = await find()
  if (stored) return publicReceipt(stored)
  const [list, active] = await db.batch<Record<string, unknown>>([
    sql(db, idsQuery, year),
    sql(
      db,
      `WITH status AS (
   SELECT voter,kind,max(id) FROM events WHERE year=? AND id<=? AND kind IN ('exclude','restore') GROUP BY voter
  )
  SELECT v.id,v.voter,v.a,v.b,v.winner FROM events v
  WHERE v.kind='choice' AND v.year=? AND v.id<=?
  AND NOT EXISTS(SELECT 1 FROM events u WHERE u.year=v.year AND u.aid=v.aid AND u.kind='undo' AND u.id<=?)
  AND NOT EXISTS(SELECT 1 FROM status s WHERE s.voter=v.voter AND s.kind='exclude')
  ORDER BY v.id`,
      year,
      id,
      year,
      id,
      id
    ),
  ])
  const ids = list.results.map((x) => String(x.id)),
    votes = active.results as unknown as Vote[]
  const current = votes.at(-1)
  requireThat(current && current.id === id, 409, 'This decision needs a refresh.')
  const before = fit(ids, votes.slice(0, -1), [], false).scores
  const after = fit(ids, votes, [], false).scores
  const { a, b } = current
  const row = {
    event: id,
    a,
    b,
    model: MODEL,
    before_a: before.find((r) => r.id === a)!.score,
    after_a: after.find((r) => r.id === a)!.score,
    before_b: before.find((r) => r.id === b)!.score,
    after_b: after.find((r) => r.id === b)!.score,
  }
  await sql(
    db,
    'INSERT OR IGNORE INTO rating_receipts(event,before_a,after_a,before_b,after_b,model) VALUES(?,?,?,?,?,?)',
    id,
    row.before_a,
    row.after_a,
    row.before_b,
    row.after_b,
    MODEL
  ).run()
  return publicReceipt(row)
}
export async function recoverReceipts(db: D1Database, year: number) {
  const missing = await many<{ id: number }>(
    db,
    `SELECT e.id FROM events e LEFT JOIN rating_receipts r ON e.id=r.event
  WHERE e.kind='choice' AND e.year=? AND r.event IS NULL ORDER BY e.id LIMIT 8`,
    year
  )
  for (const event of missing) await receipt(db, year, event.id)
}
