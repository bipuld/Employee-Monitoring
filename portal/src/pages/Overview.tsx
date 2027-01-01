import { useMutation } from '@tanstack/react-query'
import { ArrowRight, Ban, CircleCheck, Clock, Hand, ListTodo, ShieldCheck, Sparkles, UserPlus, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'

import { ToApprove } from '../components/Approval'
import { DateRow } from '../components/DateRow'
import { Hero } from '../components/Hero'
import { TaskRow } from '../components/Task'
import { Button, Empty, Loading, Trouble, Who } from '../components/ui'
import { api, me, problem } from '../lib/api'
import { useAi, useDashboard, useSoon, useTasks } from '../lib/queries'
import type { Dashboard } from '../lib/types'
import { Invite } from './Team'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function Overview() {
  const { data, error, refetch } = useDashboard()
  const [invite, setInvite] = useState(false)
  const t = data?.totals
  return (
    <div className="page page-wide">
      <h1 className="sr">Overview of {me()?.company_name}</h1>
      {invite && <Invite onClose={() => setInvite(false)} />}
      <div className="dash-top">
        <Hero />
        <aside className="box dash-side">
          <Gauge done={t?.done_today ?? 0} left={t?.today ?? 0} />
          <Coming />
        </aside>
      </div>
      {error && !data ? <Trouble retry={() => void refetch()} /> : !data || !t ? <Loading /> : (
        <>
          <ToApprove />
          <section className="stats" aria-label="The company now">
            <Stat icon={ListTodo} tone="blue" label="Open" value={t.open} more={`${t.today} due by tonight`} to="/tasks" />
            <Stat icon={Clock} tone="red" label="Late" value={t.late} more={t.late ? 'past their time' : 'everything on time'} off={!t.late} to="/tasks" />
            <Stat icon={Hand} tone="amber" label="Waiting in a department" value={t.waiting} more="nobody has taken them" off={!t.waiting} to="/desks" />
            <Stat icon={Ban} tone="violet" label="Blocked" value={t.blocked} more="need help to go on" off={!t.blocked} to="/tasks" />
            <Stat icon={CircleCheck} tone="green" label="Done in 7 days" value={t.done} more={`${t.done_today} today`} off={!t.done} to="/tasks" />
          </section>
          <DayInShort />
          <Groups />
          <div className="cols">
            <section className="box">
              <h2>Needs a look</h2>
              {data.attention.length ? data.attention.map((x) => <TaskRow key={x.id} task={x} />) : <Empty icon={ShieldCheck} title="Nothing late, blocked or urgent" />}
            </section>
            <section className="box">
              <h2>The last 7 days</h2>
              <Days days={data.days} />
            </section>
          </div>
          <div className="cols">
            <section className="box">
              <h2>Departments</h2>
              <Desks rows={data.desks} />
            </section>
            <section className="box">
              <header className="box-head"><h2>People</h2><Button small icon={UserPlus} onClick={() => setInvite(true)}>Invite someone</Button></header>
              <table className="table">
                <thead><tr><th>Name</th><th>Open</th><th>Late</th><th>Done, 7 days</th></tr></thead>
                <tbody>
                  {data.people.map((p) => (
                    <tr key={p.id}>
                      <td><span className="cell"><Who id={p.id} name={p.name} size={32} dot /><span><b>{p.name}</b><small>{p.role_name}</small></span></span></td>
                      <td>{p.open}</td><td className={p.late ? 'bad' : ''}>{p.late}</td><td>{p.done}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>
        </>
      )}
    </div>
  )
}

/** Today's completion rate. */
function Gauge({ done, left }: { done: number; left: number }) {
  const all = done + left, part = all ? done / all : 0
  const R = 82, long = 2 * Math.PI * R * 0.75
  return (
    <div className="gauge" role="img" aria-label={all ? `${done} of ${all} tasks of today are done` : 'No tasks for today'}>
      <svg viewBox="0 0 200 178">
        <g transform="rotate(135 100 100)" fill="none" strokeLinecap="round" strokeWidth="13">
          <circle cx="100" cy="100" r={R} className="gauge-off" strokeDasharray={`${long} 999`} />
          {part > 0 && <circle cx="100" cy="100" r={R} className="gauge-on" strokeDasharray={`${long * part} 999`} />}
        </g>
      </svg>
      <div><b>{done}</b><span>{all ? `of ${all} done today` : 'nothing due today'}</span></div>
    </div>
  )
}

function Coming() {
  const soon = useSoon().data
  const next = soon?.next.slice(0, 4) ?? []
  const ne = me()?.language === 'ne'
  return (
    <div className="coming">
      <header className="box-head"><h2>Coming up</h2><Link to="/calendar" className="link">Calendar</Link></header>
      {!soon ? null : !next.length ? <p className="lead">Nothing in the next 60 days.</p> : next.map((e) => <DateRow key={e.key + e.date} event={e} day={e.bs} nepali={soon.nepali} title={(ne && e.title_ne) || e.title} />)}
    </div>
  )
}

/** Summary of open tasks from the assistant. Private tasks are excluded. */
function DayInShort() {
  const on = useAi()
  const go = useMutation({ mutationFn: () => api<{ headline: string; points: string[]; next: string[] }>('/api/ai/day/', { method: 'POST', wait: 90000 }) })
  if (!on) return null
  return (
    <section className="box box-ink">
      <header className="box-head"><h2><Sparkles size={17} /> The day in short</h2><Button small busy={go.isPending} onClick={() => go.mutate()}>{go.data ? 'Again' : 'Summarise the day'}</Button></header>
      {go.isError && <p role="alert">{problem(go.error)}</p>}
      {go.data && (
        <>
          <p className="headline">{go.data.headline}</p>
          <ul>{go.data.points.map((p) => <li key={p}>{p}</li>)}</ul>
          {go.data.next.length > 0 && <div className="next">{go.data.next.map((n) => <p key={n}><ArrowRight size={16} /> {n}</p>)}</div>}
          <small>Written by the assistant. Check it before you act on it.</small>
        </>
      )}
    </section>
  )
}

function Groups() {
  const rows = useTasks({ scope: 'all', view: 'open' }).data?.filter((t) => t.group) ?? []
  if (!rows.length) return null
  return (
    <section className="box">
      <h2>Group tasks</h2>
      {rows.slice(0, 6).map((t) => <TaskRow key={t.id} task={t} />)}
    </section>
  )
}

/** Stat tile, highlighted when the count is not zero. */
const Stat = ({ icon: Icon, tone, label, value, more, off, to }: { icon: LucideIcon; tone: string; label: string; value: number; more: string; off?: boolean; to: string }) => (
  <Link to={to} className={`stat lit-${off ? 'off' : tone}`}>
    <i aria-hidden><Icon size={22} /></i>
    <b>{value}</b><span>{label}</span><small>{more}</small>
  </Link>
)

/** Chart of created and completed tasks per day. */
function Days({ days }: { days: Dashboard['days'] }) {
  const [at, setAt] = useState<number | null>(null)
  const most = Math.max(4, ...days.flatMap((d) => [d.made, d.done]))
  const step = Math.ceil(most / 4)
  const top = step * 4
  const W = 560, H = 210, left = 30, base = H - 26, wide = (W - left) / days.length
  const y = (n: number) => base - (n / top) * (base - 12)
  const bar = (x: number, n: number) => {
    const h = base - y(n), r = Math.min(4, h)
    return `M${x} ${base}V${base - h + r}q0 ${-r} ${r} ${-r}h${16 - 2 * r}q${r} 0 ${r} ${r}V${base}z`
  }
  const name = (d: string, long = false) => new Date(`${d}T12:00`).toLocaleDateString('en-GB', long ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short' })
  const now = at === null ? null : days[at]
  return (
    <figure className="chart">
      <div className="legend"><span><i className="s1" />Made</span><span><i className="s2" />Done</span></div>
      <div className="chart-in">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Tasks made and done on each of the last 7 days. The table below has the numbers.">
          {[0, 1, 2, 3, 4].map((i) => (
            <g key={i}><line x1={left} x2={W} y1={y(i * step)} y2={y(i * step)} className="grid" /><text x={left - 8} y={y(i * step) + 4} textAnchor="end">{i * step}</text></g>
          ))}
          {days.map((d, i) => {
            const mid = left + wide * (i + 0.5)
            return (
              <g key={d.day} className={at === i ? 'on' : ''}>
                {d.made > 0 && <path d={bar(mid - 17, d.made)} className="s1" />}
                {d.done > 0 && <path d={bar(mid + 1, d.done)} className="s2" />}
                <text x={mid} y={H - 7} textAnchor="middle">{name(d.day)}</text>
                <rect
                  x={left + wide * i} y={0} width={wide} height={H} fill="transparent" tabIndex={0} aria-label={`${name(d.day, true)}: ${d.made} made, ${d.done} done`}
                  onPointerEnter={() => setAt(i)} onPointerLeave={() => setAt(null)} onFocus={() => setAt(i)} onBlur={() => setAt(null)}
                />
              </g>
            )
          })}
        </svg>
        {now && at !== null && (
          <div className="tip" style={{ left: `${((left + wide * (at + 0.5)) / W) * 100}%` }}>
            <small>{name(now.day, true)}</small>
            <span><i className="s1" /><b>{now.made}</b> made</span>
            <span><i className="s2" /><b>{now.done}</b> done</span>
          </div>
        )}
      </div>
      <details>
        <summary>Show as a table</summary>
        <table className="table"><thead><tr><th>Day</th><th>Made</th><th>Done</th></tr></thead><tbody>{days.map((d) => <tr key={d.day}><td>{name(d.day, true)}</td><td>{d.made}</td><td>{d.done}</td></tr>)}</tbody></table>
      </details>
    </figure>
  )
}

function Desks({ rows }: { rows: Dashboard['desks'] }) {
  const most = Math.max(1, ...rows.map((d) => d.open))
  return (
    <ul className="bars">
      {rows.map((d) => (
        <li key={d.value}>
          <Link to={`/desks/${d.value}`} title={`${plural(d.open, 'open task')}, ${d.late} late, ${d.done} done in 7 days`}>
            <span>{d.label}</span>
            <span className="bar"><i style={{ width: `calc((100% - 34px) * ${d.open / most})` }} /><b>{d.open}</b></span>
            <small className={d.late ? 'bad' : ''}>{d.late ? `${d.late} late` : ''}</small>
          </Link>
        </li>
      ))}
    </ul>
  )
}
