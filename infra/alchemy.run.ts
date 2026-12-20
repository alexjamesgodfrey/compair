// Alchemy uses a deliberately small provider so existing Worker secret_text
// bindings are retained server-side. No provider call can delete a resource.
import * as A from 'alchemy'
import * as Provider from 'alchemy/Provider'
import * as Effect from 'effect/Effect'
import { review } from './review.ts'
import { fingerprint, valid } from './spec.ts'
import type { Definition } from './spec.ts'
import { applyChange } from './transport.ts'

type Observed = { kind: string; key: string; fingerprint: string }
type Managed = A.Resource<'Compair.Managed', Definition, Observed>
const Managed = A.Resource<Managed>('Compair.Managed')
const state = (item: Definition): Observed => ({
  kind: item.kind,
  key: item.key,
  fingerprint: fingerprint(item),
})
const { stage, actual, desired, approval, snapshot, release } = review()
const provider = Provider.succeed(Managed, {
  read: ({ id }) => Effect.sync(() => (actual[id] ? state(actual[id]) : undefined)),
  diff: ({ id, output }) =>
    Effect.sync(() => {
      if (!actual[id] && !output) return undefined
      if (actual[id] && fingerprint(actual[id]) === fingerprint(desired[id]))
        return { action: 'noop' as const }
      return { action: 'update' as const }
    }),
  reconcile: ({ id }) =>
    Effect.promise(async () => {
      valid(
        snapshot && process.env.COMPAIR_APPROVE === approval,
        'Only an approved plan with fresh observations may be applied.'
      )
      const entry = desired[id]
      if (!actual[id] || fingerprint(entry) !== fingerprint(actual[id])) {
        await applyChange(stage, entry, actual[id], approval)
      }
      return state(entry)
    }),
  delete: () => Effect.die(new Error('Resource removal is disabled.')),
  list: () => Effect.succeed([]),
})

export default A.Stack(
  release ? 'Compair-Release' : 'Compair',
  { providers: provider, state: A.localState() },
  Effect.gen(function* () {
    const name = yield* A.Stage
    valid(name === stage, 'Alchemy stage must equal COMPAIR_STAGE.')
    for (const [id, item] of Object.entries(desired)) {
      yield* Managed(id, item).pipe(A.AdoptPolicy.adopt(), A.RemovalPolicy.protect())
    }
    return { stage, approval }
  })
)
