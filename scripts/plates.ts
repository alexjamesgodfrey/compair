// Private, local photo preparation and append-only publishing. No browser
// cookies, cloud credentials or production data are needed by a fresh clone.
import { createHash, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  closeSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve, extname } from 'node:path'
import { parseArgs } from 'node:util'
import sharp from 'sharp'
import config from '../config/competition.ts'
import deployment from '../infra/deployment.json' with { type: 'json' }
import { validatePhoto } from '../src/publishing.ts'
import { Problem } from '../src/core.ts'

const target = process.env.COMPAIR_DEPLOYMENT
  ? (JSON.parse(readFileSync(resolve(process.env.COMPAIR_DEPLOYMENT), 'utf8')) as { domain: string })
  : deployment
const site = 'https://' + target.domain
const origin = new URL(site).origin
const year = config.year
const limit = 64_000_000
type Input = {
  photo: string
  box: number[]
  label: string
  region: string
  crop?: string
  credit?: string
  uploaded?: string
  reactions?: { emoji: string; at: string }[]
}
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}
const usage = `npm run plates:connect
npm run plates:status
npm run plates:add -- --photo PATH --label TEXT --region CODE --box x,y,width,height
npm run plates:add -- --manifest PATH
npm run plates:publish -- --review FILE_OR_FOLDER

Use a tight plate box on the upright photo. Coordinates are fractions from 0 to 1 or whole pixels.
Optional flags include --credit "Exact username", --at ISO_TIME and --crop PATH.
Preparation is offline. Inspect crop.webp, scene.webp and redacted.webp in the private review folder.
Publication sends only the matching reviewed .compair file(s) to ${origin} for ${year}.`

function regular(path: string, max: number) {
  const info = lstatSync(path)
  check(
    info.isFile() && info.size > 0 && info.size <= max,
    'Expected a regular, nonempty local file within the size limit.'
  )
  return readFileSync(path)
}
function connectKey(root: string, create: boolean) {
  check(site === origin && /^https:\/\/[a-z0-9.-]+$/.test(site), 'Invalid competition host.')
  const dir = join(root, '.config', 'compair')
  const file = join(dir, new URL(site).hostname + '-' + year + '.token')
  if (create) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const info = lstatSync(dir)
    check(
      info.isDirectory() && (process.platform === 'win32' || (info.mode & 0o077) === 0),
      'The Compair config directory must be private.'
    )
    try {
      const fd = openSync(file, 'wx', 0o600)
      try {
        writeFileSync(fd, randomBytes(32).toString('hex'))
      } finally {
        closeSync(fd)
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
  }
  let token = ''
  try {
    const info = lstatSync(file)
    if (info.isFile() && info.nlink === 1 && (process.platform === 'win32' || (info.mode & 0o077) === 0))
      token = readFileSync(file, 'utf8')
  } catch {}
  check(
    /^[0-9a-f]{64}$/.test(token),
    'Run npm run plates:connect on this computer first. Keep the local key private.'
  )
  return token
}
export function pair(root = homedir()) {
  const token = connectKey(root, true)
  return 'PAIR-' + createHash('sha256').update(token).digest('hex')
}
async function image(path: string) {
  check(/\.(?:png|jpe?g|webp|heic|heif|avif)$/i.test(path), 'Use a local JPEG, PNG, WebP, HEIC or AVIF.')
  const original = regular(path, 52_428_800)
  async function decode(data: Buffer) {
    const raw = sharp(data, { limitInputPixels: limit, failOn: 'error' })
    const meta = await raw.metadata()
    check(
      ['jpeg', 'png', 'heif', 'webp'].includes(meta.format) && (meta.pages ?? 1) === 1,
      'Expected a single still image.'
    )
    return raw
      .autoOrient()
      .flatten({ background: '#ffffff' })
      .toColourspace('srgb')
      .raw()
      .toBuffer({ resolveWithObject: true })
  }
  try {
    return await decode(original)
  } catch {
    if (process.platform === 'darwin' && /\.hei[cf]$/i.test(path)) {
      const temp = mkdtempSync(join(tmpdir(), 'compair-'))
      try {
        const file = join(temp, 'frame.png')
        execFileSync('/usr/bin/sips', ['-s', 'format', 'png', resolve(path), '--out', file], {
          stdio: 'ignore',
          timeout: 30000,
        })
        return await decode(regular(file, 210_000_000))
      } catch {
      } finally {
        rmSync(temp, { recursive: true, force: true })
      }
    }
    throw Error('Cannot read this still photo. Try a JPEG or PNG under 50 MiB and 64 megapixels.')
  }
}
async function encode(source: ReturnType<typeof sharp>, crop = false) {
  for (const quality of crop ? [95, 90, 84, 75, 65] : [87, 82, 76, 69, 60, 50]) {
    const b = await source.clone().webp({ quality, effort: 5, smartSubsample: true }).toBuffer()
    if (b.length <= (crop ? 210000 : 460000)) return b.toString('base64')
  }
  throw Error('Choose a smaller image.')
}
export async function preparePhoto(input: Input, root = process.cwd()) {
  check(
    input &&
      typeof input.photo === 'string' &&
      typeof input.label === 'string' &&
      typeof input.region === 'string',
    'Each image needs a photo, plate text and region.'
  )
  check(
    Object.keys(input).every((k) =>
      ['photo', 'crop', 'box', 'label', 'region', 'credit', 'uploaded', 'reactions'].includes(k)
    ),
    'Unknown manifest field. Check the photo guide.'
  )
  const { data, info } = await image(resolve(root, input.photo)),
    W = info.width,
    H = info.height
  const box = input.box
  check(
    Array.isArray(box) && box.length === 4 && box.every(Number.isFinite),
    'Supply x,y,width,height on the upright photo.'
  )
  const units = box.every((v) => v >= 0 && v <= 1)
  check(units || box.every(Number.isInteger), 'Use fractions or whole pixel coordinates.')
  const [x, y, w, h] = box.map((n, i) => (units ? Math.round(n * (i % 2 ? H : W)) : n))
  check(
    x >= 0 && y >= 0 && w >= 16 && h >= 8 && x + w <= W + 1 && y + h <= H + 1 && w * h <= W * H * 0.65,
    'Use a tight plate rectangle inside the photo.'
  )
  const width = Math.min(w, W - x),
    height = Math.min(h, H - y)
  const upright = () => sharp(data, { raw: info })
  const alternate = input.crop ? await image(resolve(root, input.crop)) : null
  const close = alternate
    ? sharp(alternate.data, { raw: alternate.info })
    : upright().extract({ left: x, top: y, width, height })
  const crop = await encode(
    close
      .resize({
        width: Math.min(920, Math.max(320, alternate?.info.width ?? width)),
        height: 560,
        fit: 'inside',
        kernel: 'lanczos3',
      })
      .sharpen({ sigma: 0.65 }),
    true
  )
  const full = await upright()
    .resize({ width: 1440, height: 1440, fit: 'inside', withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true })
  const sceneImage = () => sharp(full.data, { raw: full.info })
  const scene = await encode(sceneImage())
  const fw = full.info.width,
    fh = full.info.height,
    left = Math.floor((x * fw) / W),
    top = Math.floor((y * fh) / H)
  const tight = await sceneImage()
    .extract({
      left,
      top,
      width: Math.ceil(((x + width) * fw) / W) - left,
      height: Math.ceil(((y + height) * fh) / H) - top,
    })
    .png()
    .toBuffer()
  const tiny = await sceneImage().resize({ width: 22, height: 22, fit: 'inside' }).png().toBuffer()
  const redacted = await encode(
    sharp(tiny)
      .resize(fw, fh, { fit: 'fill' })
      .blur(14)
      .composite([{ input: tight, left, top }])
  )
  const review = {
    format: 'compair-photo-1',
    year,
    label: input.label.trim(),
    region: input.region.trim().toUpperCase() === 'UNKNOWN' ? '' : input.region.trim(),
    box: [x / W, y / H, width / W, height / H],
    credit: input.credit ?? null,
    uploaded: input.uploaded ?? null,
    reactions: input.reactions ?? [],
    crop,
    scene,
    redacted,
  }
  await validatePhoto(review, year)
  return review
}
type Review = Awaited<ReturnType<typeof preparePhoto>>
const images = ['crop', 'scene', 'redacted'] as const
export async function prepareBatch(inputs: Input[], root: string, destination: string) {
  check(
    Array.isArray(inputs) && inputs.length >= 1 && inputs.length <= 100,
    'Prepare 1 to 100 reviewed photos at a time.'
  )
  mkdirSync(destination, { mode: 0o700, recursive: true })
  check(lstatSync(destination).isDirectory(), 'Use a private directory.')
  const dir = mkdtempSync(join(destination, 'review-'))
  for (const [i, input] of inputs.entries()) {
    const item = await preparePhoto(input, root)
    const sub = join(dir, String(i + 1).padStart(3, '0'))
    mkdirSync(sub, { mode: 0o700 })
    for (const field of images)
      writeFileSync(join(sub, field + '.webp'), Buffer.from(item[field], 'base64'), {
        mode: 0o600,
        flag: 'wx',
      })
    writeFileSync(join(sub, 'photo.compair'), JSON.stringify(item), { mode: 0o600, flag: 'wx' })
  }
  writeFileSync(join(dir, 'batch.json'), JSON.stringify({ count: inputs.length }), {
    mode: 0o600,
    flag: 'wx',
  })
  return dir
}
export async function readReview(file: string) {
  const item = JSON.parse(regular(file, 1599999).toString('utf8')) as Review
  await validatePhoto(item, year)
  for (const field of images) {
    const data = Buffer.from(item[field], 'base64')
    check(
      regular(join(dirname(file), field + '.webp'), 460000).equals(data),
      'Preview and review file differ. Prepare a new review.'
    )
    await sharp(data, { limitInputPixels: 1440 * 1440, failOn: 'warning' })
      .raw()
      .toBuffer()
  }
  return item
}
export async function request(action: 'status' | 'add', review?: Review, root = homedir(), send = fetch) {
  const token = connectKey(root, false)
  const response = await send(origin + '/api/uploader/' + action + '?year=' + year, {
    method: 'POST',
    headers: { Origin: origin, Authorization: 'CompairUpload ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(review ?? {}),
    redirect: 'error',
    signal: AbortSignal.timeout(60000),
  })
  const data = (await response.json()) as {
    error?: string
    added?: boolean
    year: number
    expires: number
    entry?: string
    shot?: string
  }
  check(response.ok, data.error || 'Upload service unavailable.')
  check(data.year === year, 'Unexpected competition year.')
  if (action === 'add')
    check(
      typeof data.added === 'boolean' && data.entry && data.shot,
      'Unexpected reply. Retry the same file to confirm.'
    )
  return data
}
async function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      photo: { type: 'string' },
      crop: { type: 'string' },
      box: { type: 'string' },
      label: { type: 'string' },
      region: { type: 'string' },
      credit: { type: 'string' },
      at: { type: 'string' },
      manifest: { type: 'string' },
      review: { type: 'string' },
      help: { type: 'boolean' },
    },
  })
  if (values.help) {
    console.log(usage)
    return
  }
  check(positionals.length === 1, 'Use --help to check the command and flags.')
  const [command] = positionals
  const flags = Object.keys(values)
  if (command === 'connect' || command === 'status') check(!flags.length, 'This command takes no options.')
  if (command === 'prepare')
    check(
      !values.review && (!values.manifest || flags.length === 1),
      'Use --manifest on its own or supply a single photo with its details.'
    )
  if (command === 'connect') {
    console.log(
      'In ' +
        origin +
        ' open Account → Plate uploads. Paste this pairing code and choose Connect computer.\n' +
        pair() +
        '\nOnly authorize codes generated on your own computer. The private key stays on this computer.'
    )
    return
  }
  if (command === 'status') {
    const r = await request('status')
    console.log('Add-only access for', year, 'until', new Date(r.expires).toISOString())
    return
  }
  if (command === 'prepare') {
    const root = values.manifest ? dirname(resolve(values.manifest)) : process.cwd()
    const list = values.manifest
      ? JSON.parse(regular(values.manifest, 1048576).toString('utf8'))
      : [
          {
            photo: values.photo,
            crop: values.crop,
            box: values.box?.split(',').map(Number),
            label: values.label,
            region: values.region,
            credit: values.credit,
            uploaded: values.at,
          },
        ]
    const dir = await prepareBatch(list, root, join('private', 'plate-reviews'))
    console.log(
      'Prepared',
      list.length,
      'locally. Review the three WebPs in each folder before publishing.\n' + dir
    )
    return
  }
  check(
    command === 'publish' && values.review && flags.length === 1,
    'Pass --review FILE_OR_FOLDER. Use --help for the full workflow.'
  )
  const path = resolve(values.review)
  let files: string[]
  if (lstatSync(path).isDirectory()) {
    const batch = JSON.parse(regular(join(path, 'batch.json'), 1024).toString())
    check(Number.isInteger(batch.count) && batch.count >= 1 && batch.count <= 100, 'Invalid review folder.')
    files = Array.from({ length: batch.count }, (_, i) =>
      join(path, String(i + 1).padStart(3, '0'), 'photo.compair')
    )
  } else {
    check(extname(path) === '.compair', 'Pass a prepared review file.')
    files = [path]
  }
  for (const file of files) await readReview(file)
  await request('status')
  for (const [i, file] of files.entries()) {
    const r = await request('add', await readReview(file))
    console.log(i + 1, 'of', files.length, r.added ? 'published' : 'already published')
  }
}
if (import.meta.main)
  run().catch((e) => {
    console.error(
      e instanceof Problem
        ? e.message
        : e instanceof Error && e.name === 'Error' && !('code' in e)
          ? e.message
          : 'Could not complete the request. Check local inputs and connection, then retry the same review.'
    )
    process.exitCode = 1
  })
