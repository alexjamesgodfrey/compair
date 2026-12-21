import config from '../config/competition.ts'
import { useState, useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { XMarkIcon, ArrowRightIcon } from '@heroicons/react/16/solid'
import { api, explain } from './session.ts'
import type { Crops } from './crops.ts'
import type { Score } from '../src/model.ts'
import type { Catalog } from '../src/types.ts'
import type { Avatar as Picture } from '../src/avatar.ts'
import type { Pictures } from './Avatar.tsx'
export type Profile = {
  avatar: Picture
  originals: boolean
  id: string
  alias: string
  credits: number
  admin: boolean
  reader: boolean
  publisher?: { expires: number | null }
  consent: boolean
  requiresConsent: boolean
  count: number
  unlocked: boolean
  year: number
  seasons: number[]
  closed: boolean
  closes: number
  last: string | null
  restricted: boolean
}
export type Board = {
  year: number
  snapshot: string
  directory: string
  version: string
  meta: any
  total: number
  created: number
  voters: number
  seen: number
  covered: number
  watermark: number
  final: boolean
  revision: number
  scores: Score[]
  cards: Record<string, Catalog>
  divisive: Score[]
  avatars: Pictures
  contributors: { alias: string; count: number; mean: number }[]
}
export type Ballot = {
  id: string
  entries: { id: string; shots: string[]; reactions: string[] }[]
  expires: number
  done?: boolean
}
export type PublicVote = {
  alias: string
  first: string
  second: string
  firstChange: number | null
  secondChange: number | null
  draw: boolean
  winner: string | null
  loser: string | null
  chance: number | null
  id: number
  at: number
  winnerChange: number | null
  loserChange: number | null
}
export const when = (t: number) =>
  new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
export const deadline = (t: number) =>
  new Date(t).toLocaleString('en-US', {
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    timeZone: config.timeZone,
    timeZoneName: 'short',
  })
export function Modal({
  title,
  children,
  close,
  wide = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  wide?: boolean
}) {
  const el = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = el.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      className={wide ? 'wide' : ''}
      aria-label={title}
      ref={el}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="dialogInner">
        <header className="dialogHead">
          <h2>{title}</h2>
          <button type="button" className="icon" aria-label="Close" onClick={close}>
            <XMarkIcon />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
export function Photo({
  id,
  alt,
  context = false,
  onReady,
  onFailure,
  pool,
  loading = 'lazy',
}: {
  id: string
  alt: string
  context?: boolean
  onReady?: () => void
  onFailure?: () => void
  pool?: Crops
  loading?: 'lazy' | 'eager'
}) {
  const img = useRef<HTMLImageElement>(null),
    ready = useRef(onReady)
  ready.current = onReady
  const failure = useRef(onFailure)
  failure.current = onFailure
  const [source, setSource] = useState(() => pool?.ready(id, context) || ''),
    [failed, fail] = useState(false),
    [retry, reset] = useState(0)
  useEffect(() => {
    let live = true,
      url = '',
      observer: IntersectionObserver | undefined,
      timer = 0
    setSource(pool?.ready(id, context) || '')
    fail(false)
    function unavailable() {
      if (!live) return
      if (retry < 2) {
        timer = window.setTimeout(() => reset((x) => x + 1), 500 * (1 + retry))
        return
      }
      fail(true)
      failure.current?.()
    }
    async function load() {
      try {
        if (pool) {
          const src = await pool.load(id, context)
          if (live) setSource(src)
          return
        }
        const res = await api('photo/' + id + '/' + (context ? 'context' : 'crop')),
          blob = await res.blob()
        if (live) {
          url = URL.createObjectURL(blob)
          setSource(url)
        }
      } catch {
        unavailable()
      }
    }
    if (loading === 'eager' || !('IntersectionObserver' in window)) load()
    else {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            observer?.disconnect()
            load()
          }
        },
        { rootMargin: '240px' }
      )
      observer.observe(img.current!)
    }
    return () => {
      live = false
      clearTimeout(timer)
      observer?.disconnect()
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, context, retry, loading, pool])
  if (failed) return <span className="error">Image unavailable.</span>
  return (
    <img
      ref={img}
      alt={alt}
      className={source ? 'loaded' : 'loading'}
      src={source || undefined}
      onLoad={({ currentTarget: el }) => {
        if (source) {
          if (pool && el.naturalHeight)
            el.parentElement?.style.setProperty('--ratio', String(el.naturalWidth / el.naturalHeight))
          ready.current?.()
        }
      }}
      onError={() => {
        if (source) {
          pool?.discard(id, context)
          fail(true)
          failure.current?.()
        }
      }}
    />
  )
}
export function ErrorLine({ message }: { message: string }) {
  return message ? (
    <p className="error" role="alert">
      {message}
    </p>
  ) : null
}
export function Primary({ text, busy = false }: { text: string; busy?: boolean }) {
  return (
    <button type="submit" className="primary" disabled={busy}>
      {busy ? 'Please wait…' : text}
      <ArrowRightIcon />
    </button>
  )
}
export function useAction() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    lock = useRef(false)
  const run = async (fn: () => Promise<void>) => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(explain(e))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return { busy, error, setError, run }
}
export function PrivacyNote() {
  return (
    <div className="prose">
      <p>
        Clerk verifies US and Canadian mobile numbers. Carrier rates may apply. Phone numbers stay private.
        You can change your username in Account.
      </p>
      <p>
        After {config.unlock} choices, voters can see names, votes and plate ratings. Original group members
        can see who added each plate and the stats on People. Other voters see that only for people who allow
        it. You can change this or hide your plates in Account. The uploader’s avatar appears after you vote.
        Original group members can see full photos and uploaded avatars. Other voters see redacted photos and
        illustrated avatars beside other people’s names. Messages reactions appear without names.
      </p>
      <p>
        Each number has one history. We review unusual voting speeds, patterns and rating shifts. A keyed
        network signal expires after 24 hours. Shared Wi-Fi or different tastes never remove a vote on their
        own.
      </p>
      <p>
        Organizers can exclude or restore a history with a recorded reason. Your original decisions remain in
        the audit record.
      </p>
    </div>
  )
}
export const points = (value: number) => Math.round(value).toLocaleString('en-US')
export function Delta({ value }: { value: number | null }) {
  if (value == null || !Number.isFinite(value)) return <span className="sub">Pending</span>
  const amount = Math.abs(value)
  return (
    <span className={value >= 0 ? 'gain' : 'loss'}>
      {value > 0 ? '+' : value < 0 ? '−' : ''}
      {amount > 0 && amount < 0.1 ? '<0.1' : amount.toFixed(1)}
    </span>
  )
}
