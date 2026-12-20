// For an empty contest only. All files stay local. This command deliberately
// accepts reviewed WebP pairs and has no access to Messages, Contacts or R2.
import { randomUUID, createHmac } from 'node:crypto'
import { lstatSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { resolve, join, relative, isAbsolute, dirname } from 'node:path'
import { parseArgs } from 'node:util'
import { strict as assert } from 'node:assert'
import sharp from 'sharp'
import config from '../config/competition.ts'
import { canonical } from '../src/core.ts'

type Person = { key: string; displayName?: string; phone?: string; admin?: boolean; invited?: boolean }
type Upload = { source: number; member: string; at: string }
type Shot = { source: number; reviewed: boolean; box: number[]; crop: string; context: string }
type Entry = { label: string; region: string; shots: Shot[] }
type Contest = { members: Person[]; uploads: Upload[]; entries: Entry[] }
const literal = (s: string) => "'" + s.replaceAll("'", "''") + "'"
function label(value: string) {
  assert(
    typeof value === 'string' && value.trim().length > 0 && value.length <= 60 && !/[\x00-\x1f@]/.test(value),
    'Choose a short display label.'
  )
  return literal(value.trim())
}
export async function prepare(input: string, output: string, secret: string) {
  assert(secret.length >= 32, 'Use a strong phone key.')
  const data = JSON.parse(readFileSync(input, 'utf8')) as Contest
  const root = dirname(resolve(input))
  const people = new Map<string, string>(),
    owners = new Map<number, string>(),
    phones = new Set<string>()
  const lines: string[] = [],
    files = new Map<string, Buffer>()
  assert(data.members.filter((x) => x.admin).length === 1, 'Designate one initial organizer.')
  for (const member of data.members) {
    const id = randomUUID()
    assert(member.key && !people.has(member.key), 'Duplicate member.')
    assert(!member.admin || member.phone, 'The organizer needs a verified mobile number at login.')
    const alias = member.displayName?.trim() || 'Member ' + id.slice(0, 6).toUpperCase()
    assert(!/(?:\d[\s.+()_-]*){7}/.test(alias), 'Keep numbers out of display names.')
    people.set(member.key, id)
    lines.push(
      `INSERT INTO people(id,alias,role,invited) VALUES('${id}',${label(alias)},'${member.admin ? 'admin' : 'member'}',${member.admin || member.invited ? 1 : 0});`
    )
    if (!member.phone) continue
    const phone = canonical(member.phone)
    assert(!phones.has(phone), 'Duplicate phone number.')
    phones.add(phone)
    const hash = createHmac('sha256', secret)
      .update('phone:v1:' + phone)
      .digest('hex')
    lines.push(`INSERT INTO identities(hash,person,version) VALUES('${hash}','${id}',1);`)
  }
  for (const item of data.uploads) {
    const owner = people.get(item.member)
    assert(
      owner && Number.isSafeInteger(item.source) && item.source > 0 && !owners.has(item.source),
      'Invalid upload or unknown contributor.'
    )
    const timestamp = new Date(item.at).toISOString()
    const id = randomUUID()
    owners.set(item.source, id)
    lines.push(
      `INSERT INTO uploads VALUES('${id}',${config.year},'${owner}',${item.source},'${timestamp}','','reviewed');`
    )
  }
  assert(data.entries.length >= 2, 'Supply at least two different entries.')
  const distinct = new Set<string>()
  for (const item of data.entries) {
    const id = randomUUID()
    const key = JSON.stringify([item.region.trim().toLowerCase(), item.label.trim().toLowerCase()])
    assert(
      !distinct.has(key) && item.shots.length > 0,
      'Combine duplicate entries into one with alternate shots.'
    )
    distinct.add(key)
    lines.push(
      `INSERT INTO entries VALUES('${id}',${config.year},${label(item.label)},${label(item.region)},1);`
    )
    const placed = new Set<number>()
    for (const [ordinal, shot] of item.shots.entries()) {
      const uuid = randomUUID(),
        upload = owners.get(shot.source)
      assert(
        upload && !placed.has(shot.source) && shot.reviewed === true,
        'Only approved shots from distinct uploads are allowed.'
      )
      placed.add(shot.source)
      const [x, y, w, h] = shot.box
      assert(
        shot.box.length === 4 &&
          shot.box.every(Number.isFinite) &&
          x >= 0 &&
          y >= 0 &&
          w > 0 &&
          h > 0 &&
          x + w <= 1.00001 &&
          y + h <= 1.00001,
        'Use normalized x, y, width and height.'
      )
      lines.push(
        `INSERT INTO shots VALUES('${uuid}','${id}','${upload}',${literal(JSON.stringify(shot.box))},${ordinal},1);`
      )
      for (const name of ['crop', 'context'] as const) {
        const p = resolve(root, shot[name]),
          local = relative(root, p)
        assert(
          !isAbsolute(local) && !local.startsWith('..') && lstatSync(p).isFile(),
          'Choose a reviewed file in the intake directory.'
        )
        const bytes = readFileSync(p)
        const img = sharp(bytes, { limitInputPixels: 30000000, failOn: 'error' })
        const m = await img.metadata()
        assert(
          m.format === 'webp' && !m.exif && !m.xmp && !m.iptc && !m.hasAlpha && (m.pages ?? 1) === 1,
          'Use opaque, still WebPs stripped of metadata.'
        )
        await img.stats()
        files.set(uuid + (name === 'crop' ? '' : '-context') + '.webp', bytes)
      }
    }
  }
  const folder = resolve(output)
  mkdirSync(folder, { mode: 0o700 })
  try {
    mkdirSync(join(folder, 'v1'), { mode: 0o700 })
    for (const [name, bytes] of files) writeFileSync(join(folder, 'v1', name), bytes, { mode: 0o600 })
    writeFileSync(join(folder, 'seed.sql'), lines.join('\n') + '\n', { mode: 0o600 })
  } catch (e) {
    rmSync(folder, { recursive: true, force: true })
    throw e
  }
  return { entries: data.entries.length, assets: files.size }
}
if (import.meta.main) {
  const { values } = parseArgs({
    options: { input: { type: 'string' }, output: { type: 'string' }, 'key-file': { type: 'string' } },
  })
  if (!values.input || !values.output || !values['key-file'])
    throw Error('Pass --input, --output and --key-file.')
  console.log(
    'Private files prepared',
    await prepare(values.input, values.output, readFileSync(values['key-file'], 'utf8').trim())
  )
}
