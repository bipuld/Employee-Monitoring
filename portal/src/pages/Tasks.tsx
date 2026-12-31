import { ClipboardList, Columns3, Plus, Rows3, Search } from 'lucide-react'
import { useDeferredValue, useState } from 'react'

import { Progress, Meta, STATUS, TaskRow, isLate, useOpenTask } from '../components/Task'
import { Button, Empty, Loading, Pick, Trouble, Who } from '../components/ui'
import { me } from '../lib/api'
import { setStatus, usePeople, useTasks } from '../lib/queries'
import { newTask } from '../lib/store'
import { daysFromToday } from '../lib/time'
import type { Status, Task } from '../lib/types'

type Scope = 'mine' | 'sent' | 'all'
const COLUMNS: Status[] = ['todo', 'doing', 'blocked', 'done']

export function Tasks() {
  const user = me()!
  const [scope, setScope] = useState<Scope>(user.manages ? 'all' : 'mine')
  const [look, setLook] = useState<'list' | 'board'>(() => (localStorage.getItem('karya-tasks') === 'list' ? 'list' : 'board'))
  const [view, setView] = useState('open')
  const [person, setPerson] = useState('')
  const [text, setText] = useState('')
  const q = useDeferredValue(text.trim())
  const people = usePeople().data?.filter((p) => p.active) ?? []
  const { data, error, refetch } = useTasks({ scope, q, view: look === 'board' ? 'all' : view, assignee: scope === 'mine' ? '' : person })
  return (
    <div className={look === 'board' ? 'page page-wide' : 'page'}>
      <header className="page-head">
        <h1>Tasks</h1>
        <div className="head-tools">
          <Pick label="Look" value={look} onChange={(v) => { localStorage.setItem('karya-tasks', v); setLook(v) }} options={[{ value: 'board', label: 'Board', icon: Columns3 }, { value: 'list', label: 'List', icon: Rows3 }]} />
        </div>
      </header>
      <div className="filters">
        <Pick<Scope> label="Which tasks" value={scope} onChange={setScope} options={[{ value: 'mine', label: 'For me' }, { value: 'sent', label: 'I gave out' }, ...(user.manages ? [{ value: 'all' as const, label: 'Everyone' }] : [])]} />
        {look === 'list' && (
          <select className="input" aria-label="Show" value={view} onChange={(e) => setView(e.target.value)}>
            <option value="open">Open</option><option value="late">Late</option><option value="done">Done</option><option value="all">All</option>
          </select>
        )}
        {scope !== 'mine' && (
          <select className="input" aria-label="Person" value={person} onChange={(e) => setPerson(e.target.value)}>
            <option value="">Everyone</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        <label className="search"><Search size={16} /><input type="search" aria-label="Search tasks" placeholder="Search" value={text} onChange={(e) => setText(e.target.value)} /></label>
      </div>
      {error && !data ? <Trouble retry={() => void refetch()} /> : !data ? <Loading />
        : !data.length ? (
          <Empty icon={ClipboardList} title={q ? `Nothing found for "${q}"` : scope === 'sent' ? 'You have not given out any tasks' : 'No tasks here'}>
            {!q && <Button kind="main" icon={Plus} onClick={() => newTask()}>New task</Button>}
          </Empty>
        ) : look === 'board' ? <Board tasks={data} /> : <section className="list">{data.map((t) => <TaskRow key={t.id} task={t} />)}</section>}
    </div>
  )
}

export function Board({ tasks }: { tasks: Task[] }) {
  const open = useOpenTask()
  const [over, setOver] = useState<Status | ''>('')
  return (
    <div className="board">
      {COLUMNS.map((s) => {
        // Of what is done, the last week is enough here. The list has all of it.
        const here = tasks.filter((t) => t.status === s && (s !== 'done' || (t.done_at && daysFromToday(new Date(t.done_at)) > -7)))
        if (s === 'done') here.sort((a, b) => +new Date(b.done_at!) - +new Date(a.done_at!))
        return (
          <section
            key={s} className={`column ${over === s ? 'column-over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setOver(s) }} onDragLeave={() => setOver('')}
            onDrop={(e) => {
              e.preventDefault()
              setOver('')
              const task = tasks.find((t) => String(t.id) === e.dataTransfer.getData('text/plain'))
              if (task && task.status !== s) void setStatus(task, s)
            }}
          >
            <h2><i className={`dot dot-${s}`} />{STATUS[s]} <span>{here.length}</span></h2>
            {here.map((t) => (
              <article key={t.id} className={`card ${isLate(t) ? 'card-late' : ''} ${s === 'done' ? 'task-over' : ''}`} draggable={!t.group} onDragStart={(e) => e.dataTransfer.setData('text/plain', String(t.id))}>
                <button type="button" onClick={() => open(t.id)}>
                  <span className="task-title">{t.title}</span>
                  <Meta task={t} />
                </button>
                {t.group ? <span className="card-who"><Progress task={t} size={24} /> {t.parts_done} of {t.parts_all} done</span> : t.assignee ? <span className="card-who"><Who id={t.assignee} name={t.assignee_name} size={24} /> {t.assignee === me()?.id ? 'You' : t.assignee_name}</span> : <span className="card-who"><span className="tag">Waiting</span></span>}
              </article>
            ))}
            {!here.length && <p className="column-none">{s === 'done' ? 'Nothing finished this week' : 'Nothing here'}</p>}
          </section>
        )
      })}
    </div>
  )
}
