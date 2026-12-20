import { canonical, compare, config, definitions, hash, load, target, valid } from './spec.ts'
import type { Config, Definition, Stage } from './spec.ts'
export const pin = (stage: Stage, c: Config = config) => hash(canonical(definitions(stage, c, 'module')))
export function review() {
  const stage = target(process.env.COMPAIR_STAGE || 'staging')
  const snapshot = process.env.COMPAIR_OBSERVED ? load(process.env.COMPAIR_OBSERVED) : null
  const release = process.env.COMPAIR_TRANSPORT === 'actions'
  const all = definitions(stage)
  // The release stack adopts only the service. A protected configuration
  // checksum prevents it from accepting any change to the rest of the stack.
  const desired = release ? { Service: all.Service } : all
  if (release)
    valid(
      process.env.COMPAIR_INVENTORY_SHA256 === pin(stage),
      'Production or staging configuration needs infrastructure review.'
    )
  const actual: Record<string, Definition> = snapshot?.resources ?? {}
  if (snapshot) {
    valid(snapshot.stage === stage, 'Wrong environment.')
    valid(Math.abs(Date.now() - snapshot.time) < 900000, 'Refresh the live resource check.')
    if (release) valid(actual.Service, 'Release requires an existing Worker.')
    compare(desired, actual, stage)
  }
  const approval = hash(canonical({ stage, actual, desired }))
  return { stage, actual, desired, approval, snapshot, release }
}
