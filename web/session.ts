import type { Clerk, SignInResource, SignUpResource } from '@clerk/shared/types'
declare const __CLERK_ORIGIN__: string, __CLERK_PUBLISHABLE_KEY__: string
declare global {
  interface Window {
    Clerk: Clerk & { load: (o: { telemetry: boolean }) => Promise<void> }
  }
}
export const demo = import.meta.env.MODE === 'demo'
const test = import.meta.env.MODE === 'integration'
let demoMember: string | null = null
export function selectDemo(i: number) {
  if (demo) demoMember = '+1202555010' + i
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
  if (demo) demoMember = null
  else if (test) sessionStorage.clear()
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
  }
  const r =
    import.meta.env.MODE === 'demo'
      ? await (await import('../demo/browser.ts')).localRequest(url, init)
      : await fetch(url, init)
  if (!r.ok) {
    const msg = ((await r.json().catch(() => ({}))) as { error?: string }).error
    if (r.status === 401) window.dispatchEvent(new Event('expired'))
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
