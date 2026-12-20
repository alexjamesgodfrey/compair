// Translate sanitized connector results, including the hash of the actual
// module bytes, into the same shape Alchemy uses for resource comparisons.
import { canonical, config, hash, load, valid, target } from './spec.ts'
import type { Config, Stage, Definition } from './spec.ts'
import fs from 'node:fs'
type Binding = { type: string; name: string; id?: string; bucket_name?: string; text?: string }
export type WorkerEvidence = {
  digest: string
  settings: {
    compatibility_date: string
    compatibility_flags?: string[]
    observability?: { enabled?: boolean }
    logpush?: boolean
    bindings: Binding[]
    tags?: string[]
    tail_consumers?: unknown[]
  }
  domain: { enabled: boolean; previews_enabled: boolean }
}
type Evidence = {
  stage: Stage
  time: number
  account: string
  name: string
  service: WorkerEvidence
  resources?: {
    script: { cron: { schedules: { cron: string }[] } }
    db: { id: string; name: string }
    bucket: { name: string; public: boolean; custom: number }
    route: [string, string][]
  }
  identity?: {
    app: string
    key: string
    domain: string
    regions: string[]
    config: Config['clerk']['config']
  }
}
export function workerDefinition(
  stage: Stage,
  name: string,
  account: string,
  w: WorkerEvidence,
  c = config
): Definition {
  valid(
    name === (stage === 'production' ? c.worker : c.staging.worker) && c.accountId === account,
    'Observation targets another Worker.'
  )
  valid(/^[a-f0-9]{64}$/.test(w.digest), 'Verify deployed Worker bytes first.')
  const raw = w.settings
  valid(!raw.tail_consumers?.length, 'Unexpected event consumers.')
  valid(
    (raw.tags ?? []).every((x) => ['compair', 'compair-sha-' + w.digest].includes(x)),
    'Unexpected Worker tags. Inspect before deploying.'
  )
  valid(
    typeof w.domain.enabled === 'boolean' && w.domain.previews_enabled === false,
    'Unexpected preview config.'
  )
  const settings = {
    name,
    compatibility: { date: raw.compatibility_date, flags: raw.compatibility_flags ?? [] },
    observability: { enabled: raw.observability?.enabled ?? false },
    workersDev: w.domain.enabled ? { enabled: true, previewsEnabled: w.domain.previews_enabled } : false,
    logpush: raw.logpush ?? false,
    bundle: false,
  }
  const keepSecrets = raw.bindings
    .filter((x) => x.type === 'secret_text')
    .map((x) => x.name)
    .sort()
  const order = ['DB', 'MEDIA', 'CLERK_URL', 'ORIGIN']
  const bindings = raw.bindings
    .filter((x) => x.type !== 'secret_text')
    .map(({ type, name, text, bucket_name, id }) => {
      switch (type) {
        case 'd1':
          return { type, name, id }
        case 'r2_bucket':
          return { type, name, bucket_name }
        case 'plain_text':
          return { type, name, text }
        default:
          throw Error('Unexpected Worker binding.')
      }
    })
    .sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name))
  return {
    kind: 'Worker',
    key: name,
    properties: { account, settings, bindings, keepSecrets, digest: w.digest },
  }
}
export function observe(proof: Evidence, c = config) {
  const { service, account, resources: r, identity: i, name, time } = proof
  const stage = target(proof.stage)
  valid(Math.abs(Date.now() - time) < 900000, 'Refresh the live resource check.')
  const resources: Record<string, Definition> = {}
  if (stage === 'production') {
    valid(r && i && r.route.length === 1 && r.bucket.custom === 0, 'Check the production route and bucket.')
    resources.Ledger = { kind: 'D1', key: r.db.id, properties: { name: r.db.name, account } }
    resources.Media = {
      kind: 'R2',
      key: r.bucket.name,
      properties: { account, public: r.bucket.public, customDomains: [] },
    }
    resources.Identity = {
      kind: 'Clerk',
      key: i.key,
      properties: { app: i.app, domain: i.domain, config: i.config, regions: i.regions },
    }
    resources.Domain = {
      kind: 'Domain',
      key: r.route[0][0],
      properties: { zone: r.route[0][1], service: name },
    }
    resources.Schedule = {
      kind: 'Schedules',
      key: name,
      properties: { crons: r.script.cron.schedules.map((x) => x.cron).sort() },
    }
  }
  resources.Service = workerDefinition(stage, name, account, service, c)
  return { stage, time, resources }
}
if (import.meta.main) {
  const [input, output] = process.argv.slice(2)
  valid(input && output, 'Pass an observation JSON file and a private output path.')
  const snapshot = observe(load(input))
  fs.writeFileSync(output, JSON.stringify(snapshot), { mode: 0o600 })
  console.log('Verified observation shape', snapshot.stage, hash(canonical(snapshot.resources)))
}
