export type Role = 'owner' | 'it_manager' | 'reservation' | 'call' | 'messenger' | 'video' | 'staff'
export type Status = 'todo' | 'doing' | 'blocked' | 'done' | 'cancelled'
export type Repeat = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly'

export interface User {
  id: number
  name: string
  phone: string
  email: string | null
  email_verified: boolean
  role: Role
  role_name: string
  manages: boolean
  language: 'en' | 'ne'
  company_name: string
  country: string
  about: string
  photo: string
  muted: string[]
}

export interface Task {
  id: number
  title: string
  notes: string
  status: Status
  priority: 0 | 1 | 2 | 3
  due_at: string | null
  repeat: Repeat
  alarm_before: number | null
  alarm_at: string | null
  alarm: 'off' | 'set' | 'ringing'
  private: boolean
  desk: string
  desk_name: string
  assignee: number | null
  assignee_name: string
  created_by: number | null
  created_by_name: string
  created_at: string
  done_at: string | null
  steps_all: number
  steps_done: number
  comments_all: number
  may_edit: boolean
  /** A task for several people. Everyone has a part of their own. */
  group: boolean
  everyone: boolean
  part_of: number | null
  removed: boolean
  parts_all: number
  parts_done: number
  seen_at: string | null
  started_at: string | null
}
export interface Part {
  id: number
  person: number | null
  name: string
  role_name: string
  status: Status
  removed: boolean
  seen_at: string | null
  started_at: string | null
  done_at: string | null
  steps_all: number
  steps_done: number
}
export interface TaskDetail extends Task {
  parts: Part[]
  steps: { id: number; text: string; done: boolean }[]
  comments: { id: number; author: number; author_name: string; text: string; created_at: string }[]
  events: { id: number; what: string; detail: string; actor_name: string; at: string }[]
}
export interface TaskInput {
  title: string
  notes: string
  priority: number
  due_at: string | null
  repeat: Repeat
  alarm_before: number | null
  private: boolean
  desk: string
  assignee: number | null
  people?: number[]
  everyone?: boolean
  steps?: string[]
}
/** What the assistant made of a sentence. Nothing is saved yet. */
export interface Draft { title: string; notes: string; steps: string[]; priority: number; due_at: string | null; alarm_before: number | null; people: number[]; everyone: boolean; desk: string }

export interface MailState { domain: string; provider: string; address: string; connected: boolean; broken: boolean; checked_at: string | null }
export interface MailPerson { name: string; address: string }
export interface MailHead { uid: number; from: MailPerson; to: MailPerson[]; subject: string; date: string | null; seen: boolean; star: boolean; files: boolean }
export interface MailPage { messages: MailHead[]; more: number | null }
export interface MailFull extends Omit<MailHead, 'files'> { cc: MailPerson[]; text: string; html: string; remote: boolean; files: { n: number; name: string; size: number; type: string; url: string }[] }

export interface Person {
  id: number
  name: string
  role: Role
  role_name: string
  about: string
  photo: string
  phone: string
  email: string
  active: boolean
  online: boolean
  last_seen: string | null
  since: string
}
export interface Desk { value: string; label: string; people: number; open: number }
export interface Summary { today: number; late: number; week: number; open: number; done_today: number; done_week: number }
export interface Load { open: number; late: number; done: number }
export interface Dashboard {
  totals: Load & { today: number; blocked: number; done_today: number; waiting: number }
  days: { day: string; made: number; done: number }[]
  desks: (Load & { value: string; label: string })[]
  people: (Load & { id: number; name: string; role_name: string })[]
  attention: Task[]
}

export interface Invitation {
  id: number
  name: string
  email: string
  phone: string
  role: Role
  role_name: string
  sent_at: string
  delivered: boolean
  sending: boolean
  expired: boolean
  link?: string
}

export interface Notice {
  id: number
  kind: string
  group: string
  title: string
  body: string
  task: number | null
  person: number | null
  created_at: string
  read_at: string | null
}

export interface Reaction { user: number; sign: string }
export interface ChatMessage {
  id: number
  client_id: string
  chat: string
  sender: number
  sender_name: string
  text: string
  created_at: string
  media: '' | 'photo' | 'video' | 'file'
  media_name: string
  media_size: number
  media_width: number
  media_height: number
  media_seconds: number
  reactions: Reaction[]
  local?: 'sending' | 'failed'
  problem?: string
  uri?: string
}
export interface Chat {
  key: string
  kind: 'team' | 'direct'
  name: string
  person: number | null
  role: string
  online: boolean
  last_seen: string | null
  people: number
  unread: number
  got: number
  read: number
  last: ChatMessage | null
}

export interface Call {
  id: string
  group: boolean
  members: number[]
  person: number | null
  age: number
  chat: string
  name: string
  caller: number
  video: boolean
  state: 'ringing' | 'active' | 'ended' | 'missed' | 'declined'
  answered_by: number | null
  answered_by_name: string
  created_at: string
  seconds: number
}
export interface CallSetup { ticket: string; ice: object[]; video: boolean; first: boolean; me: object; group: boolean }

export interface Page<T> { count: number; next: string | null; previous: string | null; results: T[] }
