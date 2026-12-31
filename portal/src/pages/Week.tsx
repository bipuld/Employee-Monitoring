import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { useState } from 'react'

import { Meta, Tick, finished, hourOf, isLate, useOpenTask } from '../components/Task'
import { Button, IconButton, Loading, Pick, Trouble, Who } from '../components/ui'
import { me } from '../lib/api'
import { MONTHS_NE, digits, toBs } from '../lib/bs'
import { useEditTask, useTasks } from '../lib/queries'
import { newTask, toast } from '../lib/store'
import { addDays, anyTime, daysFromToday, isoDay, startOfDay } from '../lib/time'
import type { Task } from '../lib/types'

/** Sunday in Nepal and the United States, Monday elsewhere, as on the server. */
function firstOfWeek(d: Date, country: string) {
  const back = country === 'NP' || country === 'US' ? d.getDay() : (d.getDay() + 6) % 7
  return addDays(startOfDay(d), -back)
}

const nepaliDay = (iso: string) => {
  const b = toBs(iso)
  return b && `${MONTHS_NE[b.month - 1]} ${digits(b.day)}`
}

export function Week() {
  const user = me()!
  const [first, setFirst] = useState(() => firstOfWeek(new Date(), user.country))
  const [scope, setScope] = useState<'mine' | 'all'>('mine')
  const [over, setOver] = useState('')
  const { data, error, refetch } = useTasks({ view: 'week', scope, start: isoDay(first) })
  const edit = useEditTask()
  const open = useOpenTask()
  const days = Array.from({ length: 7 }, (_, i) => addDays(first, i))
  const last = days[6]
  const thisWeek = daysFromToday(first) <= 0 && daysFromToday(last) >= 0

  function drop(task: Task, day: Date) {
    const old = new Date(task.due_at!)
    if (isoDay(old) === isoDay(day)) return
    const due = new Date(day.getFullYear(), day.getMonth(), day.getDate(), old.getHours(), old.getMinutes())
    edit.mutate({ id: task.id, due_at: due.toISOString() }, { onError: () => toast({ title: 'Only the person who made this task, or a manager, can move it.', tone: 'bad' }) })
  }
  const month = (d: Date) => d.toLocaleDateString('en-GB', { month: 'long' })
  return (
    <div className="page page-wide">
      <header className="page-head">
        <div>
          <p className="over">{month(first) === month(last) ? `${month(first)} ${last.getFullYear()}` : `${month(first)} to ${month(last)} ${last.getFullYear()}`}</p>
          <h1>Week</h1>
        </div>
        <div className="head-tools">
          {user.manages && <Pick label="Whose tasks" value={scope} onChange={setScope} options={[{ value: 'mine', label: 'Mine' }, { value: 'all', label: 'Everyone' }]} />}
          <IconButton icon={ChevronLeft} label="Week before" onClick={() => setFirst(addDays(first, -7))} />
          <Button small disabled={thisWeek} onClick={() => setFirst(firstOfWeek(new Date(), user.country))}>This week</Button>
          <IconButton icon={ChevronRight} label="Week after" onClick={() => setFirst(addDays(first, 7))} />
        </div>
      </header>
      {error && !data ? <Trouble retry={() => void refetch()} /> : !data ? <Loading /> : (
        <div className="week">
          {days.map((d) => {
            const key = isoDay(d)
            const tasks = data.filter((t) => t.due_at && isoDay(new Date(t.due_at)) === key).sort((a, b) => +new Date(a.due_at!) - +new Date(b.due_at!))
            const left = tasks.filter((t) => !finished(t)).length
            const n = daysFromToday(d)
            return (
              <section
                key={key} className={`week-day ${n === 0 ? 'week-today' : ''} ${n < 0 ? 'week-past' : ''} ${over === key ? 'week-over' : ''}`}
                onDragOver={(e) => { e.preventDefault(); setOver(key) }} onDragLeave={() => setOver('')}
                onDrop={(e) => {
                  e.preventDefault()
                  setOver('')
                  const task = data.find((t) => String(t.id) === e.dataTransfer.getData('text/plain'))
                  if (task) drop(task, d)
                }}
              >
                <header>
                  <h2>{d.toLocaleDateString('en-GB', { weekday: 'short' })} <b>{d.getDate()}</b>{user.country === 'NP' && <small lang="ne">{nepaliDay(key)}</small>}</h2>
                  <span>{left > 0 ? `${left} open` : tasks.length ? 'done' : ''}</span>
                </header>
                {tasks.map((t) => (
                  <article key={t.id} className={`mini ${finished(t) ? 'task-over' : ''} ${isLate(t) ? 'mini-late' : ''}`} draggable={t.may_edit} onDragStart={(e) => e.dataTransfer.setData('text/plain', String(t.id))}>
                    <Tick task={t} />
                    <button type="button" onClick={() => open(t.id)}>
                      {!anyTime(new Date(t.due_at!)) && <time>{hourOf(t)}</time>}
                      <span className="task-title">{t.title}</span>
                      <Meta task={{ ...t, repeat: 'none', alarm: 'off' }} time={false} />
                    </button>
                    {scope === 'all' && t.assignee && <span title={t.assignee_name}><Who id={t.assignee} name={t.assignee_name} size={22} /></span>}
                  </article>
                ))}
                <button
                  type="button" className="week-add" aria-label={`Add a task on ${d.toLocaleDateString('en-GB', { weekday: 'long' })}`}
                  onClick={() => newTask({ due_at: new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59).toISOString() })}
                ><Plus size={16} /></button>
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}
