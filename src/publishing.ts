import { budget, closed, mac, one, phoneHash, Problem, requireThat, sql } from './core.ts'
import type { Identity } from './core.ts'
import type { Env, Member, Season } from './types.ts'
import { reactionGlyphs } from './ledger.ts'
import config from '../config/competition.ts'

// Check the current member, verified phone, login and season on every use.
// Both interactive requests and paired computers repeat this predicate inside
// the publishing transaction, after any R2 I/O.
const grant = `FROM plate_publishers g
  JOIN people p ON p.id=g.person AND p.invited=1
  JOIN identities i ON i.person=g.person AND i.hash=g.identity_hash AND i.disabled=0
  JOIN clerk_accounts c ON c.person=g.person AND c.sub=g.account
  JOIN memberships m ON m.year=g.year AND m.person=g.person
  JOIN original_members o ON o.year=g.year AND o.person=g.person
  JOIN seasons z ON z.year=g.year AND z.active=1 AND z.opens<=unixepoch()*1000 AND z.closes>unixepoch()*1000
  WHERE g.year=? AND g.revoked IS NULL
  AND (p.consent=1 OR (z.enrollment=0 AND ?=0))
  AND NOT EXISTS(SELECT 1 FROM excluded x WHERE x.year=g.year AND x.voter=g.person)`
type Scope = { where: string; args: (string | number)[] }
type Access = { person: string; expires: number | null }
const allowed = (env: Env, scope: Scope) =>
  one<Access>(env.DB, 'SELECT g.person,g.expires ' + scope.where, ...scope.args)
function scope(year: number, predicate: string, ...params: string[]): Scope {
  return {
    where: grant + ' AND ' + predicate,
    args: [year, Number(config.requirePrivateConsent), ...params],
  }
}
async function interactive(env: Env, year: number, m: Member, user: Identity) {
  return scope(
    year,
    'g.person=? AND g.account=? AND g.identity_hash=?',
    m.id,
    user.sub,
    await phoneHash(env, user.phone)
  )
}
export async function publisherProfile(env: Env, s: Season, m: Member, user: Identity) {
  if (!m.originals || !m.invited || closed(s)) return undefined
  const access = await allowed(env, await interactive(env, s.year, m, user))
  if (access) return { expires: access.expires && access.expires > Date.now() ? access.expires : null }
}

const reason = 'Photo publishing access required.'
export async function managePublisher(
  env: Env,
  s: Season,
  m: Member,
  user: Identity,
  action: string,
  body: Record<string, unknown>
) {
  const auth = await interactive(env, s.year, m, user)
  const account = await allowed(env, auth)
  requireThat(account, 403, reason)
  if (action === 'add') return publish(env, s, auth, account, body)
  requireThat(action === 'connect' || action === 'disconnect', 404, 'Unknown action.')
  await budget(env.DB, 'link:' + m.id, 15, 3600000)
  const connect = action === 'connect'
  if (connect)
    requireThat(
      typeof body.code === 'string' &&
        /^PAIR-[a-f0-9]{64}$/.test(body.code) &&
        Object.keys(body).length === 1,
      400,
      'Paste the complete pairing code from your terminal.'
    )
  else requireThat(Object.keys(body).length === 0)
  const expires = connect ? Math.min(Date.now() + 86400000, s.closes) : null
  const db = env.DB
  const result = await db.batch([
    sql(
      db,
      `UPDATE plate_publishers SET device=?,expires=? WHERE year=? AND person=? AND EXISTS(SELECT 1 ${auth.where}) RETURNING person`,
      connect ? (body.code as string).slice(5) : null,
      expires,
      s.year,
      m.id,
      ...auth.args
    ),
    sql(
      db,
      `INSERT INTO audit(year,actor,action,reason) SELECT ?,?,?,? WHERE changes()=1`,
      s.year,
      m.id,
      'photo uploader',
      connect ? 'Connected a computer' : 'Disconnected the computer'
    ),
  ])
  requireThat(result[0].results.length === 1, 403, reason)
  return { expires }
}

const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('')
export const sha = async (bytes: Uint8Array<ArrayBuffer>) => hex(await crypto.subtle.digest('SHA-256', bytes))
export async function uploader(
  env: Env,
  s: Season,
  request: Request,
  action: string,
  body: Record<string, unknown>
) {
  const match = request.headers.get('authorization')?.match(/^CompairUpload ([0-9a-f]{64})$/)
  requireThat(match, 401, 'Connect this computer in Account → Plate uploads.')
  const fingerprint = await sha(new TextEncoder().encode(match[1]))
  const auth = scope(s.year, 'g.device=? AND g.expires>unixepoch()*1000', fingerprint)
  const account = await allowed(env, auth)
  requireThat(account, 403, 'This computer is disconnected, expired or unable to publish.')
  if (action === 'status') return { year: s.year, expires: account.expires }
  requireThat(action === 'add', 404, 'Unknown action.')
  return publish(env, s, auth, account, body)
}

type Picture = { data: Uint8Array<ArrayBuffer>; hash: string; width: number; height: number }
// The local encoder emits an opaque, single VP8 keyframe. Reject animation,
// metadata chunks, trailing payloads and unsupported image formats.
async function picture(raw: unknown, crop = false): Promise<Picture> {
  const invalid = 'Expected a prepared, metadata-free WebP.'
  requireThat(
    typeof raw === 'string' && raw.length >= 44 && raw.length <= 640000 && raw.length % 4 === 0,
    400,
    invalid
  )
  let data: Uint8Array<ArrayBuffer>
  try {
    if (Uint8Array.fromBase64) data = Uint8Array.fromBase64(raw, { lastChunkHandling: 'strict' })
    else {
      const s = atob(raw)
      if (btoa(s) !== raw) throw new Error()
      data = new Uint8Array(s.length)
      for (let i = 0; i < s.length; i++) data[i] = s.charCodeAt(i)
    }
  } catch {
    throw new Problem(400, invalid)
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  requireThat(data.length >= 32 && data.length <= (crop ? 210000 : 460000), 400, invalid)
  const n = view.getUint32(16, true)
  requireThat(
    view.getUint32(0) === 0x52494646 &&
      view.getUint32(4, true) + 8 === data.length &&
      view.getUint32(8) === 0x57454250 &&
      view.getUint32(12) === 0x56503820 &&
      n + 20 + (n & 1) === data.length &&
      (data[20] & 1) === 0 &&
      (data[20] & 16) === 16 &&
      data[23] === 0x9d &&
      data[24] === 1 &&
      data[25] === 0x2a,
    400,
    invalid
  )
  const width = view.getUint16(26, true),
    height = view.getUint16(28, true)
  requireThat(
    width >= 32 && height >= 16 && width <= (crop ? 960 : 1440) && height <= (crop ? 600 : 1440),
    400,
    invalid
  )
  return { data, hash: await sha(data), width, height }
}
const normalized = (value: string) => value.normalize('NFKC').toUpperCase().replace(/[ .-]/g, '')
const nameKey = "replace(replace(replace(upper(label),' ',''),'-',''),'.','')"
function text(value: unknown, max: number) {
  requireThat(
    typeof value === 'string' &&
      value.length > 0 &&
      value.length <= max &&
      /^[A-Za-z0-9 .&'+-]+$/.test(value) &&
      /[a-z0-9]/i.test(value) &&
      !/(?:\d[ .-]*){9}/.test(value),
    400,
    'Check the plate text and region.'
  )
  return value.trim().replace(/ +/g, ' ').toUpperCase()
}
function instant(t: unknown) {
  requireThat(
    typeof t === 'string' &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(t) &&
      Number.isFinite(Date.parse(t)) &&
      new Date(t).toISOString().slice(0, 19) === t.slice(0, 19) &&
      Date.parse(t) <= Date.now() + 60000,
    400,
    'Check the upload or reaction time.'
  )
  return new Date(t).toISOString()
}
const fields = [
  'format',
  'year',
  'label',
  'region',
  'box',
  'credit',
  'uploaded',
  'reactions',
  'crop',
  'scene',
  'redacted',
]
export async function validatePhoto(body: Record<string, unknown>, year: number) {
  requireThat(
    body.format === 'compair-photo-1' &&
      body.year === year &&
      Object.keys(body).every((k) => fields.includes(k)),
    400,
    'Use a review file for this competition.'
  )
  const label = text(body.label, 16),
    region = body.region === '' ? '' : text(body.region, 30)
  requireThat(region !== 'UNKNOWN', 400, 'Use a blank region when unknown.')
  const box = body.box
  requireThat(
    Array.isArray(box) &&
      box.length === 4 &&
      box.every(Number.isFinite) &&
      box[0] >= 0 &&
      box[1] >= 0 &&
      box[2] > 0 &&
      box[3] > 0 &&
      box[0] + box[2] <= 1.000001 &&
      box[1] + box[3] <= 1.000001 &&
      box[2] * box[3] <= 0.65,
    400,
    'Check the close-up rectangle.'
  )
  const credit = body.credit ?? null
  requireThat(
    credit === null ||
      (typeof credit === 'string' &&
        credit.length > 0 &&
        credit.length <= 64 &&
        !/[\x00-\x1f@]/.test(credit)),
    400,
    'Use the contributor’s exact username.'
  )
  const uploaded = body.uploaded == null ? null : instant(body.uploaded)
  const events = body.reactions ?? []
  requireThat(Array.isArray(events) && events.length <= 40)
  const reactions = events.map((r) => {
    requireThat(
      r &&
        Object.keys(r).length === 2 &&
        typeof r.emoji === 'string' &&
        r.emoji.length <= 32 &&
        reactionGlyphs(r.emoji)[0] === r.emoji,
      400,
      'Check the reaction emoji.'
    )
    return { emoji: r.emoji, at: instant(r.at) }
  })
  const [crop, scene, redacted] = await Promise.all([
    picture(body.crop, true),
    picture(body.scene),
    picture(body.redacted),
  ])
  requireThat(
    scene.width === redacted.width &&
      scene.height === redacted.height &&
      new Set([crop.hash, scene.hash, redacted.hash]).size === 3,
    400,
    'Check the close-up and both photo versions.'
  )
  return { label, region, box, credit, uploaded, reactions, crop, scene, redacted }
}

// IDs are private, server-generated and stable on retry. No caller can
// nominate an R2 key, a source number, an entry ID or an existing row.
async function opaque(env: Env, kind: string, data: unknown) {
  const h = await mac(env.NETWORK_KEY, 'photo:v1:' + kind + ':' + JSON.stringify(data))
  return [h.slice(0, 8), h.slice(8, 12), '4' + h.slice(13, 16), 'a' + h.slice(17, 20), h.slice(20, 32)].join(
    '-'
  )
}
async function store(bucket: R2Bucket, key: string, image: Picture) {
  await bucket.put(key, image.data, {
    onlyIf: { etagDoesNotMatch: '*' },
    sha256: image.hash,
    httpMetadata: { contentType: 'image/webp' },
  })
  const object = await bucket.get(key)
  requireThat(
    object &&
      object.size === image.data.length &&
      (await sha(new Uint8Array(await object.arrayBuffer()))) === image.hash,
    503,
    'The media check failed. Retry the same review file.'
  )
}

async function publish(env: Env, s: Season, auth: Scope, actor: Access, body: Record<string, unknown>) {
  const db = env.DB,
    y = s.year
  requireThat(!closed(s), 409, 'Voting is closed.')
  await budget(db, 'publish:' + y + ':' + actor.person, 120, 3600000)
  const { label, region, box, credit, uploaded, reactions, crop, scene, redacted } = await validatePhoto(
    body,
    y
  )
  const ownerFilter = credit === null ? 'p.id=?' : 'p.alias=? COLLATE BINARY'
  const ownerArgs = [y, credit ?? actor.person]
  const ownerSQL = `SELECT p.id FROM people p JOIN original_members o ON o.person=p.id WHERE o.year=? AND ${ownerFilter}`
  const owner = await one<{ id: string }>(db, ownerSQL, ...ownerArgs)
  requireThat(owner, 400, 'No matching original group member. Check the contributor’s exact username.')
  const upload = await opaque(env, 'upload', [y, scene.hash])
  const entry = await opaque(env, 'entry', [y, normalized(label), normalized(region)])
  const shot = await opaque(env, 'shot', [
    y,
    actor.person,
    owner.id,
    label,
    region,
    box,
    uploaded,
    reactions,
    scene.hash,
    crop.hash,
    redacted.hash,
  ])
  const previous = () =>
    one(
      db,
      `SELECT 1 FROM shots s JOIN entries e ON e.id=s.entry
    JOIN uploads u ON u.id=s.upload WHERE s.id=? AND s.upload=? AND s.entry=? AND s.approved=1 AND e.live=1 AND u.owner=?`,
      shot,
      upload,
      entry,
      owner.id
    )
  const response = (added: boolean) => ({ added, entry, shot, year: y })
  if (await previous()) return response(false)
  // Repeat the collision check in the transaction below. Two publishers can
  // submit the same text concurrently with just one region known.
  const duplicate = `SELECT 1 FROM entries WHERE year=? AND (${nameKey}=? AND (?='' OR region='' OR replace(replace(replace(upper(region),' ',''),'-',''),'.','')=?) OR id=?)
      UNION ALL SELECT 1 FROM uploads WHERE id=? LIMIT 1`
  const duplicateArgs = [y, normalized(label), normalized(region), normalized(region), entry, upload]
  requireThat(
    !(await one(db, duplicate, ...duplicateArgs)),
    409,
    'This plate or photo is already in the catalog.'
  )
  // Finish all four immutable, verified objects before activating anything.
  await Promise.all([
    store(env.MEDIA, 'v1/' + shot + '.webp', crop),
    store(env.MEDIA, 'v1/' + shot + '-context.webp', redacted),
    store(env.MEDIA, 'v2/' + shot + '.webp', crop),
    store(env.MEDIA, 'v2/' + shot + '-context.webp', scene),
  ])
  try {
    // If permission, attribution or the deadline changed during upload the
    // first insert fails its NOT NULL constraint. D1 rolls back the batch.
    await db.batch([
      sql(
        db,
        `INSERT INTO uploads(id,year,owner,source_id,uploaded,reactions,status)
        VALUES (?,?,(SELECT id FROM (${ownerSQL}) WHERE id=? AND EXISTS(SELECT 1 ${auth.where} AND g.person=?) AND NOT EXISTS(${duplicate})),
          (SELECT max(10000000,coalesce(max(source_id),0))+1 FROM uploads WHERE year=?),?,?,'reviewed')`,
        upload,
        y,
        ...ownerArgs,
        owner.id,
        ...auth.args,
        actor.person,
        ...duplicateArgs,
        y,
        uploaded ?? new Date().toISOString(),
        reactions.map((r) => r.emoji).join(' ')
      ),
      sql(db, 'INSERT INTO entries(id,year,label,region,live) VALUES(?,?,?,?,1)', entry, y, label, region),
      sql(
        db,
        'INSERT INTO shots(id,entry,upload,box,ordinal,approved) VALUES(?,?,?,?,0,1)',
        shot,
        entry,
        upload,
        JSON.stringify(box)
      ),
      ...reactions.map((r, i) =>
        sql(
          db,
          "INSERT INTO reaction_events(upload,ordinal,at,action,emoji) VALUES(?,?,?,'add',?)",
          upload,
          i,
          Date.parse(r.at),
          r.emoji
        )
      ),
      sql(
        db,
        "INSERT INTO audit(year,actor,action,target,reason) VALUES(?,?,'add plate',?,'Published reviewed photo')",
        y,
        actor.person,
        entry
      ),
    ])
  } catch (error) {
    if (await previous()) return response(false)
    if (!(await allowed(env, auth))) throw new Problem(403, reason)
    if (/UNIQUE|NOT NULL/.test(String(error)))
      throw new Problem(409, 'This plate or contributor changed. Check before retrying.')
    throw error
  }
  return response(true)
}
