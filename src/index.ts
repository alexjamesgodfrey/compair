import config from '../config/competition.ts'
declare const __STATIC_BODY__: Record<string, string>
const embedded: Record<string, string> = typeof __STATIC_BODY__ === 'undefined' ? {} : __STATIC_BODY__
declare const __STATIC_MANIFEST__: Record<string, StaticFile>
import { receipt, recoverReceipts } from './receipts.ts'
import { admin } from './admin.ts'
import { backup } from './backup.ts'
import { activity, detail, exportData, publicBoard, results, signals } from './board.ts'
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
  verify,
  who,
} from './core.ts'
import type { Identity } from './core.ts'
import { ballot, countVotes, rebuild, respond, watermark } from './ledger.ts'
import type { Env } from './types.ts'
type StaticFile = { type: string; key: string }
const files: Record<string, StaticFile> =
  typeof __STATIC_MANIFEST__ === 'undefined' ? {} : __STATIC_MANIFEST__
function protect(response: Response, env: Env, isPrivate = true) {
  const h = response.headers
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
  if (post) {
    requireThat(
      request.headers.get('Origin') === env.ORIGIN &&
        request.headers.get('Content-Type')?.startsWith('application/json'),
      403,
      'Invalid request origin.'
    )
    requireThat(Number(request.headers.get('Content-Length') || 0) < 8192, 413)
  }
  const payload = post ? await request.text() : '{}'
  requireThat(payload.length < 8192, 413)
  let body
  try {
    body = JSON.parse(payload)
  } catch {
    throw new Problem(400, 'Invalid request.')
  }
  requireThat(body && typeof body === 'object' && !Array.isArray(body))
  const s = await getSeason(db, Number(url.searchParams.get('year') || 0)),
    y = s.year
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
  const user = await authenticate(env, request),
    m = await enroll(env, s, user)
  const count = await countVotes(db, y, m.id),
    unlocked = count >= config.unlock
  const profile = async () => ({
    alias: m.alias,
    id: m.id,
    consent: !!m.consent,
    credits: !!m.credits,
    admin: m.role === 'admin',
    count,
    year: y,
    closes: s.closes,
    closed: closed(s),
    unlocked,
    seasons: (
      await many<{ year: number }>(
        db,
        'SELECT s.year FROM seasons s JOIN memberships ms ON ms.year=s.year AND ms.person=? ORDER BY s.year DESC',
        m.id
      )
    ).map((x) => x.year),
    last:
      (
        await one<{ aid: string }>(
          db,
          'SELECT aid FROM live_votes WHERE voter=? AND year=? ORDER BY id DESC LIMIT 1',
          m.id,
          y
        )
      )?.aid ?? null,
    restricted: !!(await one(db, 'SELECT 1 FROM excluded WHERE year=? AND voter=?', y, m.id)),
  })
  if (route === 'me' && !post) return json(await profile())
  if (route === 'profile' && post) {
    requireThat(
      body.consent === true && typeof body.credits === 'boolean',
      400,
      'Acknowledge how voting activity is shared.'
    )
    requireThat(!Object.hasOwn(body, 'alias'), 400, 'Your display name is managed by the organizer.')
    await sql(
      db,
      'UPDATE people SET consent=1,credits=?,joined=coalesce(joined,unixepoch()*1000) WHERE id=?',
      Number(body.credits),
      m.id
    ).run()
    return json({ ok: true })
  }
  requireThat(m.consent, 403, 'Acknowledge vote visibility first.')
  if (route === 'ballot' && post) {
    await budget(db, 'ballot:' + m.id, 100, 60000)
    return json(await ballot(db, s, m))
  }
  if (route === 'vote' && post) {
    await budget(db, 'write:' + m.id, 80, 60000)
    requireThat(['choice', 'skip', 'undo'].includes(body.kind))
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
    const [total, feedback] = await Promise.all([
      countVotes(db, y, m.id),
      body.kind === 'choice' ? receipt(db, y, id) : null,
    ])
    return json({ id, count: total, ...feedback })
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
      `SELECT 1 FROM shots t JOIN entries e ON e.id=t.entry WHERE e.year=? AND e.live=1 AND t.approved=1 AND t.id=? AND (? OR EXISTS(SELECT 1 FROM holds h WHERE h.year=e.year AND h.voter=? AND e.id IN(h.lo,h.hi) AND h.expires>? AND EXISTS(SELECT 1 FROM seasons z WHERE z.year=e.year AND z.active=1 AND z.closes>?) AND NOT EXISTS(SELECT 1 FROM excluded x WHERE x.year=e.year AND x.voter=h.voter)))`,
      y,
      id,
      Number(unlocked),
      m.id,
      Date.now(),
      Date.now()
    )
    requireThat(found, 404, 'Image unavailable.')
    const obj = await env.MEDIA.get('v1/' + id + (variant === 'context' ? '-context' : '') + '.webp')
    requireThat(obj, 404, 'Image unavailable.')
    return new Response(obj.body, { headers: { 'Content-Type': 'image/webp' } })
  }
  if (route.startsWith('admin/')) {
    guardAdmin(m)
    requireThat(post, 405)
    const action = route.slice(6)
    if (action === 'export' || action === 'signals') {
      await budget(db, 'analysis:' + m.id, 20, 60000)
      requireThat(unlocked, 403, `Make ${config.unlock} active choices to unlock results.`)
      const r = await results(db, s)
      return action === 'export' ? exportData(db, s, r, body.format) : json(await signals(db, y, r))
    }
    return json(await admin(env, s, m, action, body, unlocked))
  }
  requireThat(unlocked, 403, `Make ${config.unlock} active choices to unlock standings and activity.`)
  requireThat(!post || route === 'activity', 405)
  if (route === 'version') {
    const v = await one<{ id: string; final: number; mark: number; cutoff: number }>(
      db,
      `SELECT id,final,cutoff,(${watermark}) mark FROM snapshots WHERE id=?`,
      y,
      s.current_snapshot
    )
    return json({
      version: v && v.mark === v.cutoff && Boolean(v.final) === Date.now() >= s.closes ? v.id : null,
      closed: closed(s),
    })
  }
  requireThat(route === 'board' || route === 'activity' || route === 'detail', 404, 'Unknown route.')
  const result = await results(db, s)
  if (route === 'activity')
    return json(activity(result, post && typeof body.member === 'string' ? body.member : '', m))
  if (route === 'detail') return json(await detail(db, s, result, url.searchParams.get('id') || ''))
  return json(publicBoard(result))
}
export async function serve(req: Request, env: Env, ctx: ExecutionContext, auth = verify) {
  try {
    const url = new URL(req.url)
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
      message = 'Could not assign a member label. Please try again.'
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
    const db = env.DB
    const seasons = await many<{ year: number }>(db, 'SELECT year FROM seasons WHERE active=1')
    for (const s of seasons) {
      await rebuild(db, s.year)
      await recoverReceipts(db, s.year)
    }
    const now = Date.now()
    await db.batch(
      ['holds', 'limits', 'signals'].map((t) => sql(db, 'DELETE FROM ' + t + ' WHERE expires<=?', now))
    )
    if (event.cron === '15 3 * * *') await backup(env)
  },
}
