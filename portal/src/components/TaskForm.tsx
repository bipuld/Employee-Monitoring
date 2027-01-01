import { Check, Inbox, Plus, Sparkles, User as UserIcon, UserRound, Users, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import { ApiError, api, me, problem } from '../lib/api'
import { bsText } from '../lib/bs'
import { addFile, draftTask, useAddTask, useAi, useDesks, useEditTask, usePeople } from '../lib/queries'
import { toast, useNewTask } from '../lib/store'
import { addDays, at, isoDay, timeOf } from '../lib/time'
import type { Repeat, Task, TaskDetail, TaskInput } from '../lib/types'
import { Chosen, PickFiles } from './Files'
import { PRIORITY, REPEAT } from './Task'
import { PhotoTask, Speak } from './Speak'
import { Button, Field, IconButton, Pick, Sheet, Switch, TextField, Who } from './ui'

const ALARMS = [[0, 'At the time'], [5, '5 minutes before'], [10, '10 minutes before'], [15, '15 minutes before'], [30, '30 minutes before'], [60, '1 hour before'], [1440, '1 day before']] as const

export function NewTaskSheet() {
  const start = useNewTask((s) => s.start)
  return start && <TaskForm start={start} onClose={() => useNewTask.setState({ start: null })} />
}

type Pick2 = { parts: TaskDetail['parts'] }
type To = 'me' | 'person' | 'group' | 'desk'
const toOf = (from: Partial<TaskInput>, mine: number): To => (from.everyone || (from.people?.length ?? 0) > 1 ? 'group' : from.assignee && from.assignee !== mine ? 'person' : from.desk ? 'desk' : 'me')

export function TaskForm({ task, start = {}, onClose }: { task?: Task & Partial<Pick2>; start?: Partial<TaskInput>; onClose: () => void }) {
  const from: Partial<TaskInput> = task ? { ...task, steps: undefined, people: task.parts?.filter((p) => !p.removed && p.person).map((p) => p.person!) } : start
  const due = from.due_at ? new Date(from.due_at) : null
  const user = me()!
  const [title, setTitle] = useState(from.title ?? '')
  const [notes, setNotes] = useState(from.notes ?? '')
  const [to, setTo] = useState<To>(task?.group ? 'group' : toOf(from, user.id))
  const [everyone, setEveryone] = useState(from.everyone ?? false)
  const [some, setSome] = useState<number[]>(from.people ?? [])
  const [person, setPerson] = useState(from.assignee && from.assignee !== user.id ? String(from.assignee) : '')
  const [desk, setDesk] = useState(from.desk ?? '')
  const [day, setDay] = useState(due ? isoDay(due) : '')
  const [time, setTime] = useState(due ? timeOf(due) : '')
  const [alarm, setAlarm] = useState(from.alarm_before ?? -1)
  const [repeat, setRepeat] = useState<Repeat>(from.repeat ?? 'none')
  const [priority, setPriority] = useState<number>(from.priority ?? 1)
  const [secret, setSecret] = useState(from.private ?? false)
  const [steps, setSteps] = useState<string[]>(from.steps ?? [])
  const [step, setStep] = useState('')
  const [approval, setApproval] = useState(from.approval ?? false)
  const [files, setFiles] = useState<File[]>([])
  const [sending, setSending] = useState(false)
  const people = usePeople().data?.filter((p) => p.active && p.id !== user.id) ?? []
  const desks = useDesks().data ?? []
  const add = useAddTask()
  const edit = useEditTask()
  const work = task ? edit : add
  const [missing, setMissing] = useState('')
  const wrong = (field: string) => (work.error instanceof ApiError ? work.error.field(field) : undefined)

  function when(d: Date, clock: string) {
    setDay(isoDay(d))
    setTime(clock)
  }
  const ai = useAi()
  const [words, setWords] = useState('')
  const [thinking, setThinking] = useState('')
  /** Fill the form with the assistant's suggestion, for review before saving. */
  function fill(d: Partial<TaskInput>) {
    const at = d.due_at ? new Date(d.due_at) : null
    setTitle(d.title ?? '')
    setNotes(d.notes ?? '')
    setTo(toOf(d, user.id))
    setPerson(d.assignee && d.assignee !== user.id ? String(d.assignee) : '')
    setEveryone(!!d.everyone)
    setSome(d.people ?? [])
    setDesk(d.desk ?? '')
    setDay(at ? isoDay(at) : '')
    setTime(at ? timeOf(at) : '')
    setAlarm(d.alarm_before ?? -1)
    setPriority(d.priority ?? 1)
    setSteps(d.steps ?? [])
  }
  async function ask(what: 'task' | 'steps', said = words) {
    setThinking(what)
    try {
      if (what === 'task') fill(await draftTask(said.trim()))
      else setSteps((await api<{ steps: string[] }>('/api/ai/steps/', { method: 'POST', body: { title: title.trim(), notes }, wait: 90000 })).steps)
    } catch (e) {
      toast({ title: problem(e), tone: 'bad' })
    }
    setThinking('')
  }
  function save(e: FormEvent) {
    e.preventDefault()
    if (to === 'person' && !person) return setMissing('Choose who should do it.')
    if (to === 'group' && !everyone && !some.length) return setMissing('Choose at least one person.')
    if (to === 'desk' && !desk) return setMissing('Choose a department.')
    setMissing('')
    const more = step.trim() ? [...steps, step.trim()] : steps
    const body: TaskInput = {
      title: title.trim(), notes: notes.trim(), priority, repeat: day ? repeat : 'none',
      due_at: day ? at(day, time).toISOString() : null,
      alarm_before: day && time && alarm >= 0 ? alarm : null,
      private: to === 'me' && secret,
      // Work of one's own keeps the setting of whoever gave it.
      approval: to === 'me' ? approval && !!task && !secret : approval,
      desk: to === 'desk' ? desk : '',
      // Keep the current assignee unless the department changed.
      assignee: to === 'me' ? user.id : to === 'person' ? +person : to === 'desk' && task?.desk === desk ? task.assignee : null,
      ...(to === 'group' && (everyone ? { everyone } : { people: some })),
      ...(!task && more.length ? { steps: more } : {}),
    }
    if (task) edit.mutate({ id: task.id, ...body }, { onSuccess: onClose })
    else {
      add.mutate(body, {
        onSuccess: async (t) => {
          setSending(true)
          for (const file of files) await addFile(t.id, file)
          onClose()
        },
      })
    }
  }

  const today = new Date()
  return (
    <Sheet title={task ? 'Edit task' : 'New task'} onClose={onClose} wide>
      <form onSubmit={save} className="form">
        {!task && ai && (
          <div className="ask-ai">
            <Sparkles size={17} />
            <input aria-label="Describe the task in your own words" placeholder="Say it in your own words: tell all staff to read the refund rules by Friday 5pm" value={words} maxLength={2000} onChange={(e) => setWords(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (words.trim()) void ask('task') } }} />
            <Speak names label="Say the task" disabled={!!thinking} done={(said) => { setWords(said); return ask('task', said) }} />
            <PhotoTask disabled={!!thinking} done={fill} />
            <Button small busy={thinking === 'task'} disabled={!words.trim() || !!thinking} onClick={() => void ask('task')}>Fill in</Button>
          </div>
        )}
        <TextField label="What needs to be done" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required autoFocus error={wrong('title')} placeholder="Reissue the Doha ticket for Mrs. Karki" />

        <div className="field">
          <span className="label">Who does it</span>
          {!task?.group && (
            <Pick<To>
              label="Who does it" value={to} onChange={(v) => { setTo(v); setMissing('') }}
              options={[
                { value: 'me', label: 'Me', icon: UserIcon }, { value: 'person', label: 'One person', icon: UserRound },
                ...(user.manages && !task ? [{ value: 'group' as const, label: 'Group or all staff', icon: Users }] : []), { value: 'desk', label: 'A department', icon: Inbox },
              ]}
            />
          )}
          {to === 'group' && (
            <div className="people-pick">
              <Switch label="All staff" hint={`${people.length} people, and everyone who joins while it is open`} on={everyone} onChange={(on) => { setEveryone(on); setMissing('') }} />
              {!everyone && people.map((p) => {
                const on = some.includes(p.id)
                return (
                  <button key={p.id} type="button" role="checkbox" aria-checked={on} className={on ? 'on' : ''} onClick={() => { setSome(on ? some.filter((i) => i !== p.id) : [...some, p.id]); setMissing('') }}>
                    <Who id={p.id} name={p.name} size={32} /><span><b>{p.name}</b><small>{p.role_name}</small></span><i>{on && <Check size={14} strokeWidth={3} />}</i>
                  </button>
                )
              })}
              <p className="field-hint">{everyone ? 'Everyone' : some.length === 1 ? 'This person' : `Each of the ${some.length || ''} people`} gets a notification and a part of their own. You see who has opened, started and finished it.</p>
            </div>
          )}
          {to === 'person' && (
            <select className="input" aria-label="Colleague" value={person} onChange={(e) => setPerson(e.target.value)}>
              <option value="">Choose a colleague</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.role_name})</option>)}
            </select>
          )}
          {to === 'desk' && (
            <>
              <select className="input" aria-label="Department" value={desk} onChange={(e) => setDesk(e.target.value)}>
                <option value="">Choose a department</option>
                {desks.map((d) => <option key={d.value} value={d.value}>{d.label} ({d.people === 1 ? '1 person' : `${d.people} people`}, {d.open} open)</option>)}
              </select>
              <p className="field-hint">Everyone in the department sees it. The first one to take it does it.</p>
            </>
          )}
          {to !== 'me' && <Switch label="Needs approval" hint="When it is done, you or a manager accept the work or send it back" on={approval} onChange={setApproval} />}
          {to === 'me' && <Switch label="Private" hint="Hidden from everyone, managers too" on={secret} onChange={setSecret} />}
          {(missing || ['assignee', 'private', 'people', 'approval'].some(wrong)) && <p className="field-error" role="alert">{missing || wrong('assignee') || wrong('private') || wrong('people') || wrong('approval')}</p>}
        </div>

        <div className="field">
          <span className="label">When</span>
          <div className="chips">
            <button type="button" className="chip" onClick={() => when(today, '')}>Today</button>
            <button type="button" className="chip" onClick={() => when(addDays(today, 1), '09:00')}>Tomorrow 09:00</button>
            <button type="button" className="chip" onClick={() => when(addDays(today, 7), '09:00')}>In a week</button>
            {day && <button type="button" className="chip" onClick={() => { setDay(''); setTime('') }}>No date</button>}
          </div>
          <div className="two">
            <input className="input" type="date" aria-label="Day" value={day} onChange={(e) => setDay(e.target.value)} />
            <input className="input" type="time" aria-label="Time" value={time} disabled={!day} onChange={(e) => setTime(e.target.value)} />
          </div>
          {day && me()?.country === 'NP' && <p className="field-hint" lang="ne">{bsText(day, true)}</p>}
          {wrong('due_at') && <p className="field-error" role="alert">{wrong('due_at')}</p>}
        </div>

        <div className="two">
          <Field label="Alarm" hint={day && time ? undefined : 'Set a day and a time first.'}>
            {(id) => (
              <select id={id} className="input" value={alarm} disabled={!day || !time} onChange={(e) => setAlarm(+e.target.value)}>
                <option value={-1}>No alarm</option>
                {ALARMS.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
              </select>
            )}
          </Field>
          <Field label="Repeat">
            {(id) => (
              <select id={id} className="input" value={repeat} disabled={!day} onChange={(e) => setRepeat(e.target.value as Repeat)}>
                {Object.entries(REPEAT).map(([v, text]) => <option key={v} value={v}>{text}</option>)}
              </select>
            )}
          </Field>
        </div>

        <div className="field">
          <span className="label">Priority</span>
          <Pick label="Priority" value={priority} onChange={setPriority} options={PRIORITY.map((label, value) => ({ value, label }))} />
        </div>

        <Field label="Notes">{(id) => <textarea id={id} className="input" rows={3} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>

        {!task && (
          <Field label="Steps">
            {(id) => (
              <>
                {ai && !!title.trim() && !steps.length && <Button small icon={Sparkles} className="self-start" busy={thinking === 'steps'} disabled={!!thinking} onClick={() => void ask('steps')}>Suggest steps</Button>}
                {steps.map((s, i) => (
                  <div key={i} className="step-line">
                    <span>{s}</span>
                    <IconButton icon={X} size={15} label={`Remove step: ${s}`} onClick={() => setSteps(steps.filter((_, n) => n !== i))} />
                  </div>
                ))}
                <div className="joined">
                  <input
                    id={id} className="input" value={step} maxLength={200} placeholder="Add a step" onChange={(e) => setStep(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' || !step.trim()) return
                      e.preventDefault()
                      setSteps([...steps, step.trim()])
                      setStep('')
                    }}
                  />
                  <IconButton icon={Plus} label="Add step" onClick={() => { if (step.trim()) { setSteps([...steps, step.trim()]); setStep('') } }} />
                </div>
              </>
            )}
          </Field>
        )}

        {!task && (
          <div className="field">
            <span className="label">Files</span>
            <Chosen files={files} drop={(n) => setFiles(files.filter((_, i) => i !== n))} />
            <PickFiles add={(more) => setFiles([...files, ...more].slice(0, 20))}>Add files</PickFiles>
          </div>
        )}

        {work.isError && !['title', 'assignee', 'private', 'people', 'approval', 'due_at'].some(wrong) && <p className="field-error" role="alert">{problem(work.error)}</p>}
        <footer>
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="main" type="submit" busy={work.isPending || sending}>{task ? 'Save changes' : to === 'me' ? 'Add task' : 'Send task'}</Button>
        </footer>
      </form>
    </Sheet>
  )
}
