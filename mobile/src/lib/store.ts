import { create } from 'zustand';

import type { TaskInput } from './types';

export interface Toast { id: number; title: string; body?: string; to?: string; tone?: 'bad' | 'good'; act?: { label: string; run: () => void } }
export const useToasts = create<{ all: Toast[] }>(() => ({ all: [] }));
let last = 0;
export function toast(t: Omit<Toast, 'id'>, ms = 5000) {
  const id = ++last;
  useToasts.setState((s) => ({ all: [...s.all.slice(-2), { ...t, id }] }));
  setTimeout(() => dismiss(id), ms);
}
export const dismiss = (id: number) => useToasts.setState((s) => ({ all: s.all.filter((t) => t.id !== id) }));

/** Prefilled values for the next task form. Kept out of the URL and browser history. */
export const handed: { task?: Partial<TaskInput> } = {};

export const useLink = create<{ connected: boolean }>(() => ({ connected: false }));

/** Open WebSocket, used to send typing, delivered and read signals. */
let socket: WebSocket | null = null;
export const setSocket = (ws: WebSocket | null) => {
  socket = ws;
};
export function signal(message: object) {
  if (socket?.readyState !== 1) return false;
  socket.send(JSON.stringify(message));
  return true;
}
