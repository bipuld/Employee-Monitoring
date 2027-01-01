import { useMutation } from '@tanstack/react-query'
import { Hand, MessageCircle, MonitorCog, PhoneCall, PackageOpen, PenLine, Plus, TicketsPlane, Trash2, UsersRound, Video, type LucideIcon } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'

import { TaskRow } from '../components/Task'
import { Button, Empty, Field, Loading, Sheet, TextField, Who } from '../components/ui'
import { ApiError, api, me, post, problem } from '../lib/api'
import { deskPath, desksChanged, useDesks, usePeople, useTaskAction, useTasks } from '../lib/queries'
import { newTask, toast } from '../lib/store'
import type { Desk as Department } from '../lib/types'

export const DESK_ICON: Record<string, LucideIcon> = { it_manager: MonitorCog, reservation: TicketsPlane, call: PhoneCall, messenger: MessageCircle, video: Video, staff: UsersRound }
export function Desks() {
  const user = me()!
  const desks = useDesks().data
  const { desk: asked } = useParams()
  const [adding, setAdding] = useState(false)
  const now = desks?.find((d) => d.value === (asked ?? (user.role === 'owner' ? 'it_manager' : user.role))) ?? desks?.[0]
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Departments</h1>
          <p className="lead">Send work to a department instead of a person. Whoever is free takes it.</p>
        </div>
        {user.role === 'owner' && <Button icon={Plus} onClick={() => setAdding(true)}>Add a department</Button>}
      </header>
      {adding && <Edit onClose={() => setAdding(false)} />}
      {!desks || !now ? <Loading /> : (
        <>
          <nav className="desks" aria-label="Departments">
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
          <Desk key={now.value} desk={now} />
        </>
      )}
    </div>
  )
}

/** Form of the owner to add, rename or remove a department. */
function Edit({ desk, onClose }: { desk?: Department; onClose: () => void }) {
  const others = useDesks().data?.filter((d) => !d.fixed && d.value !== desk?.value) ?? []
  const navigate = useNavigate()
  const [removing, setRemoving] = useState(false)
  const [to, setTo] = useState('')
  const save = useMutation({
    mutationFn: (body: object) => (desk ? api<Department>(deskPath(desk.value), { method: 'PATCH', body }) : post<Department>(deskPath(), body)),
    onSuccess: (d) => { desksChanged(); toast({ title: desk ? 'Department saved' : `${d.label} was added`, tone: 'good' }); onClose(); if (!desk) void navigate(`/desks/${d.value}`) },
  })
  const drop = useMutation({
    mutationFn: () => api(deskPath(desk!.value, to), { method: 'DELETE' }),
    onSuccess: () => { desksChanged(); toast({ title: `${desk!.label} was removed`, tone: 'good' }); onClose(); void navigate(`/desks/${to}`) },
  })
  const e = (f: string) => (save.error instanceof ApiError ? save.error.field(f) : undefined)
  function send(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    save.mutate(Object.fromEntries(new FormData(ev.currentTarget)))
  }
  if (desk && removing)
    return (
      <Sheet title={`Remove ${desk.label}`} onClose={onClose}>
        <div className="form">
          <p>Its people, all of its tasks and open invitations go to another department. This cannot be undone.</p>
          <Field label="Move them to">
            {(id) => <select id={id} className="input" value={to} onChange={(ev) => setTo(ev.target.value)}><option value="">Choose a department</option>{others.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}</select>}
          </Field>
          {drop.isError && <p className="field-error" role="alert">{problem(drop.error)}</p>}
          <footer><Button onClick={() => setRemoving(false)}>Back</Button><Button kind="bad" disabled={!to} busy={drop.isPending} onClick={() => drop.mutate()}>Remove department</Button></footer>
        </div>
      </Sheet>
    )
  return (
    <Sheet title={desk ? `Change ${desk.label}` : 'Add a department'} onClose={onClose}>
      <form className="form" onSubmit={send}>
        <TextField label="Name" name="name" required autoFocus minLength={2} maxLength={40} defaultValue={desk?.label} placeholder="Accounts" error={e('name')} />
        <TextField label="What it does (optional)" name="about" maxLength={120} defaultValue={desk?.about} placeholder="Bills, payments and salaries." error={e('about')} />
        {!desk && <p className="field-hint">Its people get the usual staff rights. Add them under Team, by inviting someone or by changing their role.</p>}
        {desk?.fixed && <p className="field-hint">Its people are managers: they see the overview and invite staff. So you can rename it, but not remove it.</p>}
        {save.isError && !e('name') && !e('about') && <p className="field-error" role="alert">{problem(save.error)}</p>}
        <footer>
          {desk && !desk.fixed && others.length > 0 && <Button kind="quiet" icon={Trash2} onClick={() => setRemoving(true)}>Remove</Button>}
          <Button kind="main" type="submit" busy={save.isPending}>{desk ? 'Save' : 'Add department'}</Button>
        </footer>
      </form>
    </Sheet>
  )
}

function Desk({ desk }: { desk: Department }) {
  const user = me()!
  const { value, label } = desk
  const [editing, setEditing] = useState(false)
  const inside = user.role === value || user.manages
  const { data } = useTasks({ scope: 'desk', desk: value, view: 'open' })
  const people = usePeople().data?.filter((p) => p.active && p.role === value) ?? []
  const act = useTaskAction()
  const waiting = data?.filter((t) => !t.assignee) ?? []
  const taken = data?.filter((t) => t.assignee) ?? []
  return (
    <section className="desk-in">
      {editing && <Edit desk={desk} onClose={() => setEditing(false)} />}
      <header>
        <div>
          <h2>{label}</h2>
          <p className="lead">{desk.about}</p>
        </div>
        <div className="faces">{people.slice(0, 6).map((p) => <span key={p.id} title={p.name}><Who id={p.id} size={30} dot /></span>)}</div>
        {user.role === 'owner' && <Button icon={PenLine} onClick={() => setEditing(true)}>Change</Button>}
        <Button kind="main" icon={Plus} onClick={() => newTask({ desk: value })}>Send a task here</Button>
      </header>
      {!data ? <Loading /> : !data.length ? (
        <Empty icon={PackageOpen} title={inside ? 'This department has nothing open' : 'You have nothing open with this department'} />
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
      {!inside && <p className="field-hint">You see the tasks you sent. The department sees all of its own.</p>}
    </section>
  )
}
