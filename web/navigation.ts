// Navigation belongs to this history entry, never to a shared URL. Server
// authorization and the ledger, not this hint, decide what can be restored.
export type Page = 'Vote' | 'Rankings' | 'People' | 'Stats' | 'Activity' | 'Account' | 'Admin' | 'Records'
type Position = {
  scope: string
  year: number
  page: Page
  detail?: string
  statPlate?: string
  statBand?: number
  lens?: string
  person?: string
  duel?: string[]
  each?: boolean
  shot?: number
  memberVote?: number
  all?: boolean
  tab?: string
  search?: string
  listCount?: number
  detailCount?: number
  pair?: string
  continued?: string | null
  pending?: string
  scroll?: number
  dialog?: number
  demo?: number
}
export function position(): Partial<Position> {
  return history.state?.compair || {}
}
function write(data?: Partial<Position>) {
  try {
    history.replaceState({ ...history.state, compair: data }, '')
  } catch {
    // The browser may limit history updates under memory pressure.
  }
}
export const remember = (changes: Partial<Position>) => write({ ...position(), ...changes })
export const clearPosition = () => write()
export function visit(scope: string, year: number, page: Page) {
  write({ scope, year, page, demo: position().demo })
}
export function watchPosition() {
  history.scrollRestoration = 'manual'
  let timer = 0
  function save() {
    clearTimeout(timer)
    timer = 0
    if (position().scope)
      remember({ scroll: window.scrollY, dialog: document.querySelector('dialog[open]')?.scrollTop })
  }
  function schedule() {
    if (!timer) timer = window.setTimeout(save, 160)
  }
  function hide() {
    if (document.hidden) save()
  }
  window.addEventListener('scroll', schedule, true)
  window.addEventListener('pagehide', save)
  document.addEventListener('visibilitychange', hide)
  return () => {
    clearTimeout(timer)
    window.removeEventListener('scroll', schedule, true)
    window.removeEventListener('pagehide', save)
    document.removeEventListener('visibilitychange', hide)
  }
}
