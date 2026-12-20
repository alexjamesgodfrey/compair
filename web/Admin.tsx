import config from '../config/competition.ts'
import { useEffect, useState } from 'react'
import { call, download, demo } from './session.ts'
import { ErrorLine, Primary, useAction, when } from './common.tsx'
import type { Board, Profile } from './common.tsx'
import type { Score } from '../src/model.ts'
import { MemberName } from './Avatar.tsx'
import type { Pictures } from './Avatar.tsx'
import type { Avatar } from '../src/avatar.ts'
type Voter = {
  found: boolean
  id: string
  alias: string
  avatar: Avatar
  excluded: boolean
  invited: boolean
  history: { id: number; at: number; kind: string; winner: string; a: string; b: string; reason: string }[]
}
type Summary = { podium: Score[]; total: number; seen: number; meanSD: number }
type Preview = { before: Summary; after: Summary; expected: string; scores: Score[] }
type Settings = {
  open: boolean
  unlinked: { id: string; uploads: number; example: number; alias: string }[]
  audit: { action: string; reason: string; at: number }[]
}
const manage = <T = any,>(path: string, body = {}) => call<T>('admin/' + path, body)
export function Admin({ me, board, refresh }: { me: Profile; board?: Board; refresh: () => void }) {
  const [settings, set] = useState<Settings>(),
    [phone, number] = useState(''),
    [newPhone, newNumber] = useState(''),
    [reason, why] = useState(''),
    [target, show] = useState<Voter>(),
    [people, choose] = useState<Voter[]>([]),
    [preview, simulate] = useState<Preview>(),
    [notice, say] = useState(''),
    [signals, flag] = useState<any[]>([]),
    [versions, history] = useState<{
      revisions: {
        id: string
        created: number
        names: string[]
        kind: string
        reason: string
        version: string
        actor_alias: string | null
      }[]
      avatars: Pictures
    }>(),
    [revision, inspect] = useState<any>()
  const { run, error, busy, setError } = useAction()
  const load = async () => set(await manage('settings'))
  useEffect(() => {
    run(load)
  }, [me.year])
  const label = (id: string) => board?.cards[id]?.label || '—'
  const change = (value: string) => {
    number(value)
    show(undefined)
    newNumber('')
    say('')
    setError('')
  }
  const refreshPeople = async () => {
    change('')
    newNumber('')
    why('')
    simulate(undefined)
    choose([])
    history(undefined)
    flag([])
    inspect(undefined)
    await load()
    refresh()
  }
  async function action(op: string, args = {}) {
    try {
      await manage(op, { phone, newPhone, reason, ...args })
    } catch (e: any) {
      if (e.status === 409 && op === 'apply') {
        simulate(undefined)
        document.querySelector('.sectionStack')?.scrollIntoView({ block: 'center' })
      }
      throw e
    }
    await refreshPeople()
    say('Saved to the audit log.')
    window.scrollTo({ top: 0 })
  }
  const restore = people[0]?.excluded ?? false
  const group = { people: people.map((p) => p.id), restore }
  return (
    <section className="admin">
      <h1>Season settings</h1>
      <div className="control">
        <div>
          <h2>Open enrollment</h2>
          <p>
            {settings?.open
              ? 'Anyone with a verified US or Canadian mobile number can join.'
              : 'Only invited members and existing participants can sign in.'}
          </p>
        </div>
        <label className="switch">
          <input
            aria-label="Open enrollment"
            role="switch"
            type="checkbox"
            checked={!!settings?.open}
            disabled={!settings || busy || me.closed}
            onChange={(e) => {
              const open = e.target.checked
              run(async () => {
                await manage('enrollment', { open })
                if (open && !me.consent) {
                  window.dispatchEvent(new Event('consent-required'))
                  return
                }
                await load()
                say(open ? 'Enrollment is open.' : 'Enrollment is private.')
              })
            }}
          />
          <span />
        </label>
      </div>
      <p className="hint">
        New members can see reviewed photos and, after {config.unlock} choices, voters’ names and votes.
        Confirm permission before opening.
      </p>
      <div aria-live="polite" className="status">
        {!people.length && <ErrorLine message={error} />}
        {notice}
      </div>
      <h2>Member access</h2>
      {demo && <p>Try +1 202 555 0101. Use sample numbers only.</p>}
      <form
        className="lookup"
        onSubmit={(e) => {
          e.preventDefault()
          run(async () => {
            show(await manage('lookup', { phone }))
            say('')
          })
        }}
      >
        <label>
          Phone number
          <input
            type="tel"
            autoComplete="off"
            required
            placeholder="+1 555 555 0100"
            value={phone}
            onChange={(e) => change(e.target.value)}
          />
        </label>
        <Primary text="Look up" busy={busy} />
      </form>
      {target && (
        <div className="sectionStack">
          {target.found ? (
            <>
              <h3>
                <MemberName name={target.alias} picture={target.avatar} /> ·{' '}
                {target.excluded ? 'Excluded' : 'Active'}
              </h3>
              {me.unlocked && (
                <>
                  <details>
                    <summary>Full history ({target.history.length})</summary>
                    {target.history.map((e) => (
                      <div key={e.id} className="audit">
                        <div>{when(e.at)}</div>
                        <strong>{e.kind}</strong>
                        <div>
                          {e.winner ? label(e.winner) : e.a ? label(e.a) + ' / ' + label(e.b) : e.reason}
                        </div>
                      </div>
                    ))}
                  </details>
                  <button
                    className="secondary"
                    disabled={
                      busy ||
                      people.some((p) => p.id === target.id) ||
                      (!!people.length && restore !== target.excluded) ||
                      target.id === me.id
                    }
                    onClick={() => {
                      choose([...people, target])
                      simulate(undefined)
                      change('')
                    }}
                  >
                    Add to {target.excluded ? 'restoration' : 'exclusion'} preview
                  </button>
                </>
              )}
              {target.id !== me.id && (
                <details>
                  <summary>Recover a number</summary>
                  <p>
                    Verify the member’s identity independently. The old number loses access and the new number
                    inherits their history.
                  </p>
                  <label>
                    New number
                    <input
                      type="tel"
                      autoComplete="off"
                      value={newPhone}
                      onChange={(e) => newNumber(e.target.value)}
                    />
                  </label>
                  <button
                    className="secondary"
                    disabled={!newPhone || busy || reason.trim().length < 4}
                    onClick={() => run(() => action('recover'))}
                  >
                    Transfer access
                  </button>
                </details>
              )}
            </>
          ) : (
            <p>That number isn’t registered.</p>
          )}
          {!target.invited && (
            <button
              className="secondary"
              disabled={busy || reason.trim().length < 4}
              onClick={() => run(() => action('invite'))}
            >
              Add to invitation list
            </button>
          )}
          {settings?.unlinked.map((x) => (
            <button
              className="secondary"
              key={x.id}
              disabled={busy || reason.trim().length < 4}
              onClick={() => run(() => action('link', { source: x.id }))}
            >
              Link contributor from photo #{x.example} ({x.uploads} uploads) to this number
            </button>
          ))}
        </div>
      )}
      {people.length > 0 && (
        <div className="sectionStack">
          <h3>{restore ? 'Restore' : 'Exclude'} selected members</h3>
          <div className="actions">
            {people.map((p) => (
              <button
                key={p.id}
                className="secondary"
                onClick={() => {
                  choose(people.filter((v) => v !== p))
                  simulate(undefined)
                }}
              >
                <MemberName name={p.alias} picture={p.avatar} /> ×
              </button>
            ))}
          </div>
          <ErrorLine message={error} />
          <button
            className="secondary"
            disabled={busy}
            onClick={() => run(async () => simulate(await manage('preview', group)))}
          >
            Preview recalculation
          </button>
          {preview && (
            <>
              <div className="compare">
                {(['before', 'after'] as const).map((stage) => {
                  const row = preview[stage]
                  return (
                    <div key={stage}>
                      <h3>{stage === 'before' ? 'Before' : 'After'}</h3>
                      <p>
                        {row.total} votes · {row.seen} seen · ±{Math.round(row.meanSD)} mean uncertainty
                      </p>
                      {row.podium.slice(0, 3).map((r) => (
                        <p key={r.id}>
                          #{r.rank} {label(r.id)} · {Math.round(r.score)}
                        </p>
                      ))}
                      {row.podium.length > 3 && <p>+{row.podium.length - 3} tied</p>}
                    </div>
                  )
                })}
              </div>
              <details>
                <summary>Every rating change</summary>
                {preview.scores.map((r) => (
                  <div className="simpleRow" key={r.id}>
                    <div>{label(r.id)}</div>
                    <div>
                      {r.score.toFixed(1)} ± {Math.round(r.sd)}
                    </div>
                    <div>{r.change.toFixed(1)}</div>
                  </div>
                ))}
              </details>
            </>
          )}
        </div>
      )}
      <label>
        Reason for changes
        <input
          autoComplete="off"
          value={reason}
          maxLength={240}
          onChange={(e) => why(e.target.value)}
          placeholder="Omit personal details."
        />
      </label>
      {preview && (
        <button
          className="primary"
          disabled={busy || reason.trim().length < 4}
          onClick={() => run(() => action('apply', { ...group, expected: preview.expected }))}
        >
          Apply {restore ? 'restoration' : 'exclusion'}
        </button>
      )}
      <h2>Integrity and exports</h2>
      {me.unlocked ? (
        <>
          <p>Signals prompt review. They never remove votes.</p>
          <div className="actions">
            <button
              className="secondary"
              disabled={busy}
              onClick={() => run(async () => flag(await manage('signals')))}
            >
              Review signals
            </button>
            <button className="secondary" onClick={() => run(async () => history(await manage('revisions')))}>
              Audit revisions
            </button>
            {['csv', 'json'].map((f) => (
              <button
                key={f}
                className="secondary"
                disabled={busy}
                onClick={() => run(() => download('admin/export', f))}
              >
                Export {f.toUpperCase()}
              </button>
            ))}
          </div>
          {signals.map((r) => (
            <div key={r.id} className="audit">
              <strong>
                <MemberName name={r.alias} picture={r.avatar} />
              </strong>
              <div>
                {Math.round(r.influence.maxPoints)} pt max change
                <details>
                  <summary>Podium without voter</summary>
                  {r.influence.podium.map((id: string) => (
                    <p key={id}>{label(id)}</p>
                  ))}
                </details>
              </div>
              <div>
                {r.notes.join(' · ') || 'No flags'} · {r.peers} shared network peers
              </div>
            </div>
          ))}
          {versions?.revisions.map((v) => (
            <button
              key={v.id}
              className="simpleRow revision"
              onClick={() => run(async () => inspect(await manage('revision', { id: v.id })))}
            >
              <div>{when(v.created)}</div>
              <div className="revisionNames">
                {v.names.map((name) => (
                  <MemberName key={name} name={name} picture={versions.avatars[name]} />
                ))}
                {v.kind || 'Final'}
              </div>
              <div>
                {v.reason || v.version}
                {v.actor_alias && (
                  <>
                    {' '}
                    · <MemberName name={v.actor_alias} picture={versions.avatars[v.actor_alias]} />
                  </>
                )}
              </div>
            </button>
          ))}
          {revision && (
            <details open>
              <summary>Snapshot through event {revision.cutoff}</summary>
              <p className="mono">
                {revision.version} · {revision.id} · Previous {revision.previous || 'none'}
              </p>
              {(JSON.parse(revision.scores) as Score[]).map((r) => (
                <p key={r.id}>
                  #{r.rank || '—'} {label(r.id)} · {r.score.toFixed(2)}
                </p>
              ))}
            </details>
          )}
        </>
      ) : (
        <p>{config.unlock} active choices unlock voting history, reviews and exports.</p>
      )}
      <details>
        <summary>Access log</summary>
        {settings?.audit.map((e, i) => (
          <div key={i} className="audit">
            <div>{when(e.at)}</div>
            <strong>{e.action}</strong>
            <div>{e.reason}</div>
          </div>
        ))}
      </details>
    </section>
  )
}
