// Original synthetic identifiers and artwork for the browser demo and CI.
const concepts = [
  'ORBIT',
  'BASIL',
  'RIVER',
  'COSMO',
  'MANGO',
  'DUSK',
  'MOTIF',
  'OASIS',
  'KIWI',
  'TIDAL',
  'POPPY',
  'BREEZE',
  'PEAK',
  'DELTA',
  'JAZZ',
  'SOLAR',
  'NEON',
  'MINT',
  'CORAL',
  'FOAM',
  'CLOUD',
  'EMBER',
  'BERRY',
  'WAVE',
]
export const labels = Array.from(
  { length: 72 },
  (_, i) => concepts[i % concepts.length] + ' ' + String((i * 43 + 17) % 97).padStart(2, '0')
)
export const key = (i: number) => '00000000-0000-4000-8000-' + String(i + 1).padStart(12, '0')
export const phone = (i: number) => '+120255501' + String(i).padStart(2, '0')
export const names = ['Bluebird', 'Cobalt', 'Canyon', 'Pomelo', 'Oriole', 'Clover', 'Sable', 'Garnet']
const colors = [
  ['#143257', '#fff6d8', '#b7482a'],
  ['#d3e8f8', '#142b4e', '#066595'],
  ['#ea6c43', '#301c2a', '#79330d'],
  ['#d0e4cf', '#143938', '#307062'],
  ['#e9d7ed', '#3c2553', '#822f73'],
  ['#ffe6a7', '#462303', '#903615'],
]
export function illustration(i: number, context: boolean) {
  const label = labels[i]
  if (!label) throw Error('Unknown sample')
  const [sky, ink, accent] = colors[i % colors.length]
  const plate = `<g><rect width="600" height="300" rx="24" fill="${sky}" stroke="#aaa" stroke-width="7"/>
 <rect x="10" y="10" width="580" height="280" rx="18" fill="none" stroke="${ink}" stroke-width="3"/>
 <g fill="#272b2d">${[110, 460].map((x) => [26, 258].map((y) => `<rect x="${x}" y="${y}" rx="7" width="30" height="12"/>`).join('')).join('')}</g>
 <path d="M12 210L126 109L186 159L282 73L408 186L486 119L588 209V266H12Z" opacity=".13" fill="${accent}"/>
 <g text-anchor="middle" font-family="Arial,sans-serif" font-weight="bold">
 <text x="300" y="55" font-size="27" letter-spacing="3" fill="${ink}">COMPAIR</text>
 <text x="300" y="201" font-size="${Math.min(108, Math.floor(673 / label.length))}" textLength="510" lengthAdjust="spacingAndGlyphs" fill="${ink}">${label}</text>
 <text x="300" y="266" font-size="23" letter-spacing="4" fill="${ink}">SAMPLE</text>
 </g></g>`
  const view = `<rect width="1200" height="830" fill="#dfe8ed"/><path d="M0 536H1200V830H0Z" fill="#656b72"/>
 <rect x="134" y="378" width="175" height="370" rx="54" fill="#23333e"/><rect x="880" y="378" width="175" height="370" rx="54" fill="#23333e"/>
 <path d="M64 380L239 120Q256 88 329 88H871Q939 88 961 120L1136 380V611Q1136 675 1088 675H111Q64 675 64 611Z" fill="${accent}"/>
 <path d="M204 300L312 123H888L996 300Z" fill="#213343"/>
 <rect x="80" y="366" width="225" height="93" rx="27" fill="#eb4c3a"/><rect x="895" y="366" width="225" height="93" rx="27" fill="#eb4c3a"/>
 <g transform="translate(390 362) scale(.7)">${plate}</g>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${context ? 1200 : 600}" height="${context ? 830 : 300}">${context ? view : plate}</svg>`
}
