import config from '../config/competition.ts'
declare const __STATIC_BODY__: Record<string, string>
const embedded: Record<string, string> = typeof __STATIC_BODY__ === 'undefined' ? {} : __STATIC_BODY__
declare const __STATIC_MANIFEST__: Record<string, StaticFile>
import { receipt, recoverReceipts } from './receipts.ts'
import { avatar, changeAvatar, revealedAvatars } from './avatar.ts'
import { admin } from './admin.ts'
import { scheduledBackup } from './backup.ts'
import { activity, detail, directory, directoryVersion, publicBoard, results } from './board.ts'
import { people } from './people.ts'
import { isReader, report } from './records.ts'
import { managePublisher, publisherProfile, uploader } from './publishing.ts'
import {
  budget,
  closed,
  enroll,
  getSeason,
  guardAdmin,
  many,
  network,
  one,
  phoneHash,
  Problem,
  requireThat,
  sql,
  username,
  verify,
  who,
} from './core.ts'
import type { Identity } from './core.ts'
import { ballot, countVotes, rebuild, respond, watermark } from './ledger.ts'
import { ahead } from './upcoming.ts'
import type { Env } from './types.ts'
type StaticFile = { type: string; key: string }
const files: Record<string, StaticFile> =
  typeof __STATIC_MANIFEST__ === 'undefined' ? {} : __STATIC_MANIFEST__
function protect(response: Response, env: Env, isPrivate = true) {
  const h = response.headers
  if (env.ORIGIN.startsWith('https://')) h.set('Strict-Transport-Security', 'max-age=31536000')
  h.set('X-Content-Type-Options', 'nosniff')
  h.set('Referrer-Policy', 'no-referrer')
  h.set('X-Frame-Options', 'DENY')
  h.set('X-Robots-Tag', 'noindex, nofollow, noarchive')
  h.set('Cross-Origin-Resource-Policy', 'same-origin')
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  h.set(
    'Content-Security-Policy',
    "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' https://cdn.protect.clerk.com " +
      (env.CLERK_URL || '') +
      " https://challenges.cloudflare.com; connect-src 'self' " +
      (env.CLERK_URL || '') +
      " https://*.clerk.com https://*.client.protect.clerk.com:* https://challenges.cloudflare.com; worker-src 'self' blob:; frame-src https://cdn.protect.clerk.com https://challenges.cloudflare.com " +
      (env.CLERK_URL || '') +
      "; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://cdn.protect.clerk.com https://img.clerk.com; font-src 'self'"
  )
  h.set('Cache-Control', isPrivate ? 'private, no-store' : 'public, max-age=300')
  return response
}
const json = (value: unknown) => Response.json(value)
export async function api(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  authenticate: (e: Env, r: Request) => Promise<Identity> = verify
) {
  const url = new URL(request.url),
    route = url.pathname.slice(5),
    db = env.DB,
    post = request.method === 'POST'
  requireThat(['GET', 'POST'].includes(request.method), 405, 'Unsupported method.')
  const upload = route === 'uploader/add' || route === 'publisher/add'
  const maxBody = upload ? 1_600_000 : route === 'avatar' ? 38_000 : 8192
  if (upload) requireThat(request.headers.has('authorization'), 401, 'Sign in to publish.')
  if (post) {
    requireThat(
      request.headers.get('Origin') === env.ORIGIN &&
        request.headers.get('Content-Type')?.startsWith('application/json'),
      403,
      'Invalid request origin.'
    )
    requireThat(Number(request.headers.get('Content-Length') || 0) < maxBody, 413)
  }
  let payload = '{}'
  if (post && request.body) {
    const reader = request.body.getReader(),
      decoder = new TextDecoder()
    payload = ''
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      requireThat(size < maxBody, 413)
      payload += decoder.decode(value, { stream: true })
    }
    payload += decoder.decode()
  }
  let body
  try {
    body = JSON.parse(payload)
  } catch {
    throw new Problem(400, 'Invalid request.')
  }
  requireThat(body && typeof body === 'object' && !Array.isArray(body))
  const s = await getSeason(db, Number(url.searchParams.get('year') || 0)),
    y = s.year
  if (route.startsWith('uploader/')) {
    requireThat(post, 405)
    requireThat(url.searchParams.get('year') === String(y), 400, 'Select an explicit season.')
    return json(await uploader(env, s, request, route.slice(9), body))
  }
  if (route === 'info' && !post)
    return json({ year: y, now: Date.now(), closes: s.closes, open: !!s.enrollment, closed: closed(s) })
  if (route === 'phone' && post) {
    const net = await network(env, request)
    await budget(db, 'otp:network:' + net, 20, 3600000)
    const hash = await phoneHash(env, body.phone)
    await budget(db, 'otp:phone:' + hash, 4, 900000)
    const p = await who(db, hash)
    const allowed =
      !p?.disabled &&
      ((s.enrollment && !closed(s)) ||
        (p && (p.invited || (await one(db, 'SELECT 1 FROM memberships WHERE person=? AND year=?', p.id, y)))))
    requireThat(allowed, 403, 'This season is private. Use your invited number or contact the organizer.')
    return json({ ok: true })
  }
  // Only the same-origin POST bootstrap can use Clerk's short-lived session
  // cookie. The token goes through the same signature and identity checks.
  let authRequest = request
  if (route === 'resume' && post && !request.headers.has('authorization')) {
    const session = request.headers.get('cookie')?.match(/(?:^|;\s*)__session=([A-Za-z0-9_.-]+)/)?.[1]
    if (session) authRequest = new Request(request.url, { headers: { Authorization: 'Bearer ' + session } })
  }
  const user = await authenticate(env, authRequest),
    m = await enroll(env, s, user)
  if (
    route === 'resume' &&
    post &&
    body.pending &&
    body.scope === m.id &&
    typeof body.pending === 'string' &&
    body.pending.length === 36
  ) {
    const confirmed = await one(
      db,
      "SELECT 1 FROM events WHERE year=? AND voter=? AND idem=? AND kind IN ('choice','skip','undo')",
      y,
      m.id,
      body.pending
    )
    if (!confirmed) return json({ pending: true })
  }
  const count = await countVotes(db, y, m.id),
    unlocked = count >= config.unlock,
    requiresConsent = !m.consent && (config.requirePrivateConsent || !!s.enrollment || !m.invited)
  const profile = async () => {
    const [[seasons, last, restricted], reader, picture, publisher] = await Promise.all([
      db.batch<{ year: number; aid: string }>([
        sql(db, 'SELECT year FROM memberships WHERE person=? ORDER BY year DESC', m.id),
        sql(db, 'SELECT aid FROM live_votes WHERE voter=? AND year=? ORDER BY id DESC LIMIT 1', m.id, y),
        sql(db, 'SELECT 1 FROM excluded WHERE year=? AND voter=?', y, m.id),
      ]),
      isReader(env, y, m, user),
      avatar(db, m.id),
      publisherProfile(env, s, m, user),
    ])
    return {
      alias: m.alias,
      originals: !!m.originals,
      avatar: picture,
      reader,
      publisher,
      id: m.id,
      consent: !!m.consent,
      requiresConsent,
      credits: m.credits,
      admin: m.role === 'admin',
      count,
      year: y,
      closes: s.closes,
      closed: closed(s),
      unlocked,
      seasons: seasons.results.map((x) => x.year),
      last: last.results[0]?.aid ?? null,
      restricted: restricted.results.length > 0,
    }
  }
  if (route === 'me' && !post) return json(await profile())
  if (route === 'resume' && post) {
    const me = await profile()
    // Navigation is a hint, never evidence of identity, role or vote count.
    const same = body.scope === me.id && body.year === y
    let page =
      same &&
      ['Vote', 'Rankings', 'People', 'Stats', 'Activity', 'Admin', 'Records', 'Account'].includes(body.page)
        ? body.page
        : 'Vote'
    if (
      (page === 'Admin' && !me.admin) ||
      (page === 'Records' && !me.reader) ||
      (!me.unlocked && ['Rankings', 'People', 'Stats', 'Activity', 'Records'].includes(page))
    )
      page = 'Vote'
    if (me.closed && me.unlocked && page === 'Vote') page = 'Rankings'
    if (requiresConsent) page = 'Account'
    const base = { me, page, now: Date.now() }
    if (page === 'Vote' && !me.closed && !me.restricted) {
      // A tenth answer completes a round even if it left a displaced pair
      // in the queue. Undoing the eleventh instead returns to that ballot.
      if (
        count &&
        count % config.unlock === 0 &&
        (!same || body.continued !== me.last) &&
        !(await one(
          db,
          `SELECT 1 FROM (SELECT kind FROM events WHERE year=? AND voter=?
             AND kind IN ('choice','undo') ORDER BY id DESC LIMIT 1) WHERE kind='undo'
           UNION ALL SELECT 1 FROM current_holds WHERE year=? AND voter=? AND expires>? LIMIT 1`,
          y,
          m.id,
          y,
          m.id,
          Date.now()
        ))
      )
        return json({ ...base, round: true })
      await budget(db, 'ballot:' + m.id, 100, 60000)
      const current = await ballot(db, s, m)
      const crops: Record<string, string> = {}
      if (current.entries)
        await Promise.all(
          current.entries.flatMap((e) =>
            [false, true].map(async (context) => {
              const id = e.shots[0] + (context ? '-context' : '')
              try {
                const obj = await env.MEDIA.get((m.originals ? 'v2/' : 'v1/') + id + '.webp')
                if (obj && !(obj.size > 512 * 1024)) {
                  const bytes = new Uint8Array(await new Response(obj.body).arrayBuffer())
                  if (bytes.toBase64) crops[id] = bytes.toBase64()
                  else {
                    let raw = ''
                    for (let i = 0; i < bytes.length; i += 8192)
                      raw += String.fromCharCode(...bytes.subarray(i, i + 8192))
                    crops[id] = btoa(raw)
                  }
                }
              } catch {
                // Fall back to the ordinary authorized image request.
              }
            })
          )
        )
      return json({ ...base, ballot: current, crops })
    }
    if (
      me.unlocked &&
      !requiresConsent &&
      ['Rankings', 'People', 'Stats', 'Activity', 'Admin', 'Records'].includes(page)
    ) {
      const r = await results(db, s)
      const board = await publicBoard(db, r, m)
      const selected =
        same &&
        typeof body.detail === 'string' &&
        Object.hasOwn(board.cards, body.detail) &&
        page !== 'Admin' &&
        page !== 'Records'
          ? body.detail
          : ''
      return json({
        ...base,
        board,
        activity: page === 'Activity' ? await activity(db, r, '', m, Number(body.memberVote)) : undefined,
        people: page === 'People' ? await people(db, s, r, m) : undefined,
        detail: selected ? await detail(db, s, r, selected, m) : undefined,
      })
    }
    return json(base)
  }
  if (route === 'profile' && post) {
    requireThat(
      (!requiresConsent || body.consent === true) &&
        (typeof body.credits === 'boolean' || [-1, 0, 1].includes(body.credits)),
      400,
      'Acknowledge how voting activity is shared.'
    )
    requireThat(Object.keys(body).every((k) => ['alias', 'credits', 'consent'].includes(k)))
    const rename = Object.hasOwn(body, 'alias') && body.alias !== m.alias
    const alias = rename ? username(body.alias, m.id) : null
    if (rename) await budget(db, 'username:' + m.id, 12, 60000)
    await sql(
      db,
      `UPDATE people SET credits=?,alias=coalesce(?,alias),
       consent=CASE WHEN ? THEN 1 ELSE consent END,
       joined=CASE WHEN ? THEN coalesce(joined,unixepoch()*1000) ELSE joined END
       WHERE id=?`,
      // An older open tab sends a checkbox. Unchecked must not undo a hidden name.
      body.credits === false ? Math.min(0, m.credits) : Number(body.credits),
      alias,
      Number(requiresConsent),
      Number(requiresConsent),
      m.id
    ).run()
    return json({ ok: true })
  }
  requireThat(!requiresConsent, 403, 'Acknowledge vote visibility first.')
  if (route.startsWith('publisher/')) {
    requireThat(post, 405)
    return json(await managePublisher(env, s, m, user, route.slice(10), body))
  }
  if (route === 'avatar' && post) return json(await changeAvatar(db, m.id, body))
  if (route === 'ahead' && post) {
    await budget(db, 'ahead:' + m.id, 100, 60000)
    return json(await ahead(db, s, m, body.aid))
  }
  if (route === 'ballot' && post) {
    await budget(db, 'ballot:' + m.id, 100, 60000)
    return json(await ballot(db, s, m))
  }
  if (route === 'vote' && post) {
    await budget(db, 'write:' + m.id, 80, 60000)
    requireThat(['choice', 'draw', 'skip', 'undo'].includes(body.kind))
    const id = await respond(db, s, m, body.kind, body.aid, body.winner ?? null, body.idem)
    const net = await network(env, request)
    const signal = sql(
      db,
      'INSERT OR REPLACE INTO signals(year,voter,net,expires) VALUES(?,?,?,?)',
      y,
      m.id,
      net,
      Date.now() + 86400000
    )
    ctx.waitUntil(
      Promise.all([signal.run(), body.kind !== 'skip' && rebuild(db, y)])
        .then(() => undefined)
        .catch(() => undefined)
    )
    const scored = body.kind === 'choice' || body.kind === 'draw'
    const [total, feedback, avatars] = await Promise.all([
      countVotes(db, y, m.id),
      scored ? receipt(db, y, id) : null,
      scored ? revealedAvatars(db, y, m, id) : undefined,
    ])
    return json({ id, count: total, ...feedback, avatars })
  }
  if (route.startsWith('photo/') && !post) {
    const [, id, variant] = route.split('/')
    requireThat(
      route.split('/').length === 3 && /^[a-f0-9-]{36}$/.test(id) && ['crop', 'context'].includes(variant),
      404,
      'Image unavailable.'
    )
    const found = await one(
      db,
      `SELECT 1 FROM shots t JOIN entries e ON e.id=t.entry WHERE e.year=? AND e.live=1 AND t.approved=1 AND t.id=?
      AND (? OR EXISTS(SELECT 1 FROM current_holds h WHERE h.year=e.year AND h.voter=? AND h.expires>?
        AND EXISTS(SELECT 1 FROM seasons z WHERE z.year=e.year AND z.active=1 AND z.closes>?)
        AND NOT EXISTS(SELECT 1 FROM excluded x WHERE x.year=e.year AND x.voter=h.voter)
        AND (e.id IN(h.lo,h.hi) OR (
          ? AND t.id=(SELECT id FROM shots WHERE entry=e.id AND approved=1 ORDER BY ordinal,id LIMIT 1)
          AND EXISTS(SELECT 1 FROM upcoming q WHERE q.year=h.year AND q.voter=h.voter AND q.expires>? AND e.id IN(q.lo,q.hi))
        ))))`,
      y,
      id,
      Number(unlocked),
      m.id,
      Date.now(),
      Date.now(),
      Number(variant === 'crop' || !!m.originals),
      Date.now()
    )
    requireThat(found, 404, 'Image unavailable.')
    const obj = await env.MEDIA.get(
      (m.originals ? 'v2/' : 'v1/') + id + (variant === 'context' ? '-context' : '') + '.webp'
    )
    requireThat(obj, 404, 'Image unavailable.')
    return new Response(obj.body, { headers: { 'Content-Type': 'image/webp' } })
  }
  if (route.startsWith('records/')) {
    requireThat(post, 405)
    requireThat(unlocked && (await isReader(env, y, m, user)), 403, 'Records access required.')
    return report(db, s, m, route.slice(8), body)
  }
  if (route.startsWith('admin/')) {
    guardAdmin(m)
    requireThat(post, 405)
    const action = route.slice(6)
    if (['export', 'signals', 'revisions', 'revision'].includes(action)) {
      requireThat(unlocked, 403, `Make ${config.unlock} active choices to unlock results.`)
      return report(db, s, m, action, body)
    }
    return json(await admin(env, s, m, action, body, unlocked))
  }
  requireThat(unlocked, 403, `Make ${config.unlock} active choices to unlock results.`)
  requireThat(!post || route === 'activity', 405)
  if (route === 'version') {
    const [v, names] = await Promise.all([
      one<{ id: string; final: number; mark: number; cutoff: number; size: number }>(
        db,
        `SELECT id,final,cutoff,(${watermark}) mark,(SELECT count(*) FROM entries WHERE year=snapshots.year AND live=1) size FROM snapshots WHERE id=?`,
        y,
        s.current_snapshot
      ),
      directory(db, y).then(directoryVersion),
    ])
    return json({
      catalogSize: v?.size,
      directory: names,
      version: v && v.mark === v.cutoff && Boolean(v.final) === Date.now() >= s.closes ? v.id : null,
      closed: closed(s),
    })
  }
  requireThat(['board', 'activity', 'detail', 'people'].includes(route), 404, 'Unknown route.')
  const result = await results(db, s)
  if (route === 'activity')
    return json(
      await activity(
        db,
        result,
        post && typeof body.member === 'string' ? body.member : '',
        m,
        Number(body.memberVote)
      )
    )
  if (route === 'people') return json(await people(db, s, result, m))
  if (route === 'detail') return json(await detail(db, s, result, url.searchParams.get('id') || '', m))
  return json(await publicBoard(db, result, m))
}
export async function serve(req: Request, env: Env, ctx: ExecutionContext, auth = verify) {
  try {
    const url = new URL(req.url)
    if (url.protocol === 'http:' && env.ORIGIN.startsWith('https://')) {
      // Upgrade navigation before the browser can collect a phone number.
      // Never replay a submission from a tab that was already open over HTTP.
      if (req.method === 'GET' || req.method === 'HEAD') {
        const secure = new URL(env.ORIGIN)
        secure.pathname = url.pathname
        secure.search = url.search
        return Response.redirect(secure.href, 308)
      }
      return Response.json(
        { error: 'Open ' + env.ORIGIN + '/ to continue securely.' },
        { status: 403, headers: { 'Cache-Control': 'private, no-store' } }
      )
    }
    if (url.pathname.startsWith('/api/')) return protect(await api(req, env, ctx, auth), env)
    requireThat(['GET', 'HEAD'].includes(req.method), 405)
    const p = url.pathname === '/' ? '/index.html' : url.pathname
    const file = Object.hasOwn(files, p) ? files[p] : null
    requireThat(file, 404, 'Page not found.')
    const data = embedded[file.key]
    const body = data ? Uint8Array.fromBase64(data) : (await env.MEDIA.get(file.key))?.body
    requireThat(body, 404, 'Unavailable.')
    const res = protect(
      new Response(req.method === 'HEAD' ? null : body, {
        headers: { 'Content-Type': file.type, ETag: '"' + file.key.slice(5) + '"' },
      }),
      env,
      false
    )
    if (p.endsWith('.html') || p === '/assets/backdrop.webp')
      res.headers.set('Cache-Control', 'no-cache, no-transform')
    return res
  } catch (error) {
    const e = String(error)
    let message = 'Something went wrong. Try again.',
      status = 500
    if (error instanceof Problem) {
      message = error.message
      status = error.status
    } else if (e.includes('UNIQUE constraint failed: people.alias')) {
      status = 409
      message = 'That username is taken. Try another.'
    } else if (/closed|expired|UNIQUE|invalid undo|stale|ineligible/.test(e)) {
      status = 409
      message = e.includes('closed')
        ? 'Voting has closed.'
        : 'That ballot or preview changed. Refresh and try again.'
    }
    return protect(Response.json({ error: message }, { status }), env)
  }
}
export default {
  fetch(req: Request, env: Env, ctx: ExecutionContext) {
    return serve(req, env, ctx)
  },
  async scheduled(event: ScheduledController, env: Env) {
    try {
      const db = env.DB
      const seasons = await many<{ year: number }>(db, 'SELECT year FROM seasons WHERE active=1')
      for (const s of seasons) {
        await rebuild(db, s.year)
        await recoverReceipts(db, s.year)
      }
      const now = Date.now()
      await db.batch(
        ['holds', 'replay_holds', 'upcoming', 'limits', 'signals'].map((t) =>
          sql(db, 'DELETE FROM ' + t + ' WHERE expires<=?', now)
        )
      )
    } finally {
      await scheduledBackup(env, event)
    }
  },
}
