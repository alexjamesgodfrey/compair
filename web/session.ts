import type { Clerk, SignInResource, SignUpResource } from '@clerk/shared/types'
import { clearPosition, position, remember } from './navigation.ts'
declare const __CLERK_ORIGIN__: string, __CLERK_PUBLISHABLE_KEY__: string
declare global {
  interface Window {
    Clerk: Clerk & { load: (o: { telemetry: boolean }) => Promise<void> }
  }
}
export const demo = import.meta.env.MODE === 'demo'
const test = import.meta.env.MODE === 'integration'
const previousDemo = demo ? position().demo : undefined
let demoMember: string | null = previousDemo === undefined ? null : '+1202555010' + previousDemo
export function selectDemo(i: number) {
  if (demo) {
    demoMember = '+1202555010' + i
    remember({ demo: i })
  }
}
let flow: SignInResource | SignUpResource | undefined,
  signUp = false
let loading: Promise<void> | undefined
export async function init() {
  if (test || demo) return
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = __CLERK_ORIGIN__ + '/npm/@clerk/clerk-js@6/dist/clerk.browser.js'
    script.crossOrigin = 'anonymous'
    script.async = true
    script.setAttribute('data-clerk-publishable-key', __CLERK_PUBLISHABLE_KEY__)
    script.onload = async () => {
      try {
        await window.Clerk.load({ telemetry: false })
        resolve()
      } catch {
        reject(new Error('Sign-in is unavailable. Reload to try again.'))
      }
    }
    script.onerror = () =>
      reject(new Error('Could not connect to sign-in. Check your connection and reload.'))
    document.head.appendChild(script)
  })
  return loading
}
export async function token() {
  if (demo) return demoMember
  if (test) return sessionStorage.getItem('fixture')
  await init()
  return window.Clerk.session?.getToken()
}
export async function send(phone: string) {
  await call('phone', { phone }, false)
  if (test) {
    sessionStorage.setItem('testPhone', phone)
    return
  }
  await init()
  const client = window.Clerk.client
  if (!client) throw Error('Please reload to connect to sign-in.')
  try {
    const sign = await client.signIn.create({ identifier: phone })
    const factor = sign.supportedFirstFactors?.find((f) => f.strategy === 'phone_code')
    if (!factor || factor.strategy !== 'phone_code') throw Error('This number cannot receive a code.')
    flow = await sign.prepareFirstFactor({ strategy: 'phone_code', phoneNumberId: factor.phoneNumberId })
    signUp = false
  } catch (e: any) {
    if (
      !e.errors?.some(
        (x: { code: string }) => x.code === 'form_identifier_not_found' || x.code === 'identifier_not_found'
      )
    )
      throw e
    const newUser = await client.signUp.create({ phoneNumber: phone })
    flow = await newUser.preparePhoneNumberVerification({ strategy: 'phone_code' })
    signUp = true
  }
}
export async function confirmCode(code: string) {
  if (test) {
    if (code !== '424242') throw Error('Incorrect code. Please try again.')
    sessionStorage.setItem('fixture', sessionStorage.getItem('testPhone')!)
    sessionStorage.removeItem('testPhone')
    return
  }
  if (!flow) throw Error('Request a new code.')
  const res = signUp
    ? await (flow as SignUpResource).attemptPhoneNumberVerification({ code })
    : await (flow as SignInResource).attemptFirstFactor({ strategy: 'phone_code', code })
  if (res.status !== 'complete' || !res.createdSessionId)
    throw Error('Verification is incomplete. Request a fresh code.')
  await window.Clerk.setActive({ session: res.createdSessionId })
  flow = undefined
}
export async function signOut() {
  clearPosition()
  if (demo) {
    demoMember = null
    sessionStorage.removeItem('compair-demo')
  } else if (test) sessionStorage.clear()
  else await window.Clerk.signOut()
  location.replace('/')
}
export function explain(e: any) {
  const code = e?.errors?.[0]?.code
  if (code === 'form_code_incorrect' || code === 'verification_failed')
    return 'That code didn’t match. Check the message and try again.'
  if (code === 'verification_expired') return 'That code expired. Request a new one.'
  if (code === 'too_many_requests' || e?.status === 429)
    return 'Too many requests. Wait a few minutes before trying again.'
  if (e?.errors)
    return e.errors[0].message || 'The message could not be sent. Check the number and try again.'
  if (e instanceof TypeError) return 'Connection lost. Check your network and try again.'
  return e?.message || 'Something went wrong. Please try again.'
}
export let year = 0
export function chooseSeason(y: number) {
  year = y
}
export const returning =
  !!position().scope ||
  !!demoMember ||
  (test
    ? !!sessionStorage.getItem('fixture')
    : !demo && /(?:^|;\s*)__(?:session=[^;]+|client_uat=[1-9]\d*)/.test(document.cookie))
export async function resume<T>(): Promise<T | null> {
  const { page, year: savedYear, scope, detail, memberVote, continued, pending } = position()
  const body = { page, year: savedYear, scope, detail, memberVote, continued, pending }
  if (savedYear && Number.isSafeInteger(savedYear)) chooseSeason(savedYear)
  // Race the normal Clerk initialization with the Worker validating a
  // still-current cookie. A stale cookie falls back to the refreshed token.
  const ready = token()
  ready.catch(() => {})
  if (!demo && !test && returning && !pending) {
    const res = await fetch('/api/resume' + (year ? '?year=' + year : ''), {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (res.ok) return res.json()
    if (res.status === 404) chooseSeason(0)
  }
  if (!(await ready)) return null
  if (!pending) return call<T>('resume', body)
  // A reload can race a keepalive POST. Check the ledger for the request
  // id before loading another ballot. Never resubmit a choice on refresh.
  for (const wait of [0, 175, 400, 850]) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait))
    const data = await call<T & { pending?: boolean }>('resume', body)
    if (!data.pending) {
      remember({ pending: undefined })
      return data
    }
  }
  const current = await call<T>('resume', { ...body, pending: undefined })
  remember({ pending: undefined })
  return { ...current, unconfirmed: true }
}
export async function api(path: string, body?: unknown, auth = true) {
  const headers: Record<string, string> = {}
  if (auth) {
    const t = await token()
    if (!t) {
      window.dispatchEvent(new Event('expired'))
      throw Error('Please sign in again.')
    }
    headers.Authorization = 'Bearer ' + t
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const url = new URL('/api/' + path, location.origin)
  if (year) url.searchParams.set('year', String(year))
  const init: RequestInit = {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    credentials: 'same-origin',
    keepalive: path === 'vote',
  }
  const r =
    import.meta.env.MODE === 'demo'
      ? await (await import('../demo/browser.ts')).localRequest(url, init)
      : await fetch(url, init)
  if (!r.ok) {
    const msg = ((await r.json().catch(() => ({}))) as { error?: string }).error
    if (r.status === 401) window.dispatchEvent(new Event('expired'))
    if (r.status === 403 && msg === 'Acknowledge vote visibility first.')
      window.dispatchEvent(new Event('consent-required'))
    throw Object.assign(Error(msg || 'Connection failed. Please try again.'), { status: r.status })
  }
  return r
}
export async function call<T = any>(path: string, body?: unknown, auth = true): Promise<T> {
  return (await api(path, body, auth)).json()
}
export async function download(path: string, format: string) {
  const res = await api(path, { format }),
    url = URL.createObjectURL(await res.blob()),
    a = document.createElement('a')
  a.href = url
  a.download = res.headers.get('content-disposition')?.split('"')[1] || 'plates.' + format
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
