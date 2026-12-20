import config from '../config/competition.ts'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowUturnLeftIcon,
  EqualsIcon,
  LockClosedIcon,
  CheckIcon,
  ArrowRightIcon,
} from '@heroicons/react/16/solid'
import { Crops } from './crops.ts'
import { position, remember } from './navigation.ts'
import { call, explain } from './session.ts'
import { Avatar } from './Avatar.tsx'
import { Photo, ErrorLine, Delta, points } from './common.tsx'
import type { Ballot, Profile } from './common.tsx'
import type { Avatar as Picture } from '../src/avatar.ts'
type Rating = { id: string; before: number; score: number; change: number; avatar?: Picture }
type Props = {
  me: Profile
  update: (m: Profile) => void
  board: () => void
  initial?: { ballot?: Ballot; round?: boolean; crops?: Record<string, string> } | null
}
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
function Flash({ rating: r }: { rating: Rating }) {
  const [value, set] = useState(() => (reduced() ? r.score : r.before))
  useEffect(() => {
    if (reduced()) {
      set(r.score)
      return
    }
    const start = performance.now()
    let frame = 0
    const step = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - start) / 550))
      set(t === 1 ? r.score : r.before + (r.score - r.before) * (1 - (1 - t) ** 3))
      if (t < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [r])
  return (
    <span className="ratingFlash" aria-hidden="true">
      <strong>{points(value)}</strong>
      <Delta value={r.change} />
    </span>
  )
}
function Reactions({ items }: { items: string[] }) {
  if (!items?.length) return null
  const counts = new Map<string, number>()
  for (const symbol of items) counts.set(symbol, 1 + (counts.get(symbol) || 0))
  return (
    <span className="tapbacks" role="img" aria-label={'Messages reactions: ' + items.join(' ')}>
      {[...counts].map(([symbol, n]) => (
        <span key={symbol} aria-hidden="true">
          {symbol === 'Sticker' ? <span className="sticker">Sticker</span> : symbol}
          {n > 1 && <b>{n}</b>}
        </span>
      ))}
    </span>
  )
}
export function Vote({ me, update, board, initial }: Props) {
  const [pool] = useState(() => new Crops(initial?.crops))
  const [ballot, setBallot] = useState<Ballot | null>(initial?.ballot ?? null),
    [round, setRound] = useState(!!initial?.round)
  const [busy, setBusy] = useState(!ballot && !round),
    [error, setError] = useState(''),
    [selected, select] = useState(''),
    [ready, mark] = useState(0)
  const [ratings, feedback] = useState<Rating[]>([])
  const [unavailable, setUnavailable] = useState(false),
    [imageError, badImage] = useState(false)
  const lock = useRef(false),
    request = useRef(0),
    pending = useRef<{ aid: string; kind: string; idem: string; winner?: string } | undefined>(undefined)
  const previous = useRef<string[]>([])
  const boot = useRef(!!(initial?.ballot || initial?.round))
  const next = useCallback(
    async (delay = 0) => {
      const id = ++request.current
      setError('')
      setBusy(true)
      setUnavailable(false)
      const start = performance.now()
      let b: Ballot | null = null,
        failure = ''
      try {
        b = await call<Ballot>('ballot', {})
        if (id !== request.current) return
        if (b.entries) pool.warm(b.entries.map((e) => e.shots[0]))
      } catch (e) {
        failure = explain(e)
      }
      const left = delay - (performance.now() - start)
      if (left > 0) await new Promise((resolve) => window.setTimeout(resolve, left))
      if (id !== request.current) return
      feedback([])
      badImage(false)
      select('')
      mark(0)
      setRound(false)
      setBallot(b)
      setBusy(false)
      if (failure) {
        setError(failure)
        setUnavailable(true)
      }
    },
    [pool]
  )
  useEffect(() => {
    if (!boot.current && !me.closed && !me.restricted) void next()
    boot.current = false
    return () => {
      request.current++
      pool.keep([])
    }
  }, [next, pool, me.year, me.closed, me.restricted])
  useEffect(() => {
    if (!ballot?.entries || round || me.closed || me.restricted) return
    let live = true
    const ids = ballot.entries.map((e) => e.shots[0])
    if (me.count && me.count % config.unlock === 0) remember({ continued: me.last })
    call<{ crops: string[] }>('ahead', { aid: ballot.id })
      .then(({ crops }) => {
        if (!live || lock.current) return
        pool.keep([...ids, ...crops, ...previous.current])
        pool.warm(crops, me.originals)
      })
      .catch(() => {
        /* Voting still works with on-demand images. */
      })
    return () => {
      live = false
    }
  }, [ballot, round, me.closed, me.restricted, pool])
  useEffect(() => {
    if (!ballot?.id || busy) return
    remember({ pair: ballot.id })
  }, [ballot, busy])
  useEffect(() => {
    if (!ballot?.expires || round || me.closed) return
    const t = window.setTimeout(
      () => {
        if (!lock.current) void next()
      },
      Math.max(100, ballot.expires - Date.now() + 80)
    )
    return () => clearTimeout(t)
  }, [ballot, round, me.closed, next])
  async function vote(kind: 'choice' | 'draw' | 'undo', winner?: string) {
    const aid = kind === 'undo' ? me.last : ballot?.id
    if (!aid || lock.current || busy || me.closed || (kind !== 'undo' && ready !== 15)) return
    lock.current = true
    const ticket = request.current
    setBusy(true)
    setError('')
    select(kind === 'draw' ? 'draw' : winner || '')
    if (
      !pending.current ||
      pending.current.aid !== aid ||
      pending.current.kind !== kind ||
      pending.current.winner !== winner
    )
      pending.current = { aid, kind, winner, idem: crypto.randomUUID() }
    // Retain only the request id across a reload, never the chosen plate.
    remember({ pending: pending.current.idem })
    try {
      const data = await call('vote', pending.current)
      if (position().pending === pending.current.idem) remember({ pending: undefined })
      pending.current = undefined
      if (ticket !== request.current) return
      const profile =
        kind === 'undo'
          ? await call<Profile>('me')
          : {
              ...me,
              count: data.count,
              unlocked: data.count >= config.unlock,
              last: aid,
            }
      if (ticket !== request.current) return
      update(profile)
      previous.current = ballot?.entries?.map((e) => e.shots[0]) ?? []
      const flash = kind !== 'undo' && data.ratings?.length === 2
      const duration = flash ? (reduced() ? 650 : 950) : 0
      if (flash)
        feedback(
          data.ratings.map((r: Rating) => {
            const shot = ballot?.entries.find((e) => e.id === r.id)?.shots[0]
            return { ...r, avatar: shot ? data.avatars?.[shot] : undefined }
          })
        )
      if (kind !== 'undo' && data.count > 0 && data.count % config.unlock === 0) {
        remember({ continued: null, pair: undefined })
        await new Promise((resolve) => window.setTimeout(resolve, duration))
        if (ticket !== request.current) return
        setRound(true)
        setBallot(null)
        feedback([])
      } else await next(duration)
    } catch (e: any) {
      if (ticket !== request.current) return
      if (e.status >= 400 && e.status < 500) remember({ pending: undefined })
      setError(explain(e))
      if (e.status === 409) {
        setBallot(null)
        setUnavailable(true)
        pending.current = undefined
        try {
          update(await call('me'))
        } catch {}
      }
    } finally {
      setBusy(false)
      select('')
      lock.current = false
    }
  }
  // Install the current ballot's shortcuts in the same commit that enables
  // its buttons. A fast keypress must not see the previous readiness state.
  useLayoutEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        (e.target as Element)?.closest?.('input,select,textarea,[contenteditable=true]') ||
        document.querySelector('dialog[open],.panel') ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.repeat ||
        me.closed ||
        me.restricted
      )
        return
      if (e.key.toLowerCase() === 'u') {
        e.preventDefault()
        void vote('undo')
        return
      }
      if (!ballot?.entries) return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        vote('choice', ballot.entries[Number(e.key === 'ArrowRight')].id)
      }
      if (e.key.toLowerCase() === 'd') {
        e.preventDefault()
        void vote('draw')
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const undo = (
    <button className="secondary" disabled={!me.last || busy} onClick={() => vote('undo')}>
      <ArrowUturnLeftIcon />
      Undo
    </button>
  )
  if (me.restricted || me.closed || round || ballot?.done)
    return (
      <section className="end center">
        <div className="eyebrow">
          {config.title} / {me.year}
        </div>
        <h1>
          {me.restricted
            ? 'Voting unavailable'
            : me.closed
              ? 'Voting is closed'
              : round
                ? 'Round complete!'
                : 'You’re all caught up.'}
        </h1>
        <p>
          {me.restricted
            ? 'Contact the organizer for help.'
            : round && me.count === config.unlock
              ? 'Rankings, stats and activity unlocked.'
              : ballot?.done
                ? 'No new pairs are available right now.'
                : me.count + ' choices saved this season.'}
        </p>
        <div className="actions">
          {me.unlocked && (
            <button className="primary" onClick={board}>
              View rankings
              <ArrowRightIcon />
            </button>
          )}
          {round && (
            <button className="secondary" disabled={busy} onClick={() => void next()}>
              Keep voting
            </button>
          )}
        </div>
        {!me.closed && !me.restricted && undo}
        <ErrorLine message={error} />
      </section>
    )
  const visibleCount = me.count - (ratings.length ? 1 : 0)
  const progress = visibleCount % config.unlock
  return (
    <section className="vote">
      <div className="center intro">
        <div className="eyebrow">
          Round {Math.floor(visibleCount / config.unlock) + 1} &nbsp; / &nbsp; {progress} of {config.unlock}
        </div>
        <h1>{config.ballotHeadline}</h1>
      </div>
      <div className="pair" aria-busy={busy}>
        <div className="matchup">
          {[0, 1].map((i) => {
            const side = ballot?.entries?.[i],
              rating = ratings.find((r) => r.id === side?.id),
              chosen = !!side && selected === side.id
            return (
              <div
                className="choice"
                key={ballot ? ballot.id + '-' + i : i}
                data-selected={chosen}
                data-rated={!!rating}
                data-draw={selected === 'draw' && !!rating}
                data-side={i ? 'right' : 'left'}
              >
                <button
                  aria-label={'Choose ' + (i ? 'second' : 'first') + ' plate'}
                  className="choose"
                  disabled={busy || ready !== 15}
                  onClick={() => side && vote('choice', side.id)}
                >
                  <span className="scene">
                    {side ? (
                      <Photo
                        pool={pool}
                        id={side.shots[0]}
                        context
                        alt={i ? 'Second photo' : 'First photo'}
                        loading="eager"
                        onReady={() => mark((r) => r | (4 << i))}
                        onFailure={() => badImage(true)}
                      />
                    ) : (
                      <span className="pulse" />
                    )}
                  </span>
                  <span className="plateSlot">
                    <span className="plateFrame">
                      {side ? (
                        <Photo
                          pool={pool}
                          id={side.shots[0]}
                          alt={i ? 'Second plate' : 'First plate'}
                          loading="eager"
                          onReady={() => mark((r) => r | (1 << i))}
                          onFailure={() => badImage(true)}
                        />
                      ) : (
                        <span className="pulse" />
                      )}
                    </span>
                  </span>
                  <span className="uploader" aria-hidden="true">
                    {rating?.avatar ? (
                      <Avatar value={rating.avatar} />
                    ) : (
                      <span className="avatar mystery">?</span>
                    )}
                    {chosen && rating && (
                      <span className="selectedMark">
                        <CheckIcon />
                      </span>
                    )}
                  </span>
                  {rating && <Flash rating={rating} />}
                </button>
                {side && <Reactions items={side.reactions} />}
              </div>
            )
          })}
          <div className="vs" aria-hidden>
            {selected === 'draw' && ratings.length ? '=' : 'or'}
          </div>
        </div>
      </div>
      <span role="status" className="sr-only">
        {ratings.length > 0
          ? (selected === 'draw' ? 'Draw. ' : '') +
            ratings.map((r, i) => (i ? 'Second' : 'First') + ' plate rating ' + points(r.score)).join('. ')
          : ''}
      </span>
      <div className="center">
        <div className="actions">
          {undo}
          <button
            className="secondary draw"
            onClick={() => vote('draw')}
            disabled={busy || ready !== 15 || !ballot}
          >
            <EqualsIcon />
            Draw
          </button>
        </div>
        <div role="status" className="hint">
          {me.unlocked ? (
            <>
              {me.count} choices made ·{' '}
              <button onClick={board} className="link">
                See rankings
              </button>
            </>
          ) : (
            <>
              <LockClosedIcon />
              {config.unlock - me.count} more {me.count === config.unlock - 1 ? 'choice' : 'choices'} to see
              results
            </>
          )}
        </div>
        <ErrorLine message={error} />
        {imageError && (
          <button
            className="link"
            disabled={busy}
            onClick={() => {
              setBallot(null)
              void next()
            }}
          >
            Retry photos
          </button>
        )}
        {unavailable && (
          <button className="link" onClick={() => void next()}>
            Get a fresh pair
          </button>
        )}
      </div>
    </section>
  )
}
