import { AlarmClock, Ban, Check, CircleDot, Flag, Hourglass, Inbox, ListChecks, Lock, MessageSquare, Paperclip, Repeat as RepeatIcon, Undo2, Users } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'

import { me } from '../lib/api'
import { setStatus } from '../lib/queries'
import { anyTime, clock, dueText } from '../lib/time'
import type { Repeat, Status, Task } from '../lib/types'
import { Who } from './ui'

export const STATUS: Record<Status, string> = { todo: 'To do', doing: 'In progress', blocked: 'Blocked', review: 'To approve', done: 'Done', cancelled: 'Cancelled' }
export const PRIORITY = ['Low', 'Normal', 'High', 'Urgent'] as const
export const REPEAT: Record<Repeat, string> = { none: 'Does not repeat', daily: 'Every day', weekdays: 'Every working day', weekly: 'Every week', monthly: 'Every month' }
export const finished = (t: Task) => t.status === 'done' || t.status === 'cancelled'
export const isLate = (t: Task) => !finished(t) && t.status !== 'review' && !!t.due_at && new Date(t.due_at) < new Date()

/** The open task is stored in the URL, so it can be linked and closed with Back. */
export function useOpenTask() {
  const [, set] = useSearchParams()
  return (id: number) =>
    set((p) => {
      p.set('task', String(id))
      return p
    })
}

export function Tick({ task }: { task: Task }) {
  const done = task.status === 'done'
  // Group tasks complete automatically when all members are done.
  if (task.group) return <Progress task={task} />
  if (task.removed) return <span className="tick tick-off"><Ban size={13} /></span>
  // Waiting work is answered inside the task, where it can be checked first.
  if (task.status === 'review') return <span className="tick tick-review" title="Waiting for approval"><Hourglass size={13} /></span>
  return (
    <button
      type="button"
      className={`tick tick-${task.status}`}
      disabled={task.may_work === false || (done && task.approval && !task.may_approve)}
      aria-label={done ? `Reopen: ${task.title}` : `Mark as done: ${task.title}`}
      onClick={(e) => {
        e.stopPropagation()
        void setStatus(task, done ? 'todo' : 'done')
      }}
    >
      {done && <Check size={15} strokeWidth={3} />}
      {task.status === 'doing' && <CircleDot size={13} />}
      {task.status === 'blocked' && <Ban size={13} />}
    </button>
  )
}

export const Progress = ({ task, size = 32 }: { task: Task; size?: number }) => (
  <span className={`progress ${task.status === 'blocked' ? 'progress-bad' : ''}`} style={{ width: size, height: size, ['--part' as string]: task.parts_all ? task.parts_done / task.parts_all : 0 }} role="img" aria-label={`${task.parts_done} of ${task.parts_all} people have finished`}>
    {task.status === 'done' ? <Check size={size / 2} strokeWidth={3} /> : <Users size={size * 0.44} />}
  </span>
)

export function Priority({ value }: { value: number }) {
  if (value < 2) return null
  return (
    <span className={value === 3 ? 'meta meta-bad' : 'meta meta-strong'}>
      <Flag size={13} fill="currentColor" /> {PRIORITY[value]}
    </span>
  )
}

export function Meta({ task, time = true }: { task: Task; time?: boolean }) {
  const late = isLate(task)
  return (
    <div className="metas">
      {late && !time && <span className="meta meta-bad">Late</span>}
      {time && task.due_at && <span className={late ? 'meta meta-bad' : 'meta'}>{late ? 'Late, ' : ''}{dueText(task.due_at)}</span>}
      <Priority value={task.priority} />
      {task.status === 'blocked' && <span className="meta meta-strong">Blocked</span>}
      {task.status === 'review' && <span className="meta meta-wait">{task.may_approve ? 'Waits for your approval' : 'Waiting for approval'}</span>}
      {!!task.sent_back && !finished(task) && task.status !== 'review' && <span className="meta meta-bad"><Undo2 size={13} /> Sent back</span>}
      {task.status === 'cancelled' && <span className="meta">Cancelled</span>}
      {task.alarm !== 'off' && task.alarm_at && <span className="meta" title="Alarm"><AlarmClock size={13} /> {clock(new Date(task.alarm_at))}</span>}
      {task.repeat !== 'none' && <span className="meta" title={REPEAT[task.repeat]}><RepeatIcon size={13} /> {{ none: '', daily: 'Daily', weekdays: 'Working days', weekly: 'Weekly', monthly: 'Monthly' }[task.repeat]}</span>}
      {task.steps_all > 0 && <span className="meta"><ListChecks size={13} /> {task.steps_done}/{task.steps_all}</span>}
      {task.files_all > 0 && <span className="meta" title="Files"><Paperclip size={13} /> {task.files_all}</span>}
      {task.comments_all > 0 && <span className="meta"><MessageSquare size={13} /> {task.comments_all}</span>}
      {task.group && <span className="meta meta-strong"><Users size={13} /> {task.parts_done} of {task.parts_all} {task.everyone ? 'staff ' : ''}done</span>}
      {task.part_of && <span className="meta"><Users size={13} /> Group task</span>}
      {task.desk && <span className="meta"><Inbox size={13} /> {task.desk_name}</span>}
      {task.private && <span className="meta"><Lock size={13} /> Private</span>}
      {task.created_by !== me()?.id && task.assignee === me()?.id && <span className="meta">from {task.created_by_name || 'someone who left'}</span>}
    </div>
  )
}

export function TaskRow({ task, time = true }: { task: Task; time?: boolean }) {
  const open = useOpenTask()
  return (
    <div className={`task ${finished(task) ? 'task-over' : ''}`}>
      <Tick task={task} />
      <button type="button" className="task-main" onClick={() => open(task.id)}>
        <span className="task-title">{task.title}</span>
        <Meta task={task} time={time} />
      </button>
      {task.assignee ? (
        task.assignee !== me()?.id && <span title={task.assignee_name}><Who id={task.assignee} name={task.assignee_name} size={28} /></span>
      ) : (
        !task.group && <span className="tag">Waiting</span>
      )}
    </div>
  )
}

export const hourOf = (t: Task) => (t.due_at && !anyTime(new Date(t.due_at)) ? clock(new Date(t.due_at)) : '')
