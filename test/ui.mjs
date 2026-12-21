import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { build } from 'vite'
import { setTimeout as delay } from 'node:timers/promises'

async function withServer(script, port, tests) {
  const server = spawn(process.execPath, [script], {
    stdio: 'inherit',
    env: { ...process.env, PORT: String(port) },
  })
  const exited = once(server, 'exit')
  try {
    const root = 'http://127.0.0.1:' + port
    for (let n = 0; ; n++) {
      if (server.exitCode !== null || n >= 300) throw Error('Could not start ' + script)
      if (
        await fetch(root).then(
          (r) => r.ok,
          () => false
        )
      )
        break
      await delay(100)
    }
    for (const test of tests) {
      const child = spawn(process.execPath, ['test/' + test + '.mjs'], {
        stdio: 'inherit',
        env: { ...process.env, DEMO_ORIGIN: root },
      })
      const [code] = await once(child, 'exit')
      if (code !== 0) throw Error('Browser checks failed in ' + test)
    }
  } finally {
    server.kill('SIGTERM')
    await exited
  }
}
await build({ mode: 'integration', build: { outDir: '.cache/integration', emptyOutDir: true } })
await withServer('test/local.ts', 4187, [
  'records',
  'stats',
  'people',
  'layouts',
  'lifecycle',
  'resume',
  'ballot',
  'publishing',
])
await withServer('scripts/demo.mjs', 5174, ['demo', 'entrance'])
