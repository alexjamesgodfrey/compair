// Run the real Worker under workerd with Miniflare D1 and R2, replacing only the identity verifier.
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { build } from 'esbuild'
import { DatabaseSync } from 'node:sqlite'
import { restoreArchive } from '../scripts/restore.ts'
import { readFileSync, readdirSync } from 'node:fs'
import { randomUUID, createHmac, createHash, randomBytes } from 'node:crypto'
import { preparePhoto } from '../scripts/plates.ts'
import { canonical } from '../src/core.ts'
import assert from 'node:assert/strict'
const { outputFiles } = await build({
  stdin: {
    contents: `
 import handler,{serve} from './src/index.ts'
 import { Problem } from './src/core.ts'
 export default {
  async fetch(req,env,ctx){
   if(req.url.endsWith('/run-schedule')){await handler.scheduled({cron:'15 3 * * *',scheduledTime:Date.now()+86400000},env);return new Response('ok')}
   if(req.headers.has('x-cookie-mode'))return serve(req,env,ctx,async(_,r)=>{
     if(r.headers.get('authorization')!=='Bearer allowed.test.session')throw new Problem(401,'Sign in required.')
     return {phone:'+12025550100',sub:'user_0100'}
   })
   if(!req.headers.has('x-synthetic'))return handler.fetch(req,env,ctx)
   return serve(req,env,ctx,async()=>({phone:req.headers.get('x-synthetic'),sub:'user_'+req.headers.get('x-synthetic').slice(-4)}))
  }
 }`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  platform: 'browser',
  target: 'es2022',
  format: 'esm',
})
const origin = 'https://worker.test'
const mf = new Miniflare(
  convertV4MiniflareOptions({
    workers: [
      {
        name: 'test-worker',
        script: outputFiles[0].text,
        modules: true,
        compatibilityDate: '2026-12-10',
        d1Databases: ['DB'],
        r2Buckets: ['MEDIA'],
        bindings: {
          ORIGIN: origin,
          PHONE_KEY: 'mock-telephone',
          NETWORK_KEY: 'mock-network',
          ARCHIVE_KEY: 'mock-backup',
          CLERK_URL: 'https://auth.worker.test',
        },
      },
    ],
  })
)
try {
  const db = await mf.getD1Database('DB'),
    bucket = await mf.getR2Bucket('MEDIA')
  for (const f of readdirSync('migrations').sort()) {
    let q = ''
    for (const line of readFileSync('migrations/' + f, 'utf8').split('\n')) {
      if (!line.trim() || line.trim().startsWith('--')) continue
      q += line + '\n'
      if (!q.trim().endsWith(';')) continue
      if (/^CREATE TRIGGER/.test(q) && line !== 'END;' && !/^CREATE TRIGGER.* END;$/.test(line)) continue
      try {
        await db.prepare(q).run()
      } catch (e) {
        console.log('Migration', f, q.slice(0, 90))
        throw e
      }
      q = ''
    }
    assert.equal(q, '')
  }
  await db
    .prepare(
      'UPDATE seasons SET opens=(unixepoch()-86400)*1000,closes=(unixepoch()+604800)*1000 WHERE active=1'
    )
    .run()
  const users = Array.from({ length: 9 }, (_, i) => ({ id: randomUUID(), phone: '+1202555010' + i }))
  users[4].phone = canonical('(403) 555-0104')
  const ids = Array.from({ length: 195 }, () => randomUUID())
  const q = (s, ...p) => db.prepare(s).bind(...p)
  let seed = []
  users.forEach(({ phone, id }, i) => {
    const hash = createHmac('sha256', 'mock-telephone')
      .update('phone:v1:' + phone)
      .digest('hex')
    seed.push(
      q(
        'INSERT INTO people(id,alias,role,invited,consent) VALUES(?,?,?,1,1)',
        id,
        'Synthetic ' + i,
        i ? 'member' : 'admin'
      ),
      q('INSERT INTO identities(hash,person) VALUES(?,?)', hash, id)
    )
  })
  ids.forEach((id, i) => {
    seed.push(
      q('INSERT INTO entries VALUES(?,2026,?,?,1)', id, 'Test ' + i, 'CA'),
      q(
        "INSERT INTO uploads VALUES(?,2026,?,?,'2026-01-01','','reviewed')",
        id,
        users[i % users.length].id,
        i
      ),
      q("INSERT INTO shots VALUES(?,?,?,'[0,0,1,1]',0,1)", id, id, id)
    )
  })
  seed.push(q("INSERT INTO reaction_events VALUES(?,0,123,'add','👍')", ids[0]))
  while (seed.length) await db.batch(seed.splice(0, 60))
  async function call(path, i = 0, body, expected = 200) {
    const res = await mf.dispatchFetch(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        origin,
        'content-type': 'application/json',
        ...(i === null ? {} : { 'x-synthetic': users[i].phone }),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    assert.equal(res.status, expected, path + ' ' + text.slice(0, 80))
    assert.equal(res.headers.get('Cache-Control'), 'private, no-store')
    return res.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : text
  }
  const cron = async () => assert.equal(await (await mf.dispatchFetch(origin + '/run-schedule')).text(), 'ok')
  await call('me', null, null, 401)
  assert.equal((await call('info', null)).open, false)
  const insecure = origin.replace('https:', 'http:')
  const entry = await mf.dispatchFetch(insecure + '/', { redirect: 'manual' })
  assert.equal(entry.headers.get('Location'), origin + '/')
  const stale = await mf.dispatchFetch(insecure + '/api/phone', {
    method: 'POST',
    redirect: 'manual',
    headers: { origin: insecure, 'content-type': 'application/json' },
    body: JSON.stringify({ phone: users[4].phone }),
  })
  assert.equal(stale.status, 403)
  assert.equal(await db.prepare('SELECT count(*) n FROM limits').first('n'), 0)
  assert.equal((await call('phone', null, { phone: '403 555 0104' })).ok, true)
  assert.equal((await call('phone', null, { phone: users[4].phone })).ok, true)
  await call('phone', null, { phone: '403 555 0199' }, 403)
  await cron()
  assert.equal(await db.prepare('SELECT count(*) n FROM snapshots').first('n'), 1)
  await call('board', 0, null, 403)
  const first = await Promise.all([0, 0, 1, 2, 3, 4].map((i) => call('ballot', i, {})))
  assert.deepEqual(first[0], first[1])
  const pairs = first.map((x) =>
    x.entries
      .map((e) => e.id)
      .sort()
      .join('|')
  )
  assert.equal(new Set(pairs).size, 5)
  for (const e of first[0].entries) {
    await bucket.put('v1/' + e.id + '.webp', 'known')
    await bucket.put('v1/' + e.id + '-context.webp', 'known')
    await bucket.put('v2/' + e.id + '-context.webp', 'group-only')
    assert.equal(await call('photo/' + e.id + '/crop'), 'known')
    await call('photo/' + e.id + '/crop', 8, null, 404)
  }
  const choose = (b, i) => ({ kind: 'choice', aid: b.id, winner: b.entries[i % 2].id, idem: randomUUID() })
  const fromCookie = (cookie, from = origin, path = 'resume') =>
    mf.dispatchFetch(origin + '/api/' + path, {
      method: 'POST',
      headers: { origin: from, 'x-cookie-mode': '1', cookie, 'Content-Type': 'application/json' },
      body: '{}',
    })
  const cookie = 'other=value; __session=allowed.test.session; mode=test'
  const boot = await fromCookie(cookie)
  assert.equal(boot.headers.get('cache-control'), 'private, no-store')
  const loaded = await boot.json()
  assert.equal(loaded.ballot.id, first[0].id)
  assert(!/avatar|pixels|seed/.test(JSON.stringify(loaded.ballot)))
  assert.equal(Object.keys(loaded.crops).length, 4)
  for (const data of Object.values(loaded.crops))
    assert.equal(Buffer.from(data, 'base64').toString(), 'known')
  assert.equal((await fromCookie('__session=expired.test.session')).status, 401)
  assert.equal((await fromCookie(cookie, 'https://outside.test')).status, 403)
  assert.equal((await fromCookie(cookie, origin, 'ballot')).status, 401)
  const previews = await Promise.all([0, 0].map(() => call('ahead', 0, { aid: first[0].id })))
  assert.deepEqual(previews[0], previews[1])
  assert.equal(previews[0].crops.length, 6)
  const ownerOf = (id) => ids.indexOf(id) % users.length
  const schedule = [first[0].entries.map((entry) => ownerOf(entry.shots[0]))]
  for (let i = 0; i < 6; i += 2) schedule.push(previews[0].crops.slice(i, i + 2).map(ownerOf))
  for (const [i, owners] of schedule.entries()) {
    assert.equal(new Set(owners).size, 2)
    for (const owner of owners) {
      assert(owner >= 0)
      assert(!(schedule[i - 1]?.includes(owner) && schedule[i - 2]?.includes(owner)))
    }
  }
  const previewCrop = previews[0].crops[0]
  await bucket.put('v1/' + previewCrop + '.webp', 'preview')
  assert.equal(await call('photo/' + previewCrop + '/crop'), 'preview')
  await call('photo/' + previewCrop + '/context', 0, null, 404)
  await call('photo/' + previewCrop + '/crop', 1, null, 404)
  await q('INSERT INTO original_members VALUES(2026,?)', users[0].id).run()
  assert.equal(await call('photo/' + first[0].entries[0].id + '/context'), 'group-only')
  await bucket.put('v2/' + previewCrop + '-context.webp', 'ahead-scene')
  assert.equal(await call('photo/' + previewCrop + '/context'), 'ahead-scene')
  const pixels = 'dGVz'.repeat(9216)
  assert.equal((await call('avatar', 0, { pixels })).pixels, pixels)
  assert.equal((await call('me', 0)).avatar.pixels, pixels)
  await call('avatar', 0, { pixels: 'A'.repeat(40000) }, 413)
  assert.equal((await call('avatar', 0, { pixels: null })).pixels, null)
  const data = choose(first[0], 0)
  // The current ballot survives an attribution correction to its own voter.
  await q('UPDATE uploads SET owner=? WHERE id=?', users[0].id, data.winner).run()
  assert.equal((await call('ballot', 0, {})).id, first[0].id)
  const copies = await Promise.all([call('vote', 0, data), call('vote', 0, data)])
  assert.equal(copies[0].id, copies[1].id)
  assert.deepEqual(copies[0].avatars[data.winner], (await call('me')).avatar)
  assert.equal(Object.keys(copies[0].avatars).length, 2)
  const promoted = await call('ballot', 0, {})
  assert.deepEqual(promoted.entries.map((e) => e.shots[0]).sort(), previews[0].crops.slice(0, 2).sort())
  await Promise.all([1, 2, 3, 4].map((i) => call('vote', i, choose(first[i + 1], i))))
  for (let i = 0; i < 9; i++) await call('vote', 0, choose(await call('ballot', 0, {}), i))
  const before = await call('board')
  assert.equal(before.total, 14)
  assert.equal(before.scores.length, 195)
  const detail = await call('detail?id=' + ids[0])
  assert(detail.history.every((x) => Number.isFinite(x.score)))
  assert.equal(detail.timeline[0].emoji, '👍')
  await call('avatar', 1, { pixels })
  const activity = await call('activity')
  assert.equal(activity.events.length, 14)
  assert.equal(activity.avatars['Synthetic 1'].pixels, pixels)
  assert.equal(Object.keys(activity.avatars).length, 5)
  assert.equal((await call('version')).catalogSize, 195)
  assert.equal((await call('version')).directory, before.directory)
  await call('profile', 1, { alias: 'synthetic 2', credits: false }, 409)
  await call('profile', 1, { alias: 'Cobalt 3', credits: false })
  assert.equal((await call('me', 1)).alias, 'Cobalt 3')
  assert.notEqual((await call('version')).directory, before.directory)
  assert.equal((await call('version')).version, before.snapshot)
  await call('profile', 1, { alias: 'Synthetic 1', credits: false })
  const group = { people: users.slice(1, 3).map((x) => x.id), restore: false }
  const preview = await call('admin/preview', 0, group)
  const correction = { ...group, reason: 'Check atomic writes', expected: preview.expected }
  await call('admin/apply', 0, correction)
  const history = await call('admin/revisions', 0, {})
  assert.deepEqual(history.revisions[0].names.sort(), ['Synthetic 1', 'Synthetic 2'])
  assert.equal(history.avatars['Synthetic 1'].pixels, pixels)
  await call('admin/apply', 0, correction, 409)
  assert.equal((await call('board')).total, 12)
  group.restore = true
  const restore = await call('admin/preview', 0, group)
  await call('admin/apply', 0, { ...group, reason: 'Reviewed fixture data', expected: restore.expected })
  const after = await call('board')
  assert.deepEqual(
    after.scores.map((x) => x.score),
    before.scores.map((x) => x.score)
  )
  const drawn = await call('ballot', 0, {})
  const match = { kind: 'draw', aid: drawn.id, idem: randomUUID() }
  const [t1, t2] = await Promise.all([call('vote', 0, match), call('vote', 0, match)])
  assert.deepEqual(t1, t2)
  assert.equal(t1.ratings.length, 2)
  assert.equal((await call('activity')).events[0].draw, true)
  const held = await call('ballot', 0, {})
  await call('vote', 0, { kind: 'undo', aid: drawn.id, idem: randomUUID() })
  const [back, dup] = await Promise.all([call('ballot', 0, {}), call('ballot', 0, {})])
  assert.deepEqual(back, dup)
  assert.notEqual(back.id, drawn.id)
  assert.deepEqual(back.entries, drawn.entries)
  await call('vote', 0, choose(held, 0), 409)
  await call('vote', 0, { kind: 'draw', aid: back.id, idem: randomUUID() })
  const b = await call('ballot', 0, {})
  assert.deepEqual(b.entries, held.entries)
  // Use the real credential boundary and R2 binding for the upload path.
  await q('INSERT INTO original_members VALUES(2026,?)', users[1].id).run()
  await q(
    `INSERT INTO plate_publishers(year,person,account,identity_hash)
    SELECT 2026,c.person,c.sub,i.hash FROM clerk_accounts c JOIN identities i USING(person) WHERE c.person=?`,
    users[1].id
  ).run()
  const device = randomBytes(32).toString('hex')
  const code = 'PAIR-' + createHash('sha256').update(device).digest('hex')
  await call('publisher/connect', 1, { code })
  const review = await preparePhoto({
    photo: 'public/plate.webp',
    box: [0.18, 0.28, 0.64, 0.4],
    label: 'ROADSTER',
    region: 'CA',
  })
  const upload = () =>
    mf.dispatchFetch(origin + '/api/uploader/add?year=2026', {
      method: 'POST',
      headers: {
        Origin: origin,
        Authorization: 'CompairUpload ' + device,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(review),
    })
  const added = await (await upload()).json()
  assert.equal(added.added, true, added.error)
  assert.equal((await (await upload()).json()).added, false)
  assert.equal((await call('board')).scores.length, 196)
  for (const [suffix, field] of [
    ['v1/', 'redacted'],
    ['v2/', 'scene'],
  ]) {
    const image = await bucket.get(suffix + added.shot + '-context.webp')
    assert.equal(Buffer.from(await image.arrayBuffer()).toString('base64'), review[field])
  }
  const originalPhoto = await mf.dispatchFetch(origin + '/api/photo/' + added.shot + '/context', {
    headers: { 'x-synthetic': users[0].phone },
  })
  assert.equal(Buffer.from(await originalPhoto.arrayBuffer()).toString('base64'), review.scene)
  await call('publisher/disconnect', 1, {})
  assert.equal((await upload()).status, 403)
  await call('admin/settings', 1, {}, 403)
  await db.prepare('UPDATE seasons SET closes=unixepoch()*1000-1').run()
  await call('vote', 0, choose(b, 0), 409)
  await call('ballot', 1, {}, 409)
  await cron()
  const final = await call('board')
  assert.equal(final.final, true)
  assert.equal(final.revision, 1)
  await cron()
  assert.equal((await call('board')).revision, 1)
  const exported = await call('admin/export', 0, { format: 'json' })
  assert.equal(exported.sequence.length, 196)
  assert(exported.events.filter((x) => x.kind === 'assign').every((x) => typeof x.fit_through === 'number'))
  // Grant a regular participant access in a closed season, then revoke it.
  await q(
    `INSERT INTO record_readers(year,person,account,identity_hash)
     SELECT 2026,c.person,c.sub,i.hash FROM clerk_accounts c JOIN identities i USING(person) WHERE c.person=?`,
    users[1].id
  ).run()
  assert.equal((await call('me', 1)).reader, true)
  await call('records/summary', 1, {}, 403) // not yet unlocked
  await call('admin/settings', 1, {}, 403)
  await db.prepare('UPDATE record_readers SET revoked=granted').run()
  assert.equal((await call('me', 1)).reader, false)
  const archives = await bucket.list({ prefix: 'backup/v2/' })
  const manifests = archives.objects.filter((x) => x.key.endsWith('/manifest.enc'))
  assert.equal(manifests.length, 3)
  const recoveredCounts = []
  for (const manifest of manifests) {
    const id = manifest.key.split('/')[2],
      prefix = 'backup/v2/' + id + '/'
    const parts = new Map()
    for (const obj of archives.objects.filter((x) => x.key.startsWith(prefix))) {
      const item = await bucket.get(obj.key)
      parts.set(obj.key.slice(prefix.length), new Uint8Array(await item.arrayBuffer()))
    }
    const restored = new DatabaseSync(':memory:')
    const result = restoreArchive(restored, id, (file) => parts.get(file), 'mock-backup')
    assert.equal(result.checked, 1)
    assert.equal(result.counts.entries, result.counts.rating_receipts ? 196 : 195)
    assert.equal(restored.prepare('SELECT count(*) n FROM plate_publishers').get().n, 0)
    assert.equal(result.counts.rating_history, result.counts.snapshots)
    recoveredCounts.push(result.counts.rating_receipts)
    assert.equal(
      result.counts.rating_receipts,
      restored.prepare("SELECT count(*) n FROM events WHERE kind='choice'").get().n
    )
    assert.equal(restored.prepare('SELECT count(*) n FROM holds').get().n, 0)
    assert.equal(restored.prepare('SELECT count(*) n FROM current_holds').get().n, 0)
    assert.throws(() => restored.exec('DELETE FROM snapshots'), /immutable/)
    if (result.counts.events) assert.throws(() => restored.exec('DELETE FROM events'), /immutable/)
    restored.close()
  }
  assert.deepEqual(
    recoveredCounts.sort((a, b) => a - b),
    [0, exported.receipts.length, exported.receipts.length]
  )
  await cron()
  const remaining = (await bucket.list({ prefix: 'backup/v2/' })).objects
  assert.equal(remaining.filter((x) => x.key.endsWith('/manifest.enc')).length, 3)
  assert(await bucket.get('v2/' + added.shot + '.webp'))
  console.log(
    'PASS workerd • D1 migrations, triggers, concurrent reservations, compensation, versioning, own-photo voting, 195-entry replay, add-only upload, cutoff, scheduled rotation and private R2'
  )
} finally {
  await mf.dispose()
}
