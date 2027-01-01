import { ArrowUp, SunMedium } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'

import { ToApprove } from '../components/Approval'
import { Hero } from '../components/Hero'
import { TaskRow, finished, hourOf, isLate } from '../components/Task'
import { AskPermit, isIphone } from '../components/Iphone'
import { PhotoTask, Speak } from '../components/Speak'
import { Empty, Loading, Trouble } from '../components/ui'
import { me, problem } from '../lib/api'
import { draftTask, useAddTask, useSummary, useTasks } from '../lib/queries'
import { newTask, toast } from '../lib/store'
import { anyTime, clock, daysFromToday, dueText, readWhen } from '../lib/time'
import type { Task } from '../lib/types'

/** Quick add: "Call Qatar Airways tomorrow 5pm" sets the due date and an alarm. */
function QuickAdd() {
  const [text, setText] = useState('')
  const [ring, setRing] = useState(true)
  const add = useAddTask()
  const read = useMemo(() => readWhen(text), [text])
  function save(e: FormEvent) {
    e.preventDefault()
    if (!text.trim()) return
    const today = new Date()
    today.setHours(23, 59, 0, 0)
    add.mutate(
      { title: read.title, due_at: (read.due ?? today).toISOString(), assignee: me()!.id, ...(read.timed && ring && { alarm_before: 0 }) },
      { onSuccess: () => setText('') },
    )
  }
  /** A spoken task opens in the form, to be checked before it is saved. */
  async function spoken(said: string) {
    try {
      newTask(await draftTask(said))
    } catch (e) {
      setText(said.slice(0, 200))
      toast({ title: problem(e), tone: 'bad' })
    }
  }
  return (
    <form className="quick" onSubmit={save}>
      <input aria-label="Add a task" placeholder="Add a task, for example: Call Qatar Airways 5pm" value={text} maxLength={200} onChange={(e) => setText(e.target.value)} />
      {read.due && (
        <span className="quick-read">
          {dueText(read.due.toISOString())}
          {read.timed && <label><input type="checkbox" checked={ring} onChange={(e) => setRing(e.target.checked)} /> Alarm</label>}
        </span>
      )}
      <Speak names label="Say a task" done={spoken} />
      <PhotoTask done={newTask} />
      <button type="submit" aria-label="Add task" disabled={!text.trim() || add.isPending}><ArrowUp size={19} strokeWidth={2.5} /></button>
      {add.isError && <p className="field-error" role="alert">This was not saved. Try again.</p>}
    </form>
  )
}

export function Today() {
  const { data, error, refetch } = useTasks({ view: 'today', scope: 'mine' })
  const anytime = useTasks({ view: 'anytime', scope: 'mine' }).data ?? []
  const s = useSummary().data
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30000)
    return () => clearInterval(timer)
  }, [])
  const done = data?.filter(finished) ?? []
  const waiting = data?.filter((t) => t.status === 'review') ?? []
  const open = data?.filter((t) => !finished(t) && t.status !== 'review') ?? []
  const before = open.filter((t) => t.due_at && daysFromToday(new Date(t.due_at)) < 0)
  const today = open.filter((t) => !before.includes(t)).sort((a, b) => +new Date(a.due_at!) - +new Date(b.due_at!))
  const timed = today.filter((t) => !anyTime(new Date(t.due_at!)))
  const loose = today.filter((t) => anyTime(new Date(t.due_at!)))
  const past = timed.filter((t) => +new Date(t.due_at!) <= +now)
  const ahead = timed.filter((t) => +new Date(t.due_at!) > +now)
  const handed = done.length + waiting.length // finished, whether accepted or not
  const all = open.length + handed

  return (
    <div className="page page-narrow">
      <Hero small />
      <header className="page-head">
        <h1>Today</h1>
        {all > 0 && (
          <div className="ring" style={{ ['--part' as string]: handed / all }} role="img" aria-label={`${handed} of ${all} done`}>
            <span>{handed}<small>/{all}</small></span>
          </div>
        )}
      </header>
      {!isIphone && <AskPermit />}
      <ToApprove />
      <QuickAdd />
      {error && !data ? <Trouble retry={() => void refetch()} /> : !data ? <Loading /> : (
        <>
          {before.length > 0 && <List title="From earlier days" tasks={before} bad />}
          {timed.length > 0 && (
            <section className="day" aria-label="Today by the hour">
              {past.map((t) => <Timed key={t.id} task={t} />)}
              <div className="day-now"><time>{clock(now)}</time><i /></div>
              {ahead.map((t) => <Timed key={t.id} task={t} />)}
              {!ahead.length && <p className="day-end">Nothing more with a time today.</p>}
            </section>
          )}
          {loose.length > 0 && <List title="Any time today" tasks={loose} />}
          {!open.length && (
            <Empty icon={SunMedium} title={handed ? 'All done for today' : 'Nothing planned for today'}>
              {s?.week ? `${s.week} more this week.` : 'Write a task above. With a time, it gets an alarm.'}
            </Empty>
          )}
          {anytime.length > 0 && <List title="Without a date" tasks={anytime} />}
          {waiting.length > 0 && <List title="Waiting for approval" tasks={waiting} />}
          {done.length > 0 && <List title={`Done today, ${done.length}`} tasks={done} />}
        </>
      )}
    </div>
  )
}

const Timed = ({ task }: { task: Task }) => (
  <div className={`day-row ${isLate(task) ? 'day-late' : ''}`}>
    <time>{hourOf(task)}</time>
    <TaskRow task={task} time={false} />
  </div>
)
export const List = ({ title, tasks, bad }: { title: string; tasks: Task[]; bad?: boolean }) => (
  <section className="list">
    <h2 className={bad ? 'bad' : ''}>{title}</h2>
    {tasks.map((t) => <TaskRow key={t.id} task={t} />)}
  </section>
)
