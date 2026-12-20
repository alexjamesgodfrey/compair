import { budget, many, one, phoneHash, requireThat, sql } from './core.ts'
import { namedAvatars } from './avatar.ts'
import { exportData, results, signals } from './board.ts'
import type { Env, Member, Season } from './types.ts'
import type { Identity } from './core.ts'

// A login, an invitation, a visible name or a GitHub permission alone grants
// no access. Recheck the exact login and season even on resumed sessions.
export async function isReader(env: Env, year: number, m: Member, user: Identity) {
  if (m.role !== 'member' || !m.originals || !m.invited) return false
  return !!(await one(
    env.DB,
    `SELECT 1 FROM record_readers r
     WHERE r.year=? AND r.person=? AND r.account=? AND r.identity_hash=? AND r.revoked IS NULL
     AND NOT EXISTS (SELECT 1 FROM excluded e WHERE e.year=r.year AND e.voter=r.person)`,
    year,
    m.id,
    user.sub,
    await phoneHash(env, user.phone)
  ))
}

// Deliberately separate from the organizer's command handler. No dynamic SQL,
// arbitrary bucket keys, phone search or moderation previews are accepted.
export async function report(
  db: D1Database,
  s: Season,
  m: Member,
  action: string,
  body: Record<string, unknown>
) {
  const y = s.year
  if (action === 'export' || action === 'signals') {
    await budget(db, 'analysis:' + m.id, 20, 60000)
    const r = await results(db, s)
    if (action === 'signals') return Response.json(await signals(db, y, r, m))
    requireThat(body.format === 'csv' || body.format === 'json')
    return exportData(db, s, r, body.format)
  }
  await budget(db, 'reports:' + m.id, 90, 60000)
  if (action === 'summary') {
    const [roster, log] = await db.batch<{ alias: string }>([
      sql(
        db,
        `SELECT p.id,p.alias,
        (SELECT count(*) FROM uploads WHERE year=? AND owner=p.id) uploads,
        (SELECT count(*) FROM live_votes WHERE year=? AND voter=p.id) votes,
        EXISTS(SELECT 1 FROM excluded WHERE year=? AND voter=p.id) excluded
        FROM people p WHERE p.id IN (
          SELECT person FROM memberships WHERE year=? UNION
          SELECT owner FROM uploads WHERE year=? UNION
          SELECT person FROM original_members WHERE year=?
        ) ORDER BY p.alias`,
        y,
        y,
        y,
        y,
        y,
        y
      ),
      sql(db, 'SELECT action,reason,at FROM audit WHERE year=? ORDER BY seq DESC', y),
    ])
    return Response.json({
      open: !!s.enrollment,
      members: roster.results,
      audit: log.results,
      avatars: await namedAvatars(
        db,
        m,
        roster.results.map((v) => v.alias)
      ),
    })
  }
  if (action === 'history') {
    requireThat(typeof body.id === 'string' && body.id.length <= 64)
    return Response.json(
      await many(
        db,
        `SELECT id,CASE WHEN is_draw THEN 'draw' ELSE kind END kind,at,a,b,winner,reason,duration
       FROM events WHERE year=? AND voter=? ORDER BY id DESC`,
        y,
        body.id
      )
    )
  }
  if (action === 'revisions') {
    const rows = await many<{ actor_alias: string | null; member_names: string }>(
      db,
      `SELECT s.id,s.previous,s.created,s.cutoff,s.version,s.final,e.actor,(SELECT alias FROM people WHERE id=e.actor) AS actor_alias,e.kind,e.reason,group_concat(p.alias) AS people,json_group_array(p.alias) FILTER (WHERE p.alias IS NOT NULL) AS member_names
    FROM snapshots s LEFT JOIN events e ON e.revision=s.id LEFT JOIN people p ON p.id=e.voter
    WHERE s.year=? AND (e.id IS NOT NULL OR s.final=1) GROUP BY s.id ORDER BY s.cutoff DESC`,
      y
    )
    const revisions = rows.map(({ member_names, ...row }) => ({
      ...row,
      names: JSON.parse(member_names) as string[],
    }))
    const aliases = revisions.flatMap((v) => (v.actor_alias ? [...v.names, v.actor_alias] : v.names))
    return Response.json({ revisions, avatars: await namedAvatars(db, m, aliases) })
  }
  if (action === 'revision') {
    requireThat(typeof body.id === 'string' && body.id.length <= 64)
    const row = await one(db, 'SELECT * FROM snapshots WHERE year=? AND id=?', y, body.id)
    requireThat(row, 404, 'Snapshot unavailable.')
    return Response.json(row)
  }
  requireThat(false, 404, 'Unknown report.')
}
