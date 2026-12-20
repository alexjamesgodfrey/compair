import { createRemoteJWKSet, jwtVerify } from 'jose'
import { parsePhoneNumberFromString } from 'libphonenumber-js/min'
import type { Env, Member, Season } from './types.ts'
export class Problem extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
export function requireThat(test: unknown, status = 400, message = 'Check your request.'): asserts test {
  if (!test) throw new Problem(status, message)
}
export const uid = () => crypto.randomUUID()
export const sql = (db: D1Database, q: string, ...args: unknown[]) =>
  args.length ? db.prepare(q).bind(...args) : db.prepare(q)
export const one = <T>(db: D1Database, q: string, ...args: unknown[]) => sql(db, q, ...args).first<T>()
export const many = async <T>(db: D1Database, q: string, ...args: unknown[]) =>
  (await sql(db, q, ...args).all<T>()).results
export const enc = new TextEncoder()
export async function mac(k: string, x: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(k), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ])
  const h = await crypto.subtle.sign('HMAC', key, enc.encode(x))
  return [...new Uint8Array(h)].map((v) => v.toString(16).padStart(2, '0')).join('')
}
export function canonical(p: unknown) {
  requireThat(
    typeof p === 'string' && p.length < 40 && /^[+0-9() .-]+$/.test(p),
    400,
    'Enter a valid mobile number.'
  )
  const n = parsePhoneNumberFromString(p, 'US')
  requireThat(n?.isValid(), 400, 'Check the country code and phone number.')
  return n!.number
}
export const phoneHash = (env: Env, p: unknown) => mac(env.PHONE_KEY, 'phone:v1:' + canonical(p))
export const who = (db: D1Database, hash: string) =>
  one<Member & { disabled: number }>(
    db,
    'SELECT p.*,i.disabled FROM identities i JOIN people p ON i.person=p.id WHERE i.hash=?',
    hash
  )
export async function budget(db: D1Database, key: string, max: number, span: number) {
  const bucket = Math.floor(Date.now() / span)
  const hit = await one<{ count: number }>(
    db,
    'INSERT INTO limits(key,count,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count',
    key + ':' + bucket,
    (bucket + 1) * span
  )
  requireThat(hit && hit.count <= max, 429, 'Please wait a little before trying again.')
}
export const network = (env: Env, request: Request) =>
  mac(
    env.NETWORK_KEY,
    Math.floor(Date.now() / 86400000) + ':' + (request.headers.get('cf-connecting-ip') || 'local')
  )
let issuer = '',
  jwks: ReturnType<typeof createRemoteJWKSet>
export async function verify(env: Env, request: Request) {
  const header = request.headers.get('authorization')
  requireThat(header?.startsWith('Bearer '), 401, 'Sign in to continue.')
  if (issuer !== env.CLERK_URL) {
    issuer = env.CLERK_URL
    jwks = createRemoteJWKSet(new URL(issuer + '/.well-known/jwks.json'))
  }
  try {
    const { payload: p } = await jwtVerify(header!.slice(7), jwks, {
      issuer: env.CLERK_URL,
      algorithms: ['RS256'],
      requiredClaims: ['sub', 'exp', 'sid', 'iat'],
      clockTolerance: 3,
      maxTokenAge: 75,
    })
    requireThat(p.azp === env.ORIGIN && p.sts !== 'pending' && p.sub?.startsWith('user_'), 401)
    if (p.phone_number_verified === true || p.phone_number_verified === 'true') {
      return { sub: p.sub!, phone: canonical(p.phone_number) }
    }
    // When a Clerk instance omits the verification claim, require an independently verified primary phone.
    const res = await fetch('https://api.clerk.com/v1/users/' + encodeURIComponent(p.sub!), {
      headers: { Authorization: 'Bearer ' + env.CLERK_SECRET_KEY },
    })
    const user = (await res.json()) as {
      id: string
      primary_phone_number_id: string
      phone_numbers: { id: string; phone_number: string; verification: { status: string } }[]
      banned: boolean
      locked: boolean
    }
    const phone = user.phone_numbers?.find(
      (x) => x.id === user.primary_phone_number_id && x.verification?.status === 'verified'
    )
    requireThat(
      res.ok &&
        user.id === p.sub &&
        phone &&
        !user.banned &&
        !user.locked &&
        (!p.phone_number || phone.phone_number === p.phone_number),
      401
    )
    return { sub: p.sub!, phone: canonical(phone.phone_number) }
  } catch {
    throw new Problem(401, 'Your session expired. Please sign in again.')
  }
}
export type Identity = { sub: string; phone: string }
export async function enroll(env: Env, season: Season, user: Identity) {
  const db = env.DB,
    hash = await phoneHash(env, user.phone)
  // Existing sessions take one round trip for all three membership checks,
  // including on a parallel set of image requests. Never cache a permission.
  const active = await one<Member>(
    db,
    `SELECT p.*, EXISTS(SELECT 1 FROM original_members o WHERE o.person=p.id AND o.year=m.year) originals FROM identities i
    JOIN people p ON p.id=i.person
    JOIN clerk_accounts c ON c.person=p.id AND c.sub=?
    JOIN memberships m ON m.person=p.id AND m.year=?
    WHERE i.hash=? AND i.disabled=0`,
    user.sub,
    season.year,
    hash
  )
  if (active) return active
  let person = await who(db, hash)
  const existing = await one<{ person: string }>(
    db,
    'SELECT person FROM clerk_accounts WHERE sub=?',
    user.sub
  )
  requireThat(
    !person?.disabled && (!existing || existing.person === person?.id),
    403,
    'This account requires admin recovery.'
  )
  if (!person) {
    requireThat(
      season.enrollment && season.active && Date.now() < season.closes,
      403,
      'This season is invitation only.'
    )
    const id = uid()
    try {
      await db.batch([
        sql(
          db,
          'INSERT INTO people(id,alias) SELECT ?,? FROM seasons WHERE year=? AND enrollment=1 AND active=1 AND closes>unixepoch()*1000',
          id,
          'Member ' + id.slice(0, 6).toUpperCase(),
          season.year
        ),
        sql(db, 'INSERT INTO identities(hash,person) VALUES(?,?)', hash, id),
      ])
    } catch (e) {
      if (!String(e).includes('UNIQUE')) throw e
    }
    person = await who(db, hash)
  }
  requireThat(person && !person.disabled, 403, 'This season is invitation only.')
  const member = await one(db, 'SELECT 1 FROM memberships WHERE year=? AND person=?', season.year, person.id)
  if (!member) {
    requireThat(
      person.invited || (season.enrollment && season.active && Date.now() < season.closes),
      403,
      'This season is invitation only.'
    )
    await sql(
      db,
      'INSERT OR IGNORE INTO memberships SELECT year,? FROM seasons WHERE year=? AND (?=1 OR (enrollment=1 AND active=1 AND closes>unixepoch()*1000))',
      person.id,
      season.year,
      person.invited
    ).run()
    requireThat(
      await one(db, 'SELECT 1 FROM memberships WHERE year=? AND person=?', season.year, person.id),
      403,
      'This season is invitation only.'
    )
  }
  if (!existing) {
    await sql(db, 'INSERT OR IGNORE INTO clerk_accounts VALUES(?,?)', user.sub, person.id).run()
    requireThat(
      (await one<{ person: string }>(db, 'SELECT person FROM clerk_accounts WHERE sub=?', user.sub))
        ?.person === person.id,
      403,
      'This account requires admin recovery.'
    )
  }
  person.originals = Number(
    !!(await one(db, 'SELECT 1 FROM original_members WHERE person=? AND year=?', person.id, season.year))
  )
  return person
}
export async function getSeason(db: D1Database, year: number) {
  const s = await one<Season>(
    db,
    year
      ? 'SELECT * FROM seasons WHERE year=?'
      : 'SELECT * FROM seasons WHERE active=1 ORDER BY year DESC LIMIT 1',
    ...(year ? [year] : [])
  )
  requireThat(s, 404, 'Season unavailable.')
  return s
}
export const closed = (s: Season) => !s.active || Date.now() >= s.closes || Date.now() < s.opens
export function guardAdmin(m: Member) {
  requireThat(m.role === 'admin', 403, 'Admin access required.')
}
// A display label only. Authentication, credits and grants use stable person IDs.
export function username(value: unknown, person: string) {
  requireThat(typeof value === 'string' && !/[\p{Cc}\p{Cf}]/u.test(value), 400, 'Enter a username.')
  const name = value.normalize('NFKC').trim().replace(/ +/g, ' ')
  const ownLabel = 'Member ' + person.slice(0, 6).toUpperCase()
  if (name.toUpperCase() === ownLabel.toUpperCase()) return ownLabel
  requireThat(
    name.length >= 1 &&
      name.length <= 24 &&
      /^[\p{L}\p{Nd}_][\p{L}\p{M}\p{Nd} ._'’-]*$/u.test(name) &&
      /\p{L}/u.test(name) &&
      !/\p{Default_Ignorable_Code_Point}/u.test(name),
    400,
    'Use up to 24 characters, including at least one letter.'
  )
  requireThat((name.match(/\p{Nd}/gu)?.length ?? 0) < 7, 400, 'Leave phone numbers out of your username.')
  requireThat(
    !/^(?:member [0-9a-f]{6}|everyone|driver|__proto__|constructor|prototype)$/i.test(name),
    400,
    'Choose another username.'
  )
  return name
}
export function reason(x: unknown) {
  const s = String(x ?? '').trim()
  requireThat(
    s.length >= 4 && s.length <= 240 && !/(?:\d[ .()+-]*){7}|@/.test(s),
    400,
    'Give a short reason without contact details.'
  )
  return s
}
