import { api, post } from './api'
import { goTo } from './link'

export type Permit = 'no' | 'ask' | 'on' | 'blocked'
const able = () => 'Notification' in window && 'serviceWorker' in navigator && window.isSecureContext
export const permit = (): Permit => (!able() ? 'no' : Notification.permission === 'granted' ? 'on' : Notification.permission === 'denied' ? 'blocked' : 'ask')

const bytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const text = (raw: ArrayBuffer | null) => btoa(String.fromCharCode(...new Uint8Array(raw!))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

let listening = false
/** After signing in, where the person has allowed notifications. */
export async function startPush() {
  if (permit() !== 'on') return
  try {
    const worker = await navigator.serviceWorker.register('/sw.js')
    if (!listening) {
      listening = true
      navigator.serviceWorker.addEventListener('message', (e) => typeof e.data?.go === 'string' && e.data.go.startsWith('/') && goTo(e.data.go))
    }
    await navigator.serviceWorker.ready
    const { key } = await api<{ key: string }>('/api/web-push/')
    let sub = await worker.pushManager.getSubscription()
    if (sub && text(sub.options.applicationServerKey) !== key) {
      await sub.unsubscribe() // the server got a new key
      sub = null
    }
    sub ??= await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) })
    await post('/api/web-push/', { endpoint: sub.endpoint, p256dh: text(sub.getKey('p256dh')), auth: text(sub.getKey('auth')) })
  } catch {
    // no push service here; an open tab still shows and rings everything
  }
}
export async function askPush(): Promise<Permit> {
  if (permit() === 'ask') await Notification.requestPermission()
  await startPush()
  return permit()
}
export async function stopPush() {
  try {
    const sub = await (await navigator.serviceWorker?.getRegistration())?.pushManager.getSubscription()
    if (!sub) return
    await api('/api/web-push/', { method: 'DELETE', body: { endpoint: sub.endpoint } })
    await sub.unsubscribe()
  } catch {
    // the server forgets a browser that does not answer
  }
}
