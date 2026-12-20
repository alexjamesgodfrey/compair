import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createHash } from 'node:crypto'
import preset from './deployment.json' with { type: 'json' }
import type { WorkerProps } from '@alchemy.run/cloudflare/Workers/Worker'
export const root = fileURLToPath(new URL('..', import.meta.url))
export type Config = typeof preset
export const load = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'))
export const config: Config = process.env.COMPAIR_DEPLOYMENT
  ? load(path.resolve(process.env.COMPAIR_DEPLOYMENT))
  : preset
export type Stage = 'staging' | 'production'
export type Definition = {
  key: string
  kind: 'D1' | 'R2' | 'Clerk' | 'Worker' | 'Domain' | 'Schedules'
  properties: Record<string, unknown>
}
export const hash = (input: string | Buffer) => createHash('sha256').update(input).digest('hex')
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => JSON.stringify(k) + ':' + canonical(v))
        .join(',') +
      '}'
    )
  return JSON.stringify(value)
}
export function valid(condition: unknown, description: string): asserts condition {
  if (!condition) throw Error(description)
}
export function checkConfig(c: Config) {
  const host = /^(?:[a-z0-9][a-z0-9-]*[.])+[a-z]{2,}$/
  valid(host.test(c.domain) && host.test(c.clerk.domain), 'Use plain DNS names.')
  valid(
    [c.accountId, c.zoneId].every((x) => /^[0-9a-f]{32}$/.test(x)),
    'Check the account and zone.'
  )
  valid(/^[a-f0-9-]{36}$/.test(c.database.id), 'Specify the existing D1 database UUID.')
  valid(
    /^[\w-]+$/.test(c.clerk.applicationId) && /^ins_\w+$/.test(c.clerk.instanceId),
    'Choose a Clerk instance.'
  )
  valid(c.worker !== c.staging.worker, 'Staging cannot target the production service.')
  for (const x of [c.worker, c.staging.worker, c.staging.subdomain, c.database.name, c.bucket])
    valid(/^[a-z0-9][a-z0-9-]{1,61}$/.test(x), 'Invalid resource name.')
  valid(
    c.secretBindings.length === 4 &&
      ['PHONE_KEY', 'NETWORK_KEY', 'ARCHIVE_KEY', 'CLERK_SECRET_KEY'].every((x) =>
        c.secretBindings.includes(x)
      ),
    'Required secret bindings must be preserved.'
  )
  const a = c.clerk.config
  valid(
    a.auth_phone.immutable &&
      a.auth_phone.required_for_sign_up &&
      a.auth_phone.verify_at_sign_up &&
      a.auth_phone.used_for_sign_in &&
      a.auth_phone.used_for_sign_up &&
      a.auth_phone.sign_in_strategies.join(',') === 'phone_code',
    'Phone verification is required.'
  )
  valid(
    !a.auth_email.used_for_sign_in &&
      !a.auth_password.enabled &&
      !a.auth_username.used_for_sign_in &&
      a.auth_attack_protection.user_lockout.enabled,
    'Unexpected authentication configuration.'
  )
  valid(
    a.session.lifetime <= 75 &&
      a.session.claims.phone_number_verified === '{{user.phone_number_verified}}' &&
      a.session.claims.phone_number === '{{user.primary_phone_number}}',
    'Invalid verified phone claims.'
  )
  valid(/^\d{4}-\d{2}-\d{2}$/.test(c.compatibilityDate), 'Use a Worker compatibility date.')
  valid(c.clerk.managedSmsCountries.slice().sort().join(',') === 'CA,US', 'Unexpected managed SMS region.')
  valid(
    c.crons.includes('*/5 * * * *') && c.crons.includes('0 2 * * *') && c.crons.includes('15 3 * * *'),
    'Recovery, cutoff and backup schedules are required.'
  )
  valid(
    c.clerk.publishableKey.startsWith('pk_live_') &&
      Buffer.from(c.clerk.publishableKey.slice(8), 'base64url').toString() === c.clerk.domain + '$',
    'Clerk public key and domain disagree.'
  )
  return c
}
export function target(stage: string): Stage {
  valid(stage === 'production' || stage === 'staging', 'Pass --stage staging or --stage production.')
  return stage
}
export const scriptFile = (stage: Stage) =>
  path.join(root, '.build', stage === 'staging' ? 'staging.js' : 'worker.js')
export function definitions(
  stage: Stage,
  c = checkConfig(config),
  digest = hash(fs.readFileSync(scriptFile(stage)))
) {
  checkConfig(c)
  const prod = stage === 'production'
  const settings = {
    name: prod ? c.worker : c.staging.worker,
    compatibility: { date: c.compatibilityDate, flags: [] },
    observability: { enabled: false },
    workersDev: prod ? false : { enabled: true, previewsEnabled: false },
    logpush: false,
    bundle: false,
  } satisfies WorkerProps
  const bindings = prod
    ? [
        { name: 'DB', type: 'd1', id: c.database.id },
        { name: 'MEDIA', type: 'r2_bucket', bucket_name: c.bucket },
        { name: 'CLERK_URL', type: 'plain_text', text: 'https://' + c.clerk.domain },
        { name: 'ORIGIN', type: 'plain_text', text: 'https://' + c.domain },
      ]
    : []
  const list: Record<string, Definition> = {}
  if (prod) {
    list.Ledger = {
      kind: 'D1',
      key: c.database.id,
      properties: { name: c.database.name, account: c.accountId },
    }
    list.Media = {
      kind: 'R2',
      key: c.bucket,
      properties: { account: c.accountId, public: false, customDomains: [] },
    }
    list.Identity = {
      kind: 'Clerk',
      key: c.clerk.instanceId,
      properties: {
        app: c.clerk.applicationId,
        domain: c.clerk.domain,
        config: c.clerk.config,
        regions: c.clerk.managedSmsCountries,
      },
    }
    list.Domain = { kind: 'Domain', key: c.domain, properties: { zone: c.zoneId, service: c.worker } }
    list.Schedule = { kind: 'Schedules', key: c.worker, properties: { crons: c.crons.slice().sort() } }
  }
  list.Service = {
    kind: 'Worker',
    key: settings.name,
    properties: {
      account: c.accountId,
      settings,
      bindings,
      keepSecrets: prod ? [...c.secretBindings].sort() : [],
      digest,
    },
  }
  return list
}
export const fingerprint = (item: Definition) => hash(canonical(item))
export function compare(
  desired: Record<string, Definition>,
  actual: Record<string, Definition>,
  stage: Stage
) {
  const plan: Record<string, string> = {}
  for (const id of Object.keys(actual)) valid(id in desired, 'Refusing to drop ' + id)
  for (const [id, item] of Object.entries(desired)) {
    const old = actual[id]
    if (!old) {
      valid(stage === 'staging' && item.kind === 'Worker', 'Import required. Refusing to create ' + id)
      plan[id] = 'create'
      continue
    }
    valid(old.key === item.key && old.kind === item.kind, 'Refusing to replace ' + id)
    if (fingerprint(old) === fingerprint(item)) {
      plan[id] = 'retain'
      continue
    }
    valid(
      item.kind === 'Worker' || item.kind === 'Schedules' || item.kind === 'Clerk',
      'Protected resource drift on ' + id
    )
    if (item.kind === 'Worker') {
      const { digest: prev, settings: oldSettings, ...current } = old.properties
      const { digest: next, settings: newSettings, ...proposed } = item.properties
      valid(
        canonical(current) === canonical(proposed),
        'Binding or account changes require explicit re-import.'
      )
      const withoutDate = (value: unknown) => {
        const settings = value as { compatibility: { date: string; flags: string[] } }
        return { ...settings, compatibility: { flags: settings.compatibility.flags } }
      }
      valid(
        canonical(withoutDate(oldSettings)) === canonical(withoutDate(newSettings)),
        'Unexpected Worker settings. Audit the deployment before updating.'
      )
      valid(
        [prev, next].every((x) => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x)),
        'Unknown Worker content.'
      )
    }
    plan[id] = 'update'
  }
  return plan
}
