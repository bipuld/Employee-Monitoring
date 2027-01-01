import { QueryClient, keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'

import { ApiError, api, post, problem } from './api'
import { asPhoto } from './photo'
import { play } from './sound'
import { toast } from './store'
import type { Dashboard, Desk, Draft, Invitation, Month, Notice, Page, Person, Soon, Status, Summary, Task, TaskDetail, TaskFile, TaskInput, Weather } from './types'

export const cache = new QueryClient({
  defaultOptions: { queries: { staleTime: 20000, retry: (n, e) => n < 2 && e instanceof ApiError && (e.status === 0 || e.status >= 500) } },
})
export const again = (...keys: string[]) => keys.forEach((k) => void cache.invalidateQueries({ queryKey: [k] }))
/** Query keys that depend on tasks. */
export const tasksChanged = () => again('tasks', 'alarms', 'summary', 'desks', 'dashboard')

export type Ask = Partial<Record<'view' | 'scope' | 'desk' | 'start' | 'status' | 'assignee' | 'q', string>>
export const useTasks = (ask: Ask) => {
  const q = new URLSearchParams({ size: '300', ...Object.fromEntries(Object.entries(ask).filter(([, v]) => v)) }).toString()
  return useQuery({ queryKey: ['tasks', q], queryFn: () => api<Page<Task>>(`/api/tasks/?${q}`).then((r) => r.results), placeholderData: keepPreviousData })
}
export const useTask = (id: number | null) =>
  useQuery({ queryKey: ['task', id], enabled: id !== null, queryFn: () => api<TaskDetail>(`/api/tasks/${id}/`) })
export const useSummary = () => useQuery({ queryKey: ['summary'], queryFn: () => api<Summary>('/api/summary/') })
export const useDashboard = () => useQuery({ queryKey: ['dashboard'], queryFn: () => api<Dashboard>('/api/dashboard/') })
export const useDesks = () => useQuery({ queryKey: ['desks'], queryFn: () => api<Desk[]>('/api/desks/') })
/** Name, change or remove a department. The people and tasks of a removed one go to `move_to`. */
export const deskPath = (key = '', move_to = '') => `/api/desks/${key && `${key}/`}${move_to && `?move_to=${move_to}`}`
export const desksChanged = () => { tasksChanged(); again('people', 'chats', 'invitations') }
export const usePeople = () => useQuery({ queryKey: ['people'], queryFn: () => api<Person[]>('/api/people/') })
export const usePerson = (id?: number | null) => usePeople().data?.find((p) => p.id === id)
export const useInvitations = (on: boolean) => useQuery({ queryKey: ['invitations'], enabled: on, queryFn: () => api<Invitation[]>('/api/invitations/') })
export const useNotices = () => useQuery({ queryKey: ['notices'], queryFn: () => api<Page<Notice> & { unread: number }>('/api/notifications/') })
export const useAlarms = () => useQuery({ queryKey: ['alarms'], queryFn: () => api<Task[]>('/api/alarms/'), refetchInterval: 60000 })

export const calendarChanged = () => again('month', 'soon', 'moved')
export const useSoon = () => useQuery({ queryKey: ['soon'], refetchInterval: 600000, queryFn: () => api<Soon>('/api/calendar/soon/') })
export const useMonth = (system: string, year: number, month: number) =>
  useQuery({ queryKey: ['month', system, year, month], placeholderData: keepPreviousData, queryFn: () => api<Month>(`/api/calendar/?system=${system}&year=${year}&month=${month}`) })
export const useWeather = () => useQuery({ queryKey: ['weather'], staleTime: 600000, refetchInterval: 900000, queryFn: () => api<Weather>('/api/weather/') })

/** Whether the assistant is enabled on the server. */
export const useAiState = () => useQuery({ queryKey: ['ai'], staleTime: 300000, queryFn: () => api<{ on: boolean; set_up: boolean; voice?: boolean; photo?: boolean }>('/api/ai/') }).data
export const useAi = () => !!useAiState()?.on
export const askAi = <T,>(what: 'ask' | 'mail' | 'write', body: object) => api<T>(`/api/ai/${what}/`, { method: 'POST', body, wait: 90000 })
export async function draftTask(text: string): Promise<Partial<TaskInput>> {
  return taskOf(await api<Draft>('/api/ai/task/', { method: 'POST', body: { text }, wait: 90000 }))
}
export function taskOf({ people, everyone, ...d }: Draft): Partial<TaskInput> {
  return { ...d, ...(everyone ? { everyone } : people.length > 1 ? { people } : people.length ? { assignee: people[0] } : {}) }
}

const fail = (e: unknown) => toast({ title: problem(e), tone: 'bad' })
function keep(t: TaskDetail) {
  cache.setQueryData(['task', t.id], t)
  tasksChanged()
}

export const useAddTask = () =>
  useMutation({ mutationFn: (body: Partial<TaskInput>) => post<TaskDetail>('/api/tasks/', body), onSuccess: keep })
export const useEditTask = () =>
  useMutation({ mutationFn: ({ id, ...body }: Partial<TaskInput> & { id: number }) => api<TaskDetail>(`/api/tasks/${id}/`, { method: 'PATCH', body }), onSuccess: keep })
export const useDropTask = () =>
  useMutation({ mutationFn: (id: number) => api(`/api/tasks/${id}/`, { method: 'DELETE' }), onSuccess: tasksChanged, onError: fail })

/** Task sub-actions: status, take, comments, steps, snooze, stop. */
export const useTaskAction = () =>
  useMutation({
    mutationFn: ({ id, path, body, method = 'POST' }: { id: number; path: string; body?: unknown; method?: string }) =>
      api<TaskDetail>(`/api/tasks/${id}/${path}/`, { method, body }),
    onSuccess: keep,
    onError: (e) => {
      fail(e)
      again('task')
      tasksChanged()
    },
  })

/** Pass a task on. The answer is empty when the task is no longer this person's to see. */
export const usePassOn = () =>
  useMutation({
    mutationFn: ({ id, ...body }: { id: number; desk?: string; assignee?: number; note: string }) => api<TaskDetail | undefined>(`/api/tasks/${id}/pass/`, { method: 'POST', body }),
    onSuccess: (t) => (t ? keep(t) : tasksChanged()),
    onError: fail,
  })

/** Optimistic update, reconciled with the server response. */
export async function setStatus(task: Pick<Task, 'id' | 'title' | 'status'> & Partial<Task>, status: Status, quiet = false) {
  const before = task.status
  const next = status === 'done' && task.approval && !task.may_approve ? 'review' : status
  cache.setQueriesData<Task[]>({ queryKey: ['tasks'] }, (all) => all?.map((t) => (t.id === task.id ? { ...t, status: next, done_at: next === 'done' ? new Date().toISOString() : null } : t)))
  if (status === 'done') play('note_drop', 0.5)
  try {
    const now = await post<TaskDetail>(`/api/tasks/${task.id}/status/`, { status })
    keep(now)
    if (status !== 'done' || quiet) return
    const undo = { label: 'Undo', run: () => void setStatus(now, before, true) }
    toast({ title: now.status === 'review' ? 'Sent for approval' : before === 'review' ? 'Accepted' : 'Done', body: task.title, tone: 'good', ...(before !== 'review' && { act: undo }) })
  } catch (e) {
    tasksChanged()
    fail(e)
  }
}

export const sizeText = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.ceil(n / 1000)} KB`)
const MAX_MB = 10 // the server has the same limit
/** Upload a file to a task. Large photos are made smaller first. Returns whether it worked. */
export async function addFile(task: number, file: File) {
  const small = file.size > 1e6 && /^image\/(jpeg|png|webp)$/.test(file.type) ? await asPhoto(file).catch(() => null) : null
  const name = small ? file.name.replace(/\.\w+$/, '') + '.jpg' : file.name
  if ((small?.blob ?? file).size > MAX_MB * 1e6) {
    toast({ title: `${file.name} is too large`, body: `A file can have ${MAX_MB} MB at most.`, tone: 'bad' })
    return false
  }
  try {
    keep(await api<TaskDetail>(`/api/tasks/${task}/files/?${new URLSearchParams({ name: name.slice(-150) })}`, { method: 'POST', raw: small?.blob ?? file }))
    return true
  } catch (e) {
    toast({ title: `${file.name} was not added`, body: problem(e), tone: 'bad' })
    return false
  }
}
const linkOf = (task: number, file: number) => api<{ path: string }>(`/api/tasks/${task}/files/${file}/`).then((r) => r.path)
/** Link of a photo. It works for two hours, so it is renewed before that. */
export const useFileLink = (task: number, file: TaskFile) =>
  useQuery({ queryKey: ['file', file.id], enabled: file.photo, staleTime: 3600000, queryFn: () => linkOf(task, file.id) })
/** Download a file. */
export async function fileLink(task: number, file: number, name: string) {
  try {
    Object.assign(document.createElement('a'), { href: await linkOf(task, file), download: name }).click()
  } catch (e) {
    fail(e)
  }
}
