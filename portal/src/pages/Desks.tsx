import { Hand, MessageCircle, MonitorCog, PhoneCall, PackageOpen, Plus, TicketsPlane, UsersRound, Video, type LucideIcon } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'

import { TaskRow } from '../components/Task'
import { Button, Empty, Loading, Who } from '../components/ui'
import { me } from '../lib/api'
import { useDesks, usePeople, useTaskAction, useTasks } from '../lib/queries'
import { newTask } from '../lib/store'

export const DESK_ICON: Record<string, LucideIcon> = { it_manager: MonitorCog, reservation: TicketsPlane, call: PhoneCall, messenger: MessageCircle, video: Video, staff: UsersRound }
/** What each desk is there for, for whoever is about to send it something. */
const FOR: Record<string, string> = {
  it_manager: 'Computers, printers, accounts and anything technical.',
  reservation: 'Tickets: booking, changing, cancelling.',
  call: 'Phone calls to and from customers.',
  messenger: 'Answers in chats and on social media.',
  video: 'Video calls, recordings and clips.',
  staff: 'Everything else in the office.',
}

export function Desks() {
  const user = me()!
  const desks = useDesks().data
  const { desk: asked } = useParams()
  const now = desks?.find((d) => d.value === (asked ?? (user.role === 'owner' ? 'it_manager' : user.role))) ?? desks?.[0]
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Desks</h1>
          <p className="lead">Send work to a desk instead of a person. Whoever is free takes it.</p>
        </div>
      </header>
      {!desks || !now ? <Loading /> : (
        <>
          <nav className="desks" aria-label="Desks">
            {desks.map((d) => {
              const Icon = DESK_ICON[d.value] ?? UsersRound
              return (
                <Link key={d.value} to={`/desks/${d.value}`} className={d.value === now.value ? 'desk on' : 'desk'} aria-current={d.value === now.value ? 'page' : undefined}>
                  <Icon size={20} />
                  <b>{d.label}{d.value === user.role && <small> yours</small>}</b>
                  <span>{d.open} open, {d.people === 1 ? '1 person' : `${d.people} people`}</span>
                </Link>
              )
            })}
          </nav>
          <Desk key={now.value} value={now.value} label={now.label} />
        </>
      )}
    </div>
  )
}

function Desk({ value, label }: { value: string; label: string }) {
  const user = me()!
  const inside = user.role === value || user.manages
  const { data } = useTasks({ scope: 'desk', desk: value, view: 'open' })
  const people = usePeople().data?.filter((p) => p.active && p.role === value) ?? []
  const act = useTaskAction()
  const waiting = data?.filter((t) => !t.assignee) ?? []
  const taken = data?.filter((t) => t.assignee) ?? []
  return (
    <section className="desk-in">
      <header>
        <div>
          <h2>{label}</h2>
          <p className="lead">{FOR[value]}</p>
        </div>
        <div className="faces">{people.slice(0, 6).map((p) => <span key={p.id} title={p.name}><Who id={p.id} size={30} dot /></span>)}</div>
        <Button kind="main" icon={Plus} onClick={() => newTask({ desk: value })}>Send a task here</Button>
      </header>
      {!data ? <Loading /> : !data.length ? (
        <Empty icon={PackageOpen} title={inside ? 'This desk has nothing open' : 'You have nothing open with this desk'} />
      ) : (
        <>
          {waiting.length > 0 && (
            <div className="list">
              <h3>Waiting for someone</h3>
              {waiting.map((t) => (
                <div key={t.id} className="with-act">
                  <TaskRow task={t} />
                  {inside && <Button small icon={Hand} disabled={act.isPending} onClick={() => act.mutate({ id: t.id, path: 'take' })}>Take</Button>}
                </div>
              ))}
            </div>
          )}
          {taken.length > 0 && <div className="list"><h3>Someone is on it</h3>{taken.map((t) => <TaskRow key={t.id} task={t} />)}</div>}
        </>
      )}
      {!inside && <p className="field-hint">You see the tasks you sent. The desk sees all of its own.</p>}
    </section>
  )
}
