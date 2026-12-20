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
  if (!context) return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300">${plate}</svg>`
  // Keep both common camera orientations in the fictional contest.
  const wide = i % 7 === 0
  const skyColor = ['#f6ccaa', '#9dbdda', '#b5d4d9'][i % 3]
  const scenery =
    i % 2 === 0
      ? Array.from({ length: 11 }, (_, j) => {
          const h = 155 + ((j * 77 + i * 9) % 304)
          return `<g transform="translate(${j * 81 - 42} ${515 - h})">
        <path d="M0 ${h}L7 0H87L97 ${h}Z" fill="${j % 2 ? '#7a92a1' : '#546d80'}"/>
        <path stroke="#e9e0c4" opacity=".57" stroke-width="6" stroke-dasharray="16 8" d="M20 19V${h}M45 19V${h}M70 19V${h}"/>
      </g>`
        }).join('')
      : Array.from({ length: 18 }, (_, j) => {
          const scale = 0.55 + ((j * 5 + i) % 8) / 10
          return `<path transform="translate(${j * 49 - 17} 514) scale(${scale})" fill="${j % 2 ? '#35655b' : '#577f71'}" d="M-43 0L-22 -67H-34L-17 -116H-24L0 -204L26 -116H17L35 -67H22L43 0Z"/>`
        }).join('')
  const body = ['#254b78', '#c55b41', '#ded8ba', '#5e8790', '#d69e44', '#526359'][i % 6]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${wide ? 960 : 720}" height="${wide ? 720 : 960}" viewBox="${wide ? '0 215 810 607.5' : '0 0 810 1080'}">
  <defs>
   <linearGradient id="sky" x2="0" y2="1"><stop stop-color="${skyColor}"/><stop offset="1" stop-color="#fbf2df"/></linearGradient>
   <linearGradient id="car" x2="0" y2="1"><stop stop-color="${body}"/><stop offset=".54" stop-color="${body}"/><stop offset=".9" stop-color="${ink}"/></linearGradient>
   <linearGradient id="glass" x2=".4" y2="1"><stop stop-color="#567083"/><stop offset="1" stop-color="#182539"/></linearGradient>
  </defs>
  <path fill="url(#sky)" d="M0 0H810V550H0Z"/>
  <circle cx="${i % 3 ? 591 : 215}" cy="223" r="77" fill="#fff6dc" opacity=".88"/>
  <path fill="#899baa" d="M0 303L94 174L168 275L319 136L481 295L635 237L810 305V540H0Z"/>
  <path fill="#536f77" d="M0 351L140 234L265 302L488 189L633 343L810 237V540H0Z"/>
  ${scenery}
  <path d="M0 510H810V1080H0Z" fill="#686f75"/>
  <path d="M0 520H810M0 951L288 523M810 951L522 523" stroke="#f9e5b6" opacity=".7" stroke-width="12"/>
  <ellipse cx="405" cy="771" rx="326" ry="34" fill="#182533" opacity=".6"/>
  <g transform="translate(69 354) scale(.56)">
    <g fill="#23333e"><rect x="110" y="365" width="175" height="394" rx="44"/><rect x="915" y="365" width="175" height="394" rx="44"/></g>
    <path d="M55 373L217 115Q242 67 324 67H876Q958 67 983 115L1145 373V618Q1145 687 1082 687H118Q55 687 55 618Z" fill="url(#car)"/>
    <path d="M183 307L301 110H899L1017 307Z" fill="url(#glass)" stroke="#142a3d" stroke-width="12"/>
    <path d="M348 119H500L375 301H224ZM544 119H586L467 301H426Z" fill="white" opacity=".12"/>
    <path d="M66 349H1134M121 590H1079" stroke="white" opacity=".37" stroke-width="8"/>
    <rect x="103" y="617" width="995" height="44" rx="21" fill="#1e2a36"/>
    <g fill="#c73428" stroke="#442e33" stroke-width="10">
      <rect x="80" y="376" width="232" height="106" rx="23"/><rect x="888" y="376" width="232" height="106" rx="23"/>
    </g>
    <path d="M102 411H279M922 411H1096" stroke="#ffc399" stroke-width="17"/>
    <g transform="translate(408 380) scale(.64)">${plate}</g>
  </g></svg>`
}
