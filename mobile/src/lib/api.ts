import { create } from 'zustand';

import { API_URL, loadServer } from './config';
import { dropSecret, getSecret, setSecret } from './secure';
import type { User } from './types';

interface Tokens { access: string; refresh: string }
export type Signed = Tokens & { user: User };

export const useSession = create<{ ready: boolean; user: User | null }>(() => ({ ready: false, user: null }));
export const me = () => useSession.getState().user;
let tokens: Tokens | null = null;
let loading: Promise<void> | null = null;

/** Safe to call many times. The buttons of an alarm call it when they start the app by themselves. */
export function loadSession() {
  loading ??= (async () => {
    try {
      await loadServer();
      const [t, u] = await Promise.all([getSecret('tokens'), getSecret('user')]);
      if (t && u) {
        tokens = JSON.parse(t);
        useSession.setState({ user: JSON.parse(u) });
      }
    } catch {
      // unreadable storage: the person signs in again
    }
    useSession.setState({ ready: true });
  })();
  return loading;
}
export async function setUser(user: User) {
  await setSecret('user', JSON.stringify(user));
  useSession.setState({ user });
}
export async function startSession(r: Signed) {
  tokens = { access: r.access, refresh: r.refresh };
  await setSecret('tokens', JSON.stringify(tokens));
  await setUser(r.user);
}
export async function clearSession() {
  tokens = null;
  await Promise.all([dropSecret('tokens'), dropSecret('user')]).catch(() => undefined);
  useSession.setState({ user: null });
}
export const refreshToken = () => tokens?.refresh;

/** `status` 0: the server could not be reached. */
export class ApiError extends Error {
  constructor(public status: number, public body: Record<string, unknown> = {}) {
    super(`API ${status}`);
  }
  field(name?: string): string | undefined {
    const value = name ? this.body[name] : Object.entries(this.body).find(([k]) => k !== 'code')?.[1];
    const first = Array.isArray(value) ? value[0] : value;
    return typeof first === 'string' ? first : undefined;
  }
}
export function problem(e: unknown) {
  if (!(e instanceof ApiError)) return 'Something went wrong. Try again.';
  if (e.status === 0) return 'The server cannot be reached. Check your internet.';
  if (e.status === 429) return 'Too many tries. Wait a minute, then try again.';
  if (e.body.code && e.field('detail')) return e.field('detail')!; // said for people, such as a mail server that does not answer
  if (e.status >= 500) return 'The server had a problem. Try again in a moment.';
  return e.field() ?? 'This did not work. Try again.';
}

interface Options { method?: string; body?: unknown; raw?: Blob; auth?: boolean; wait?: number }

async function send(path: string, { method = 'GET', body, raw, auth = true, wait = 20000 }: Options) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), raw ? 300000 : wait);
  try {
    return await fetch(API_URL + path, {
      method,
      signal: stop.signal,
      headers: {
        ...(raw ? { 'Content-Type': 'application/octet-stream' } : body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(auth && tokens ? { Authorization: `Bearer ${tokens.access}` } : {}),
      },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
  } catch {
    throw new ApiError(0);
  } finally {
    clearTimeout(timer);
  }
}

let refreshing: Promise<boolean> | null = null;
/** One refresh at a time: each refresh token works only once. */
function refresh() {
  refreshing ??= (async () => {
    const used = tokens?.refresh;
    if (!used) return false;
    const r = await send('/api/auth/refresh/', { method: 'POST', body: { refresh: used }, auth: false });
    if (r.status === 401) {
      if (tokens?.refresh === used) await clearSession();
      return false;
    }
    if (!r.ok) throw new ApiError(r.status);
    if (tokens?.refresh !== used) return false; // signed out meanwhile
    tokens = { ...tokens, ...(await r.json()) };
    await setSecret('tokens', JSON.stringify(tokens));
    return true;
  })().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

export async function api<T = void>(path: string, options: Options = {}): Promise<T> {
  const used = tokens?.access;
  let r = await send(path, options);
  if (r.status === 401 && options.auth !== false && tokens) {
    if (tokens.access !== used || (await refresh())) r = await send(path, options);
    if (r.status === 401) await clearSession(); // the password changed, or the account was closed
  }
  if (r.status === 204) return undefined as T;
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, body);
  return body as T;
}
export const post = <T = void>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body });
/** Before signing in. */
export const open = <T>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body, auth: false });

/** What someone signs in with: a phone number without spaces, or an email address. */
export const account = (typed: string) => (typed.includes('@') ? typed.trim() : typed.replace(/[\s().-]/g, ''));
