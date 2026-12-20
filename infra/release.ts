import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { join } from 'node:path'
import { client } from './cloudflare.ts'
import { review } from './review.ts'
import { compare, root, target, valid } from './spec.ts'

const stage = target(process.env.COMPAIR_STAGE ?? '')
const remote = client(stage)
const file = join(root, '.build', 'ci-observation.json')
process.env.COMPAIR_OBSERVED = file
process.env.ALCHEMY_TELEMETRY_DISABLED = '1'
const observe = async () => {
  const Service = await remote.observe()
  fs.writeFileSync(file, JSON.stringify({ time: Date.now(), stage, resources: { Service } }), { mode: 0o600 })
  const plan = review()
  const actions = compare(plan.desired, plan.actual, stage)
  valid(
    Object.keys(actions).length === 1 && ['retain', 'update'].includes(actions.Service),
    'Only in-place code updates are permitted.'
  )
  console.log('Worker plan', actions.Service, plan.approval)
  return { action: actions.Service, approval: plan.approval }
}
function alchemy(step: 'plan' | 'deploy', approval?: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, COMPAIR_APPROVE: approval }
  if (step === 'plan') delete env.CLOUDFLARE_API_TOKEN
  const run = spawnSync(
    join(root, 'infra/node_modules/.bin/alchemy'),
    [step, '--stage', stage, ...(step === 'deploy' ? ['--yes'] : [])],
    { env, cwd: join(root, 'infra'), stdio: 'inherit' }
  )
  valid(run.status === 0, 'Alchemy ' + step + ' failed.')
}
const plan = await observe()
await remote.verifyIsolation()
console.log('Environment isolation verified.')
alchemy('plan')
if (process.env.COMPAIR_MODE === 'deploy') {
  alchemy('deploy', plan.approval)
  valid((await observe()).action === 'retain', 'Release needs investigation.')
  alchemy('plan')
}
