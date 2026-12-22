import test from 'node:test'
import assert from 'node:assert/strict'
import { hash, config, checkConfig, canonical, definitions, compare } from '../spec.ts'
import { observe, workerDefinition } from '../observe.ts'
import type { WorkerEvidence } from '../observe.ts'
import { releaseGuard, moduleDigest, client } from '../cloudflare.ts'
import { pin } from '../review.ts'
import { applyChange } from '../transport.ts'

const digest = hash('demo')
const live = definitions('production', config, digest),
  stage = definitions('staging', config, digest)
const current: WorkerEvidence = {
  digest,
  domain: { enabled: true, previews_enabled: false },
  settings: { compatibility_date: config.compatibilityDate, bindings: [] },
}
const repo = 'example/contest',
  commit = 'a'.repeat(40)
const workflow = {
  GITHUB_ACTIONS: 'true',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_REPOSITORY: repo,
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_SHA: commit,
  GITHUB_WORKFLOW_REF: repo + '/.github/workflows/release.yml@refs/heads/main',
  COMPAIR_REPOSITORY: repo,
  COMPAIR_REF_SHA: commit,
  COMPAIR_STAGE: 'staging',
  COMPAIR_TRANSPORT: 'actions',
  COMPAIR_INVENTORY_SHA256: pin('staging'),
  CLOUDFLARE_API_TOKEN: crypto.randomUUID(),
}
test('stateful resources are adopted and cannot be removed, created or replaced', async () => {
  assert(Object.values(compare(live, structuredClone(live), 'production')).every((op) => op === 'retain'))
  for (const id of Object.keys(live)) {
    const missing = structuredClone(live)
    delete missing[id]
    assert.throws(() => compare(live, missing, 'production'), /Import/)
    assert.throws(() => compare(missing, live, 'production'), /drop/)
    const replaced = structuredClone(live)
    replaced[id].key += '2'
    assert.throws(() => compare(replaced, live, 'production'), /replace/)
  }
  const publicBucket = structuredClone(live)
  publicBucket.Media.properties.public = true
  assert.throws(() => compare(publicBucket, live, 'production'), /drift/)
  await assert.rejects(() => applyChange('production', live.Ledger, live.Ledger, 'none'), /import-only/)
  assert.equal(compare(stage, {}, 'staging').Service, 'create')
  assert.equal(compare(definitions('production', config, hash('next')), live, 'production').Service, 'update')
})
test('normalization checks content, tags, account isolation and unsafe bindings', () => {
  const normalized = workerDefinition('staging', config.staging.worker, config.accountId, current)
  assert.equal(canonical(normalized), canonical(stage.Service))
  const mixed = structuredClone(current)
  mixed.settings.bindings.push({ name: 'DB', type: 'd1', id: config.database.id })
  const unsafe = workerDefinition('staging', config.staging.worker, config.accountId, mixed)
  assert.throws(() => compare(stage, { Service: unsafe }, 'staging'), /Binding/)
  const raw = structuredClone(current)
  raw.settings.tags = ['compair-sha-' + hash('stale')]
  assert.throws(() => workerDefinition('staging', config.staging.worker, config.accountId, raw), /tags/)
  assert.throws(() => workerDefinition('staging', config.worker, config.accountId, current), /another Worker/)
  assert.throws(
    () =>
      observe({
        stage: 'staging',
        time: 0,
        account: config.accountId,
        name: config.staging.worker,
        service: current,
      }),
    /Refresh/
  )
  const leaked = structuredClone(live)
  leaked.Service.properties.keepSecrets = []
  assert.throws(() => compare(live, leaked, 'production'), /Binding/)
  assert.deepEqual(stage.Service.properties.bindings, [])
  assert.deepEqual(stage.Service.properties.keepSecrets, [])
})
test('auth, DNS and recovery configuration guardrails', () => {
  for (const mutate of [
    (c: typeof config) => {
      c.clerk.config.auth_phone.immutable = false
    },
    (c: typeof config) => {
      c.clerk.config.auth_email.used_for_sign_in = true
    },
    (c: typeof config) => {
      c.clerk.config.auth_password.enabled = true
    },
    (c: typeof config) => {
      c.domain = 'invalid/host'
    },
    (c: typeof config) => {
      c.clerk.config.auth_attack_protection.user_lockout.enabled = false
    },
    (c: typeof config) => {
      c.crons = []
    },
    (c: typeof config) => {
      c.secretBindings.pop()
    },
    (c: typeof config) => {
      c.staging.worker = c.worker
    },
  ]) {
    const c = structuredClone(config)
    mutate(c)
    assert.throws(() => checkConfig(c))
  }
  const fork = structuredClone(config)
  fork.worker = 'other-worker'
  assert.notEqual(pin('production', fork), pin('production'))
  assert.equal(pin('staging', fork), pin('staging'))
})
test('fork, PR, wrong workflow, missing credential, changed configuration and stale commit fail closed', () => {
  assert(releaseGuard('staging', workflow))
  for (const [key, value] of Object.entries({
    GITHUB_EVENT_NAME: 'pull_request',
    GITHUB_REPOSITORY: 'untrusted/fork',
    GITHUB_WORKFLOW_REF: 'other.yml',
    GITHUB_REF: 'refs/heads/feature',
    COMPAIR_REF_SHA: 'f'.repeat(40),
    CLOUDFLARE_API_TOKEN: '',
    COMPAIR_TRANSPORT: 'executor',
    COMPAIR_INVENTORY_SHA256: '',
    COMPAIR_STAGE: 'production',
  }))
    assert.throws(() => releaseGuard('staging', { ...workflow, [key]: value }))
  assert.throws(() => releaseGuard('production', workflow))
})
test('release re-reads the deployed bytes, verifies schedules, and rejects a write to another Worker', async () => {
  const previous = { ...process.env }
  const bytes = Buffer.from(
    '--BOUNDARY\r\nContent-Disposition: form-data; name="worker.js"\r\n\r\ndemo\r\n--BOUNDARY--\r\n'
  )
  assert.equal(moduleDigest(bytes), digest)
  assert.throws(() => moduleDigest(Buffer.from('demo')))
  const paths: string[] = []
  let crons: string[] = []
  const mock: typeof fetch = async (url, init) => {
    assert.equal(init?.method, 'GET')
    assert.equal(init?.redirect, 'error')
    const prefix =
      'https://api.cloudflare.com/client/v4/accounts/' +
      config.accountId +
      '/workers/scripts/' +
      config.staging.worker
    assert(String(url).startsWith(prefix))
    const suffix = String(url).slice(prefix.length)
    paths.push(suffix)
    if (!suffix) return new Response(bytes)
    return Response.json({
      success: true,
      result:
        suffix === '/settings'
          ? current.settings
          : suffix === '/subdomain'
            ? current.domain
            : { schedules: crons.map((cron) => ({ cron })) },
    })
  }
  try {
    Object.assign(process.env, workflow, { COMPAIR_MODE: 'plan' })
    const cf = client('staging', mock)
    const remote = await cf.observe()
    assert.equal(canonical(remote), canonical(stage.Service))
    assert.deepEqual(paths, ['/settings', '/subdomain', '/schedules', ''])
    await assert.rejects(() => cf.publish(stage.Service, remote), /Read-only/)
    process.env.COMPAIR_MODE = 'deploy'
    await assert.rejects(() => cf.publish(live.Service, remote), /other infrastructure/)
    crons = config.crons
    await assert.rejects(() => cf.observe(), /Cron drift/)
  } finally {
    for (const key of [...Object.keys(workflow), 'COMPAIR_MODE']) {
      if (previous[key] === undefined) delete process.env[key]
      else process.env[key] = previous[key]
    }
  }
})
test('a credential with access to the other service cannot be used for release', async () => {
  const previous = { ...process.env }
  try {
    Object.assign(process.env, workflow)
    const mock =
      (status: number): typeof fetch =>
      async (url, init) => {
        assert(String(url).endsWith('/' + config.worker + '/settings'))
        assert.equal(init?.redirect, 'error')
        return new Response(null, { status })
      }
    await client('staging', mock(403)).verifyIsolation()
    for (const status of [200, 302, 429, 500])
      await assert.rejects(() => client('staging', mock(status)).verifyIsolation())
  } finally {
    for (const key of Object.keys(workflow)) {
      if (previous[key] === undefined) delete process.env[key]
      else process.env[key] = previous[key]
    }
  }
})

test('any collaborator with write access can freshly dispatch verified production code', () => {
  const release = {
    ...workflow,
    COMPAIR_STAGE: 'production',
    COMPAIR_STAGED_SHA: commit,
    COMPAIR_INVENTORY_SHA256: pin('production'),
    GITHUB_ACTOR_ID: '1001',
    GITHUB_REPOSITORY_OWNER_ID: '1001',
    GITHUB_REF_PROTECTED: 'true',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_ACTOR: 'organizer',
    GITHUB_TRIGGERING_ACTOR: 'organizer',
  }
  assert(releaseGuard('production', release))
  const contributor = {
    ...release,
    GITHUB_ACTOR: 'teammate',
    GITHUB_TRIGGERING_ACTOR: 'teammate',
    GITHUB_ACTOR_ID: '1002',
  }
  assert(releaseGuard('production', contributor))
  for (const [key, value] of Object.entries({
    GITHUB_ACTOR_ID: '',
    GITHUB_REF_PROTECTED: 'false',
    GITHUB_RUN_ATTEMPT: '2',
    GITHUB_TRIGGERING_ACTOR: 'someone-else',
    GITHUB_EVENT_NAME: 'pull_request',
    GITHUB_REF: 'refs/heads/contributor',
    COMPAIR_STAGED_SHA: '1'.repeat(40),
  }))
    assert.throws(() => releaseGuard('production', { ...contributor, [key]: value }), key)
})
test('a release confirms the current write permission of the same GitHub account', async () => {
  const { requireWriter } = await import('../authorize.ts')
  for (const permission of ['admin', 'write']) requireWriter({ permission, id: 1002 }, '1002')
  for (const permission of ['read', 'none', ''])
    assert.throws(() => requireWriter({ permission, id: 1002 }, '1002'))
  assert.throws(() => requireWriter({ permission: 'write', id: 1003 }, '1002'))
  assert.throws(() => requireWriter({ permission: 'write', id: 1002 }, undefined))
})
test('staging evidence excludes forks, plans, stale builds and failed or incomplete deployments', async () => {
  const { requireStaging } = await import('../authorize.ts')
  const staged = {
    head_branch: 'main',
    head_sha: commit,
    head_repository: { full_name: repo },
    path: '.github/workflows/release.yml',
    event: 'workflow_dispatch',
    status: 'completed',
    conclusion: 'success',
    display_title: 'Release staging deploy @ ' + commit,
  }
  requireStaging([staged], repo, commit)
  assert.throws(() => requireStaging([], repo, commit))
  for (const wrong of [
    { head_branch: 'feature' },
    { head_sha: 'c'.repeat(40) },
    { head_repository: null },
    { head_repository: { full_name: 'fork/contest' } },
    { path: '.github/workflows/other.yml' },
    { event: 'push' },
    { status: 'in_progress' },
    { conclusion: 'failure' },
    { display_title: 'Release staging plan @ ' + commit },
    { display_title: 'Release production deploy @ ' + commit },
  ]) {
    assert.throws(() => requireStaging([{ ...staged, ...wrong }], repo, commit))
  }
})
test('autodeploy finds its own release and stops when production needs a migration', async () => {
  const { lastReleased, needsMigration, started, title } = await import('../deploy.ts')
  const run = (id: number, display_title: string, day = 1) => ({
    id,
    display_title,
    created_at: '2026-12-0' + day + 'T00:00:00Z',
  })
  const other = 'c'.repeat(40)
  const runs = [
    run(1, title('staging', commit)),
    run(2, title('staging', commit)),
    run(3, title('staging', other)),
  ]
  assert.equal(started(runs, 'staging', commit, new Set([1]))!.id, 2)
  assert.equal(started(runs, 'staging', commit, new Set([1, 2])), undefined)
  assert.equal(started(runs, 'production', commit, new Set()), undefined)
  assert.equal(
    lastReleased([
      run(4, title('production', other), 1),
      run(5, title('production', commit), 2),
      run(6, title('staging', other), 3),
      run(7, 'Release production plan @ ' + other, 4),
    ]),
    commit
  )
  assert.equal(lastReleased([]), undefined)
  const change = (...names: string[]) => ({ status: 'ahead', files: names.map((filename) => ({ filename })) })
  assert.equal(needsMigration(change('web/People.tsx', 'docs/migrations/notes.md')), false)
  assert.equal(needsMigration(change('src/index.ts', 'migrations/0010.sql')), true)
  assert.equal(needsMigration({ status: 'identical' }), false)
  for (const status of ['diverged', 'behind']) assert.throws(() => needsMigration({ status, files: [] }))
  assert.throws(() => needsMigration(change(...Array(300).fill('a.ts'))))
})
