import type { Definition, Stage } from './spec.ts'
import { hash, scriptFile, valid, root } from './spec.ts'
import fs from 'node:fs'
import path from 'node:path'

export async function applyChange(
  stage: Stage,
  entry: Definition,
  previous: Definition | undefined,
  approval: string
) {
  valid(['Worker', 'Schedules', 'Clerk'].includes(entry.kind), 'Stateful resources are import-only.')
  valid(stage !== 'production' || previous, 'Production requires an existing resource.')
  if (entry.kind === 'Worker')
    valid(
      hash(fs.readFileSync(scriptFile(stage))) === entry.properties.digest,
      'Built artifact changed after review.'
    )
  if (process.env.COMPAIR_TRANSPORT === 'actions') {
    valid(entry.kind === 'Worker' && previous, 'Release only updates an existing Worker.')
    const { client } = await import('./cloudflare.ts')
    return client(stage).publish(entry, previous)
  }
  if (process.env.COMPAIR_TRANSPORT === 'executor') {
    // The authenticated operator consumes this exact approved operation,
    // performs it through the account connector and returns a verified receipt.
    const dir = path.join(root, '.alchemy', 'exchange', stage, approval)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = path.join(dir, entry.kind),
      nonce = crypto.randomUUID()
    fs.writeFileSync(file + '.request.json', JSON.stringify({ stage, approval, nonce, entry, previous }), {
      mode: 0o600,
    })
    for (let i = 0; i < 360; i++) {
      const receipt = file + '.receipt.json'
      if (fs.existsSync(receipt)) {
        const result = JSON.parse(fs.readFileSync(receipt, 'utf8'))
        if (result.nonce === nonce) {
          valid(
            result.approval === approval && result.verified === true,
            'The connector did not verify this change.'
          )
          return
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    throw Error('No connector receipt. Refresh observations before retrying.')
  }
  throw Error('No authorized deployment transport.')
}
