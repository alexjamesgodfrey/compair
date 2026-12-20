import config from '../config/competition.ts'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowsPointingOutIcon,
  ArrowUturnLeftIcon,
  ForwardIcon,
  LockClosedIcon,
  CheckIcon,
  ArrowRightIcon,
} from '@heroicons/react/16/solid'
import { call, explain } from './session.ts'
import { Photo, Modal, ErrorLine, Delta, points } from './common.tsx'
import type { Ballot, Profile } from './common.tsx'
type Props = { me: Profile; update: (m: Profile) => void; board: () => void }
export function Vote({ me, update, board }: Props) {
  const [ballot, setBallot] = useState<Ballot | null>(null),
    [round, setRound] = useState(false),
    [view, show] = useState<number | null>(null)
  const [busy, setBusy] = useState(true),
    [error, setError] = useState(''),
    [selected, select] = useState(''),
    [ready, mark] = useState(0)
  const [ratings, feedback] = useState<{ id: string; score: number; change: number }[]>([])
  const [unavailable, setUnavailable] = useState(false),
    [imageError, badImage] = useState(false)
  const lock = useRef(false),
    request = useRef(0),
    pending = useRef<{ aid: string; kind: string; idem: string; winner?: string } | undefined>(undefined)
  const next = useCallback(async () => {
    const id = ++request.current
    setError('')
    setBusy(true)
    feedback([])
    badImage(false)
    show(null)
    select('')
    mark(0)
    setBallot(null)
    setRound(false)
    setUnavailable(false)
    try {
      const b = await call<Ballot>('ballot', {})
      if (id === request.current) setBallot(b)
    } catch (e) {
      setError(explain(e))
      setUnavailable(true)
    } finally {
      if (request.current === id) setBusy(false)
    }
  }, [])
  useEffect(() => {
    if (!me.closed && !me.restricted) next()
    return () => {
      request.current++
    }
  }, [next, me.year, me.closed, me.restricted])
  useEffect(() => {
    if (!ballot?.expires || round || me.closed) return
    const t = window.setTimeout(
      () => {
        if (!lock.current) next()
      },
      Math.max(100, ballot.expires - Date.now() + 80)
    )
    return () => clearTimeout(t)
  }, [ballot, round, me.closed, next])
  async function vote(kind: 'choice' | 'skip' | 'undo', winner?: string) {
    const aid = kind === 'undo' ? me.last : ballot?.id
    if (!aid || lock.current || busy || me.closed || (kind === 'choice' && ready !== 3)) return
    lock.current = true
    setBusy(true)
    setError('')
    select(winner || '')
    if (
      !pending.current ||
      pending.current.aid !== aid ||
      pending.current.kind !== kind ||
      pending.current.winner !== winner
    )
      pending.current = { aid, kind, winner, idem: crypto.randomUUID() }
    try {
      const data = await call('vote', pending.current)
      pending.current = undefined
      const profile =
        kind === 'undo'
          ? await call<Profile>('me')
          : {
              ...me,
              count: data.count,
              unlocked: data.count >= config.unlock,
              last: kind === 'choice' ? aid : me.last,
            }
      if (kind === 'choice' && data.ratings?.length === 2) {
        const ticket = request.current
        feedback(data.ratings)
        update(profile)
        await new Promise((resolve) => window.setTimeout(resolve, 1150))
        if (ticket !== request.current) return
        feedback([])
      } else update(profile)
      if (kind === 'choice' && data.count > 0 && data.count % config.unlock === 0) {
        setRound(true)
        setBallot(null)
      } else if (kind !== 'undo' || !ballot) await next()
    } catch (e: any) {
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
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        (e.target as Element)?.closest?.('input,select,textarea,[contenteditable=true]') ||
        document.querySelector('dialog[open],.panel') ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.repeat ||
        !ballot?.entries
      )
        return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        vote('choice', ballot.entries[Number(e.key === 'ArrowRight')].id)
      }
      if (e.key.toLowerCase() === 's') vote('skip')
      if (e.key.toLowerCase() === 'u') vote('undo')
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
              ? 'Rankings and activity unlocked.'
              : ballot?.done
                ? 'No new pairs are available right now.'
                : me.count + ' active choices this season.'}
        </p>
        <div className="actions">
          {me.unlocked && (
            <button className="primary" onClick={board}>
              View rankings
              <ArrowRightIcon />
            </button>
          )}
          {round && (
            <button className="secondary" onClick={next}>
              Vote on {config.unlock} more
            </button>
          )}
        </div>
        {!me.closed && !me.restricted && undo}
        <ErrorLine message={error} />
      </section>
    )
  const progress = me.count % config.unlock
  return (
    <section className="vote">
      <div className="center intro">
        <div className="eyebrow">
          Round {Math.floor(me.count / config.unlock) + 1} &nbsp; / &nbsp; {progress} of {config.unlock}
        </div>
        <div className="ticks" aria-hidden>
          {Array.from({ length: config.unlock }, (_, i) => (
            <i key={i} className={i < progress ? 'filled' : ''} />
          ))}
        </div>
        <h1>{config.ballotHeadline}</h1>
      </div>
      <div className="pair" aria-busy={busy}>
        {[0, 1].map((i) => {
          const side = ballot?.entries?.[i],
            rating = ratings.find((r) => r.id === side?.id),
            chosen = !!side && selected === side.id
          return (
            <div className="choice" key={ballot ? ballot.id + '-' + i : i} data-selected={chosen}>
              <button
                aria-label={'Choose ' + (i ? 'second' : 'first') + ' plate'}
                className="choose"
                disabled={busy || ready !== 3}
                onClick={() => side && vote('choice', side.id)}
              >
                {side ? (
                  <Photo
                    id={side.shots[0]}
                    alt={i ? 'Second plate' : 'First plate'}
                    loading="eager"
                    onReady={() => mark((r) => r | (1 << i))}
                    onFailure={() => badImage(true)}
                  />
                ) : (
                  <span className="pulse" />
                )}
                {rating && (
                  <span className="ratingFlash">
                    <strong>{points(rating.score)}</strong>
                    <Delta value={rating.change} />
                  </span>
                )}
                <span className="keycap" aria-hidden>
                  {chosen ? <CheckIcon /> : i ? '→' : '←'}
                </span>
              </button>
              <button
                className="icon expand"
                disabled={busy || !side}
                aria-label={'Expand ' + (i ? 'second' : 'first') + ' photo'}
                onClick={() => show(i)}
              >
                <ArrowsPointingOutIcon />
              </button>
            </div>
          )
        })}
        <div className="vs" aria-hidden>
          or
        </div>
      </div>
      <span role="status" className="sr-only">
        {ratings.length > 0
          ? ratings.map((r, i) => (i ? 'Second' : 'First') + ' plate rating ' + points(r.score)).join('. ')
          : ''}
      </span>
      <div className="center">
        <div className="actions">
          {undo}
          <button className="secondary" onClick={() => vote('skip')} disabled={busy || !ballot}>
            Skip pair
            <ForwardIcon />
          </button>
        </div>
        <div role="status" className="hint">
          {me.unlocked ? (
            <>
              {me.count} choices made ·{' '}
              <button onClick={board} className="link">
                See standings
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
          <button className="link" disabled={busy} onClick={next}>
            Retry photos
          </button>
        )}
        {unavailable && (
          <button className="link" onClick={next}>
            Get a fresh pair
          </button>
        )}
      </div>
      {view !== null && ballot && <Context shots={ballot.entries[view].shots} close={() => show(null)} />}
    </section>
  )
}
export function Context({
  shots,
  close,
  initial = 0,
}: {
  shots: string[]
  close: () => void
  initial?: number
}) {
  const [index, set] = useState(initial),
    [bad, fail] = useState(false),
    [retry, reset] = useState(0)
  return (
    <Modal title="Photo context" close={close} wide>
      <div className="context">
        <Photo
          key={index + '-' + retry}
          onFailure={() => fail(true)}
          id={shots[index]}
          context
          alt="Plate in its surroundings"
          loading="eager"
        />
      </div>
      <div className="hint">
        {bad ? (
          <button
            className="link"
            onClick={() => {
              fail(false)
              reset(retry + 1)
            }}
          >
            Retry photo
          </button>
        ) : (
          'Surroundings blurred for privacy.'
        )}
      </div>
      {shots.length > 1 && (
        <div className="actions">
          {shots.map((id, i) => (
            <button
              key={id}
              className="secondary"
              aria-pressed={index === i}
              onClick={() => {
                fail(false)
                set(i)
              }}
            >
              Shot {i + 1}
            </button>
          ))}
        </div>
      )}
    </Modal>
  )
}
