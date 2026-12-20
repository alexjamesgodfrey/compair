import type { Member } from './types.ts'
import { one, many, requireThat, sql, budget } from './core.ts'
export type Avatar = { seed: string; pixels: string | null }
export const avatar = (db: D1Database, person: string) =>
  one<Avatar>(db, 'SELECT seed,pixels FROM avatars WHERE person=?', person)

// Only a committed, still-active vote can reveal the two primary uploaders.
// Key by shot so an alternate or a changed catalog cannot show the wrong face.
export async function revealedAvatars(db: D1Database, year: number, viewer: Member, event: number) {
  const rows = await many<Avatar & { shot: string }>(
    db,
    `SELECT s.id shot, CASE WHEN ? THEN a.seed ELSE substr(replace(s.id,'-',''),-24) END seed,
      CASE WHEN ? THEN a.pixels END pixels
     FROM live_votes v JOIN entries e ON e.year=v.year AND e.id IN (v.a,v.b) AND e.live=1
     JOIN shots s ON s.id=(SELECT id FROM shots WHERE entry=e.id AND approved=1 ORDER BY ordinal,id LIMIT 1)
     JOIN uploads u ON u.id=s.upload JOIN avatars a ON a.person=u.owner
     WHERE v.year=? AND v.voter=? AND v.id=?`,
    Number(!!viewer.originals),
    Number(!!viewer.originals),
    year,
    viewer.id,
    event
  )
  return Object.fromEntries(rows.map(({ shot, seed, pixels }) => [shot, { seed, pixels }]))
}

// Callers supply only names already visible in this view. Return one picture
// per name even when a person appears in hundreds of votes. A viewer outside
// the original group sees other people's illustrations, never their uploads.
export async function namedAvatars(
  db: D1Database,
  viewer: Member,
  aliases: Iterable<string>
): Promise<Record<string, Avatar>> {
  const names = [...new Set(aliases)]
  if (!names.length) return {}
  const rows = await many<Avatar & { alias: string }>(
    db,
    `SELECT p.alias,a.seed,CASE WHEN ? OR a.person=? THEN a.pixels END pixels
     FROM people p JOIN avatars a ON a.person=p.id
     WHERE p.alias IN (SELECT value FROM json_each(?))`,
    Number(!!viewer.originals),
    viewer.id,
    JSON.stringify(names)
  )
  return Object.fromEntries(rows.map(({ alias, seed, pixels }) => [alias, { seed, pixels }]))
}

// Only a fixed 96-by-96 RGB array crosses the wire. Never store raw image
// containers, names, metadata, HTML, remote URLs or phone numbers.
export async function changeAvatar(db: D1Database, person: string, body: Record<string, unknown>) {
  await budget(db, 'avatar:' + person, 20, 60000)
  requireThat(
    Object.keys(body).length === 1 && Object.hasOwn(body, 'pixels'),
    400,
    'Choose a profile picture.'
  )
  const pixels = body.pixels
  requireThat(
    pixels === null ||
      (typeof pixels === 'string' && pixels.length === 36864 && /^[A-Za-z0-9+/]+$/.test(pixels)),
    400,
    'That picture could not be saved.'
  )
  if (pixels === null)
    await sql(
      db,
      'UPDATE avatars SET pixels=NULL,seed=lower(hex(randomblob(12))) WHERE person=?',
      person
    ).run()
  else await sql(db, 'UPDATE avatars SET pixels=? WHERE person=?', pixels, person).run()
  return avatar(db, person)
}
