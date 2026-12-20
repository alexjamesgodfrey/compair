import { one, requireThat, sql, budget } from './core.ts'
export type Avatar = { seed: string; pixels: string | null }
export const avatar = (db: D1Database, person: string) =>
  one<Avatar>(db, 'SELECT seed,pixels FROM avatars WHERE person=?', person)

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
