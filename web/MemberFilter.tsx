import { useEffect, useId, useRef, useState } from 'react'
import { CheckIcon, ChevronDownIcon, UsersIcon } from '@heroicons/react/16/solid'
import { MemberName } from './Avatar.tsx'
import type { Pictures } from './Avatar.tsx'

type Props = {
  names: string[]
  pictures: Pictures
  self: string
  selected: string
  onChange: (name: string) => void
}

// A select-only combobox keeps the same portraits in the collapsed value
// and the list on mobile Safari, where native select options are text-only.
export function MemberFilter({ names, pictures, self, selected, onChange }: Props) {
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const options = ['', ...names]
  const current = Math.max(0, options.indexOf(selected))
  const [open, setOpen] = useState(false)
  const [cursor, move] = useState(0)
  const search = useRef({ time: 0, query: '' })
  const active = Math.min(cursor, options.length - 1)
  function toggle(show: boolean) {
    move(current)
    search.current.query = ''
    setOpen(show)
  }
  function select(index: number) {
    onChange(options[index])
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }
  useEffect(() => {
    if (!open) return
    function outside(e: Event) {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])
  useEffect(() => {
    if (open) document.getElementById(id + '-' + active)?.scrollIntoView({ block: 'nearest' })
  }, [open, id, active])
  function label(name: string) {
    return name ? (
      <MemberName name={name} picture={pictures[name]} prefix={name === self ? 'Me · ' : ''} />
    ) : (
      <span className="everyone">
        <UsersIcon />
        Everyone
      </span>
    )
  }
  return (
    <div className="memberFilter" ref={root}>
      <button
        type="button"
        ref={trigger}
        role="combobox"
        aria-label="Filter by member"
        aria-expanded={open}
        aria-controls={id}
        aria-activedescendant={open ? id + '-' + active : undefined}
        onClick={() => toggle(!open)}
        onKeyDown={(e) => {
          if (e.altKey || e.metaKey || e.ctrlKey) return
          if (e.key === 'Tab') {
            setOpen(false)
            return
          }
          if (e.key === 'Escape') {
            if (open) {
              e.preventDefault()
              setOpen(false)
            }
            return
          }
          if (['Enter', ' '].includes(e.key)) {
            e.preventDefault()
            if (open) select(active)
            else toggle(true)
            return
          }
          const from = open ? active : current
          if (e.key === 'ArrowDown') move(Math.min(options.length - 1, from + 1))
          else if (e.key === 'ArrowUp') move(Math.max(0, from - 1))
          else if (e.key === 'Home') move(0)
          else if (e.key === 'End') move(options.length - 1)
          else if (e.key.length === 1) {
            const time = performance.now()
            const query = (time - search.current.time < 650 ? search.current.query : '') + e.key.toLowerCase()
            search.current = { time, query }
            const match = options.findIndex((v) => (v || 'Everyone').toLowerCase().startsWith(query))
            if (match >= 0) move(match)
          } else return
          e.preventDefault()
          setOpen(true)
        }}
      >
        {label(options[current])}
        <ChevronDownIcon className="filterArrow" />
      </button>
      <div id={id} role="listbox" hidden={!open} aria-label="Members">
        {open &&
          options.map((name, i) => (
            <div
              role="option"
              aria-selected={i === current}
              id={id + '-' + i}
              key={name}
              data-active={active === i}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => select(i)}
            >
              {label(name)}
              {i === current && <CheckIcon className="filterCheck" />}
            </div>
          ))}
      </div>
    </div>
  )
}
