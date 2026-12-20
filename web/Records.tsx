import { useEffect, useState } from 'react'
import { call, download } from './session.ts'
import { ErrorLine, useAction, when } from './common.tsx'
import type { Board, Profile } from './common.tsx'
import type { Score } from '../src/model.ts'
import { MemberName } from './Avatar.tsx'
import type { Pictures } from './Avatar.tsx'

type Log = { action: string; reason: string; at: number }[]
type Overview = {
  open: boolean
  members: { id: string; alias: string; uploads: number; votes: number; excluded: number }[]
  audit: Log
  avatars: Pictures
}
type EventRow = {
  id: number
  at: number
  kind: string
  a: string | null
  b: string | null
  winner: string | null
  reason: string | null
}

export function Records({ me, board }: { me: Profile; board?: Board }) {
  const [overview, show] = useState<Overview>()
  const [selected, select] = useState<{ id: string; rows: EventRow[] }>()
  const { run, error, busy } = useAction()
  const label = (id: string) => board?.cards[id]?.label ?? '—'
  useEffect(() => {
    run(async () => show(await call<Overview>('records/summary', {})))
  }, [me.year])
  return (
    <section className="admin records">
      <div className="titleRow">
        <h1>Records</h1>
        <span>{me.year} · Read only</span>
      </div>
      <Reports board={board} prefix="records" />
      <ErrorLine message={error} />
      {overview && (
        <>
          <div className="titleRow">
            <h2>Members</h2>
            <span>{overview.open ? 'Open enrollment' : 'Invite only'}</span>
          </div>
          <div>
            {overview.members.map((m) => (
              <div key={m.id}>
                <button
                  className="simpleRow recordMember"
                  aria-expanded={selected?.id === m.id}
                  disabled={busy}
                  onClick={() =>
                    selected?.id === m.id
                      ? select(undefined)
                      : run(async () =>
                          select({ id: m.id, rows: await call<EventRow[]>('records/history', { id: m.id }) })
                        )
                  }
                >
                  <MemberName name={m.alias} picture={overview.avatars[m.alias]} />
                  <span>
                    {m.excluded ? 'Excluded · ' : ''}
                    {m.uploads} {m.uploads === 1 ? 'upload' : 'uploads'} · {m.votes}{' '}
                    {m.votes === 1 ? 'vote' : 'votes'}
                  </span>
                </button>
                {selected?.id === m.id && (
                  <div
                    className="recordHistory"
                    role="region"
                    aria-label={m.alias + ' voting history'}
                    tabIndex={0}
                  >
                    {!selected.rows.length && <p>No voting history yet.</p>}
                    {selected.rows.map((e) => (
                      <div key={e.id} className="audit">
                        <div>{when(e.at)}</div>
                        <strong>{e.kind}</strong>
                        <div>
                          {e.a && e.b ? (
                            <>
                              {label(e.a)} / {label(e.b)}
                              {e.winner && <div>Picked {label(e.winner)}</div>}
                            </>
                          ) : (
                            e.reason
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
          <AccessLog audit={overview.audit} />
        </>
      )}
    </section>
  )
}

export function Reports({ board, prefix }: { board?: Board; prefix: 'admin' | 'records' }) {
  const manage = (action: string, body = {}) => call(prefix + '/' + action, body)
  const label = (id: string) => board?.cards[id]?.label || '—'
  const { run, error, busy } = useAction()
  const [signals, flag] = useState<any[]>([]),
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
  return (
    <>
      <ErrorLine message={error} />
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
            onClick={() => run(() => download(prefix + '/export', f))}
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
      {versions?.revisions.length === 0 && <p role="status">No revisions yet.</p>}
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
  )
}

export function AccessLog({ audit }: { audit: Log }) {
  return (
    <details>
      <summary>Access log</summary>
      {audit.map((e, i) => (
        <div key={i} className="audit">
          <div>{when(e.at)}</div>
          <strong>{e.action}</strong>
          <div>{e.reason}</div>
        </div>
      ))}
    </details>
  )
}
