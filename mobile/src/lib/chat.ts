import { useInfiniteQuery, useQuery, type InfiniteData } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { AppState } from 'react-native';
import { create } from 'zustand';

import { ApiError, api, me, post } from './api';
import { API_URL } from './config';
import { cache } from './queries';
import { play } from './sounds';
import { signal } from './store';
import type { Chat, ChatMessage, Reaction } from './types';

interface Part { messages: ChatMessage[]; more: boolean; got: number; read: number }
type Pages = InfiniteData<Part, number>;
interface Chats { unread: number; chats: Chat[] }

export const useChats = () => useQuery({ queryKey: ['chats'], queryFn: () => api<Chats>('/api/chats/') });
/** The conversation on screen, so its new messages need no pop-up. */
export const open: { chat: string | null } = { chat: null };
export const reading = (chat: string) => open.chat === chat && AppState.currentState === 'active';

function patchChats(change: (chats: Chat[]) => Chat[]) {
  cache.setQueryData<Chats>(['chats'], (old) => {
    if (!old) return old;
    const chats = change(old.chats);
    return { chats, unread: chats.reduce((n, c) => n + c.unread, 0) };
  });
}
export const patchChat = (key: string, change: Partial<Chat>) => patchChats((all) => all.map((c) => (c.key === key ? { ...c, ...change } : c)));
const patchPages = (key: string, change: (p: Part, i: number) => Part) => cache.setQueryData<Pages>(['chat', key], (old) => old && { ...old, pages: old.pages.map(change) });

export const useMessages = (key: string) =>
  useInfiniteQuery({
    queryKey: ['chat', key], initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const part = await api<Part>(`/api/chats/${key}/${pageParam ? `?before=${pageParam}` : ''}`);
      if (pageParam) return part;
      const known = new Set(part.messages.map((m) => m.client_id));
      const have = cache.getQueryData<Pages>(['chat', key])?.pages.flatMap((p) => p.messages) ?? [];
      return { ...part, messages: [...have.filter((m) => !known.has(m.client_id) && (m.local || m.id > (part.messages[0]?.id ?? 0))), ...part.messages] };
    },
    getNextPageParam: (last) => (last.more ? last.messages.at(-1)?.id : undefined),
  });

function place(m: ChatMessage) {
  cache.setQueryData<Pages>(['chat', m.chat], (old) => {
    if (!old) return old;
    if (old.pages.some((p) => p.messages.some((x) => x.client_id === m.client_id)))
      return { ...old, pages: old.pages.map((p) => ({ ...p, messages: p.messages.map((x) => (x.client_id === m.client_id ? m : x)) })) };
    const [first, ...rest] = old.pages;
    return { ...old, pages: [{ ...first, messages: [m, ...first.messages] }, ...rest] };
  });
}
export function arrive(m: ChatMessage) {
  const mine = m.sender === me()?.id;
  place(m);
  if (!cache.getQueryData<Chats>(['chats'])?.chats.some((c) => c.key === m.chat)) return void cache.invalidateQueries({ queryKey: ['chats'] });
  patchChats((all) => {
    const chat = all.find((c) => c.key === m.chat)!;
    if (chat.last && chat.last.id >= m.id) return all;
    return [{ ...chat, last: m, unread: mine ? chat.unread : reading(m.chat) ? 0 : chat.unread + 1 }, ...all.filter((c) => c !== chat)];
  });
  if (!mine && m.chat !== 'team') signal({ type: 'got', chat: m.chat, id: m.id });
}
export function onTicks(key: string, got: number, read: number) {
  patchChat(key, { got, read });
  patchPages(key, (p, i) => (i ? p : { ...p, got, read }));
}
export const onReactions = (chat: string, id: number, reactions: Reaction[]) => patchPages(chat, (p) => ({ ...p, messages: p.messages.map((m) => (m.id === id ? { ...m, reactions } : m)) }));
export async function react(m: ChatMessage, sign: string) {
  const id = me()?.id;
  if (!id || !m.id) return;
  onReactions(m.chat, m.id, [...m.reactions.filter((r) => r.user !== id), ...(sign ? [{ user: id, sign }] : [])]);
  try {
    onReactions(m.chat, m.id, await api<Reaction[]>(`/api/messages/${m.id}/react/`, { method: 'PUT', body: { sign } }));
  } catch {
    onReactions(m.chat, m.id, m.reactions);
  }
}

/** One after another, so messages arrive in the order they were written. */
let line: Promise<unknown> = Promise.resolve();
function inOrder<T>(work: () => Promise<T>) {
  const next = line.then(work, work);
  line = next.catch(() => undefined);
  return next;
}

export interface Photo { uri: string; width: number; height: number }
export async function say(chat: string, text: string, photo?: Photo, retry?: ChatMessage) {
  const user = me();
  if (!user) return;
  const m: ChatMessage = {
    id: 0, client_id: retry?.client_id ?? randomUUID(), chat, sender: user.id, sender_name: user.name, text, created_at: new Date().toISOString(),
    media: photo ? 'photo' : '', media_name: '', media_size: 0, media_width: Math.round(photo?.width ?? 0), media_height: Math.round(photo?.height ?? 0), media_seconds: 0, reactions: [], uri: photo?.uri,
  };
  place({ ...m, local: 'sending' });
  try {
    const sent = await inOrder(async () => {
      if (!photo) return post<ChatMessage>(`/api/chats/${chat}/`, { client_id: m.client_id, text });
      const raw = await (await fetch(photo.uri)).blob();
      return api<ChatMessage>(`/api/chats/${chat}/media/?client_id=${m.client_id}&width=${m.media_width}&height=${m.media_height}`, { method: 'POST', raw });
    });
    arrive(sent);
    play('sent');
  } catch (e) {
    place({ ...m, local: 'failed', problem: e instanceof ApiError && (e.status === 413 || e.status === 415) ? 'This photo cannot be sent' : 'Not sent' });
  }
}

export const mediaLink = async (id: number) => API_URL + (await api<{ path: string }>(`/api/messages/${id}/media/`)).path;
export const useMedia = (m: ChatMessage) => useQuery({ queryKey: ['media', m.id], enabled: m.media === 'photo' && m.id > 0, staleTime: 3600000, gcTime: 3600000, queryFn: () => mediaLink(m.id) });

export function markRead(chat: string, id: number) {
  patchChat(chat, { unread: 0 });
  if (!signal({ type: 'read', chat, id })) void post(`/api/chats/${chat}/read/`).catch(() => undefined);
}
let typedAt = 0;
export function typing(chat: string) {
  if (Date.now() - typedAt < 2500) return;
  typedAt = Date.now();
  signal({ type: 'typing', chat });
}
export const useTyping = create<Record<string, string | undefined>>(() => ({}));
const timers: Record<string, ReturnType<typeof setTimeout>> = {};
export function onTyping(chat: string, name?: string) {
  clearTimeout(timers[chat]);
  useTyping.setState({ [chat]: name });
  if (name) timers[chat] = setTimeout(() => useTyping.setState({ [chat]: undefined }), 5000);
}
