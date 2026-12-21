import config from '../config/competition.ts'
import { useState, useEffect, useRef } from 'react'
import { position, remember } from './navigation.ts'
import { ArrowDownTrayIcon, ChevronRightIcon, ArrowLongRightIcon } from '@heroicons/react/16/solid'
import { call, explain } from './session.ts'
import { Modal, Photo, when, ErrorLine, useAction, Delta } from './common.tsx'
import type { Board, PublicVote, Profile } from './common.tsx'
import type { Score } from '../src/model.ts'
import { MemberName } from './Avatar.tsx'
import type { Pictures } from './Avatar.tsx'
import { MemberFilter } from './MemberFilter.tsx'
type Select = (id: string) => void
type Data = { data: Board; open: Select }
const number = (x: number) => Math.round(x).toLocaleString('en-US')
const percent = (p: number) => Math.round(100 * p) + '%'
export function Rankings({ data: d, open }: Data) {
  const [filter, set] = useState(() => position().search || ''),
    [more, expand] = useState(() => !!position().all),
    [tab, change] = useState(() => position().tab || 'All plates')
  useEffect(() => remember({ search: filter, all: more, tab }), [filter, more, tab])
  const scored = d.scores.filter((r) => r.games),
    top = scored.slice(0, 10)
  const list = (tab === 'Most divisive' ? d.divisive : d.scores).filter((x) =>
    (d.cards[x.id].label + ' ' + d.cards[x.id].region).toLowerCase().includes(filter.toLowerCase().trim())
  )
  const podium = top.slice(0, 3),
    leaders = scored.filter((x) => x.rank === 1).length
  return (
    <section className="results">
      <div className="titleRow">
        <h1>Rankings</h1>
        <div className="hint">
          <i className={'dot ' + (d.final ? 'final' : '')} />
          {d.final ? 'Final · Revision ' + d.revision : 'Provisional'} · Updated {when(d.created)}
        </div>
      </div>
      <div className="infoLine">
        {number(d.total)} votes &nbsp;·&nbsp; {d.voters} voters &nbsp;·&nbsp; {d.seen} of {d.scores.length}{' '}
        plates seen &nbsp;·&nbsp; {d.covered} with {config.ranking.provisionalGames}+ appearances
      </div>
      {leaders > 1 && <p className="tie">{leaders} plates are tied for first.</p>}
      {podium.length > 0 && (
        <div className={leaders > 1 ? 'podium tied' : 'podium'}>
          {podium.map((r, i) => (
            <button className="pod" key={r.id} onClick={() => open(r.id)}>
              <div className="medal">#{r.rank}</div>
              <div className="podImage">
                <Photo id={d.cards[r.id].shots[0]} alt={d.cards[r.id].label} loading="eager" />
              </div>
              <div className="podLabel">
                <strong>{d.cards[r.id].label}</strong>
                <div>{number(r.score)}</div>
              </div>
            </button>
          ))}
        </div>
      )}
      <h2>Top ten</h2>
      {scored.length > 10 && scored[9].rank === scored[10].rank && (
        <p className="hint cutoff">Full standings include ties beyond ten.</p>
      )}
      <Rows list={top} data={d} open={open} />
      <div className="full">
        <h2>Full standings</h2>
        <div className="filters">
          <label className="select">
            <select
              aria-label="Standings view"
              value={tab}
              onChange={(e) => {
                change(e.target.value)
                set('')
              }}
            >
              <option>All plates</option>
              <option>Most divisive</option>
              <option>Contributors</option>
            </select>
          </label>
          {tab !== 'Contributors' && (
            <input
              type="search"
              placeholder="Find a plate"
              aria-label="Find a plate"
              value={filter}
              onChange={(e) => set(e.target.value)}
            />
          )}
        </div>
        {tab === 'Contributors' ? (
          <>
            <p>
              Average rating across each contributor’s ranked plates. See People for weighted ratings and full
              profiles.
            </p>
            {d.contributors.map((c, i) => (
              <div key={c.alias} className="simpleRow contributor">
                <span>{i + 1}.</span>
                <MemberName name={c.alias} picture={d.avatars[c.alias]} />
                <div>
                  {c.count} {c.count === 1 ? 'plate' : 'plates'}
                </div>
                <strong>{number(c.mean)}</strong>
              </div>
            ))}
            {!d.contributors.length && <p>No contributors to show yet.</p>}
          </>
        ) : (
          <>
            {tab === 'Most divisive' && (
              <p>
                The closest win–loss splits, excluding draws, with at least {config.ranking.provisionalGames}{' '}
                votes from {config.ranking.provisionalVoters} people. This measures disagreement, separate
                from rating uncertainty.
              </p>
            )}
            <Rows list={list.slice(0, more ? undefined : 20)} data={d} open={open} />
            {list.length > 20 && (
              <button className="secondary more" onClick={() => expand(!more)}>
                {more ? 'Show fewer' : 'Show all ' + list.length + ' plates'}
              </button>
            )}
          </>
        )}
      </div>
      <MathNote data={d} />
    </section>
  )
}
function Rows({ list, data, open }: { list: Score[] } & Data) {
  if (!list.length) return <p className="empty">No matching plates yet.</p>
  return (
    <div className="rows">
      <div className="boardRow labels">
        <div>Rank</div>
        <div>Plate</div>
        <div className="mobileHide">Voters</div>
        <div title="Wins, losses, draws">W–L–D</div>
        <div>Rating</div>
        <div />
      </div>
      {list.map((r) => {
        const c = data.cards[r.id]
        return (
          <button key={r.id} className="boardRow" onClick={() => open(r.id)}>
            <div>{r.rank || '—'}</div>
            <div className="plateName">
              <div className="thumb">
                <Photo id={c.shots[0]} alt="" />
              </div>
              <div>
                <strong>{c.label}</strong>
                <div className="sub">
                  {[c.region, !r.games ? 'Unseen' : r.provisional ? 'Provisional' : '']
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </div>
            </div>
            <div className="mobileHide">{r.voters}</div>
            <div>
              {r.wins}–{r.games - r.wins - r.draws}–{r.draws}
            </div>
            <strong>{r.games ? number(r.score) : '—'}</strong>
            <ChevronRightIcon />
          </button>
        )
      })}
    </div>
  )
}
function MathNote({ data: d }: { data: Board }) {
  return (
    <details className="math">
      <summary>Rating math</summary>
      <div className="prose">
        <p>
          Ratings use a Bradley–Terry fit on the Elo scale. Every plate starts at{' '}
          {number(d.meta.settings?.base ?? config.ranking.base)}. A{' '}
          {d.meta.settings?.scale ?? config.ranking.scale}-point lead means 10 to 1 odds. If the two ratings
          are A and B, the expected chance of A winning is 1 / (1 + 10^((B − A) /{' '}
          {d.meta.settings?.scale ?? config.ranking.scale})).
        </p>
        <p>
          A draw gives each plate half a point in the fit. It counts once toward your round. Undo removes that
          result and returns the same pair. Each change compares the fits immediately before and after that
          choice. We refit every active choice together. The model minimizes the sum of log(1 + exp(loser
          skill − winner skill)) plus half the sum of squared skills divided by prior variance. Rating equals{' '}
          {d.meta.settings?.base ?? config.ranking.base} + {d.meta.settings?.scale ?? config.ranking.scale} ×
          skill / ln(10).
        </p>
        <p>
          Uncertainty is one approximate standard deviation from the inverse regularized Hessian. Ratings
          within {config.ranking.tiePoints} points share a rank. Fewer than {config.ranking.provisionalGames}{' '}
          decisions or {config.ranking.provisionalVoters} distinct voters means the ranking is provisional.
        </p>
        <p>
          You can vote on your own plates. We rotate contributors, favor plates with fewer votes and give
          recently shown plates a break. We look for close calls, reserve one in {config.ranking.exploreEvery}{' '}
          for wider coverage and give close leaders extra attention in the last {config.ranking.finalHours}{' '}
          hours. Pairs only come back after an undo.
        </p>
        <p>
          Similar personal ratings share the top spot. Agreement compares each voter with a refit excluding
          their choices, on pairs where both plates have independent evidence. Draws don’t count toward
          agreement.
        </p>
        <p className="mono">
          {d.version} · {d.meta.policy} · Prior SD {d.meta.prior} · Tolerance {d.meta.tolerance} ·{' '}
          {d.meta.iteration} iterations · Ledger {d.watermark}
        </p>
      </div>
    </details>
  )
}
export function Feed({ events, data, open, pictures }: { events: PublicVote[]; pictures: Pictures } & Data) {
  const field = position().detail ? 'detailCount' : 'listCount'
  const [count, limit] = useState(() => position()[field] || 30)
  return (
    <div>
      {events.slice(0, count).map((v) => (
        <div className="event" key={v.id}>
          <div className="byline">
            <strong>
              <MemberName name={v.alias} picture={pictures[v.alias]} />
            </strong>
            <time className="sub" dateTime={new Date(v.at).toISOString()}>
              {when(v.at)}
            </time>
          </div>
          <div className="outcome" data-draw={v.draw}>
            {(v.draw ? [v.first, v.second] : [v.winner!, v.loser!]).map((id, i) => (
              <button
                key={id}
                onClick={() => open(id)}
                aria-label={(v.draw ? 'Draw' : i ? 'Lost' : 'Won') + ' · ' + data.cards[id]?.label}
              >
                <span className="thumb">
                  <Photo id={data.cards[id]?.shots[0]} alt="" />
                </span>
                <span className="resultLabel">{data.cards[id]?.label}</span>
                <Delta
                  value={v.draw ? (i ? v.secondChange : v.firstChange) : i ? v.loserChange : v.winnerChange}
                />
              </button>
            ))}
          </div>
          {v.draw ? (
            <strong className="prob">Draw</strong>
          ) : (
            <span className="prob" title="Winner’s predicted chance when assigned">
              {percent(v.chance!)} expected
            </span>
          )}
        </div>
      ))}
      {!events.length && <p className="empty">No choices yet.</p>}
      {events.length > count && (
        <button
          className="secondary more"
          onClick={() => {
            limit(count + 50)
            remember({ [field]: count + 50 })
          }}
        >
          Load more
        </button>
      )}
    </div>
  )
}
export type ActivityData = {
  names: string[]
  avatars: Pictures
  filter: string
  memberVotes: number[]
  member: string
  count: number
  agree: number
  decided: number
  picks: { id: string; tier: number; wins: number; games: number }[]
  events: PublicVote[]
}
export function Activity({ data, open, me, initial }: Data & { me: Profile; initial?: ActivityData }) {
  const first = useRef(!!initial)
  const [member, set] = useState(initial?.filter || ''),
    [result, show] = useState<ActivityData | undefined>(initial),
    [error, fail] = useState('')
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    let live = true
    fail('')
    call<ActivityData>('activity', { member, memberVote: position().memberVote })
      .then((x) => {
        if (live) {
          show(x)
          if (x.filter !== member) {
            remember({ memberVote: x.memberVotes[x.names.indexOf(x.filter)], listCount: 30 })
            set(x.filter)
          }
        }
      })
      .catch((e) => {
        if (live) fail(explain(e))
      })
    return () => {
      live = false
    }
  }, [member, data.snapshot, data.directory])
  if (!result) return <p role="status">{error || 'Loading activity…'}</p>
  const a = result
  const lead = a.picks.filter((x) => x.tier === a.picks[0]?.tier)
  return (
    <section className="results">
      <div className="titleRow">
        <h1>Activity</h1>
        <MemberFilter
          names={a.names}
          pictures={a.avatars}
          selected={member}
          self={me.alias}
          onChange={(name) => {
            remember({ memberVote: a.memberVotes[a.names.indexOf(name)], listCount: 30 })
            set(name)
          }}
        />
      </div>
      <ErrorLine message={error} />
      <div className="full">
        <h2>
          {a.member === me.alias ? (
            'Your top picks'
          ) : (
            <MemberName name={a.member} picture={a.avatars[a.member]} suffix="’s top picks" />
          )}
        </h2>
        <p>
          {a.count} {a.count === 1 ? 'choice' : 'choices'} ·{' '}
          {a.decided
            ? percent(a.agree / a.decided) + ' agreement across ' + a.decided + ' pairs'
            : 'Agreement pending'}
        </p>
        <div className="picks">
          {lead.map((p) => (
            <button key={p.id} onClick={() => open(p.id)}>
              <div className="thumb">
                <Photo id={data.cards[p.id].shots[0]} alt="" />
              </div>
              <strong>{data.cards[p.id].label}</strong>
              <div className="sub">
                {p.wins} of {p.games}
              </div>
            </button>
          ))}
        </div>
      </div>
      <h2>{a.filter ? 'Member history' : 'Latest votes'}</h2>
      <p className="sub feedNote">Winner first · Rating changes on the Elo scale</p>
      <Feed key={a.filter} events={a.events} data={data} open={open} pictures={a.avatars} />
    </section>
  )
}
export type DetailData = {
  avatars: Pictures
  entry: Score
  opponents: { id: string; chance: number; wins: number; draws: number; games: number }[]
  history: { at: number; score: number; id: string; cutoff: number }[]
  reactions: string[]
  timeline: { shot: number; at: number; action: 'add' | 'remove'; emoji: string }[]
  votes: PublicVote[]
}
export function Detail({
  id,
  data: d,
  open,
  close,
  initial,
}: Data & { id: string; close: () => void; initial?: DetailData }) {
  const first = useRef(!!initial)
  const [result, show] = useState<DetailData | undefined>(initial),
    [error, fail] = useState(''),
    [shot, changeShot] = useState(() => Math.min(position().shot || 0, d.cards[id].shots.length - 1))
  useEffect(() => remember({ shot }), [shot])
  const { run, busy, error: cardError } = useAction()
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    let live = true
    fail('')
    call<DetailData>('detail?id=' + id)
      .then((x) => {
        if (live) show(x)
      })
      .catch((e) => {
        if (live) fail(explain(e))
      })
    return () => {
      live = false
    }
  }, [id, d.snapshot, d.directory])
  const c = d.cards[id],
    x = result?.entry
  return (
    <Modal title={c.label} close={close} wide>
      {error ? (
        <ErrorLine message={error} />
      ) : !result || !x ? (
        <p role="status">Loading plate…</p>
      ) : (
        <>
          <div className="detailPair" key={c.shots[shot]}>
            <Photo context id={c.shots[shot]} alt={'Full photo of ' + c.label} loading="eager" />
            <Photo id={c.shots[shot]} alt={c.label} loading="eager" />
          </div>
          {c.shots.length > 1 && (
            <div className="actions">
              {c.shots.map((id, i) => (
                <button
                  key={id}
                  className="secondary"
                  aria-pressed={i === shot}
                  onClick={() => changeShot(i)}
                >
                  Shot {i + 1}
                </button>
              ))}
            </div>
          )}
          <div className="titleRow">
            <h3>
              {x.games ? '#' + x.rank + ' · ' + number(x.score) + ' ± ' + number(x.sd) : 'No decisions yet'}
            </h3>
            <button
              className="secondary"
              disabled={busy || !x.games}
              onClick={() => run(() => share(c.label, x, d))}
            >
              <ArrowDownTrayIcon />
              Save card
            </button>
          </div>
          <ErrorLine message={cardError} />
          <p>
            {x.wins} {x.wins === 1 ? 'win' : 'wins'} · {x.games - x.wins - x.draws}{' '}
            {x.games - x.wins - x.draws === 1 ? 'loss' : 'losses'} · {x.draws}{' '}
            {x.draws === 1 ? 'draw' : 'draws'} · {x.voters} {x.voters === 1 ? 'voter' : 'voters'}
            {x.provisional ? ' · Provisional' : ''}
          </p>
          <h3>Rating history</h3>
          <History key={d.snapshot} rows={result.history} />
          <p className="hint">
            Latest change {x.change >= 0 ? '+' : ''}
            {x.change.toFixed(2)} points across the full refit. Uncertainty is ± one standard deviation.
          </p>
          <h3>Opponents</h3>
          {result.opponents.map((o) => (
            <button className="simpleRow opponent" key={o.id} onClick={() => open(o.id)}>
              <strong>{d.cards[o.id].label}</strong>
              <div>
                {o.wins}–{o.games - o.wins - o.draws}–{o.draws}
              </div>
              <div>{percent(o.chance)} chance now</div>
              <ChevronRightIcon />
            </button>
          ))}
          <h3>Votes</h3>
          <p className="sub">Winner first · Elo-scale change at the time of each vote</p>
          <Feed data={d} open={open} events={result.votes} pictures={result.avatars} />
          <h3>Messages reactions</h3>
          <p className="emoji">{result.reactions.join(' ') || 'No active reactions.'}</p>
          {result.timeline.length > 0 && (
            <details>
              <summary>Reaction history ({result.timeline.length})</summary>
              {result.timeline.map((event, i) => (
                <div className="simpleRow" key={i}>
                  <span>
                    {event.action === 'add' ? 'Added' : 'Removed'} {event.emoji}
                    {c.shots.length > 1 ? ' · Shot ' + (event.shot + 1) : ''}
                  </span>
                  <time className="sub" dateTime={new Date(event.at).toISOString()}>
                    {when(event.at)}
                  </time>
                </div>
              ))}
            </details>
          )}
          <p className="hint">Reactions are separate from the vote and never affect ratings.</p>
          <MathNote data={d} />
        </>
      )}
    </Modal>
  )
}
function History({ rows }: { rows: DetailData['history'] }) {
  const [point, move] = useState(rows.length - 1)
  if (!rows.length) return <p>No rating history yet.</p>
  if (rows.length < 2) return <p>One rating snapshot so far.</p>
  const hi = Math.max(config.ranking.base + 10, ...rows.map((x) => x.score)),
    lo = Math.min(config.ranking.base - 10, ...rows.map((x) => x.score))
  const positions = rows.map((x, i) => [
    (i * 590) / (rows.length - 1) + 5,
    104 - (98 * (x.score - lo)) / (hi - lo),
  ])
  const k = Math.min(point, rows.length - 1)
  return (
    <div className="history">
      <svg viewBox="0 0 600 110" role="img" aria-label="Rating over successive refits">
        <polyline
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          points={positions.map((p) => p.join(',')).join(' ')}
        />
        <circle cx={positions[k][0]} cy={positions[k][1]} r="5" />
      </svg>
      <input
        type="range"
        aria-label="Rating snapshot"
        min={0}
        max={rows.length - 1}
        value={k}
        onChange={(e) => move(+e.target.value)}
      />
      <div className="hint">
        Ledger {rows[k].cutoff} · {when(rows[k].at)} · {rows[k].score.toFixed(2)}
      </div>
    </div>
  )
}
async function share(label: string, entry: Score, d: Board) {
  const canvas = document.createElement('canvas')
  canvas.width = 1200
  canvas.height = 630
  const g = canvas.getContext('2d')!
  g.fillStyle = '#132f50'
  g.fillRect(0, 0, 1200, 630)
  g.textAlign = 'center'
  g.fillStyle = '#f5c358'
  g.font = '600 32px "Inter Variable", sans-serif'
  g.fillText(
    config.title.toUpperCase() + '   /   ' + d.year + '   /   ' + (d.final ? 'FINAL' : 'PROVISIONAL'),
    600,
    95
  )
  g.fillStyle = '#fff5df'
  g.beginPath()
  g.roundRect(115, 155, 970, 300, 36)
  g.fill()
  g.fillStyle = '#132f50'
  g.font = '700 160px "Barlow Condensed",sans-serif'
  g.fillText(label, 600, 359, 865)
  g.font = '600 44px "Inter Variable",sans-serif'
  g.fillStyle = '#fff'
  g.fillText(
    '#' + entry.rank + '    ·    ' + number(entry.score) + ' pts    ·    ' + entry.wins + ' wins',
    600,
    548
  )
  const a = document.createElement('a')
  a.download = 'plates-' + entry.rank + '.png'
  a.href = canvas.toDataURL()
  a.click()
}
