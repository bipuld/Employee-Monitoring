import AsyncStorage from '@react-native-async-storage/async-storage';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { QueryClient, keepPreviousData, useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';

import { ApiError, api, post, problem } from './api';
import { play } from './sounds';
import { toast } from './store';
import type { Dashboard, Desk, Draft, MailFull, MailHead, MailPage, MailState, Month, Notice, Page, Person, Soon, Status, Summary, Task, TaskDetail, TaskInput, Weather } from './types';

const DAY = 86400000;
export const cache = new QueryClient({
  defaultOptions: { queries: { staleTime: 20000, gcTime: 7 * DAY, retry: (n, e) => n < 2 && e instanceof ApiError && (e.status === 0 || e.status >= 500) } },
});
/** Persist queries for offline use. */
export const persister = createAsyncStoragePersister({ storage: AsyncStorage, key: 'cache' });
export function forgetData() {
  cache.clear();
  void persister.removeClient();
}
export const again = (...keys: string[]) => keys.forEach((k) => void cache.invalidateQueries({ queryKey: [k] }));
export const tasksChanged = () => again('tasks', 'alarms', 'summary', 'desks', 'dashboard');

export type Ask = Partial<Record<'view' | 'scope' | 'desk' | 'start' | 'status' | 'assignee' | 'q', string>>;
export const useTasks = (ask: Ask) => {
  const q = Object.entries({ size: '300', ...ask }).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return useQuery({ queryKey: ['tasks', q], queryFn: () => api<Page<Task>>(`/api/tasks/?${q}`).then((r) => r.results), placeholderData: keepPreviousData });
};
export const useTask = (id: number) => useQuery({ queryKey: ['task', id], enabled: id > 0, queryFn: () => api<TaskDetail>(`/api/tasks/${id}/`) });
export const calendarChanged = () => again('month', 'soon');
export const useSoon = () => useQuery({ queryKey: ['soon'], refetchInterval: 600000, queryFn: () => api<Soon>('/api/calendar/soon/') });
export const useMonth = (system: string, year: number, month: number) =>
  useQuery({ queryKey: ['month', system, year, month], placeholderData: keepPreviousData, queryFn: () => api<Month>(`/api/calendar/?system=${system}&year=${year}&month=${month}`) });
export const useWeather = () => useQuery({ queryKey: ['weather'], staleTime: 600000, refetchInterval: 900000, queryFn: () => api<Weather>('/api/weather/') });
export const useSummary = () => useQuery({ queryKey: ['summary'], queryFn: () => api<Summary>('/api/summary/') });
export const useDashboard = (on: boolean) => useQuery({ queryKey: ['dashboard'], enabled: on, queryFn: () => api<Dashboard>('/api/dashboard/') });
export const useDesks = () => useQuery({ queryKey: ['desks'], queryFn: () => api<Desk[]>('/api/desks/') });
/** Name, change or remove a department. The people and tasks of a removed one go to `move_to`. */
export const deskPath = (key = '', move_to = '') => `/api/desks/${key && `${key}/`}${move_to && `?move_to=${move_to}`}`;
export const desksChanged = () => { tasksChanged(); again('people', 'chats', 'invitations'); };
export const usePeople = () => useQuery({ queryKey: ['people'], queryFn: () => api<Person[]>('/api/people/') });
export const usePerson = (id?: number | null) => usePeople().data?.find((p) => p.id === id);
export const useNotices = () => useQuery({ queryKey: ['notices'], queryFn: () => api<Page<Notice> & { unread: number }>('/api/notifications/') });
export const useAlarms = () => useQuery({ queryKey: ['alarms'], queryFn: () => api<Task[]>('/api/alarms/'), refetchInterval: 60000 });

/** Whether the assistant is enabled on the server. */
export const useAiState = () => useQuery({ queryKey: ['ai'], staleTime: 300000, queryFn: () => api<{ on: boolean; voice?: boolean; photo?: boolean }>('/api/ai/') }).data;
export const useAi = () => !!useAiState()?.on;
export const askAi = <T,>(what: 'ask' | 'mail' | 'write', body: object) => api<T>(`/api/ai/${what}/`, { method: 'POST', body, wait: 90000 });
export async function draftTask(text: string): Promise<Partial<TaskInput>> {
  return taskOf(await api<Draft>('/api/ai/task/', { method: 'POST', body: { text }, wait: 90000 }));
}
export function taskOf({ people, everyone, ...d }: Draft): Partial<TaskInput> {
  return { ...d, ...(everyone ? { everyone } : people.length > 1 ? { people } : people.length ? { assignee: people[0] } : {}) };
}

export type Folder = 'inbox' | 'sent' | 'trash';
export const MAIL_WAIT = 60000; // a mail server far away takes its time
export const mailPath = (folder: Folder, uid: number) => `/api/mail/${folder}/${uid}/`;
export const useMailState = () => useQuery({ queryKey: ['mail-state'], queryFn: () => api<MailState>('/api/mail/') });
export const useMails = (folder: Folder, q: string) =>
  useInfiniteQuery({
    queryKey: ['mails', folder, q], initialPageParam: 0,
    queryFn: ({ pageParam }) => api<MailPage>(`/api/mail/list/?folder=${folder}&q=${encodeURIComponent(q)}&before=${pageParam}`, { wait: MAIL_WAIT }),
    getNextPageParam: (last) => last.more ?? undefined,
  });
export const useMail = (folder: Folder, uid: number, pictures = false) =>
  useQuery({
    queryKey: ['mail', folder, uid, pictures], staleTime: 300000, enabled: uid > 0,
    queryFn: async () => {
      const mail = await api<MailFull>(`${mailPath(folder, uid)}${pictures ? '?pictures=1' : ''}`, { wait: MAIL_WAIT });
      patchMail(uid, { seen: true });
      return mail;
    },
  });
/** Update a task in all cached lists, or remove it when `null`. */
export const patchMail = (uid: number, by: Partial<MailHead> | null) =>
  cache.setQueriesData<{ pages: MailPage[]; pageParams: unknown[] }>({ queryKey: ['mails'] }, (d) => d && { ...d, pages: d.pages.map((p) => ({ ...p, messages: by ? p.messages.map((m) => (m.uid === uid ? { ...m, ...by } : m)) : p.messages.filter((m) => m.uid !== uid) })) });

const fail = (e: unknown) => toast({ title: problem(e), tone: 'bad' });
export function keep(t: TaskDetail) {
  cache.setQueryData(['task', t.id], t);
  tasksChanged();
}
export const useAddTask = () => useMutation({ mutationFn: (body: Partial<TaskInput>) => post<TaskDetail>('/api/tasks/', body), onSuccess: keep });
export const useEditTask = () =>
  useMutation({ mutationFn: ({ id, ...body }: Partial<TaskInput> & { id: number }) => api<TaskDetail>(`/api/tasks/${id}/`, { method: 'PATCH', body }), onSuccess: keep });
export const useDropTask = () => useMutation({ mutationFn: (id: number) => api(`/api/tasks/${id}/`, { method: 'DELETE' }), onSuccess: tasksChanged, onError: fail });
/** Task sub-actions: take, comments, steps. */
export const useTaskAction = () =>
  useMutation({
    mutationFn: ({ id, path, body, method = 'POST' }: { id: number; path: string; body?: unknown; method?: string }) => api<TaskDetail>(`/api/tasks/${id}/${path}/`, { method, body }),
    onSuccess: keep,
    onError: (e) => {
      fail(e);
      again('task');
      tasksChanged();
    },
  });

/** Pass a task on. The answer is empty when the task is no longer this person's to see. */
export const usePassOn = () =>
  useMutation({
    mutationFn: ({ id, ...body }: { id: number; desk?: string; assignee?: number; note: string }) => api<TaskDetail | undefined>(`/api/tasks/${id}/pass/`, { method: 'POST', body }),
    onSuccess: (t) => (t ? keep(t) : tasksChanged()),
    onError: fail,
  });

/** Optimistic update, reconciled with the server response. */
export async function setStatus(task: Pick<Task, 'id' | 'title' | 'status'> & Partial<Task>, status: Status, quiet = false) {
  const before = task.status;
  const next = status === 'done' && task.approval && !task.may_approve ? 'review' : status;
  cache.setQueriesData<Task[]>({ queryKey: ['tasks'] }, (all) => all?.map((t) => (t.id === task.id ? { ...t, status: next, done_at: next === 'done' ? new Date().toISOString() : null } : t)));
  if (status === 'done') play('note_drop');
  try {
    const now = await post<TaskDetail>(`/api/tasks/${task.id}/status/`, { status });
    keep(now);
    if (status !== 'done' || quiet) return;
    const undo = { label: 'Undo', run: () => void setStatus(now, before, true) };
    toast({ title: now.status === 'review' ? 'Sent for approval' : before === 'review' ? 'Accepted' : 'Done', body: task.title, tone: 'good', ...(before !== 'review' && { act: undo }) });
  } catch (e) {
    tasksChanged();
    fail(e);
  }
}
