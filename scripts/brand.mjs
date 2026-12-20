import config from '../config/competition.ts'
import fs from 'node:fs'
import * as kit from 'fontkit'
import sharp from 'sharp'
const font = (name, w) =>
  kit.openSync('node_modules/@fontsource/' + name + '/files/' + name + '-latin-' + w + '-normal.woff2')
const display = font('barlow-condensed', 700),
  script = font('lobster', 400),
  small = font('barlow-condensed', 600)
const ink = config.art.ink,
  red = config.art.accent
function letters(text, f, cx, y, width, height, fill, space = 0) {
  const run = f.layout(text),
    w = run.advanceWidth + space * (run.glyphs.length - 1)
  let x = 0
  const glyphs = run.glyphs
    .map((g, i) => {
      const a = run.positions[i],
        p =
          '<path transform="translate(' +
          (x + a.xOffset) +
          ' ' +
          a.yOffset +
          ')" d="' +
          g.path.toSVG() +
          '"/>'
      x += a.xAdvance + space
      return p
    })
    .join('')
  return (
    '<g fill="' +
    fill +
    '" transform="translate(' +
    (cx - width / 2) +
    ' ' +
    y +
    ') scale(' +
    width / w +
    ' ' +
    -height / f.capHeight +
    ')">' +
    glyphs +
    '</g>'
  )
}
const svg = (w, h, content) =>
  '<svg xmlns="http://www.w3.org/2000/svg" width="' +
  w +
  '" height="' +
  h +
  '" viewBox="0 0 ' +
  w +
  ' ' +
  h +
  '">' +
  content +
  '</svg>'
let seed = 33
const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const tree = (x, y, h, c) =>
  `<path fill="${c}" transform="translate(${x} ${y}) scale(${h / 100})" d="M0 0L-12 38L-6 35L-19 60L-11 57L-25 83L-15 79L-30 100H30L15 79L25 83L11 57L19 60L6 35L12 38Z"/>`
const ridge = (base, amp, c, n, start = 0) =>
  Array.from({ length: n }, (_, i) => {
    let x = (i / n) * 1060 - 30,
      a = base - amp * Math.abs(x / 500 - 1) ** 1.6 + Math.sin(x / 27) * 6 - Math.cos(x / 40) * 9,
      h = start + 9 + rng() * 23
    return tree(x, a - h, h + 90, c)
  }).join('')
const slot = (x, y) =>
  `<g transform="translate(${x} ${y})"><rect x="-30" y="-11" width="60" height="22" rx="11" fill="url(#rim)" stroke="#f5f4ef" stroke-width="3"/><rect x="-27" y="-8" width="54" height="15" rx="8" fill="#273343"/><rect x="-26" y="-3" width="52" height="10" rx="5" fill="#606468"/></g>`
const bg = `<defs>
 <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#b8d6e5"/><stop offset=".45" stop-color="#fff1cc"/><stop offset=".76" stop-color="#fabb7d"/><stop offset="1" stop-color="#fb7e51"/></linearGradient>
 <linearGradient id="rim" x2=".3" y2="1"><stop stop-color="#899da5"/><stop offset=".023" stop-color="#fcf7e9"/><stop offset=".05" stop-color="#aac0c5"/><stop offset=".29" stop-color="#f3eacd"/><stop offset=".7" stop-color="#ffecc5"/><stop offset=".96" stop-color="#e2e0c6"/><stop offset="1" stop-color="#698592"/></linearGradient>
 <linearGradient id="edge" x2=".2" y2="1"><stop stop-color="#faffff"/><stop offset=".8" stop-color="#b9b09c"/><stop offset="1" stop-color="#666e70"/></linearGradient>
 <linearGradient id="sun" x2="0" y2="1"><stop stop-color="#ffce72"/><stop offset="1" stop-color="#ef5534"/></linearGradient>
 <clipPath id="inner"><rect x="23" y="23" width="954" height="454" rx="28"/></clipPath>
 </defs>
 <rect x="2" y="4" width="996" height="495" rx="44" fill="url(#edge)" stroke="#586069" stroke-width="3"/>
 <rect x="4" y="2" width="992" height="491" rx="43" fill="url(#rim)" stroke="#e4e8e2" stroke-width="3"/>
 <g clip-path="url(#inner)">
 <rect width="1000" height="500" fill="url(#sky)"/>
 <circle cx="514" cy="268" r="154" fill="url(#sun)" opacity=".7"/>
 <path fill="#fffae4" opacity=".82" d="M0 101L128 99Q165 69 201 100L360 104L0 112ZM610 149L819 137Q846 110 904 136L1000 128V145ZM0 251L170 244L350 250ZM449 211L702 209L578 218Z"/>
 <path fill="#e09865" d="M0 309L90 233L162 258L253 238L388 320L577 293L724 201L823 209L879 176L1000 221V500H0Z"/>
 <path fill="#b56b51" d="M0 201L153 305L237 274L288 307L303 302L500 402L652 277L698 263L737 218L766 225L796 184L855 210L1000 158V500H0Z"/>
 <path fill="#fce2bc" d="M616 309L738 216L768 227L796 184L856 211L803 208L816 236L790 213L758 263L738 240L699 272Z"/>
 <path fill="#667e8a" d="M0 218L118 298L193 287L333 351L549 400L710 325L1000 207V500H0Z"/>
 <path fill="#426477" d="M0 225L162 337L251 327L420 400L645 374L856 308L1000 252V500H0Z"/>
 ${ridge(426, 140, '#305366', 140)}
 <path fill="#233f55" d="M0 358Q338 407 507 398Q777 379 1000 334V500H0Z"/>
 ${ridge(442, 82, '#17394b', 110, 18)}
 ${tree(39, 108, 279, ink) + tree(80, 207, 184, ink) + tree(101, 292, 119, ink) + tree(956, 134, 290, ink) + tree(912, 248, 204, ink)}
 <rect y="407" width="1000" height="93" fill="${ink}"/>
 </g>
 <rect x="21" y="21" width="958" height="458" rx="31" fill="none" stroke="#fff9df" stroke-width="5"/>
 <rect x="26" y="26" width="948" height="448" rx="26" fill="none" stroke="${ink}" stroke-width="5"/>
 ${slot(248, 53) + slot(752, 53) + slot(248, 445) + slot(752, 445)}
 ${letters(config.art.top, script, 500, 96, 333, 54, red)}
 ${letters(config.art.bottom, small, 500, 457, 394, 26, '#fff4d6', 89)}
 <g transform="translate(828 47) rotate(-1)"><rect width="111" height="64" rx="5" fill="#fbdf52" stroke="#70573d" stroke-width="2"/><rect x="4" y="4" width="103" height="56" rx="3" fill="none" stroke="#393226" stroke-width="1.5"/>${letters(String(config.year), display, 55, 50, 88, 36, ink, 14)}</g>`
const deep = (s) =>
  `<g stroke-linejoin="round"><g stroke="#ffeaca" stroke-width="41">${letters(s, display, 500, 359, 794, 223, ink, 33)}</g><g stroke="#15263a" stroke-width="9">${letters(s, display, 500, 353, 794, 223, ink, 33)}</g></g>`
const art = svg(1000, 500, bg + deep(config.art.label))
const word = svg(
  218,
  95,
  `<g transform="translate(10 0) skewX(-8)">${letters(config.title.toLowerCase(), script, 105, 66, 188, 59, ink)}</g>`
)
fs.writeFileSync('public/wordmark.svg', word)
// Interleaved rows leave room for a second copy travelling in the opposite direction.
// Clean builds and the public demo use fictional artwork.
const scenery = [
  [
    'Colorado',
    '#e8f4ed',
    '#1c5748',
    '#387d66',
    '<path d="M0 35L52 10L86 17L136 4L181 12L241 6L300 33V0H0Z"/>',
  ],
  ['California', '#fffaf0', '#19396b', '#bb422c', '<path d="M17 117H283V121H17Z"/>'],
  [
    'Arizona',
    '#ffeac3',
    '#693157',
    '#db754b',
    '<circle cx="196" cy="88" r="47" opacity=".42"/><path d="M0 112L47 76L105 107L156 84L190 107L259 80L300 94V150H0Z" opacity=".6"/>',
  ],
  [
    'New York',
    '#f6ce63',
    '#142e52',
    '#142e52',
    '<path d="M0 0H300V14Q150 1 0 14ZM0 125Q150 145 300 125V150H0Z"/>',
  ],
  [
    'Maine',
    '#deedf4',
    '#143958',
    '#4e8397',
    '<path d="M0 112Q49 99 97 115T194 115T300 112V150H0Z" opacity=".6"/>',
  ],
  [
    'Oregon',
    '#f8f7e9',
    '#253e64',
    '#3a775d',
    '<path d="M0 120L48 93L70 105L112 74L179 116L230 92L300 121V150H0Z" opacity=".5"/><path d="M150 35L121 105H145V128H155V105H179Z"/>',
  ],
]
const tags = [
  'ORBIT',
  'COASTIN',
  'SUNDOG',
  'BREEZE',
  'HI TIDE',
  'ROAM',
  'GIDDYUP',
  'TURBO',
  'CRUISIN',
  'L8R',
  'OUTPOST',
  'DRIFT',
  'ROADTRP',
  'SCENIC',
  'VROOM',
]
function samplePlate(tag, i) {
  const [state, paper, paint, accent, scene] = scenery[i % scenery.length]
  const path = svg(
    300,
    150,
    `<rect width="300" height="150" rx="14" fill="${paper}"/>
 <clipPath id="tile${i}"><rect width="300" height="150" rx="14"/></clipPath><g clip-path="url(#tile${i})" fill="${accent}">${scene}</g>
 <rect x="5" y="5" width="290" height="140" rx="11" fill="none" stroke="${paint}" stroke-width="3"/>
 <g fill="${paint}">${[60, 228].map((x) => [16, 127].map((y) => `<rect x="${x}" y="${y}" rx="4" width="13" height="7"/>`).join('')).join('')}</g>
 ${letters(state, i % 6 === 1 ? script : small, 150, 33, Math.min(114, state.length * 12), 18, accent)}
 ${letters(tag, display, 150, 110, Math.min(237, tag.length * 38), 62, paint, 36)}`
  )
  return `<g transform="translate(${(i % 5) * 330 + 15} ${Math.floor(i / 5) * 360 + 15})">${path}</g>`
}
await sharp(Buffer.from(svg(1650, 1080, tags.map(samplePlate).join(''))))
  .linear([0.28, 0.28, 0.28, 1], [182, 182, 182, 0])
  .webp({ quality: 86 })
  .toFile('web/plate-rows.webp')

// Use the existing sanitized asset on machines without access to Messages.
const input = fs.readFileSync(process.env.COMPAIR_ICON || 'public/icon-512.png')
const icon = await sharp(input).resize(512, 512).png().toBuffer()
fs.writeFileSync(
  'public/icon.svg',
  svg(512, 512, `<image width="512" height="512" href="data:image/png;base64,${icon.toString('base64')}"/>`)
)
for (const size of [16, 32, 48, 192, 512]) {
  await sharp(input)
    .resize(size)
    .png()
    .toFile('public/icon-' + size + '.png')
}
const background = Buffer.from(
  svg(
    180,
    180,
    '<defs><linearGradient id="avatar" x2="0" y2="1"><stop stop-color="#c5d5e6"/><stop offset="1" stop-color="#9fbad6"/></linearGradient></defs><rect width="180" height="180" fill="url(#avatar)"/>'
  )
)
await sharp(background)
  .composite([{ input: await sharp(input).resize(180).png().toBuffer() }])
  .removeAlpha()
  .png()
  .toFile('public/apple-touch-icon.png')
const images = [16, 32, 48].map((size) => fs.readFileSync('public/icon-' + size + '.png'))
const directory = Buffer.alloc(6 + 16 * images.length)
directory.writeUInt16LE(1, 2)
directory.writeUInt16LE(images.length, 4)
let offset = directory.length
for (let i = 0; i < images.length; i++) {
  const a = 6 + i * 16
  directory[a] = directory[a + 1] = [16, 32, 48][i]
  directory.writeUInt16LE(1, a + 4)
  directory.writeUInt16LE(32, a + 6)
  directory.writeUInt32LE(images[i].length, a + 8)
  directory.writeUInt32LE(offset, a + 12)
  offset += images[i].length
}
fs.writeFileSync('public/favicon.ico', Buffer.concat([directory, ...images]))
const { data, info } = await sharp(Buffer.from(art), { density: 160 })
  .resize(1600)
  .ensureAlpha()
  .raw()
  .toBuffer({ resolveWithObject: true })
for (let i = 0; i < data.length; i += 4) {
  const grain = (rng() + rng() + rng() - 1.5) * 13
  for (let j = 0; j < 3; j++) data[i + j] = Math.max(0, Math.min(255, Math.round(data[i + j] + grain)))
}
const plate = sharp(data, { raw: info })
await plate.clone().webp({ quality: 94 }).toFile('public/plate.webp')
const rot = await plate.clone().resize(878).rotate(-6, { background: '#ffffff00' }).png().toBuffer()
await sharp({ create: { width: 1200, height: 630, channels: 3, background: '#f9ecce' } })
  .composite([{ input: rot, gravity: 'centre' }])
  .png()
  .toFile('public/social.png')
