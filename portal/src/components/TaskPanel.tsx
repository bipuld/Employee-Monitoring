import { AlarmClock, CalendarClock, ClipboardCheck, Eye, Forward, Hand, Inbox, Lock, Pencil, Plus, Repeat, SendHorizontal, Trash2, UserRound, Users, X } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'

import { ApiError, me } from '../lib/api'
import { setStatus, useDesks, useDropTask, usePassOn, usePeople, useTask, useTaskAction } from '../lib/queries'
import { toast } from '../lib/store'
import { ago, clock, dueText } from '../lib/time'
import type { Part, Status, TaskDetail } from '../lib/types'
import { Approval } from './Approval'
import { Files } from './Files'
import { Priority, Progress, REPEAT, STATUS, isLate, useOpenTask } from './Task'
import { TaskForm } from './TaskForm'
import { Button, Empty, IconButton, Loading, Pick, Sheet, Trouble, Who } from './ui'

const TOLD: Record<string, string> = {
  created: 'made the task', assigned: 'gave it to', taken: 'took the task', passed: 'passed it on to', due: 'changed the time', edited: 'edited the task',
  todo: 'put it back to do', doing: 'started', blocked: 'marked it blocked', done: 'finished it', cancelled: 'cancelled it', seen: 'opened it', removed: 'took off',
  review: 'finished it, to be approved', accepted: 'accepted the work of', returned: 'sent it back to', file: 'added the file', file_off: 'removed the file',
}

export function TaskPanel() {
  const [params, set] = useSearchParams()
  const id = /^\d+$/.test(params.get('task') ?? '') ? Number(params.get('task')) : null
  const { data, error, refetch } = useTask(id)
  if (id === null) return null
  const close = () =>
    set((p) => {
      p.delete('task')
      return p
    })
  return (
    <Sheet key={id} title="Task" side onClose={close}>
      {data?.id === id ? <Inside task={data} close={close} />
        : error instanceof ApiError && error.status === 404 ? <Empty icon={Inbox} title="This task is not here">It was deleted, or it is no longer yours to see.</Empty>
        : error ? <Trouble retry={() => void refetch()} /> : <Loading />}
    </Sheet>
  )
}

function Fact({ icon: Icon, label, children, bad }: { icon: typeof AlarmClock; label: string; children: ReactNode; bad?: boolean }) {
  return (
    <div className={bad ? 'fact fact-bad' : 'fact'}>
      <Icon size={17} />
      <span>{label}</span>
      <b>{children}</b>
    </div>
  )
}

const moment = (iso: string) => `${new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${clock(new Date(iso))}`

/** Progress of each group member. */
function People({ task }: { task: TaskDetail }) {
  const open = useOpenTask()
  const rank = (p: Part) => (p.removed ? 9 : { review: -1, blocked: 0, todo: 1, doing: 2, done: 3, cancelled: 4 }[p.status]) - (p.status === 'todo' && !p.seen_at ? 0.5 : 0)
  const inside = task.parts.filter((p) => !p.removed)
  const says = (p: Part) =>
    p.removed ? 'Taken off' : p.status === 'done' && p.done_at ? `Finished ${moment(p.done_at)}` : p.status === 'review' ? 'Finished, to be approved' : p.status === 'blocked' ? 'Blocked, needs help' : p.status === 'cancelled' ? 'Cancelled'
      : p.status === 'doing' ? `Started${p.started_at ? ` ${moment(p.started_at)}` : ''}` : p.seen_at ? `Opened ${moment(p.seen_at)}, not started` : 'Has not opened it yet'
  return (
    <section>
      <div className="crowd">
        <Progress task={task} size={62} />
        <div><b>{task.parts_done} of {task.parts_all} finished</b><small>{inside.filter((p) => p.seen_at).length} have opened it, {inside.filter((p) => p.status === 'doing').length} working on it, {inside.filter((p) => p.status === 'blocked').length} blocked</small></div>
      </div>
      <div className="parts">
        {[...task.parts].sort((a, b) => rank(a) - rank(b)).map((p) => (
          <button key={p.id} type="button" className={p.removed ? 'part part-off' : 'part'} onClick={() => open(p.id)}>
            <Who id={p.person} name={p.name} size={34} />
            <span><b>{p.name || 'Someone who left'}</b><small className={p.status === 'blocked' && !p.removed ? 'bad' : ''}>{says(p)}</small></span>
            {p.steps_all > 0 && !p.removed && <small>{p.steps_done}/{p.steps_all} steps</small>}
            <i className={`dot dot-${p.status}`} />
          </button>
        ))}
      </div>
    </section>
  )
}

/** Send the task to another department or person, or hand it back. */
function PassOn({ task, done, gone }: { task: TaskDetail; done: () => void; gone: () => void }) {
  const [to, setTo] = useState('')
  const [note, setNote] = useState('')
  const pass = usePassOn()
  const desks = (useDesks().data ?? []).filter((d) => task.assignee || d.value !== task.desk)
  const people = (usePeople().data ?? []).filter((p) => p.active && p.id !== task.assignee)
  function send(e: FormEvent) {
    e.preventDefault()
    const [kind, value] = to.split(':')
    pass.mutate({ id: task.id, note: note.trim(), ...(kind === 'desk' ? { desk: value } : { assignee: Number(value) }) }, {
      onSuccess: (t) => { toast({ title: 'Passed on', body: task.title, tone: 'good' }); if (t) done(); else gone() },
    })
  }
  return (
    <form className="form" onSubmit={send}>
      <h4>Pass this task on</h4>
      <select className="input" aria-label="Pass on to" required autoFocus value={to} onChange={(e) => setTo(e.target.value)}>
        <option value="">Choose a department or a person</option>
        <optgroup label="Departments">{desks.map((d) => <option key={d.value} value={`desk:${d.value}`}>{d.value === task.desk ? `Back to ${d.label}` : d.label}</option>)}</optgroup>
        <optgroup label="People">{people.map((p) => <option key={p.id} value={`person:${p.id}`}>{p.name} ({p.role_name})</option>)}</optgroup>
      </select>
      <input className="input" aria-label="Note" placeholder="What should they know? (optional)" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
      <footer><Button onClick={done}>Keep it</Button><Button kind="main" type="submit" icon={Forward} busy={pass.isPending}>Pass on</Button></footer>
    </form>
  )
}

function Inside({ task, close }: { task: TaskDetail; close: () => void }) {
  const [editing, setEditing] = useState(false)
  const [passing, setPassing] = useState(false)
  const [sure, setSure] = useState(false)
  const [step, setStep] = useState('')
  const [comment, setComment] = useState('')
  const act = useTaskAction()
  const drop = useDropTask()
  const user = me()!
  const open = useOpenTask()
  const part = !!task.part_of
  const mine = part ? task.assignee === user.id && !task.removed : task.may_work
  const closed = task.status === 'review' || (task.status === 'done' && task.approval && (!task.may_approve || task.assignee !== user.id))
  const maySteps = task.group ? task.may_edit : !part && task.may_work
  const mayTake = !!task.desk && !task.assignee && (task.desk === user.role || user.manages) && task.status !== 'done' && task.status !== 'review' && task.status !== 'cancelled'

  function addStep(e: FormEvent) {
    e.preventDefault()
    if (!step.trim()) return
    act.mutate({ id: task.id, path: 'steps', body: { text: step.trim() } }, { onSuccess: () => setStep('') })
  }
  function send(e: FormEvent) {
    e.preventDefault()
    if (!comment.trim()) return
    act.mutate({ id: task.id, path: 'comments', body: { text: comment.trim() } }, { onSuccess: () => setComment('') })
  }

  return (
    <div className="panel">
      <h3 className="panel-title">{task.title}</h3>
      <Priority value={task.priority} />
      {mayTake && <Button kind="main" icon={Hand} busy={act.isPending} onClick={() => act.mutate({ id: task.id, path: 'take' })}>Take this task</Button>}
      {part && (user.manages || task.created_by === user.id) && <Button icon={Users} onClick={() => open(task.part_of!)}>See the whole group</Button>}
      {task.removed && <p className="note">{task.assignee === user.id ? 'You were taken off this task.' : `${task.assignee_name} was taken off this task.`}</p>}
      {part && !mine && !task.removed && <p className="note">This is the part of {task.assignee_name}, {STATUS[task.status].toLowerCase()}. Everyone finishes their own part.</p>}
      {!part && !mine && <p className="note">{task.assignee_name} has this task. You can follow it and write a comment.</p>}
      {task.group && <People task={task} />}
      {!task.group && <Approval key={task.status} task={task} />}
      {!task.group && mine && !closed && !(part && task.status === 'cancelled') && (task.status !== 'cancelled' || task.may_edit) && <Pick<Status>
        label="Status" value={task.status} onChange={(s) => s !== task.status && void setStatus(task, s)}
        options={(['todo', 'doing', 'blocked', 'done'] as const).map((value) => ({ value, label: STATUS[value] }))}
      />}
      {task.status === 'cancelled' && <div className="note">This task was cancelled.{task.may_edit && !task.group && ' Choose a status to bring it back.'}{task.may_edit && task.group && <> <Button small onClick={() => void setStatus(task, 'todo')}>Bring it back</Button></>}</div>}

      {task.may_pass && (passing ? <PassOn task={task} done={() => setPassing(false)} gone={close} /> : <Button icon={Forward} onClick={() => setPassing(true)}>Pass on</Button>)}

      <section className="facts">
        <Fact icon={CalendarClock} label="Due" bad={isLate(task)}>{task.due_at ? `${isLate(task) ? 'Late, ' : ''}${dueText(task.due_at)}` : 'No date'}</Fact>
        <Fact icon={AlarmClock} label="Alarm">{task.alarm === 'ringing' ? 'Ringing now' : task.alarm === 'set' && task.alarm_at ? dueText(task.alarm_at) : 'Off'}</Fact>
        {task.repeat !== 'none' && <Fact icon={Repeat} label="Repeat">{REPEAT[task.repeat]}</Fact>}
        {task.desk && <Fact icon={Inbox} label="Department">{task.desk_name}</Fact>}
        {task.group ? <Fact icon={Users} label="For">{task.everyone ? `All staff, ${task.parts_all}` : `${task.parts_all} people`}</Fact> : <Fact icon={UserRound} label="Does it">{task.assignee ? (task.assignee === user.id ? 'You' : task.assignee_name) : 'Nobody has taken it yet'}</Fact>}
        {!task.group && !!task.assignee && task.assignee !== task.created_by && task.assignee !== user.id && <Fact icon={Eye} label="Opened">{task.seen_at ? moment(task.seen_at) : 'Not yet'}</Fact>}
        <Fact icon={UserRound} label="Made by">{task.created_by === user.id ? 'You' : task.created_by_name || 'Someone who left'}</Fact>
        {task.approval && <Fact icon={ClipboardCheck} label="Approval">{task.created_by === user.id ? 'You accept the work' : `${task.created_by_name || 'A manager'} accepts the work`}</Fact>}
        {task.private && <Fact icon={Lock} label="Private">Only you can see it</Fact>}
      </section>

      {task.notes && <p className="panel-notes">{task.notes}</p>}

      <section>
        <h4>Steps {task.steps.length > 0 && !task.group && <small>{task.steps.filter((s) => s.done).length} of {task.steps.length}</small>}</h4>
        {task.steps.map((s) => (
          <div key={s.id} className="step">
            <label>
              <input type="checkbox" checked={s.done} hidden={task.group} disabled={!mine} onChange={() => act.mutate({ id: task.id, path: `steps/${s.id}`, method: 'PATCH', body: { done: !s.done } })} />
              <span>{s.text}</span>
            </label>
            {maySteps && <IconButton icon={X} size={15} label={`Remove step: ${s.text}`} onClick={() => act.mutate({ id: task.id, path: `steps/${s.id}`, method: 'DELETE' })} />}
          </div>
        ))}
        {maySteps && <form className="joined" onSubmit={addStep}>
          <input className="input" aria-label="New step" placeholder="Add a step" maxLength={200} value={step} onChange={(e) => setStep(e.target.value)} />
          <IconButton icon={Plus} label="Add step" type="submit" />
        </form>}
      </section>

      <Files task={task} />

      <section>
        <h4>Comments</h4>
        {task.comments.map((c) => (
          <div key={c.id} className="comment">
            <Who id={c.author} name={c.author_name} size={30} />
            <div>
              <p><b>{c.author_name}</b> <time>{ago(c.created_at)}</time></p>
              <p>{c.text}</p>
            </div>
          </div>
        ))}
        <form className="joined" onSubmit={send}>
          <input className="input" aria-label="Comment" placeholder="Write a comment" maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />
          <IconButton icon={SendHorizontal} label="Send comment" type="submit" />
        </form>
      </section>

      <details className="history">
        <summary>History</summary>
        {task.events.map((e) => (
          <p key={e.id}>
            <time>{new Date(e.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, {clock(new Date(e.at))}</time>
            {e.what === 'created' && e.detail === 'repeat' ? 'Repeated from the one before' : e.what === 'all_done' ? 'Everyone has finished' : `${e.actor_name || 'Staff Management System'} ${TOLD[e.what] ?? e.what}${e.detail ? ` ${e.detail}` : ''}`}
          </p>
        ))}
      </details>

      {task.may_edit && (
        <footer className="panel-foot">
          {sure ? (
            <>
              <span>{task.group ? `Delete it for all ${task.parts_all} people?` : 'Delete this task for everyone?'}</span>
              <Button small onClick={() => setSure(false)}>Keep it</Button>
              <Button small kind="bad" busy={drop.isPending} onClick={() => drop.mutate(task.id, { onSuccess: close })}>Delete task</Button>
            </>
          ) : (
            <>
              <Button small icon={Pencil} onClick={() => setEditing(true)}>Edit</Button>
              {task.status !== 'cancelled' && task.status !== 'done' && <Button small onClick={() => void setStatus(task, 'cancelled')}>Cancel task</Button>}
              <Button small kind="quiet" icon={Trash2} onClick={() => setSure(true)}>Delete</Button>
            </>
          )}
        </footer>
      )}
      {editing && <TaskForm task={task} onClose={() => setEditing(false)} />}
    </div>
  )
}
