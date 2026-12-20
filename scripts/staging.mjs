import fs from 'node:fs'
import { gzipSync } from 'node:zlib'
import { staticFiles, demoHeaders } from './static.mjs'
const assets = Object.fromEntries(
  Object.entries(staticFiles('.build/demo')).map(([path, file]) => [
    path,
    { type: file.type, data: file.body.toString('base64') },
  ])
)
// This standalone Worker needs no D1, R2, Clerk, API secrets, or external requests.
const js = `const assets=${JSON.stringify(assets)},headers=${JSON.stringify(demoHeaders)}
export default {
 fetch(request){
  const path=new URL(request.url).pathname, key=path==='/'?'/index.html':path
  if(!Object.hasOwn(assets,key)||!['HEAD','GET'].includes(request.method))return new Response(null,{status:404,headers})
  const {type,data}=assets[key]
  return new Response(request.method==='HEAD'?null:(Uint8Array.fromBase64?Uint8Array.fromBase64(data):Uint8Array.from(atob(data),s=>s.charCodeAt(0))),{headers:{...headers,'Content-Type':type}})
 }
}`
if (gzipSync(js).length >= 3 * 1024 * 1024) throw Error('Staging bundle exceeds 3 MiB compressed')
fs.writeFileSync('.build/staging.js', js)
fs.writeFileSync('.build/staging.js.gz', gzipSync(js))
console.log('Standalone demo Worker', gzipSync(js).length, 'compressed bytes')
