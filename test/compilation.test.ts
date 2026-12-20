import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { setup } from './harness.ts'
// @ts-expect-error The command is also callable as an ES module.
import { compile } from '../scripts/compile.mjs'
import { randomUUID } from 'node:crypto'
import { validate } from '../config/competition.ts'
import raw from '../config/competition.json' with { type: 'json' }
// @ts-expect-error The command is also callable as an ES module.
import { seasonSQL } from '../scripts/season.mjs'

test('organizer export produces a safe countdown with alternate and context options', async () => {
  const h = setup(undefined, 12)
  for (let i = 0; i < 10; i++) {
    const b = (await h.send('ballot', 0, {})).json
    const res = await h.send('vote', 0, {
      kind: 'choice',
      aid: b.id,
      winner: b.entries[i % 2].id,
      idem: randomUUID(),
    })
    assert.equal(res.status, 200)
    await h.settle()
  }
  const data = (await h.send('admin/export', 0, { format: 'json' })).json
  const dir = fs.mkdtempSync(join(tmpdir(), 'example-frames-'))
  try {
    const extra = { ...data.sequence[0], alternate: 1, shot: randomUUID() }
    data.sequence.push(extra)
    const make = (place: string, opts: object = {}) => compile(data, dir, join(dir, place), opts)
    for (const row of data.sequence)
      for (const variant of ['', '-context']) {
        await sharp({ create: { width: 200, height: 100, channels: 3, background: '#2266aa' } })
          .webp()
          .toFile(join(dir, row.shot + variant + '.webp'))
      }
    const frames = await make('normal')
    assert.equal(frames.length, 12)
    assert.equal(frames.at(-1).rank, 1)
    const meta = await sharp(join(dir, 'normal', '00001.jpg')).metadata()
    assert.equal(meta.width, 1920)
    assert.equal(meta.height, 1080)
    assert(!meta.exif && !meta.xmp)
    const order = fs.readFileSync(join(dir, 'normal', 'sequence.json'), 'utf8')
    assert(!order.includes(extra.shot) && !order.includes(extra.uploader))
    const all = await make('context', { forward: true, alternates: true, context: true, top: 1 })
    assert(all.length >= 2 && all.every((x: { rank: number }) => x.rank === 1))
    await assert.rejects(() => make('normal'), /EEXIST/)
    data.sequence[0].shot = '../example'
    await assert.rejects(() => make('unsafe'), /Invalid source/)
    assert(!fs.existsSync(join(dir, 'unsafe')))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
test('season setup preserves a populated calendar and produces private settings for a fork', () => {
  const h = setup()
  const date = h.db.prepare('SELECT * FROM seasons').get()
  h.db.exec(seasonSQL(raw))
  assert.deepEqual(h.db.prepare('SELECT * FROM seasons').get(), date)
  const other = validate({
    ...raw,
    year: 2030,
    opens: '2030-01-01T00:00:00Z',
    closes: '2030-12-01T00:00:00Z',
    unlock: 7,
  })
  h.db.exec(seasonSQL(other))
  const row = h.db.prepare('SELECT * FROM seasons WHERE year=2030').get()!
  assert.equal(row.enrollment, 0)
  assert.equal(row.closes, Date.parse(other.closes))
  assert(other.subtitle.includes('7x'))
  assert.throws(() => validate({ ...other, closes: other.opens }))
  assert.throws(() => validate({ ...other, ranking: { ...raw.ranking, scale: 0 } }))
})
test('reviewed intake preserves contributor ownership, neutral labels, and private invitations', async () => {
  const { prepare } = await import('../scripts/seed.ts')
  const h = setup()
  const dir = fs.mkdtempSync(join(tmpdir(), 'synthetic-season-')),
    input = join(dir, 'input.json'),
    out = join(dir, 'ready')
  try {
    await sharp({ create: { width: 120, height: 80, channels: 3, background: '#883366' } })
      .webp()
      .toFile(join(dir, 'sample.webp'))
    const data = {
      members: [{ key: 'one', admin: true, phone: h.numbers[0], displayName: 'Demo Owner' }, { key: 'two' }],
      uploads: [1, 2].map((source) => ({
        source: 100 + source,
        member: source === 1 ? 'one' : 'two',
        at: raw.opens,
      })),
      entries: ['SUN', 'SKY'].map((label, i) => ({
        label,
        region: 'Sample',
        shots: [
          { source: 101 + i, reviewed: true, box: [0, 0, 1, 1], crop: 'sample.webp', context: 'sample.webp' },
        ],
      })),
    }
    const save = () => fs.writeFileSync(input, JSON.stringify(data))
    const key = randomUUID()
    save()
    assert.deepEqual(await prepare(input, out, key), { entries: 2, assets: 4 })
    const dump = fs.readFileSync(join(out, 'seed.sql'), 'utf8')
    assert(!dump.includes(key) && !dump.includes(h.numbers[0]))
    h.db.exec(dump)
    assert.equal(h.db.prepare("SELECT consent FROM people WHERE alias='Demo Owner'").get()?.consent, 0)
    assert.equal(
      h.db
        .prepare(
          "SELECT count(*) n FROM uploads u JOIN people p ON u.owner=p.id WHERE p.alias LIKE 'Member %'"
        )
        .get()?.n,
      1
    )
    await assert.rejects(() => prepare(input, out, key), /EEXIST/)
    data.entries[0].shots[0].reviewed = false
    save()
    await assert.rejects(() => prepare(input, join(dir, 'invalid'), key), /approved/)
    data.members[0].displayName = h.numbers[0]
    save()
    await assert.rejects(() => prepare(input, join(dir, 'invalid'), key), /display names/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
