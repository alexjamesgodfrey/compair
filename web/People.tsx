import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { ArrowRightIcon, ChevronLeftIcon, ChevronRightIcon, PlayIcon } from '@heroicons/react/16/solid'
import type { People as Data } from '../src/people.ts'
import type { Score } from '../src/model.ts'
import type { Board } from './common.tsx'
import { ErrorLine, Modal, Photo, points } from './common.tsx'
import { MemberName } from './Avatar.tsx'
import type { Pictures } from './Avatar.tsx'
import { call, explain } from './session.ts'
import { position, remember } from './navigation.ts'
import {
  awards,
  chase,
  comparable,
  duel,
  garageLens,
  lenses,
  movement,
  ordinal,
  racers,
  relations,
  series,
  standings,
  thumbLenses,
  thumbscoreLens,
} from './garages.ts'
import type { Award, Lens, Place, Racer } from './garages.ts'
import './people.css'

export type PeopleData = Data
type Shared = { list: Racer[]; data: Board; pictures: Pictures; open: (plate: string) => void }
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const record = (t: number[]) => t[0] + '–' + (t[2] - t[0] - t[1]) + (t[1] ? '–' + t[1] : '')

export function People({
  data,
  open,
  vote,
  initial,
}: {
  data: Board
  open: (id: string) => void
  vote?: () => void
  initial?: Data
}) {
  const first = useRef(!!initial)
  const [result, show] = useState(initial),
    [error, fail] = useState('')
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    let live = true
    fail('')
    // A vote can land while the garages are being read. Retry once.
    call<Data>('people')
      .catch((e) => {
        if (e.status !== 409 || !live) throw e
        return call<Data>('people')
      })
      .then((x) => {
        if (live) show(x)
      })
      .catch((e) => {
        if (live) fail(explain(e))
      })
    return () => {
      live = false
    }
  }, [data.snapshot, data.directory, data.scores.length])
  if (!result)
    return (
      <div className="center empty" role="status">
        {error || 'Loading people…'}
      </div>
    )
  return (
    <>
      <ErrorLine message={error} />
      <Paddock result={result} data={data} open={open} vote={vote} />
    </>
  )
}

function Paddock({
  result,
  data,
  open,
  vote,
}: {
  result: Data
  data: Board
  open: (id: string) => void
  vote?: () => void
}) {
  const list = useMemo(() => racers(result.people, data), [result, data])
  const [view, look] = useState(() => position().lens || 'goat')
  const [selected, select] = useState(() => position().person || '')
  const lens = lenses.find((l) => l.id === view) || lenses[0]
  const rows = useMemo(() => standings(list, lens.value), [list, lens])
  const trophies = useMemo(() => awards(list, data), [list, data])
  const me = list.find((r) => r.self)
  const drivers = list.filter((r) => r.rated.length)
  const [pair, match] = useState<string[]>(() => position().duel || [])
  const arena = useRef<HTMLElement>(null)
  const shared = { list, data, pictures: result.avatars, open }
  const person = list.find((r) => r.key === selected)
  function visit(key: string) {
    remember({ person: key, dialog: 0 })
    select(key)
  }
  function challenge(keys: string[]) {
    remember({ duel: keys })
    match(keys)
  }
  return (
    <section className="results people">
      <div className="titleRow">
        <h1>People</h1>
        <div className="hint">
          {list.length} people · {points(data.scores.length)} plates · {points(data.total)} votes
        </div>
      </div>
      <Race
        lens={lens}
        rows={rows}
        moved={useMemo(() => (lens.id === 'garage' ? movement(list) : new Map()), [list, lens])}
        change={(id) => {
          remember({ lens: id })
          look(id)
        }}
        visit={visit}
        pictures={result.avatars}
        me={me}
        vote={vote}
      />
      {trophies.length > 0 && (
        <section className="block">
          <h2>Trophy case</h2>
          <p>{data.final ? 'Final winners.' : 'Every trophy can still change hands.'}</p>
          <div className="trophies">
            {trophies.map((t) => (
              <Trophy key={t.name} award={t} visit={visit} {...shared} />
            ))}
          </div>
        </section>
      )}
      {drivers.length > 0 && <Showcase {...shared} visit={visit} />}
      {drivers.length > 1 && (
        <section className="block" ref={arena}>
          <h2>Head-to-head</h2>
          <Duel {...shared} drivers={drivers} pair={pair} change={challenge} />
        </section>
      )}
      {person && (
        <Profile
          {...shared}
          racer={person}
          trophies={trophies.filter((t) => t.winner.index === person.index)}
          visit={visit}
          close={() => visit('')}
          compare={
            person.rated.length && drivers.length > 1
              ? () => {
                  const other =
                    (me && me.index !== person.index && me.rated.length && me) ||
                    standings(drivers, garageLens.value).find((p) => p.racer.index !== person.index)!.racer
                  challenge([person.key, other.key])
                  visit('')
                  requestAnimationFrame(() =>
                    arena.current?.scrollIntoView({ behavior: calm() ? 'auto' : 'smooth' })
                  )
                }
              : undefined
          }
        />
      )}
    </section>
  )
}

function Race({
  lens,
  rows,
  moved,
  change,
  visit,
  pictures,
  me,
  vote,
}: {
  lens: Lens
  rows: Place[]
  moved: Map<number, number>
  change: (id: string) => void
  visit: (key: string) => void
  pictures: Pictures
  me?: Racer
  vote?: () => void
}) {
  const track = useRef<HTMLOListElement>(null)
  const last = useRef(new Map<string, { top: number; left: number }>())
  const values = rows.flatMap((r) => r.value ?? [])
  const high = lens.maximum ?? Math.max(...values, lens.zero ? 1e-9 : -Infinity),
    low = lens.zero ? 0 : Math.min(...values)
  const at = (value: number | null) =>
    value === null ? 0 : high - low < 1e-9 ? 1 : (value - low) / (high - low)
  // Everyone drives from their previous spot to the new one. Reordered list
  // items keep their identity, so the reading and tab order stay correct.
  useLayoutEffect(() => {
    const still = calm()
    const seen = new Map<string, { top: number; left: number }>()
    for (const lane of track.current!.querySelectorAll<HTMLElement>('[data-lane]')) {
      const car = lane.querySelector<HTMLElement>('.car')!
      const spot = { top: lane.offsetTop, left: car.offsetLeft }
      const from = last.current.get(lane.dataset.lane!) ?? { top: spot.top, left: 0 }
      seen.set(lane.dataset.lane!, spot)
      if (still) continue
      const timing = { duration: 720, easing: 'cubic-bezier(.22,.9,.3,1)' }
      if (from.top !== spot.top)
        lane.animate([{ transform: `translateY(${from.top - spot.top}px)` }, { transform: 'none' }], timing)
      if (from.left !== spot.left)
        car.animate([{ transform: `translateX(${from.left - spot.left}px)` }, { transform: 'none' }], timing)
    }
    last.current = seen
  }, [rows])
  const mine = rows.find((r) => r.racer.self)
  return (
    <div className="race">
      <div className="lenses" role="group" aria-label="Rank people by">
        {lenses
          .filter((l) => !thumbLenses.includes(l) || l === thumbscoreLens)
          .map((l) => (
            <button
              key={l.id}
              aria-pressed={l === thumbscoreLens ? thumbLenses.includes(lens) : l.id === lens.id}
              onClick={() => change(l.id)}
            >
              {l === thumbscoreLens ? 'Thumbs' : l.name}
            </button>
          ))}
      </div>
      {thumbLenses.includes(lens) && (
        <div className="lenses thumbLenses" role="group" aria-label="Rank Thumbs by">
          {thumbLenses.map((l) => (
            <button key={l.id} aria-pressed={l.id === lens.id} onClick={() => change(l.id)}>
              {l.name}
            </button>
          ))}
        </div>
      )}
      <p className="lensNote">
        {lens.note}
        {[...moved.values()].some(Boolean) && ' Arrows show places moved in the last day.'}
      </p>
      {me && mine && (
        <div className="myPlace">
          <div aria-live="polite">
            <strong>{mine.rank ? 'You’re ' + ordinal(mine.rank) : 'You’re not on the board yet'}</strong>
            <span>{target(lens, rows, me)}</span>
          </div>
          {vote && (
            <button className="primary" onClick={vote}>
              Vote now
              <ArrowRightIcon />
            </button>
          )}
        </div>
      )}
      <ol className="track" ref={track}>
        {rows.map(({ racer, value, rank }) => {
          const x = at(value),
            shift = moved.get(racer.index) || 0
          return (
            <li key={racer.key} data-lane={racer.key}>
              <button
                className="lane"
                data-self={racer.self}
                onClick={() => visit(racer.key)}
                aria-label={
                  racer.alias +
                  (value === null
                    ? ', not ranked'
                    : ', ' + ordinal(rank) + ', ' + lens.show(value) + ' ' + lens.name.toLowerCase()) +
                  (shift ? `, ${shift > 0 ? 'up' : 'down'} ${Math.abs(shift)} since yesterday` : '')
                }
              >
                <span className="laneRank">
                  {rank || '—'}
                  {shift !== 0 && (
                    <small className={shift > 0 ? 'gain' : 'loss'}>
                      {shift > 0 ? '▲' : '▼'}
                      {Math.abs(shift)}
                    </small>
                  )}
                </span>
                <span className="road">
                  <span
                    className="car"
                    data-side={x > 0.5 ? 'left' : 'right'}
                    style={{ left: `calc(${x} * (100% - 32px))` }}
                  >
                    <MemberName name={racer.self ? 'You' : racer.alias} picture={pictures[racer.alias]} />
                  </span>
                </span>
                <strong>{value === null ? '—' : lens.show(value)}</strong>
              </button>
            </li>
          )
        })}
      </ol>
      {values.length > 0 && (
        <div className="axis" aria-hidden="true">
          <span>{lens.show(low)}</span>
          <span>{lens.show(high)}</span>
        </div>
      )}
    </div>
  )
}
function target(lens: Lens, rows: Place[], racer: Racer) {
  const mine = rows.find((r) => r.racer.index === racer.index)!
  if (mine.value === null) {
    if (lens.id === 'taste') {
      const left = comparable - racer.decided
      return `${left} more comparable ${left === 1 ? 'vote' : 'votes'} to qualify`
    }
    if (lens.id === 'votes') return 'Your first vote gets you on the track'
    if (thumbLenses.includes(lens)) return 'Add a plate to join this race'
    return racer.plates.length ? 'Your plates need their first votes' : 'Add a plate to join this race'
  }
  const next = chase(rows, racer)
  if (next) return `${lens.gap(next.gap)} behind ${next.ahead.alias}`
  if (rows.filter((r) => r.rank === 1).length > 1) return 'Tied for the lead'
  const second = rows.find((r) => r.rank > 1)
  return second ? `${lens.gap(mine.value - second.value!)} ahead of ${second.racer.alias}` : 'Out in front'
}

function Trophy({
  award: t,
  visit,
  data,
  pictures,
}: Shared & { award: Award; visit: (key: string) => void }) {
  return (
    <button className="trophy" onClick={() => visit(t.winner.key)}>
      <span className="trophyName">
        <strong>{t.name}</strong>
        <span>{t.note}</span>
      </span>
      <span className="trophyArt">
        {t.plate ? (
          <Photo id={data.cards[t.plate].shots[0]} alt={data.cards[t.plate].label} />
        ) : (
          <MemberName name="" picture={pictures[t.winner.alias]} />
        )}
      </span>
      <span className="trophyWinner" data-plain={!t.plate}>
        <MemberName name={t.winner.alias} picture={pictures[t.winner.alias]} />
        <strong>{t.value}</strong>
      </span>
      <span className="trophyNext">
        {t.tied
          ? `Tied with ${t.tied} ${t.tied === 1 ? 'other' : 'others'}`
          : t.next
            ? `${t.next.racer.alias} is next with ${t.next.value}`
            : 'No challenger yet'}
      </span>
    </button>
  )
}

function Showcase({ list, data, pictures, open, visit }: Shared & { visit: (key: string) => void }) {
  const [each, change] = useState(() => !!position().each)
  const owners = new Map<string, Racer>()
  for (const r of list) for (const p of r.plates) if (!owners.has(p.id)) owners.set(p.id, r)
  const plates: { score: Score; owner?: Racer }[] = each
    ? list
        .filter((r) => r.rated.length)
        .map((r) => ({ score: r.rated[0], owner: r }))
        .sort((a, b) => a.score.rank - b.score.rank)
    : data.scores
        .filter((s) => s.games)
        .slice(0, 12)
        .map((score) => ({ score, owner: owners.get(score.id) }))
  return (
    <section className="block">
      <div className="blockHead">
        <h2>Top plates</h2>
        <div className="lenses" role="group" aria-label="Choose top plates">
          {['Overall', 'One per person'].map((name, i) => (
            <button
              key={name}
              aria-pressed={each === !!i}
              onClick={() => {
                remember({ each: !!i })
                change(!!i)
              }}
            >
              {name}
            </button>
          ))}
        </div>
      </div>
      <div className="showcase">
        {plates.map(({ score, owner }) => (
          <div className="showPlate" key={score.id + (owner?.key ?? '')}>
            <button onClick={() => open(score.id)}>
              <span className="showImage">
                <Photo id={data.cards[score.id].shots[0]} alt="" />
              </span>
              <span className="showLabel">
                <span className="showRank">#{score.rank}</span>
                <strong>{data.cards[score.id].label}</strong>
                <span>{points(score.score)}</span>
              </span>
            </button>
            {owner && (
              <button className="showOwner" onClick={() => visit(owner.key)}>
                <MemberName name={owner.alias} picture={pictures[owner.alias]} />
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}

function Duel({
  drivers,
  pair,
  change,
  data,
  pictures,
  open,
}: Shared & { drivers: Racer[]; pair: string[]; change: (keys: string[]) => void }) {
  const order = standings(drivers, garageLens.value).map((p) => p.racer)
  const me = order.findIndex((r) => r.self)
  const find = (key?: string) => drivers.find((r) => r.key === key)
  // Start with the viewer against the person right ahead of them.
  const a = find(pair[0]) ?? order[Math.max(0, me)]
  const wanted = find(pair[1])
  const b =
    wanted && wanted.index !== a.index
      ? wanted
      : me > 0 && order[me - 1].index !== a.index
        ? order[me - 1]
        : order.find((r) => r.index !== a.index)!
  const match = useMemo(() => duel(a, b), [a, b])
  const [played, play] = useState<boolean[]>([]),
    [shown, reveal] = useState(0)
  useEffect(() => {
    play([])
    reveal(0)
  }, [a.key, b.key, match.games])
  useEffect(() => {
    if (shown >= played.length) return
    const timer = setTimeout(() => reveal(shown + 1), 520)
    return () => clearTimeout(timer)
  }, [shown, played])
  const results = played.slice(0, shown)
  const left = results.filter(Boolean).length,
    right = results.length - left
  const over = played.length > 0 && shown === played.length
  const real = a.against[b.index]
  const share = Math.round(match.chance * 100)
  const side = (racer: Racer, i: number) => (
    <label>
      <span className="sr-only">{i ? 'Second person' : 'First person'}</span>
      <MemberName name="" picture={pictures[racer.alias]} />
      <select
        value={racer.key}
        onChange={(e) => {
          const next = e.target.value
          if (i) change(next === a.key ? [b.key, a.key] : [a.key, next])
          else change(next === b.key ? [b.key, a.key] : [next, b.key])
        }}
      >
        {drivers.map((r) => (
          <option key={r.key} value={r.key}>
            {r.alias}
          </option>
        ))}
      </select>
    </label>
  )
  return (
    <div className="duel">
      <div className="corners">
        {side(a, 0)}
        <span>vs</span>
        {side(b, 1)}
      </div>
      <div className="odds">
        <div>
          <strong>{share}%</strong>
          <strong>{100 - share}%</strong>
        </div>
        <div className="oddsBar" aria-hidden="true">
          <i style={{ flexGrow: match.chance }} />
          <i style={{ flexGrow: 1 - match.chance }} />
        </div>
        <p>
          Chance that a random plate from one garage beats a random plate from the other.{' '}
          {real[2]
            ? `In ${real[2]} real ${real[2] === 1 ? 'matchup' : 'matchups'}, ${a.alias} ${real[0] === 1 ? 'has 1 win' : 'has ' + real[0] + ' wins'}, ${b.alias} has ${real[2] - real[0] - real[1]}${real[1] ? `, with ${real[1]} ${real[1] === 1 ? 'draw' : 'draws'}` : ''}.`
            : 'Their plates haven’t met in a real vote yet.'}
        </p>
      </div>
      <div className="blockHead">
        <h3>{match.games === 1 ? 'Best plate against best plate' : `Best of ${match.games}`}</h3>
        <button
          className="secondary"
          disabled={played.length > 0 && !over}
          onClick={() => {
            const next = series(match)
            play(next)
            reveal(calm() ? next.length : 0)
          }}
        >
          <PlayIcon />
          {over ? 'Run it again' : 'Run the series'}
        </button>
      </div>
      <p className="score" role="status" data-over={over}>
        {over
          ? `${left > right ? a.alias : b.alias} wins ${Math.max(left, right)}–${Math.min(left, right)}`
          : played.length
            ? `${left}–${right}`
            : 'Top plates face off in order. A simulation using current ratings, so nothing here changes the standings.'}
      </p>
      <ol className="seeds">
        {match.seeds.map((seed, i) => (
          <li key={seed.a.id + seed.b.id} data-done={over && i >= results.length}>
            {[seed.a, seed.b].map((plate, k) => (
              <button
                key={plate.id}
                onClick={() => open(plate.id)}
                data-result={i < results.length ? (results[i] === !k ? 'won' : 'lost') : undefined}
              >
                <span className="thumb">
                  <Photo id={data.cards[plate.id].shots[0]} alt="" />
                </span>
                <span>
                  <strong>{data.cards[plate.id].label}</strong>
                  <small>
                    {Math.round(100 * (k ? 1 - seed.chance : seed.chance))}% chance
                    {i < results.length && (results[i] === !k ? ' · Won' : ' · Lost')}
                  </small>
                </span>
              </button>
            ))}
          </li>
        ))}
      </ol>
    </div>
  )
}

function Profile({
  racer: r,
  list,
  data,
  pictures,
  open,
  trophies,
  visit,
  close,
  compare,
}: Shared & {
  racer: Racer
  trophies: Award[]
  visit: (key: string) => void
  close: () => void
  compare?: () => void
}) {
  const order = useMemo(() => standings(list, garageLens.value).map((p) => p.racer), [list])
  const at = order.findIndex((x) => x.index === r.index)
  const step = (n: number) => visit(order[(at + n + order.length) % order.length].key)
  const facts = lenses.map((lens) => {
    const rows = standings(list, lens.value)
    const mine = rows.find((p) => p.racer.index === r.index)!
    return { lens, ...mine, of: rows.filter((p) => p.rank).length }
  })
  const garageFact = facts.find((f) => f.lens.id === 'garage')!
  const bond = relations(r, list)
  const ties = (
    [
      ['Biggest fan', bond.fan, 'picked them'],
      ['Toughest judge', bond.critic, 'picked them'],
      ['Has the edge on', bond.beats, ''],
      ['Struggles against', bond.trails, ''],
    ] as const
  ).filter(([, x]) => x)
  return (
    <Modal title={r.alias} close={close} wide>
      <div className="driver">
        <div className="driverHead">
          <MemberName name="" picture={pictures[r.alias]} />
          <div>
            {r.rating !== null ? (
              <p>
                <strong>{ordinal(garageFact.rank)}</strong> of {garageFact.of} garages · {r.wins}–{r.losses}–
                {r.draws} record
              </p>
            ) : (
              <p>{r.shown ? 'No rated plates yet' : 'Plates are private'}</p>
            )}
          </div>
          <div className="steps">
            <button className="statArrow" aria-label="Previous person" onClick={() => step(-1)}>
              <ChevronLeftIcon />
            </button>
            <button className="statArrow" aria-label="Next person" onClick={() => step(1)}>
              <ChevronRightIcon />
            </button>
          </div>
        </div>
        {trophies.length > 0 && <p className="titles">{trophies.map((t) => t.name).join(' · ')}</p>}
        {r.hidden && <p>Only you can see your plates here. You can change this in Account.</p>}
        <dl className="facts">
          {facts
            .filter((f) => r.shown || ['votes', 'taste'].includes(f.lens.id))
            .map(({ lens, value, rank, of }) => (
              <div key={lens.id}>
                <dt>
                  {thumbLenses.includes(lens) && lens !== thumbscoreLens
                    ? 'Thumbs · ' + lens.name
                    : lens.name}
                </dt>
                <dd>{value === null ? '—' : lens.show(value)}</dd>
                <dd className="sub">{rank ? ordinal(rank) + ' of ' + of : 'Not ranked'}</dd>
              </div>
            ))}
          {r.own[1] > 0 && (
            <div>
              <dt>Picks own plates</dt>
              <dd>{Math.round((100 * r.own[0]) / r.own[1])}%</dd>
              <dd className="sub">
                {r.own[0]} of {r.own[1]} chances
              </dd>
            </div>
          )}
        </dl>
        {r.rated.length > 0 && <Strip key={r.key} racer={r} data={data} open={open} />}
        {ties.length > 0 && (
          <div>
            <h3>Fans and rivals</h3>
            <div className="bonds">
              {ties.map(([name, x, verb]) => (
                <button key={name} className="simpleRow" onClick={() => visit(x!.racer.key)}>
                  <span>{name}</span>
                  <MemberName name={x!.racer.alias} picture={pictures[x!.racer.alias]} />
                  <span>
                    {verb
                      ? `${verb} ${x!.tally[0]} of ${x!.tally[2]} times`
                      : record(x!.tally) + (x!.tally[1] ? ' with draws' : '')}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
        {r.upset && data.cards[r.upset.winner] && data.cards[r.upset.loser] && (
          <div>
            <h3>Biggest upset</h3>
            <p>
              <button className="inline" onClick={() => open(r.upset!.winner)}>
                {data.cards[r.upset.winner].label}
              </button>{' '}
              beat{' '}
              <button className="inline" onClick={() => open(r.upset!.loser)}>
                {data.cards[r.upset.loser].label}
              </button>{' '}
              with a {Math.round(100 * r.upset.chance)}% chance.
            </p>
          </div>
        )}
        {compare && (
          <button className="secondary" onClick={compare}>
            Compare head-to-head
          </button>
        )}
      </div>
    </Modal>
  )
}

// Every plate in the contest on one Elo line, with this garage picked out.
function Strip({ racer, data, open }: { racer: Racer; data: Board; open: (id: string) => void }) {
  const mine = useMemo(() => racer.rated.slice().reverse(), [racer])
  const all = data.scores.filter((s) => s.games)
  const low = Math.min(...all.map((s) => s.score)),
    high = Math.max(...all.map((s) => s.score))
  const x = (score: number) => (high > low ? (score - low) / (high - low) : 0.5)
  const [id, pick] = useState(mine.at(-1)!.id)
  const at = Math.max(
    0,
    mine.findIndex((s) => s.id === id)
  )
  const plate = mine[at]
  const held = useRef(false)
  const move = (i: number) => pick(mine[Math.min(mine.length - 1, Math.max(0, i))].id)
  function slide(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    const goal = low + ((e.clientX - box.left) / box.width) * (high - low)
    move(
      mine.reduce(
        (best, s, i) => (Math.abs(s.score - goal) < Math.abs(mine[best].score - goal) ? i : best),
        0
      )
    )
  }
  function key(e: KeyboardEvent) {
    const next: Record<string, number> = {
      ArrowLeft: at - 1,
      ArrowDown: at - 1,
      ArrowRight: at + 1,
      ArrowUp: at + 1,
      Home: 0,
      End: mine.length - 1,
    }
    if (e.metaKey || e.ctrlKey || e.altKey || !Object.hasOwn(next, e.key)) return
    e.preventDefault()
    move(next[e.key])
  }
  const card = data.cards[plate.id]
  return (
    <div>
      <h3>
        {mine.length} rated {mine.length === 1 ? 'plate' : 'plates'}
      </h3>
      <div
        className="strip"
        role="slider"
        tabIndex={0}
        aria-label="Plates by Elo"
        aria-valuemin={1}
        aria-valuemax={mine.length}
        aria-valuenow={at + 1}
        aria-valuetext={`${card.label}, ${points(plate.score)} Elo, rank ${plate.rank}`}
        onKeyDown={key}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button) return
          held.current = true
          e.currentTarget.setPointerCapture(e.pointerId)
          slide(e)
        }}
        onPointerMove={(e) => {
          if (held.current || (e.pointerType === 'mouse' && !e.buttons)) slide(e)
        }}
        onLostPointerCapture={() => {
          held.current = false
        }}
      >
        {all.map((s) => (
          <i key={s.id} style={{ left: 100 * x(s.score) + '%' }} />
        ))}
        {mine.map((s) => (
          <i
            key={s.id}
            className="own"
            data-on={s.id === plate.id}
            style={{ left: 100 * x(s.score) + '%' }}
          />
        ))}
      </div>
      <div className="axis" aria-hidden="true">
        <span>{points(low)}</span>
        <span>{points(high)} Elo</span>
      </div>
      <button className="stripPlate" onClick={() => open(plate.id)}>
        <span className="thumb">
          <Photo id={card.shots[0]} alt="" loading="eager" />
        </span>
        <span>
          <strong>{card.label}</strong>
          <span className="sub">
            #{plate.rank} · {points(plate.score)} Elo · {plate.wins}–{plate.games - plate.wins - plate.draws}–
            {plate.draws}
          </span>
        </span>
        <ChevronRightIcon />
      </button>
      {mine.length > 1 && (
        <details className="allPlates">
          <summary>See all {mine.length}</summary>
          {racer.rated.map((s) => (
            <button key={s.id} className="simpleRow" onClick={() => open(s.id)}>
              <span>#{s.rank}</span>
              <strong>{data.cards[s.id].label}</strong>
              <span>{points(s.score)}</span>
            </button>
          ))}
        </details>
      )}
    </div>
  )
}
