import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/16/solid'
import type { Board } from './common.tsx'
import { Photo, points } from './common.tsx'
import { position, remember } from './navigation.ts'
import { Crops } from './crops.ts'
import { distribution } from './distribution.ts'
import type { Distribution } from './distribution.ts'
import './stats.css'

type Props = { data: Board; open: (id: string) => void; paused: boolean }
const pct = (x: number) => (x * 100).toFixed(4) + '%'
const decimal = (x: number) =>
  x.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const deviation = (z: number | null) =>
  z === null ? '—' : (Math.abs(z) < 0.005 ? '' : z < 0 ? '−' : '+') + Math.abs(z).toFixed(2) + 'σ'
const ordinal = (x: number) => {
  const value = Math.round(x)
  return value + ([11, 12, 13].includes(value % 100) ? 'th' : ['th', 'st', 'nd', 'rd'][value % 10] || 'th')
}

export function Stats({ data, open, paused }: Props) {
  const d = useMemo(() => distribution(data.scores), [data.scores])
  const status = data.final ? 'Final' : paused ? 'Paused' : 'Live'
  return (
    <section className="results stats">
      <div className="titleRow">
        <h1>Stats</h1>
        <div className="statStatus" role="status">
          <span className="statLight" data-state={status} />
          {status}
          <span className="statTotal">
            {points(data.total)} {data.total === 1 ? 'vote' : 'votes'}
          </span>
        </div>
      </div>
      {d ? (
        <Explorer key={data.year} d={d} data={data} open={open} />
      ) : (
        <p className="empty">No rated plates yet.</p>
      )}
    </section>
  )
}

function saveSelection(id: string, k: number) {
  const saved = position()
  if (saved.page === 'Stats' && (saved.statPlate !== id || saved.statBand !== k))
    remember({ statPlate: id, statBand: k })
}

function Explorer({ d, data, open }: Pick<Props, 'data' | 'open'> & { d: Distribution }) {
  const [selected, select] = useState(() => position().statPlate || d.plates[d.nearest(0.5)].id)
  const [range, band] = useState(() => position().statBand || 1)
  const found = d.plates.findIndex((p) => p.id === selected)
  const index = found < 0 ? d.nearest(0.5) : found
  const plate = d.plates[index],
    card = data.cards[plate.id]
  const active = d.bands.find((b) => b.k === range) || d.bands[0]
  const n = d.plates.length
  const z = deviation(d.z(plate.score))
  const percentile = ordinal(d.percentiles[index])
  useEffect(() => {
    if (selected !== plate.id) select(plate.id)
    // Only hover, in-progress dragging and held keys need to be coalesced.
    // Browsers may take their reload snapshot before pagehide runs.
    const save = () => saveSelection(plate.id, active.k)
    const timer = setTimeout(save, 200)
    window.addEventListener('pagehide', save)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pagehide', save)
    }
  }, [plate.id, active.k, selected])
  const move = (i: number, transient = false) => {
    const id = d.plates[Math.min(n - 1, Math.max(0, i))].id
    if (!transient) saveSelection(id, active.k)
    select(id)
  }
  const details = () => {
    saveSelection(plate.id, active.k)
    open(plate.id)
  }
  return (
    <>
      <dl className="statOverview">
        <div>
          <dt>Mean Elo</dt>
          <dd>{decimal(d.mean)}</dd>
        </div>
        <div>
          <dt>Median Elo</dt>
          <dd>{decimal(d.median)}</dd>
        </div>
        <div>
          <dt>Std. dev.</dt>
          <dd>{decimal(d.sd)}</dd>
        </div>
        <div>
          <dt>Draws</dt>
          <dd>{points(d.draws)}</dd>
        </div>
      </dl>
      <figure className="distribution">
        <figcaption>
          <span className="observed">
            {points(n)} {n === 1 ? 'plate' : 'plates'}
          </span>
          {d.spread && <span className="normal">Normal fit</span>}
        </figcaption>
        <Curve
          d={d}
          index={index}
          range={active.k}
          move={move}
          details={details}
          description={
            card.label +
            ', ' +
            decimal(plate.score) +
            ' Elo, rank ' +
            plate.rank +
            ', ' +
            percentile +
            ' percentile'
          }
        />
        {d.spread && (
          <div className="sigmaBand">
            <div className="bandButtons" role="group" aria-label="Standard deviations from the mean">
              {d.bands.map(({ k }) => (
                <button
                  key={k}
                  aria-pressed={k === active.k}
                  onClick={() => {
                    saveSelection(plate.id, k)
                    band(k)
                  }}
                >
                  ±{k}σ
                </button>
              ))}
            </div>
            <div className="bandFacts">
              <span>
                {points(active.low)}–{points(active.high)} Elo
              </span>
              <span>
                {active.count} of {n} plates <strong>{decimal((100 * active.count) / n)}%</strong>
              </span>
            </div>
          </div>
        )}
      </figure>
      <div className="statSelection">
        <button
          className="statArrow"
          aria-label="Previous plate"
          disabled={index === 0}
          onClick={() => move(index - 1)}
        >
          <ChevronLeftIcon />
        </button>
        <button
          className="statDetail"
          onClick={details}
          aria-label={`View ${card.label} details, rank ${plate.rank}, ${decimal(plate.score)} Elo, ${z} from the mean, ${percentile} percentile, ${plate.wins} wins, ${plate.games - plate.wins - plate.draws} losses, ${plate.draws} draws`}
        >
          <Thumbnail d={d} data={data} index={index} />
          <span className="statIdentity">
            <strong>{card.label}</strong>
            <span>
              #{plate.rank} · {decimal(plate.score)} Elo
            </span>
          </span>
          <span className="statValue">
            <small>From mean</small>
            <strong>{z}</strong>
          </span>
          <span className="statValue">
            <small>Percentile</small>
            <strong>{percentile}</strong>
          </span>
          <span className="statValue">
            <small>W–L–D</small>
            <strong>
              {plate.wins}–{plate.games - plate.wins - plate.draws}–{plate.draws}
            </strong>
          </span>
        </button>
        <button
          className="statArrow"
          aria-label="Next plate"
          disabled={index === n - 1}
          onClick={() => move(index + 1)}
        >
          <ChevronRightIcon />
        </button>
      </div>
    </>
  )
}

function Thumbnail({ d, data, index }: { d: Distribution; data: Board; index: number }) {
  const [pool] = useState(() => new Crops())
  const shot = data.cards[d.plates[index].id].shots[0]
  const [ready, setReady] = useState(shot)
  // Scrubbing hundreds of ratings should never request the entire catalog.
  useEffect(() => {
    const timer = setTimeout(() => {
      const neighbors = d.plates
        .slice(Math.max(0, index - 2), index + 3)
        .map((p) => data.cards[p.id].shots[0])
      pool.keep(neighbors)
      setReady(shot)
      pool.warm([shot, ...neighbors.filter((s) => s !== shot)], false)
    }, 80)
    return () => clearTimeout(timer)
  }, [pool, index, d, data, shot])
  useEffect(() => () => pool.keep([]), [pool])
  return (
    <span className="statThumb">
      {ready === shot || pool.ready(shot) ? (
        <Photo key={shot} id={shot} alt="" pool={pool} loading="eager" />
      ) : (
        <span className="pulse" />
      )}
    </span>
  )
}

function Curve({
  d,
  index,
  range,
  move,
  details,
  description,
}: {
  d: Distribution
  index: number
  range: number
  move: (index: number, transient?: boolean) => void
  details: () => void
  description: string
}) {
  const pointer = useRef<number | null>(null)
  const plate = d.plates[index],
    x = d.fraction(plate.score)
  const path = useMemo(
    () =>
      Array.from({ length: 241 }, (_, i) => {
        const t = i / 240
        return (i ? 'L' : 'M') + (1000 * t).toFixed(2) + ' ' + (300 * (1 - d.curve(t))).toFixed(2)
      }).join(' '),
    [d]
  )
  const stride = Math.max(1, Math.round(d.extent / 3))
  const ticks = d.spread ? [-3, -2, -1, 0, 1, 2, 3].filter((k) => Math.abs(k) * stride < d.extent) : [0]
  function slide(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    move(d.nearest((e.clientX - box.left) / box.width), e.type === 'pointermove')
  }
  function key(e: KeyboardEvent<HTMLDivElement>) {
    const jump = Math.max(1, Math.round(d.plates.length / 10))
    const keys: Record<string, number> = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      ArrowDown: index - 1,
      ArrowUp: index + 1,
      PageDown: index - jump,
      PageUp: index + jump,
      Home: 0,
      End: d.plates.length - 1,
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (Object.hasOwn(keys, e.key)) {
      e.preventDefault()
      move(keys[e.key], e.repeat)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      details()
    }
  }
  return (
    <div
      className="curve"
      tabIndex={0}
      role="slider"
      aria-label="Plate by Elo"
      aria-orientation="horizontal"
      aria-valuemin={1}
      aria-valuemax={d.plates.length}
      aria-valuenow={index + 1}
      aria-valuetext={description}
      onKeyDown={key}
      onKeyUp={() => saveSelection(plate.id, range)}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return
        pointer.current = e.pointerId
        e.currentTarget.setPointerCapture(e.pointerId)
        e.currentTarget.focus({ preventScroll: true })
        slide(e)
      }}
      onPointerMove={(e) => {
        if (e.isPrimary && (pointer.current === e.pointerId || (e.pointerType === 'mouse' && !e.buttons)))
          slide(e)
      }}
      onPointerUp={(e) => {
        if (pointer.current === e.pointerId) {
          slide(e)
          pointer.current = null
        }
      }}
      onLostPointerCapture={() => {
        pointer.current = null
      }}
    >
      <div className="plot" aria-hidden="true">
        {ticks.map((k) => (
          <div
            key={k}
            className="sigmaTick"
            data-level={Math.abs(k)}
            style={{ left: pct(d.fraction(d.mean + k * stride * d.sd)) }}
          >
            <span>
              {points(d.mean + k * stride * d.sd)}
              <small>{!k ? 'μ' : (k > 0 ? '+' : '−') + Math.abs(k * stride) + 'σ'}</small>
            </span>
          </div>
        ))}
        <div className="histogram">
          {d.counts.map((count, i) => {
            const inside = Math.abs((((i + 0.5) / d.counts.length) * 2 - 1) * d.extent) <= range
            return (
              <i
                key={i}
                data-inside={inside}
                data-current={d.bins[index] === i}
                style={{ height: pct(count / d.height) }}
              />
            )
          })}
        </div>
        {d.spread && (
          <svg className="bell" viewBox="0 0 1000 300" preserveAspectRatio="none">
            <path d={path + ' L1000 300 L0 300 Z'} fill="#132f500b" />
            <path
              d={path}
              vectorEffect="non-scaling-stroke"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.6}
            />
          </svg>
        )}
        <span className="statCursor" style={{ left: pct(x) }}>
          <span className="statPoint" style={{ bottom: pct(d.spread ? d.curve(x) : 1) }} />
        </span>
        <span className="statElo" style={{ left: 'clamp(3.6rem, ' + pct(x) + ', 100% - 3.6rem)' }}>
          {decimal(plate.score)} Elo
        </span>
      </div>
    </div>
  )
}
