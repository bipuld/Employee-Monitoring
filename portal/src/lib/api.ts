import { create } from 'zustand'

import type { User } from './types'

interface Tokens { access: string; refresh: string }

const KEY = 'karya-session'
function stored(): { tokens: Tokens; user: User } | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null')
  } catch {
    return null
  }
}

export const useSession = create<{ user: User | null; tokens: Tokens | null }>(() => stored() ?? { user: null, tokens: null })
useSession.subscribe((s) => (s.tokens && s.user ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY)))
// Another tab signed in, signed out or refreshed. Each refresh token works once, so all tabs share the newest.
window.addEventListener('storage', (e) => {
  if (e.key !== KEY) return
  const now = stored()
  if (now?.tokens.refresh !== useSession.getState().tokens?.refresh) useSession.setState(now ?? { user: null, tokens: null })
})

export const me = () => useSession.getState().user
export const setUser = (user: User) => useSession.setState({ user })
export const startSession = (r: Tokens & { user: User }) => useSession.setState({ tokens: { access: r.access, refresh: r.refresh }, user: r.user })
export const clearSession = () => useSession.setState({ tokens: null, user: null })

/** `status` 0: the server could not be reached. */
export class ApiError extends Error {
  constructor(public status: number, public body: Record<string, unknown> = {}) {
    super(`API ${status}`)
  }
  /** The server's message for a field, or its first message of any kind. */
  field(name?: string): string | undefined {
    const value = name ? this.body[name] : Object.entries(this.body).find(([k]) => k !== 'code')?.[1]
    const first = Array.isArray(value) ? value[0] : value
    return typeof first === 'string' ? first : undefined
  }
}
export function problem(e: unknown) {
  if (!(e instanceof ApiError)) return 'Something went wrong. Try again.'
  if (e.status === 0) return 'The server cannot be reached. Check that it is running.'
  if (e.status === 429) return 'Too many tries. Wait a minute, then try again.'
  if (e.body.code && e.field('detail')) return e.field('detail')! // said for people, such as a mail server that does not answer
  if (e.status >= 500) return 'The server had a problem. Try again in a moment.'
  return e.field() ?? 'This did not work. Try again.'
}

interface Options { method?: string; body?: unknown; raw?: Blob; auth?: boolean; wait?: number }

async function send(path: string, { method = 'GET', body, raw, auth = true, wait = 20000 }: Options) {
  const access = useSession.getState().tokens?.access
  try {
    return await fetch(path, {
      method,
      signal: raw ? undefined : AbortSignal.timeout(wait),
      headers: {
        ...(raw ? { 'Content-Type': 'application/octet-stream' } : body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(auth && access ? { Authorization: `Bearer ${access}` } : {}),
      },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    })
  } catch {
    throw new ApiError(0)
  }
}

let refreshing: Promise<boolean> | null = null
/** One refresh at a time, across all tabs of this browser. */
function refresh() {
  refreshing ??= (async () => {
    const used = useSession.getState().tokens?.refresh
    if (!used) return false
    const work = async () => {
      const newest = stored()
      if (newest && newest.tokens.refresh !== used) {
        useSession.setState(newest)
        return true
      }
      const r = await send('/api/auth/refresh/', { method: 'POST', body: { refresh: used }, auth: false })
      if (r.status === 401) {
        if (useSession.getState().tokens?.refresh === used) clearSession()
        return false
      }
      if (!r.ok) throw new ApiError(r.status)
      const now = useSession.getState().tokens
      if (now?.refresh !== used) return false
      useSession.setState({ tokens: { ...now, ...(await r.json()) } })
      return true
    }
    return navigator.locks ? navigator.locks.request('karya-refresh', work) : work()
  })().finally(() => {
    refreshing = null
  })
  return refreshing
}

export async function api<T = void>(path: string, options: Options = {}): Promise<T> {
  const used = useSession.getState().tokens?.access
  let r = await send(path, options)
  if (r.status === 401 && options.auth !== false && used) {
    if (useSession.getState().tokens?.access !== used || (await refresh())) r = await send(path, options)
    if (r.status === 401) clearSession() // the password changed, or the account was closed
  }
  if (r.status === 204) return undefined as T
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw new ApiError(r.status, body)
  return body as T
}

export const post = <T = void>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body })

/** What someone signs in with: a phone number without spaces, or an email address. */
export const account = (typed: string) => (typed.includes('@') ? typed.trim() : typed.replace(/[\s().-]/g, ''))
