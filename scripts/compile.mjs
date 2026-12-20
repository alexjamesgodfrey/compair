// Build a numbered local image sequence from an organizer's JSON export.
// Never fetch a URL from an export or copy EXIF, identity or reaction data.
import fs from 'node:fs'
import { resolve, join } from 'node:path'
import { parseArgs } from 'node:util'
import assert from 'node:assert/strict'
import sharp from 'sharp'

export async function compile(data, media, output, options = {}) {
  const { top, context = false, forward = false, alternates = false } = options
  assert(Array.isArray(data.sequence) && data.sequence.length, 'Expected the admin JSON export.')
  if (top !== undefined) assert(Number.isSafeInteger(top) && top > 0, 'Top must be a positive integer.')
  const chosen = [],
    positions = new Set(),
    shots = new Set()
  const list = data.sequence
    .slice()
    .sort(
      (a, b) =>
        (a.position - b.position) * (forward ? 1 : -1) ||
        a.alternate - b.alternate ||
        a.shot.localeCompare(b.shot)
    )
  for (const row of list) {
    assert(Number.isSafeInteger(row.position) && row.position >= 1)
    assert(Number.isSafeInteger(row.alternate) && row.alternate >= 0)
    assert(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(row.shot), 'Invalid source reference.')
    assert(!shots.has(row.shot), 'Duplicate shot.')
    shots.add(row.shot)
    if (top !== undefined && (!Number.isSafeInteger(row.rank) || row.rank > top)) continue
    if (!alternates && positions.has(row.position)) continue
    positions.add(row.position)
    const path = join(resolve(media), row.shot + (context ? '-context' : '') + '.webp')
    assert(fs.lstatSync(path).isFile(), 'Expected a regular image.')
    chosen.push({ path, rank: row.rank, position: row.position })
  }
  assert(chosen.length, 'No matching images.')
  const dir = resolve(output)
  fs.mkdirSync(dir, { mode: 0o700 })
  const frames = []
  try {
    for (const [i, row] of chosen.entries()) {
      const file = String(i + 1).padStart(5, '0') + '.jpg'
      const image = sharp(row.path, { failOn: 'error', limitInputPixels: 50000000 })
      const meta = await image.metadata()
      assert(meta.format === 'webp' && !meta.exif && !meta.xmp, 'Only sanitized WebP files are accepted.')
      await image
        .rotate()
        .resize(1920, 1080, { fit: 'contain', background: '#10243c' })
        .flatten({ background: '#10243c' })
        .toColourspace('srgb')
        .jpeg({ quality: 96, chromaSubsampling: '4:4:4' })
        .toFile(join(dir, file))
      frames.push({ file, position: row.position, rank: row.rank })
    }
    fs.writeFileSync(
      join(dir, 'sequence.json'),
      JSON.stringify({ season: data.season, final: !!data.snapshot?.final, frames }, null, 2) + '\n',
      { mode: 0o600 }
    )
    return frames
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true })
    throw e
  }
}
if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      export: { type: 'string' },
      media: { type: 'string' },
      output: { type: 'string' },
      top: { type: 'string' },
      context: { type: 'boolean' },
      forward: { type: 'boolean' },
      alternates: { type: 'boolean' },
    },
  })
  const { media, output, top } = values
  if (!media || !output || !values.export) throw Error('Pass --export, --media and --output.')
  const data = JSON.parse(fs.readFileSync(values.export, 'utf8'))
  const result = await compile(data, media, output, {
    ...values,
    top: top === undefined ? undefined : Number(top),
  })
  console.log(
    'Prepared',
    result.length,
    'frames locally.',
    data.snapshot?.final ? 'Final standings.' : 'Provisional standings.'
  )
}
