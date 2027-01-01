import { AlarmClock, BadgeCheck, Ban, ClipboardCheck, Paperclip, CalendarDays, CalendarPlus, BellOff, CheckCheck, CircleCheck, Clock, Inbox, ListTodo, Mail, MessageSquare, PenLine, PhoneMissed, UserMinus, UserPlus, Users, type LucideIcon, Forward, Hand, Undo2 } from 'lucide-react'
import { useNavigate } from 'react-router-dom'

import { useOpenTask } from '../components/Task'
import { Button, Empty, Loading, Trouble } from '../components/ui'
import { post } from '../lib/api'
import { again, useNotices } from '../lib/queries'
import { ago } from '../lib/time'
import type { Notice } from '../lib/types'

const ICON: Record<string, LucideIcon> = {
  task_new: ListTodo, task_desk: Inbox, task_changed: PenLine, task_done: CircleCheck, task_comment: MessageSquare, task_alarm: AlarmClock, task_late: Clock, missed_call: PhoneMissed, joined: UserPlus,
  task_blocked: Ban, task_all: Users, task_removed: UserMinus, task_taken: Hand, task_passed: Forward, task_back: Undo2, task_review: ClipboardCheck, task_ok: BadgeCheck, task_return: Undo2, task_file: Paperclip, mail_new: Mail, event_new: CalendarPlus, event_soon: CalendarDays,
}

export function Notices() {
  const { data, error, refetch } = useNotices()
  const open = useOpenTask()
  const navigate = useNavigate()
  const read = (ids?: number[]) => void post('/api/notifications/', ids && { ids }).then(() => again('notices'), () => undefined)
  function go(n: Notice) {
    if (!n.read_at) read([n.id])
    if (n.day) void navigate(`/calendar?day=${n.day}`)
    else if (n.kind === 'mail_new') void navigate('/mail')
    else if (n.task) open(n.task)
    else if (n.person) void navigate(`/messages/direct-${n.person}`)
  }
  return (
    <div className="page page-narrow">
      <header className="page-head">
        <h1>Notifications</h1>
        {!!data?.unread && <Button small icon={CheckCheck} onClick={() => read()}>Mark all as read</Button>}
      </header>
      {error && !data ? <Trouble retry={() => void refetch()} /> : !data ? <Loading /> : !data.results.length ? <Empty icon={BellOff} title="No notifications yet">New tasks, comments, alarms and missed calls show up here.</Empty> : (
        <section className="list">
          {data.results.map((n) => {
            const Icon = ICON[n.kind] ?? ListTodo
            return (
              <button key={n.id} type="button" className={n.read_at ? 'notice' : 'notice notice-new'} onClick={() => go(n)}>
                <span className={`notice-icon ${n.kind === 'task_late' || n.kind === 'missed_call' || n.kind === 'task_blocked' ? 'notice-bad' : ''}`}><Icon size={18} /></span>
                <span><b>{n.title}</b><span>{n.body}</span></span>
                <time>{ago(n.created_at)}</time>
              </button>
            )
          })}
        </section>
      )}
    </div>
  )
}
