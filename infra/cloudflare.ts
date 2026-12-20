// Only existing Workers may be changed by the protected release job. The local
// operator uses the connector transport for all other infrastructure.
import fs from 'node:fs'
import { canonical, config, definitions, fingerprint, hash, scriptFile, valid } from './spec.ts'
import type { Stage, Definition } from './spec.ts'
import { workerDefinition } from './observe.ts'
import { pin } from './review.ts'
import { productionActor } from './authorize.ts'

export function releaseGuard(stage: Stage, env: NodeJS.ProcessEnv = process.env) {
  valid(
    env.GITHUB_ACTIONS === 'true' &&
      env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
      env.GITHUB_REF === 'refs/heads/main',
    'Only a manual release from main is allowed.'
  )
  valid(
    env.GITHUB_REPOSITORY &&
      env.GITHUB_REPOSITORY === env.COMPAIR_REPOSITORY &&
      env.GITHUB_WORKFLOW_REF === env.GITHUB_REPOSITORY + '/.github/workflows/release.yml@refs/heads/main',
    'Unexpected release workflow.'
  )
  valid(
    env.GITHUB_SHA && /^[a-f0-9]{40}$/.test(env.GITHUB_SHA) && env.COMPAIR_REF_SHA === env.GITHUB_SHA,
    'Select the reviewed commit on main.'
  )
  valid(stage === env.COMPAIR_STAGE && env.COMPAIR_TRANSPORT === 'actions', 'Wrong release scope.')
  valid(
    env.COMPAIR_INVENTORY_SHA256 === pin(stage),
    'Infrastructure changed. Review with the owner before releasing.'
  )
  if (stage === 'production') {
    productionActor(env)
    valid(env.COMPAIR_STAGED_SHA === env.GITHUB_SHA, 'Missing staging verification.')
  }
  valid(env.CLOUDFLARE_API_TOKEN, 'Missing the environment-specific Worker Editor credential.')
  return env.CLOUDFLARE_API_TOKEN
}
export function moduleDigest(bytes: Buffer) {
  const end = bytes.indexOf('\r\n')
  valid(end > 2 && bytes.subarray(0, 2).toString() === '--', 'Expected a multipart Worker.')
  const separator = bytes.subarray(0, end)
  const split = bytes.indexOf('\r\n\r\n', end)
  const finish = bytes.indexOf(separator, end)
  valid(
    split > end &&
      finish > split + 6 &&
      bytes.subarray(finish + separator.length, finish + separator.length + 2).toString() === '--',
    'Expected a single deployed module.'
  )
  valid(bytes.subarray(end, split).toString().includes('worker.js'), 'Unexpected main module.')
  return hash(bytes.subarray(split + 4, finish - 2))
}
export function client(stage: Stage, request: typeof fetch = fetch) {
  const token = releaseGuard(stage)
  const prod = stage === 'production',
    name = prod ? config.worker : config.staging.worker
  const root =
    'https://api.cloudflare.com/client/v4/accounts/' + config.accountId + '/workers/scripts/' + name
  async function verifyIsolation() {
    const other = prod ? config.staging.worker : config.worker
    // Request only metadata. Never read or log the other service's body.
    const response = await request(
      'https://api.cloudflare.com/client/v4/accounts/' +
        config.accountId +
        '/workers/scripts/' +
        other +
        '/settings',
      { headers: { Authorization: 'Bearer ' + token }, redirect: 'error' }
    )
    await response.body?.cancel()
    valid([401, 403, 404].includes(response.status), 'Check the credential scope before deploying.')
  }
  const call = async (suffix: string, body?: FormData) => {
    const res = await request(root + suffix, {
      method: body ? 'PUT' : 'GET',
      headers: { Authorization: 'Bearer ' + token },
      redirect: 'error',
      body,
    })
    valid(res.ok, 'Cloudflare rejected the Worker operation. HTTP ' + res.status)
    return res
  }
  async function result(suffix: string, body?: FormData) {
    const res = (await (await call(suffix, body)).json()) as { success: boolean; result: any }
    valid(res.success && res.result, 'Cloudflare operation did not succeed.')
    return res.result
  }
  async function observe() {
    const settings = await result('/settings')
    const domain = await result('/subdomain')
    const schedules = await result('/schedules')
    const expected = prod ? config.crons : []
    valid(
      canonical(schedules.schedules.map((item: { cron: string }) => item.cron).sort()) ===
        canonical([...expected].sort()),
      'Cron drift requires owner review.'
    )
    const digest = moduleDigest(Buffer.from(await (await call('')).arrayBuffer()))
    return workerDefinition(stage, name, config.accountId, { digest, settings, domain })
  }
  async function publish(entry: Definition, prior: Definition) {
    valid(process.env.COMPAIR_MODE === 'deploy', 'Read-only release job.')
    valid(entry.kind === 'Worker' && entry.key === name, 'Cannot change other infrastructure.')
    const desired = definitions(stage).Service
    valid(fingerprint(entry) === fingerprint(desired), 'Release artifact changed since the plan.')
    const remote = await observe()
    valid(fingerprint(remote) === fingerprint(prior), 'Worker changed during review. Start a fresh plan.')
    const module = fs.readFileSync(scriptFile(stage))
    valid(hash(module) === entry.properties.digest, 'Artifact hash changed.')
    const metadata = {
      main_module: 'worker.js',
      bindings: entry.properties.bindings,
      compatibility_date: config.compatibilityDate,
      compatibility_flags: [],
      observability: { enabled: false },
      logpush: false,
      keep_bindings: prod ? ['secret_text'] : [],
      tags: ['compair', 'compair-sha-' + entry.properties.digest],
    }
    const form = new FormData()
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }))
    form.append('worker.js', new Blob([module], { type: 'application/javascript+module' }), 'worker.js')
    await result('', form)
    for (let attempt = 0; attempt < 6; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      const current = await observe()
      if (fingerprint(current) === fingerprint(entry)) return
    }
    throw Error('Deployment mismatch. Check the last known Cloudflare version before retrying.')
  }
  return { observe, publish, verifyIsolation }
}
