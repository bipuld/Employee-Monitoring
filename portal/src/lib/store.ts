import { create } from 'zustand'

import type { TaskInput } from './types'

export type Look = 'auto' | 'light' | 'dark'
const system = matchMedia('(prefers-color-scheme: dark)')
const paint = (look: Look) => {
  document.documentElement.dataset.theme = look === 'dark' || (look === 'auto' && system.matches) ? 'dark' : 'light'
}
export const useLook = create<{ look: Look }>(() => ({ look: (localStorage.getItem('karya-look') as Look) || 'dark' }))
export function setLook(look: Look) {
  localStorage.setItem('karya-look', look)
  useLook.setState({ look })
  paint(look)
}
system.addEventListener('change', () => paint(useLook.getState().look))

export interface Toast { id: number; title: string; body?: string; to?: string; tone?: 'bad' | 'good'; act?: { label: string; run: () => void } }
export const useToasts = create<{ all: Toast[] }>(() => ({ all: [] }))
let last = 0
export function toast(t: Omit<Toast, 'id'>, ms = 6000) {
  const id = ++last
  useToasts.setState((s) => ({ all: [...s.all.slice(-3), { ...t, id }] }))
  setTimeout(() => dismiss(id), ms)
}
export const dismiss = (id: number) => useToasts.setState((s) => ({ all: s.all.filter((t) => t.id !== id) }))

/** The form for a new task, open from anywhere, with what is known already. */
export const useNewTask = create<{ start: Partial<TaskInput> | null }>(() => ({ start: null }))
export const newTask = (start: Partial<TaskInput> = {}) => useNewTask.setState({ start })

export const useLink = create<{ connected: boolean }>(() => ({ connected: false }))
