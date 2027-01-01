import { useMutation } from '@tanstack/react-query'
import { Check, Copy, ListPlus, MailPlus, MessageSquare, Phone, RotateCw, Trash2, UserPlus, Video } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'

import { Button, Field, IconButton, Loading, Sheet, TextField, Trouble, Who } from '../components/ui'
import { ApiError, account, api, me, post, problem } from '../lib/api'
import { startCall } from '../lib/calls'
import { again, useDesks, useInvitations, usePeople } from '../lib/queries'
import { newTask, toast } from '../lib/store'
import { ago } from '../lib/time'
import type { Invitation, Person, Role } from '../lib/types'

/** The owner, then the departments of the company. */
function useRoles() {
  const desks = useDesks().data
  return desks && [{ value: 'owner' as Role, label: 'Owner (MD)', fixed: true }, ...desks]
}
/** Owners can assign any role, IT managers only non-manager roles. */
const mayGive = (role: Role) => me()?.role === 'owner' || !['owner', 'it_manager'].includes(role)
const fail = (e: unknown) => toast({ title: problem(e), tone: 'bad' })

export function Team() {
  const user = me()!
  const { data, error, refetch } = usePeople()
  const invitations = useInvitations(user.manages).data ?? []
  const [invite, setInvite] = useState(false)
  const active = data?.filter((p) => p.active) ?? []
  const closed = data?.filter((p) => !p.active) ?? []
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Team</h1>
          <p className="lead">{active.length} people, {active.filter((p) => p.online).length} online now</p>
        </div>
        {user.manages && <Button kind="main" icon={UserPlus} onClick={() => setInvite(true)}>Invite someone</Button>}
      </header>
      {invite && <Invite onClose={() => setInvite(false)} />}
      {invitations.length > 0 && (
        <section className="list">
          <h2>Invited, not joined yet</h2>
          {invitations.map((i) => <Waiting key={i.id} invitation={i} />)}
        </section>
      )}
      {error && !data ? <Trouble retry={() => void refetch()} /> : !data ? <Loading /> : (
        <section className="list">
          <h2>In the team</h2>
          {active.map((p) => <Row key={p.id} person={p} />)}
        </section>
      )}
      {user.manages && closed.length > 0 && <section className="list"><h2>Closed accounts</h2>{closed.map((p) => <Row key={p.id} person={p} />)}</section>}
    </div>
  )
}

function Row({ person: p }: { person: Person }) {
  const user = me()!
  const navigate = useNavigate()
  const roles = useRoles() ?? []
  const [sure, setSure] = useState(false)
  const change = useMutation({
    mutationFn: (body: { role?: Role; is_active?: boolean }) => api(`/api/people/${p.id}/`, { method: 'PATCH', body }),
    onSuccess: () => { setSure(false); again('people', 'chats', 'desks') }, onError: fail,
  })
  const mine = p.id === user.id
  const mayChange = user.manages && !mine && mayGive(p.role)
  return (
    <div className={p.active ? 'person' : 'person person-off'}>
      <Who id={p.id} name={p.name} size={44} dot />
      <div className="person-main">
        <b>{p.name}{mine && ' (you)'}</b>
        <span>{p.about || (p.online ? 'Online' : p.last_seen ? `Last here ${ago(p.last_seen)}` : 'Not here yet')}</span>
        {(p.phone || p.email) && <small>{[p.phone, p.email].filter(Boolean).join(', ')}</small>}
      </div>
      {mayChange && p.active ? (
        <select className="input" aria-label={`Role of ${p.name}`} value={p.role} disabled={change.isPending} onChange={(e) => change.mutate({ role: e.target.value as Role })}>
          {roles.filter((r) => mayGive(r.value)).map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
      ) : <span className="tag">{p.role_name}</span>}
      {!mine && p.active && (
        <div className="person-do">
          <IconButton icon={ListPlus} label={`Give ${p.name} a task`} onClick={() => newTask({ assignee: p.id })} />
          <IconButton icon={MessageSquare} label={`Write to ${p.name}`} onClick={() => void navigate(`/messages/direct-${p.id}`)} />
          <IconButton icon={Phone} label={`Call ${p.name}`} onClick={() => void startCall(`direct-${p.id}`, false)} />
          <IconButton icon={Video} label={`Video call with ${p.name}`} onClick={() => void startCall(`direct-${p.id}`, true)} />
        </div>
      )}
      {mayChange && (
        !p.active ? <Button small busy={change.isPending} onClick={() => change.mutate({ is_active: true })}>Open again</Button>
          : sure ? <span className="sure"><Button small onClick={() => setSure(false)}>Keep</Button><Button small kind="bad" busy={change.isPending} onClick={() => change.mutate({ is_active: false })}>Close account</Button></span>
          : <Button small kind="quiet" onClick={() => setSure(true)}>Close</Button>
      )}
    </div>
  )
}

function CopyLink({ link }: { link: string }) {
  const [done, setDone] = useState(false)
  return (
    <div className="joined">
      <input className="input" readOnly value={link} aria-label="Invitation link" onFocus={(e) => e.target.select()} />
      <Button
        icon={done ? Check : Copy}
        onClick={() => void navigator.clipboard?.writeText(link).then(() => setDone(true), () => toast({ title: 'Select the link and copy it yourself.' }))}
      >{done ? 'Copied' : 'Copy link'}</Button>
    </div>
  )
}

function Waiting({ invitation: i }: { invitation: Invitation }) {
  const [link, setLink] = useState('')
  const resend = useMutation({ mutationFn: () => post<Invitation>(`/api/invitations/${i.id}/`), onSuccess: (r) => { setLink(r.link ?? ''); again('invitations'); if (!r.link) toast({ title: 'Invitation sent again', body: i.email, tone: 'good' }) }, onError: fail })
  const drop = useMutation({ mutationFn: () => api(`/api/invitations/${i.id}/`, { method: 'DELETE' }), onSuccess: () => again('invitations'), onError: fail })
  return (
    <div className="person person-wait">
      <span className="wait-icon"><MailPlus size={19} /></span>
      <div className="person-main">
        <b>{i.name}</b>
        <span>{i.email}</span>
        <small className={i.expired ? 'bad' : ''}>{i.expired ? 'Too old, send it again' : i.delivered ? `Emailed ${ago(i.sent_at)}` : i.sending ? 'Sending the email' : 'Not emailed. Pass the link on yourself.'}</small>
        {link && <CopyLink link={link} />}
      </div>
      <span className="tag">{i.role_name}</span>
      <Button small icon={RotateCw} busy={resend.isPending} onClick={() => resend.mutate()}>{i.delivered ? 'Send again' : 'New link'}</Button>
      <IconButton icon={Trash2} label={`Withdraw the invitation of ${i.name}`} onClick={() => drop.mutate()} />
    </div>
  )
}

export function Invite({ onClose }: { onClose: () => void }) {
  const roles = useRoles()?.filter((r) => r.value !== 'owner' && mayGive(r.value)) ?? []
  const go = useMutation({
    mutationFn: (v: Record<string, string>) => post<Invitation>('/api/invitations/', { ...v, phone: account(v.phone) }),
    onSuccess: () => again('invitations'),
  })
  const e = (name: string) => (go.error instanceof ApiError ? go.error.field(name) : undefined)
  function send(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    go.mutate(Object.fromEntries(new FormData(ev.currentTarget)) as Record<string, string>)
  }
  if (go.data)
    return (
      <Sheet title={go.data.link ? 'Pass this link on' : 'Invitation sent'} onClose={onClose}>
        <div className="form">
          {go.data.link ? (
            <>
              <p>Email is not set up on this server yet. Send this link to {go.data.name} yourself. It works once, for 72 hours.</p>
              <CopyLink link={go.data.link} />
            </>
          ) : <p>{go.data.name} gets an email at {go.data.email}. The link in it works once, for 72 hours.</p>}
          <footer><Button onClick={() => go.reset()}>Invite another</Button><Button kind="main" onClick={onClose}>Finish</Button></footer>
        </div>
      </Sheet>
    )
  return (
    <Sheet title="Invite someone" onClose={onClose}>
      <form className="form" onSubmit={send}>
        <TextField label="Name" name="name" required autoFocus maxLength={100} error={e('name')} />
        <TextField label="Email" name="email" type="email" required error={e('email')} />
        <TextField label="Phone number, if you know it" name="phone" type="tel" error={e('phone')} />
        <Field label="Role" error={e('role')} hint={`The role is their department. ${roles.find((r) => r.value === 'it_manager')?.label ?? 'The manager department'} also sees the overview and can invite. The owner changes departments under Departments.`}>
          {(id) => <select id={id} name="role" className="input" required defaultValue={(roles.find((r) => !r.fixed) ?? roles[0])?.value} key={roles.length}>{roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select>}
        </Field>
        <Field label="Language of the email">{(id) => <select id={id} name="language" className="input" defaultValue="en"><option value="en">English</option><option value="ne">नेपाली</option></select>}</Field>
        {go.isError && !['name', 'email', 'phone', 'role'].some(e) && <p className="field-error" role="alert">{problem(go.error)}</p>}
        <footer><Button onClick={onClose}>Cancel</Button><Button kind="main" type="submit" busy={go.isPending}>Send invitation</Button></footer>
      </form>
    </Sheet>
  )
}
