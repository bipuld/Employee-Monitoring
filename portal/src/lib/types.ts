/** The owner, or the key of a department. IT managers have rights of their own. */
export type Role = 'owner' | 'it_manager' | (string & {})
export type Status = 'todo' | 'doing' | 'blocked' | 'review' | 'done' | 'cancelled'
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
  username: string | null
  /** Username for owners, email for everyone else. */
  signs_in_with: string
  company_name: string
  company_logo: string
  company_accent: string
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
  may_work: boolean
  may_pass: boolean
  /** Group task with one part per member. */
  group: boolean
  everyone: boolean
  part_of: number | null
  removed: boolean
  parts_all: number
  parts_done: number
  seen_at: string | null
  started_at: string | null
  /** "Done" has to be accepted by the maker or a manager. */
  approval: boolean
  sent_back: string
  may_approve: boolean
  files_all: number
}
export interface TaskFile { id: number; name: string; size: number; photo: boolean; by: number | null; by_name: string; created_at: string }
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
  files: TaskFile[]
  events: { id: number; what: string; detail: string; actor_name: string; at: string }[]
}
export interface TaskInput {
  title: string
  notes: string
  priority: number
  due_at: string | null
  repeat: Repeat
  alarm_before: number | null
  approval: boolean
  private: boolean
  desk: string
  assignee: number | null
  people?: number[]
  everyone?: boolean
  steps?: string[]
}
/** Unsaved task suggestion from the assistant. */
export interface Draft { title: string; notes: string; steps: string[]; priority: number; due_at: string | null; alarm_before: number | null; people: number[]; everyone: boolean; desk: string }

export interface MailState { domain: string; google: boolean; server: string; elsewhere?: boolean; address: string; connected: boolean; broken: boolean; checked_at: string | null }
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
export interface Desk { value: string; label: string; about: string; fixed: boolean; people: number; open: number }
export interface Summary { today: number; late: number; week: number; open: number; done_today: number; done_week: number; review: number }
export interface Load { open: number; late: number; done: number }
export interface Dashboard {
  totals: Load & { today: number; blocked: number; done_today: number; waiting: number; review: number }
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
  day: string | null
  created_at: string
  read_at: string | null
}

/** A date in both calendars. `ad` is an ISO date, the other fields are Bikram Sambat. */
export interface BsDay { ad: string; year: number; month: number; day: number; day_ne: string; year_ne: string; month_name: string; month_name_ne: string; weekday: number; weekday_ne: string; tithi: number; tithi_name: string; tithi_name_ne: string }
export type EntryKind = 'office' | 'meeting' | 'trip' | 'birthday' | 'holiday' | 'other'
export interface EntryInput { title: string; notes: string; kind: EntryKind; date: string; days: number; time: string | null; yearly: '' | 'bs' | 'ad'; everyone: boolean; remind: number[] }
/** Festival or company event. */
export interface Happening extends Omit<EntryInput, 'kind'> {
  key: string
  id: number | null
  title_ne: string
  kind: EntryKind | 'festival'
  off: '' | 'all' | 'some'
  who: string
  expected: boolean
  moved: boolean
  year: number | null
  first: string
  by: string
  mine: boolean
}
export interface CalendarDay extends BsDay { events: Happening[]; today: boolean; off: boolean }
export interface Month { system: 'bs' | 'ad'; year: number; month: number; days: CalendarDay[]; nepali: boolean; name: string; name_ne: string; settled: boolean; listed: boolean }
export interface Soon { today: BsDay & { events: Happening[] }; zone: string; nepali: boolean; next: (Happening & { bs: BsDay })[] }
export interface MovedFestival { key: string; year: number; title: string; title_ne: string; usual: string; date: string | null }
export interface Weather {
  ready: boolean; place: string; sunrise?: string; sunset?: string
  temperature?: number; high?: number; low?: number; humidity?: number; wind?: number; rain?: number; symbol?: string; words?: string
  hours?: { at: string; temperature: number; symbol: string }[]
  days?: { date: string; high: number; low: number; symbol: string; words: string }[]
}
export interface Company { name: string; phone: string; country: string; time_zone: string; email_domain: string; mail_provider: string; about: string; website: string; email: string; address: string; city: string; latitude: number | null; longitude: number | null; logo: string; accent: string; assistant: boolean }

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
  file?: File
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
  setup?: CallSetup // for the one who answers
}
export interface CallSetup { ticket: string; ice: object[]; video: boolean; first: boolean; me: object; group: boolean }

export interface Page<T> { count: number; next: string | null; previous: string | null; results: T[] }
