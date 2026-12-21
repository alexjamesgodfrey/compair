import config from '../config/competition.ts'
import { createRoot } from 'react-dom/client'
import { useEffect, useLayoutEffect, useState, useRef } from 'react'
import { clearPosition, position, remember, visit, watchPosition } from './navigation.ts'
import type { Page } from './navigation.ts'
import { Bars3Icon, XMarkIcon, LockClosedIcon, ArrowLeftIcon } from '@heroicons/react/16/solid'
import { parsePhoneNumberFromString } from 'libphonenumber-js/min'
import {
  call,
  confirmCode,
  explain,
  send,
  signOut,
  resume,
  returning,
  chooseSeason,
  selectDemo,
  demo,
} from './session.ts'
import { PrivacyNote, ErrorLine, Primary, useAction, deadline } from './common.tsx'
import type { Profile, Board, Ballot } from './common.tsx'
import { HeroPlate } from './HeroPlate.tsx'
import { Vote } from './Vote.tsx'
import { Stats } from './Stats.tsx'
import { People } from './People.tsx'
import type { PeopleData } from './People.tsx'
import { Rankings, Activity, Detail } from './Results.tsx'
import type { ActivityData, DetailData } from './Results.tsx'
import { Admin } from './Admin.tsx'
import { Records } from './Records.tsx'
import { PlateUploads } from './PlateUploads.tsx'
import './style.css'
import './voting.css'
import { MemberName, AvatarEditor } from './Avatar.tsx'
import './entrance.css'
const brand = (
  <a className="brand" aria-label={config.title + ' home'} href="/">
    <span className="brandIcon">
      <img width="40" height="40" src="/icon-192.png" alt="" />
    </span>
    <img className="wordmark" width="218" height="95" src="/wordmark.svg" alt={config.title} />
  </a>
)

type Info = { year: number; open: boolean; closed: boolean; closes: number; now?: number }
function Countdown({ end, offset }: { end: number; offset: number }) {
  const [time, set] = useState(() => Date.now())
  useEffect(() => {
    const tick = () => set(Date.now())
    const id = window.setInterval(tick, 1000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])
  const seconds = Math.max(0, Math.ceil((end - time - offset) / 1000))
  const minutes = Math.floor(seconds / 60),
    days = Math.floor(minutes / 1440),
    hours = Math.floor(minutes / 60) % 24
  return (
    <time
      role="timer"
      className="countdown"
      dateTime={new Date(end).toISOString()}
      aria-label={seconds ? 'Time left to vote' : 'Voting closed'}
    >
      {seconds === 0
        ? 'Closed'
        : seconds < 60
          ? seconds + 's'
          : [
              days ? days + 'd' : '',
              days || hours ? hours + 'h' : '',
              (minutes % 60) + 'm',
              String(seconds % 60).padStart(2, '0') + 's',
            ]
              .filter(Boolean)
              .join(' ')}
    </time>
  )
}
type Boot = {
  me: Profile
  page: Page
  now: number
  board?: Board
  activity?: ActivityData
  people?: PeopleData
  detail?: DetailData
  ballot?: Ballot
  crops?: Record<string, string>
  round?: boolean
  unconfirmed?: boolean
}
const opening = resume<Boot>()
opening.catch(() => {})
function DemoLogin({ start }: { start: (member: number) => Promise<void> }) {
  const { run, busy, error } = useAction()
  return (
    <main className="entrance demoLogin">
      <HeroPlate />
      <section className="login">
        <div className="introText">
          <div className="eyebrow">Compair demo</div>
          <h1>{config.headline}</h1>
          <p>All plates and votes are fictional. Sign out to start over.</p>
        </div>
        <div className="demoButtons">
          {[
            [4, 'Start voting'],
            [1, 'Explore rankings'],
            [0, 'Try admin'],
          ].map(([id, label], i) => (
            <button
              className={i ? 'secondary' : 'primary'}
              key={id}
              disabled={busy}
              onClick={() => run(() => start(+id))}
            >
              {label}
            </button>
          ))}
        </div>
        <ErrorLine message={error} />
      </section>
    </main>
  )
}
function Login({ info, done, bootError }: { info: Info; done: () => Promise<void>; bootError: string }) {
  const [value, input] = useState(''),
    [sent, to] = useState(''),
    [code, type] = useState(''),
    [wait, tick] = useState(0),
    [signed, change] = useState(false)
  const { busy, run, error, setError } = useAction(),
    otp = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (wait) {
      const t = setTimeout(() => tick(wait - 1), 1000)
      return () => clearTimeout(t)
    }
  }, [wait])
  useEffect(() => {
    if (sent) otp.current?.focus()
  }, [sent])
  const start = () =>
    run(async () => {
      const parsed = parsePhoneNumberFromString(value, 'US')
      if (!parsed?.isValid()) throw Error('Enter a valid US or Canadian mobile number.')
      if (parsed.country !== 'US' && parsed.country !== 'CA')
        throw Error('Codes are available for US and Canadian mobile numbers.')
      await send(parsed.number)
      to(parsed.formatInternational())
      type('')
      tick(30)
    })
  return (
    <main className="entrance">
      <HeroPlate />
      <section className="login">
        <div className="introText">
          <h1>{sent ? 'Check your texts' : info.closed ? 'The votes are in.' : config.headline}</h1>
          <p>
            {sent
              ? 'Enter the six-digit code sent to ' + sent + '.'
              : info.closed
                ? 'Sign in to see your season.'
                : config.subtitle}
          </p>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!sent) {
              start()
              return
            }
            run(async () => {
              if (!signed) {
                await confirmCode(code)
                change(true)
              }
              await done()
            })
          }}
        >
          {sent ? (
            <>
              <label>
                Verification code
                <input
                  type="text"
                  ref={otp}
                  className="otp"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  maxLength={6}
                  pattern="[0-9]{6}"
                  value={code}
                  onChange={(e) => type(e.target.value.replace(/\D/g, ''))}
                  placeholder="000000"
                  required
                />
              </label>
              <Primary text={signed ? 'Continue' : 'Verify number'} busy={busy} />
              <div className="between">
                <button
                  type="button"
                  className="link"
                  disabled={busy}
                  onClick={() => {
                    if (signed) {
                      signOut()
                      return
                    }
                    to('')
                    setError('')
                    type('')
                  }}
                >
                  <ArrowLeftIcon />
                  Change number
                </button>
                <button type="button" className="link" disabled={busy || wait > 0 || signed} onClick={start}>
                  Resend{wait ? ' in ' + wait + 's' : ''}
                </button>
              </div>
            </>
          ) : (
            <>
              <label>
                Mobile number
                <input
                  type="tel"
                  name="phone"
                  autoComplete="tel"
                  placeholder="(555) 555-0100"
                  value={value}
                  onChange={(e) => input(e.target.value)}
                  required
                  maxLength={35}
                />
              </label>
              <div id="clerk-captcha" />
              <Primary text="Text me a code" busy={busy} />
              <div className="hint">
                <LockClosedIcon />
                {info.open ? 'Open to US and Canadian mobile numbers.' : config.privateLabel}
              </div>
            </>
          )}
          <ErrorLine message={error || bootError} />
          {(bootError || (signed && error)) && (
            <button className="link" type="button" onClick={() => signOut().catch(() => location.reload())}>
              Restart sign-in
            </button>
          )}
        </form>
      </section>
    </main>
  )
}
function Account({
  me,
  save,
  change,
}: {
  me: Profile
  save: (profile: Profile) => void
  change: (profile: Profile) => void
}) {
  const [uploading, upload] = useState(false)
  const [alias, rename] = useState(me.alias)
  const [consent, agree] = useState(me.consent),
    [credits, credit] = useState(me.credits)
  const { busy, error, run, setError } = useAction()
  return (
    <section className="account">
      <h1>{me.requiresConsent ? 'Before you vote' : 'Your account'}</h1>
      {!me.requiresConsent && me.avatar && (
        <AvatarEditor
          value={me.avatar}
          onBusy={upload}
          disabled={busy}
          changed={(avatar) => change({ ...me, avatar })}
        />
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (uploading || busy) return
          run(async () => {
            await call('profile', { consent, credits, alias: alias === me.alias ? undefined : alias })
            save(await call('me'))
          })
        }}
      >
        <label>
          Username
          <input
            type="text"
            name="username"
            autoComplete="nickname"
            autoCapitalize="off"
            spellCheck={false}
            required
            maxLength={24}
            disabled={busy}
            value={alias}
            onChange={(e) => {
              rename(e.target.value)
              setError('')
            }}
          />
        </label>
        <label>
          Show my plates on People
          <select value={credits} onChange={(e) => credit(+e.target.value)}>
            <option value={0}>To the original group</option>
            <option value={1}>To everyone who votes</option>
            <option value={-1}>To nobody else</option>
          </select>
        </label>
        {me.requiresConsent && (
          <label className="check">
            <input type="checkbox" checked={consent} required onChange={(e) => agree(e.target.checked)} />I
            understand that voters who unlock rankings can see my name and choices.
          </label>
        )}
        <ErrorLine message={error} />
        <Primary busy={busy || uploading} text={me.requiresConsent ? 'Start voting' : 'Save changes'} />
      </form>
      {me.publisher && !me.requiresConsent && !me.closed && <PlateUploads me={me} changed={change} />}
      <details className="privacyNote">
        <summary>Privacy and fair play</summary>
        <PrivacyNote />
      </details>
      <button className="link" onClick={signOut}>
        Sign out
      </button>
    </section>
  )
}
function App() {
  useLayoutEffect(() => {
    const viewport = window.visualViewport
    const fit = () => {
      if (viewport && viewport.scale !== 1) return
      const height = Math.floor(viewport?.height || window.innerHeight)
      document.documentElement.style.setProperty('--visible-height', height + 'px')
    }
    fit()
    window.addEventListener('resize', fit)
    window.addEventListener('pageshow', fit)
    viewport?.addEventListener('resize', fit)
    return () => {
      window.removeEventListener('resize', fit)
      window.removeEventListener('pageshow', fit)
      viewport?.removeEventListener('resize', fit)
    }
  }, [])
  const initial = useRef<Boot | null>(null)
  const restoreScroll = useRef<ReturnType<typeof position> | null>(null)
  const [bootFailed, failed] = useState(false)
  const [info, setInfo] = useState<Info>({
    year: config.year,
    open: false,
    closed: false,
    closes: Date.parse(config.closes),
  })
  const [offset, clock] = useState(0)
  const [me, setMe] = useState<Profile>(),
    [page, view] = useState<Page>('Vote'),
    [menu, toggle] = useState(false)
  const [board, load] = useState<Board>(),
    [detail, open] = useState(''),
    [error, fail] = useState(''),
    [waiting, loading] = useState(true)
  const [refresh, bump] = useState(0),
    [offline, connect] = useState(!navigator.onLine)
  const go = (p: Page) => {
    if (['Activity', 'Rankings', 'People', 'Stats', 'Records'].includes(p) && !me?.unlocked) return
    if (p === 'Records' && !me?.reader) return
    initial.current = null
    if (me && page !== p) visit(me.id, me.year, p)
    else remember({ detail: undefined, shot: undefined, dialog: 0, scroll: 0 })
    open('')
    toggle(false)
    view(p)
    window.scrollTo({ top: 0 })
    fail('')
  }
  async function sync() {
    const m = await call<Profile>('me')
    setMe(m)
    if (m.requiresConsent) view('Account')
    else if (m.closed && m.unlocked) view((p) => (p === 'Stats' || p === 'People' ? p : 'Rankings'))
    else
      view((p) =>
        (p === 'Records' && !m.reader) ||
        (!m.unlocked && ['Rankings', 'People', 'Stats', 'Activity', 'Records'].includes(p))
          ? 'Vote'
          : p
      )
  }
  useLayoutEffect(() => {
    if (!me) return
    const saved = position()
    if (saved.scope !== me.id || saved.year !== me.year || saved.page !== page) visit(me.id, me.year, page)
    if (restoreScroll.current) {
      const at = restoreScroll.current
      restoreScroll.current = null
      window.scrollTo(0, at.scroll || 0)
      if (at.dialog)
        requestAnimationFrame(() => document.querySelector('dialog[open]')?.scrollTo(0, at.dialog!))
    }
  }, [me, page])
  useEffect(watchPosition, [])
  function selectDetail(id: string) {
    initial.current = null
    remember({ detail: id, shot: 0, dialog: 0, detailCount: 30 })
    open(id)
  }
  useEffect(() => {
    const expire = () => {
      clearPosition()
      initial.current = null
      failed(false)
      chooseSeason(0)
      toggle(false)
      setMe(undefined)
      open('')
      load(undefined)
      view('Vote')
      fail('Your session has expired. Please sign in again.')
    }
    const online = () => connect(!navigator.onLine)
    const gate = () => {
      initial.current = null
      open('')
      load(undefined)
      toggle(false)
      setMe((m) => (m ? { ...m, requiresConsent: true, consent: false } : m))
      view('Account')
      window.scrollTo(0, 0)
    }
    const closeMenu = (e: Event) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === 'Escape') toggle(false)
      } else if (!(e.target as Element)?.closest?.('.panel,.menu')) toggle(false)
    }
    document.addEventListener('keydown', closeMenu)
    document.addEventListener('pointerdown', closeMenu)
    window.addEventListener('expired', expire)
    window.addEventListener('consent-required', gate)
    window.addEventListener('offline', online)
    window.addEventListener('online', online)
    if (!returning)
      call<Info>('info', undefined, false)
        .then((i) => {
          setInfo(i)
          if (i.now) clock(i.now - Date.now())
        })
        .catch(() => {})
    opening
      .then((data) => {
        if (!data) {
          clearPosition()
          chooseSeason(0)
          if (returning)
            call<Info>('info', undefined, false)
              .then(setInfo)
              .catch(() => {})
          return
        }
        const saved = position()
        if (saved.scope === data.me.id && saved.year === data.me.year && saved.page === data.page)
          restoreScroll.current = saved
        else visit(data.me.id, data.me.year, data.page)
        initial.current = data
        if (data.unconfirmed) fail('The last action could not be confirmed. Your saved choices are shown.')
        clock(data.now - Date.now())
        view(data.page)
        setMe(data.me)
        load(data.board)
        open(data.detail?.entry.id || '')
      })
      .catch((e) => {
        fail(explain(e))
        failed(returning && e.status !== 401 && e.status !== 403)
      })
      .finally(() => loading(false))
    return () => {
      document.removeEventListener('keydown', closeMenu)
      document.removeEventListener('pointerdown', closeMenu)
      window.removeEventListener('expired', expire)
      window.removeEventListener('consent-required', gate)
      window.removeEventListener('offline', online)
      window.removeEventListener('online', online)
    }
  }, [])
  useEffect(() => {
    if (!me || me.closed) return
    const t = setTimeout(
      () => sync().catch((e) => fail(explain(e))),
      Math.min(2147483600, Math.max(100, me.closes - Date.now() - offset + 80))
    )
    return () => clearTimeout(t)
  }, [me, offset])
  useEffect(() => {
    if (!me?.unlocked || !['Rankings', 'People', 'Stats', 'Activity', 'Admin', 'Records'].includes(page)) {
      if (!me?.unlocked) load(undefined)
      return
    }
    let live = true,
      running = false,
      version = !refresh ? initial.current?.board?.snapshot || '' : '',
      directory = initial.current?.board?.directory,
      catalogSize = initial.current?.board?.scores.length
    async function update() {
      if (document.hidden || !navigator.onLine || running) return
      running = true
      try {
        if (version) {
          const v = await call('version')
          if (!live) return
          if (v.version === version && v.catalogSize === catalogSize && v.directory === directory) {
            fail('')
            return
          }
        }
        // A vote can land between the snapshot and its ledger read. Retry
        // once without blanking a chart the voter is already exploring.
        const b = await call<Board>('board').catch(async (e) => {
          if (e.status !== 409 || !live) throw e
          return call<Board>('board')
        })
        if (live) {
          load(b)
          version = b.snapshot
          directory = b.directory
          catalogSize = b.scores.length
          fail('')
        }
      } catch (e: any) {
        if (live) {
          fail(explain(e))
          if (e.status === 403) {
            load(undefined)
            sync().catch(() => {})
            view('Vote')
          }
        }
      } finally {
        running = false
      }
    }
    if (!version) update()
    const id = setInterval(update, page === 'Stats' && !me.closed ? 3000 : 12000)
    document.addEventListener('visibilitychange', update)
    window.addEventListener('online', update)
    return () => {
      live = false
      clearInterval(id)
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('online', update)
    }
  }, [me?.unlocked, me?.year, me?.closed, page, refresh])
  const nav = me && !me.requiresConsent && (
    <>
      {(['Vote', 'Rankings', 'People', 'Stats', 'Activity'] as Page[]).map((p) => (
        <button
          key={p}
          disabled={!me.unlocked && p !== 'Vote'}
          aria-current={page === p ? 'page' : undefined}
          onClick={() => go(p)}
        >
          {p}
        </button>
      ))}
      {me.reader && me.unlocked && (
        <button aria-current={page === 'Records' ? 'page' : undefined} onClick={() => go('Records')}>
          Records
        </button>
      )}
      {me.admin && (
        <button aria-current={page === 'Admin' ? 'page' : undefined} onClick={() => go('Admin')}>
          Admin
        </button>
      )}
    </>
  )
  const account = me && !me.requiresConsent && (
    <button title="Account" className="alias" onClick={() => go('Account')}>
      <MemberName name={me.alias} picture={me.avatar} />
    </button>
  )
  const logged = me && !me.requiresConsent
  const resuming = !me && ((returning && waiting) || bootFailed)
  return (
    <>
      {!me && !resuming && (
        <div className="plateBackdrop" aria-hidden="true">
          <div className="plateTracks" />
        </div>
      )}
      <header className="header">
        <div className="shell top">
          {brand}
          {demo && logged && <span className="demoMark">Demo</span>}
          {logged && <nav className="desktop">{nav}</nav>}
          <div className="tools">
            {logged ? (
              <>
                <div className="desktop">{account}</div>
                <button
                  className="icon menu"
                  type="button"
                  aria-expanded={menu}
                  aria-label={menu ? 'Close menu' : 'Open menu'}
                  onClick={() => toggle(!menu)}
                >
                  {menu ? <XMarkIcon /> : <Bars3Icon />}
                </button>
              </>
            ) : null}
          </div>
          {menu && logged && (
            <nav className="panel">
              {nav}
              {account}
              <button onClick={() => signOut()}>Sign out</button>
            </nav>
          )}
        </div>
      </header>
      {offline && (
        <div className="offline" role="alert">
          You’re offline. Reconnect to continue.
        </div>
      )}
      {resuming ? (
        <main className="resume shell" aria-busy={!bootFailed}>
          {bootFailed ? (
            <div className="center">
              <ErrorLine message={error} />
              <button className="secondary" onClick={() => location.reload()}>
                Retry
              </button>
            </div>
          ) : (
            <span className="sr-only" role="status">
              Resuming…
            </span>
          )}
        </main>
      ) : !me ? (
        demo ? (
          <DemoLogin
            start={async (n) => {
              selectDemo(n)
              await sync()
              if (n === 1) view('Rankings')
              if (n === 0) view('Admin')
            }}
          />
        ) : (
          <Login info={info} done={sync} bootError={waiting ? '' : error} />
        )
      ) : (
        <main className="inside shell">
          {error && (
            <div className="status">
              <ErrorLine message={error} />
              <button
                className="link"
                onClick={() => {
                  fail('')
                  bump((x) => x + 1)
                }}
              >
                Retry
              </button>
            </div>
          )}
          {page === 'Account' ? (
            <Account
              me={me}
              change={setMe}
              save={(m) => {
                setMe(m)
                load(undefined)
                go(m.closed && m.unlocked ? 'Rankings' : 'Vote')
              }}
            />
          ) : page === 'Vote' ? (
            <Vote
              key={me.id + me.year}
              me={me}
              update={setMe}
              board={() => go('Rankings')}
              initial={initial.current}
            />
          ) : page === 'Records' && me.reader && me.unlocked ? (
            <Records key={me.id + me.year} me={me} board={board} />
          ) : page === 'Admin' && me.admin ? (
            <Admin me={me} board={board} refresh={() => bump((n) => n + 1)} />
          ) : !board ? (
            <div className="center empty" role="status">
              Updating results…
            </div>
          ) : page === 'Rankings' ? (
            <Rankings data={board} open={selectDetail} />
          ) : page === 'People' ? (
            <People
              key={me.id + me.year}
              data={board}
              open={selectDetail}
              vote={me.closed || me.restricted ? undefined : () => go('Vote')}
              initial={initial.current?.people}
            />
          ) : page === 'Stats' ? (
            <Stats data={board} open={selectDetail} paused={offline || !!error || me.closed} />
          ) : (
            <Activity data={board} open={selectDetail} me={me} initial={initial.current?.activity} />
          )}
          {board && detail && board.cards[detail] && (
            <Detail
              key={detail}
              data={board}
              id={detail}
              open={selectDetail}
              close={() => selectDetail('')}
              initial={initial.current?.detail}
            />
          )}
        </main>
      )}
      <footer className="shell">
        <div>
          {me?.seasons && me.seasons.length > 1 && (
            <select
              aria-label="Season"
              value={me.year}
              onChange={(e) => {
                chooseSeason(+e.target.value)
                clearPosition()
                load(undefined)
                go('Vote')
                sync().catch((e) => fail(explain(e)))
              }}
            >
              {me.seasons.map((y) => (
                <option key={y}>{y}</option>
              ))}
            </select>
          )}
          <span>
            {(me?.closed ?? info.closed) ? 'Voting closed' : 'Voting closes'}{' '}
            {deadline(me?.closes || info.closes)}
          </span>
        </div>
        <Countdown end={me?.closes || info.closes} offset={offset} />
      </footer>
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
