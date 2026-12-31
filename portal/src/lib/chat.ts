import { useInfiniteQuery, useQuery, type InfiniteData } from '@tanstack/react-query'
import { create } from 'zustand'

import { ApiError, api, me, post } from './api'
import { signal } from './link'
import { cache } from './queries'
import { play } from './sound'
import type { Chat, ChatMessage, Reaction } from './types'

interface Part { messages: ChatMessage[]; more: boolean; got: number; read: number }
type Pages = InfiniteData<Part, number>
interface Chats { unread: number; chats: Chat[] }

export const useChats = () => useQuery({ queryKey: ['chats'], queryFn: () => api<Chats>('/api/chats/') })
/** The conversation on screen, so its new messages need no pop-up. */
export const open: { chat: string | null } = { chat: null }

function patchChats(change: (chats: Chat[]) => Chat[]) {
  cache.setQueryData<Chats>(['chats'], (old) => {
    if (!old) return old
    const chats = change(old.chats)
    return { chats, unread: chats.reduce((n, c) => n + c.unread, 0) }
  })
}
export const patchChat = (key: string, change: Partial<Chat>) => patchChats((all) => all.map((c) => (c.key === key ? { ...c, ...change } : c)))
const patchPages = (key: string, change: (p: Part, i: number) => Part) =>
  cache.setQueryData<Pages>(['chat', key], (old) => old && { ...old, pages: old.pages.map(change) })

export const useMessages = (key: string) =>
  useInfiniteQuery({
    queryKey: ['chat', key],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const part = await api<Part>(`/api/chats/${key}/${pageParam ? `?before=${pageParam}` : ''}`)
      if (pageParam) return part
      // What this tab has and the answer lacks: not sent yet, or it came in while this was loading.
      const known = new Set(part.messages.map((m) => m.client_id))
      const have = cache.getQueryData<Pages>(['chat', key])?.pages.flatMap((p) => p.messages) ?? []
      const newer = have.filter((m) => !known.has(m.client_id) && (m.local || m.id > (part.messages[0]?.id ?? 0)))
      return { ...part, messages: [...newer, ...part.messages] }
    },
    getNextPageParam: (last) => (last.more ? last.messages.at(-1)?.id : undefined),
  })

function place(m: ChatMessage) {
  cache.setQueryData<Pages>(['chat', m.chat], (old) => {
    if (!old) return old
    if (old.pages.some((p) => p.messages.some((x) => x.client_id === m.client_id)))
      return { ...old, pages: old.pages.map((p) => ({ ...p, messages: p.messages.map((x) => (x.client_id === m.client_id ? m : x)) })) }
    const [first, ...rest] = old.pages
    return { ...old, pages: [{ ...first, messages: [m, ...first.messages] }, ...rest] }
  })
}
export function arrive(m: ChatMessage) {
  const mine = m.sender === me()?.id
  place(m)
  if (!cache.getQueryData<Chats>(['chats'])?.chats.some((c) => c.key === m.chat)) return void cache.invalidateQueries({ queryKey: ['chats'] })
  patchChats((all) => {
    const chat = all.find((c) => c.key === m.chat)!
    if (chat.last && chat.last.id >= m.id) return all
    const unread = mine ? chat.unread : reading(m.chat) ? 0 : chat.unread + 1
    return [{ ...chat, last: m, unread }, ...all.filter((c) => c !== chat)]
  })
  if (!mine && m.chat !== 'team') signal({ type: 'got', chat: m.chat, id: m.id })
}
export const reading = (chat: string) => open.chat === chat && document.visibilityState === 'visible'
export function onTicks(key: string, got: number, read: number) {
  patchChat(key, { got, read })
  patchPages(key, (p, i) => (i ? p : { ...p, got, read }))
}
export const onReactions = (chat: string, id: number, reactions: Reaction[]) =>
  patchPages(chat, (p) => ({ ...p, messages: p.messages.map((m) => (m.id === id ? { ...m, reactions } : m)) }))

export async function react(m: ChatMessage, sign: string) {
  const id = me()?.id
  if (!id || !m.id) return
  onReactions(m.chat, m.id, [...m.reactions.filter((r) => r.user !== id), ...(sign ? [{ user: id, sign }] : [])])
  try {
    onReactions(m.chat, m.id, await api<Reaction[]>(`/api/messages/${m.id}/react/`, { method: 'PUT', body: { sign } }))
  } catch {
    onReactions(m.chat, m.id, m.reactions)
  }
}

/** One after another, so messages arrive in the order they were written. */
let line: Promise<unknown> = Promise.resolve()
function inOrder<T>(work: () => Promise<T>) {
  const next = line.then(work, work)
  line = next.catch(() => undefined)
  return next
}

/** Photos are sent as JPEG and not larger than a screen needs. */
async function asPhoto(file: File) {
  const image = await createImageBitmap(file)
  const part = Math.min(1, 2000 / Math.max(image.width, image.height))
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(image.width * part), height: Math.round(image.height * part) })
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.85))
  return blob && { blob, width: canvas.width, height: canvas.height }
}

export async function say(chat: string, text: string, file?: File, retry?: ChatMessage) {
  const user = me()
  if (!user) return
  const photo = file && /^image\/(jpeg|png|webp)$/.test(file.type) ? await asPhoto(file).catch(() => null) : null
  const film = !!file && /^video\/(mp4|webm|quicktime)$/.test(file.type)
  const m: ChatMessage = {
    id: 0, client_id: retry?.client_id ?? crypto.randomUUID?.() ?? fallbackId(), chat, sender: user.id, sender_name: user.name, text, created_at: new Date().toISOString(),
    media: photo ? 'photo' : film ? 'video' : file ? 'file' : '', media_name: file?.name ?? '', media_size: file?.size ?? 0,
    media_width: photo?.width ?? 0, media_height: photo?.height ?? 0, media_seconds: 0, reactions: [], file,
  }
  place({ ...m, local: 'sending' })
  try {
    const sent = await inOrder(() => {
      if (!file) return post<ChatMessage>(`/api/chats/${chat}/`, { client_id: m.client_id, text })
      const q = new URLSearchParams({ client_id: m.client_id, text, width: `${m.media_width}`, height: `${m.media_height}`, ...(m.media === 'file' && { as_file: '1', name: file.name.slice(0, 150) }) })
      return api<ChatMessage>(`/api/chats/${chat}/media/?${q}`, { method: 'POST', raw: photo?.blob ?? file })
    })
    arrive(sent)
    play('sent', 0.4)
  } catch (e) {
    place({ ...m, local: 'failed', problem: e instanceof ApiError && e.status === 413 ? 'This file is too large.' : 'Not sent' })
  }
}
/** randomUUID exists only at secure addresses, and an office may open the portal by its IP. */
function fallbackId() {
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 15) | 64
  b[8] = (b[8] & 63) | 128
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

const mediaPath = (id: number) => api<{ path: string }>(`/api/messages/${id}/media/`).then((r) => r.path)
export const useMedia = (m: ChatMessage) =>
  useQuery({ queryKey: ['media', m.id], enabled: m.id > 0 && (m.media === 'photo' || m.media === 'video'), staleTime: 3600000, gcTime: 3600000, queryFn: () => mediaPath(m.id) })
export async function download(m: ChatMessage) {
  const a = Object.assign(document.createElement('a'), { href: await mediaPath(m.id), download: m.media_name })
  a.click()
}

export function markRead(chat: string, id: number) {
  patchChat(chat, { unread: 0 })
  if (!signal({ type: 'read', chat, id })) void post(`/api/chats/${chat}/read/`).catch(() => undefined)
}

let typedAt = 0
export function typing(chat: string) {
  if (Date.now() - typedAt < 2500) return
  typedAt = Date.now()
  signal({ type: 'typing', chat })
}
export const useTyping = create<Record<string, string | undefined>>(() => ({}))
const timers: Record<string, ReturnType<typeof setTimeout>> = {}
export function onTyping(chat: string, name?: string) {
  clearTimeout(timers[chat])
  useTyping.setState({ [chat]: name })
  if (name) timers[chat] = setTimeout(() => useTyping.setState({ [chat]: undefined }), 5000)
}
