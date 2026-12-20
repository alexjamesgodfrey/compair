import { budget, mac, one, many, sql, phoneHash, who, reason, requireThat, uid } from './core.ts'
import { namedAvatars } from './avatar.ts'
import { replay, correct, summary } from './ledger.ts'
import { fit, MODEL, POLICY } from './model.ts'
import type { Score } from './model.ts'
import type { Season, Member, Env } from './types.ts'
export async function admin(
  env: Env,
  s: Season,
  m: Member,
  action: string,
  body: Record<string, any>,
  unlocked: boolean
) {
  const db = env.DB,
    y = s.year
  await budget(db, 'admin:' + m.id, 90, 60000)
  const audit = (verb: string, target: string | null, why: string) =>
    sql(
      db,
      'INSERT INTO audit(year,actor,action,target,reason) VALUES(?,?,?,?,?)',
      y,
      m.id,
      verb,
      target,
      why
    )
  if (action === 'settings') {
    const unlinked = await many<{ id: string; alias: string; uploads: number }>(
      db,
      `SELECT p.id,p.alias,min(u.source_id) AS example,count(*) AS uploads FROM people p JOIN uploads u ON p.id=u.owner WHERE u.year=? AND NOT EXISTS(SELECT 1 FROM identities i WHERE i.person=p.id) GROUP BY p.id`,
      y
    )
    const audit = await many(
      db,
      'SELECT action,reason,at FROM audit WHERE year=? ORDER BY seq DESC LIMIT 30',
      y
    )
    return { open: !!s.enrollment, unlinked, audit }
  }
  if (action === 'enrollment') {
    requireThat(
      typeof body.open === 'boolean' && s.active && Date.now() < s.closes,
      400,
      'Enrollment changes are unavailable.'
    )
    await db.batch([
      sql(db, 'UPDATE seasons SET enrollment=? WHERE year=?', Number(body.open), y),
      audit('enrollment', null, body.open ? 'Opened to verified numbers' : 'Restricted to invited members'),
    ])
    return { open: body.open }
  }
  if (action === 'lookup' || action === 'invite' || action === 'recover' || action === 'link') {
    const hash = await phoneHash(env, body.phone)
    const target = await who(db, hash)
    if (action === 'lookup') {
      if (!target || target.disabled) return { found: false }
      const out = await one(db, 'SELECT 1 FROM excluded WHERE year=? AND voter=?', y, target.id)
      const history = unlocked
        ? await many(
            db,
            "SELECT id,CASE WHEN is_draw THEN 'draw' ELSE kind END kind,at,a,b,winner,aid,reason,duration FROM events WHERE year=? AND voter=? ORDER BY id DESC",
            y,
            target.id
          )
        : []
      return {
        found: true,
        alias: target.alias,
        avatar: (await namedAvatars(db, m, [target.alias]))[target.alias],
        id: target.id,
        invited: !!target.invited,
        excluded: !!out,
        history,
      }
    }
    const why = reason(body.reason)
    if (action === 'invite') {
      const id = target?.id ?? uid()
      requireThat(!target?.disabled, 409, 'Use recovery for a retired number.')
      await db.batch([
        ...(target
          ? [sql(db, 'UPDATE people SET invited=1 WHERE id=?', id)]
          : [
              sql(
                db,
                'INSERT INTO people(id,alias,invited) VALUES(?,?,1)',
                id,
                'Member ' + id.slice(0, 6).toUpperCase()
              ),
              sql(db, 'INSERT INTO identities(hash,person) VALUES(?,?)', hash, id),
            ]),
        audit('invite', id, why),
      ])
      return { ok: true }
    }
    if (action === 'recover') {
      requireThat(
        target && target.id !== m.id && !target.disabled,
        400,
        'Choose an active member other than yourself.'
      )
      const next = await phoneHash(env, body.newPhone)
      requireThat(!(await who(db, next)), 409, 'The new number already has a voting identity.')
      await db.batch([
        sql(db, 'UPDATE identities SET disabled=1 WHERE person=?', target.id),
        sql(db, 'INSERT INTO identities(hash,person) VALUES(?,?)', next, target.id),
        audit('number recovery', target.id, why),
      ])
      return { ok: true }
    }
    const source = await one<Member>(
      db,
      'SELECT * FROM people WHERE id=? AND EXISTS(SELECT 1 FROM uploads WHERE owner=people.id AND year=?) AND NOT EXISTS(SELECT 1 FROM identities WHERE person=people.id)',
      body.source,
      y
    )
    requireThat(source, 409, 'This contributor is already linked.')
    if (!target) {
      await db.batch([
        sql(db, 'INSERT INTO identities(hash,person) VALUES(?,?)', hash, source.id),
        sql(db, 'UPDATE people SET invited=1 WHERE id=?', source.id),
        audit('link contributor', source.id, why),
      ])
    } else {
      requireThat(!target.disabled, 409, 'This number has been retired.')
      const touched = await one(
        db,
        `SELECT 1 FROM live_votes v JOIN shots sh ON sh.entry IN(v.a,v.b) JOIN uploads u ON u.id=sh.upload WHERE u.owner=? AND v.voter=? AND v.year=?`,
        source.id,
        target.id,
        y
      )
      requireThat(!touched, 409, 'Review affected votes and exclude this identity before linking.')
      await db.batch([
        sql(db, 'UPDATE uploads SET owner=? WHERE owner=? AND year=?', target.id, source.id, y),
        sql(db, 'DELETE FROM holds WHERE voter=?', target.id),
        sql(db, 'DELETE FROM replay_holds WHERE voter=?', target.id),
        audit('link contributor', target.id, why),
      ])
    }
    return { ok: true }
  }
  requireThat(unlocked, 403, 'Unlock the standings to view results.')
  if (action === 'preview' || action === 'apply') {
    requireThat(Array.isArray(body.people) && typeof body.restore === 'boolean')
    requireThat(!body.people.includes(m.id), 403, 'You can’t change your own voting eligibility.')
    const data = await replay(db, y, body.people, body.restore)
    const expected = await mac(
      env.NETWORK_KEY,
      'review:v1:' +
        JSON.stringify([m.id, y, data.prior.id, data.changed.slice().sort(), data.restore, MODEL, POLICY])
    )
    if (action === 'apply') {
      requireThat(expected === body.expected, 409, 'The vote history or selection changed. Preview again.')
      return { id: await correct(db, s, m, data, reason(body.reason)) }
    }
    const before: Score[] = JSON.parse(data.prior.scores),
      after = fit(data.ids, data.votes, before).scores
    return {
      expected,
      before: summary(before, JSON.parse(data.prior.active_ids).length),
      after: summary(after, data.votes.length),
      scores: after,
    }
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
    return { revisions, avatars: await namedAvatars(db, m, aliases) }
  }
  if (action === 'revision') {
    const row = await one(db, 'SELECT * FROM snapshots WHERE year=? AND id=?', y, body.id)
    requireThat(row, 404, 'Snapshot unavailable.')
    return row
  }
  requireThat(false, 404, 'Unknown action.')
}
