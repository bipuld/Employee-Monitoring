import { useMutation, useQuery } from '@tanstack/react-query'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'

import { Scene } from '../components/Hero'
import { Button, Field, Loading, Logo, TextField } from '../components/ui'
import { ApiError, account, api, clearSession, problem, startSession, useSession } from '../lib/api'
import countries from '../lib/countries.json'
import type { Role, User } from '../lib/types'

type Signed = { access: string; refresh: string; user: User }
const open = <T,>(path: string, body: unknown) => api<T>(path, { method: 'POST', body, auth: false })
const useOptions = () => useQuery({ queryKey: ['options'], queryFn: () => api<{ email: boolean; roles: { value: Role; label: string }[] }>('/api/auth/options/', { auth: false }) }).data

function Door({ title, lead, children, logo }: { title: string; lead?: ReactNode; children: ReactNode; logo?: string }) {
  const [now] = useState(() => new Date())
  return (
    <div className="door">
      <section className="door-art" aria-hidden>
        <Scene now={now.getHours() * 60 + now.getMinutes()} />
        <p className="door-word">Staff<br />Management<br />System</p>
        <p className="door-line">Tasks, desks, messages, mail and the Nepali calendar, for one company or many.</p>
      </section>
      <main className="door-form">
        <div className="door-in">
          <div className="door-small"><Logo src={logo} size={44} />{!logo && 'Staff Management System'}</div>
          <h1>{title}</h1>
          {lead && <p className="lead">{lead}</p>}
          {children}
        </div>
      </main>
    </div>
  )
}
const values = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault()
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
}
const fieldOf = (e: unknown, name: string) => (e instanceof ApiError ? e.field(name) : undefined)

export function Login() {
  const go = useMutation({ mutationFn: (v: Record<string, string>) => open<Signed>('/api/auth/login/', { username: v.username.trim(), password: v.password }), onSuccess: startSession })
  const wrong = go.error instanceof ApiError && go.error.status === 401
  return (
    <Door title="Sign in">
      <form className="form" onSubmit={(e) => go.mutate(values(e))}>
        <TextField label="Username or email" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus hint="Owners use their username. Staff use their email address." />
        <TextField label="Password" name="password" type="password" autoComplete="current-password" required />
        {go.isError && <p className="field-error" role="alert">{wrong ? 'The username, the email or the password is wrong. Owners sign in with a username, staff with their email.' : problem(go.error)}</p>}
        <Button kind="main" type="submit" busy={go.isPending}>Sign in</Button>
        <p className="door-links"><Link to="/forgot">Forgot password</Link><Link to="/register">Start a new company</Link></p>
        <p className="field-hint">Working for a company that uses Staff Management System already? Ask the owner for an invitation.</p>
      </form>
    </Door>
  )
}

export function Register() {
  const options = useOptions()
  const [sent, setSent] = useState('')
  const code = useMutation({ mutationFn: (email: string) => open('/api/auth/register/code/', { email }), onSuccess: (_, email) => setSent(email) })
  const go = useMutation({
    mutationFn: (v: Record<string, string>) => open<Signed>('/api/auth/register/', { ...v, phone: account(v.phone), time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    onSuccess: startSession,
  })
  const names = ['company_name', 'name', 'username', 'country', 'phone', 'email', 'email_code', 'password']
  const e = (name: string) => fieldOf(go.error, name)
  const [email, setEmail] = useState('')
  return (
    <Door title="Start a new company" lead="You become the owner. You invite everyone else by email.">
      <form className="form" onSubmit={(ev) => go.mutate(values(ev))}>
        <TextField label="Company name" name="company_name" autoComplete="organization" required autoFocus maxLength={120} error={e('company_name')} />
        <div className="two">
          <TextField label="Your name" name="name" autoComplete="name" required error={e('name')} />
          <TextField label="Username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required minLength={3} maxLength={30} error={e('username')} hint="You sign in with it." />
        </div>
        <div className="two">
          <Field label="Country" error={e('country')}>
            {(id) => <select id={id} name="country" className="input" defaultValue="NP">{countries.map(([c, name]) => <option key={c} value={c}>{name}</option>)}</select>}
          </Field>
          <TextField label="Phone number" name="phone" type="tel" autoComplete="tel" required error={e('phone')} />
        </div>
        <TextField label="Company email" name="email" type="email" autoComplete="email" required hint="An address at your own domain also links the mailboxes of your staff." value={email} onChange={(ev) => setEmail(ev.target.value)} error={e('email') ?? fieldOf(code.error, 'email')} />
        {options?.email && (
          <div className="joined joined-end">
            <TextField label="Code from the email" name="email_code" inputMode="numeric" autoComplete="one-time-code" required maxLength={10} error={e('email_code')} hint={sent ? `Sent to ${sent}.` : 'Send yourself a code first.'} />
            <Button busy={code.isPending} disabled={!email.includes('@')} onClick={() => code.mutate(email)}>Send code</Button>
          </div>
        )}
        <TextField label="Password" name="password" type="password" autoComplete="new-password" required minLength={8} error={e('password')} />
        {go.isError && !names.some(e) && <p className="field-error" role="alert">{problem(go.error)}</p>}
        <Button kind="main" type="submit" busy={go.isPending}>Create company</Button>
        <p className="door-links"><Link to="/">I have an account</Link></p>
      </form>
    </Door>
  )
}

export function Forgot() {
  const [phone, setPhone] = useState('')
  const [asked, setAsked] = useState(false)
  const ask = useMutation({ mutationFn: () => open('/api/auth/forgot/', { username: phone.trim() }), onSuccess: () => setAsked(true) })
  const go = useMutation({ mutationFn: (v: Record<string, string>) => open<Signed>('/api/auth/reset/', { ...v, username: phone.trim() }), onSuccess: startSession })
  if (!asked)
    return (
      <Door title="Forgot password" lead="We send a code to your email. If you linked an authenticator app, its code works too.">
        <form className="form" onSubmit={(e) => { e.preventDefault(); ask.mutate() }}>
          <TextField label="Username or email" autoCapitalize="none" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="username" required autoFocus />
          {ask.isError && <p className="field-error" role="alert">{problem(ask.error)}</p>}
          <Button kind="main" type="submit" busy={ask.isPending}>Continue</Button>
          <p className="door-links"><Link to="/">Back to sign in</Link></p>
        </form>
      </Door>
    )
  return (
    <Door title="Choose a new password" lead="If the account has a proven email, a code is on its way. No email? Use the code of your authenticator app, or ask the person who runs the server.">
      <form className="form" onSubmit={(e) => go.mutate(values(e))}>
        <TextField label="Code" name="code" inputMode="numeric" autoComplete="one-time-code" required autoFocus error={fieldOf(go.error, 'code')} />
        <TextField label="New password" name="password" type="password" autoComplete="new-password" required minLength={8} error={fieldOf(go.error, 'password')} />
        {go.isError && !fieldOf(go.error, 'code') && !fieldOf(go.error, 'password') && <p className="field-error" role="alert">{problem(go.error)}</p>}
        <Button kind="main" type="submit" busy={go.isPending}>Save and sign in</Button>
        <p className="door-links"><button type="button" className="link" onClick={() => setAsked(false)}>Send another code</button></p>
      </form>
    </Door>
  )
}

export function Join() {
  const token = window.location.hash.slice(1)
  const user = useSession((s) => s.user)
  const navigate = useNavigate()
  const invitation = useQuery({
    queryKey: ['invitation', token], retry: false, staleTime: Infinity,
    queryFn: () => open<{ company: string; logo: string; role: Role; name: string; email: string; phone: string; role_name: string }>('/api/auth/invitation/', { token }),
  })
  const go = useMutation({
    mutationFn: (v: Record<string, string>) => open<Signed>('/api/auth/join/', { ...v, phone: account(v.phone), token }),
    onSuccess: (r) => {
      startSession(r)
      void navigate('/welcome', { replace: true })
    },
  })
  const i = invitation.data
  const e = (name: string) => fieldOf(go.error, name)
  if (invitation.isPending) return <Door title="Your invitation"><Loading /></Door>
  if (!i)
    return (
      <Door title="This invitation does not work" lead={problem(invitation.error)}>
        <p className="door-links"><Link to="/">Go to sign in</Link></p>
      </Door>
    )
  if (user)
    return (
      <Door title={`Join ${i.company}`} lead={`${user.name} is signed in here. Sign out first to join as ${i.name}.`}>
        <Button kind="main" onClick={clearSession}>Sign out and go on</Button>
      </Door>
    )
  return (
    <Door logo={i.logo} title={`Join ${i.company}`} lead={<>You were invited as <b>{i.role_name}</b> ({i.email}).</>}>
      <form className="form" onSubmit={(ev) => go.mutate(values(ev))}>
        <TextField label="Your name" name="name" autoComplete="name" defaultValue={i.name} required error={e('name')} />
        {i.role === 'owner'
          ? <TextField label="Username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required minLength={3} maxLength={30} error={e('username')} hint="Owners sign in with it." />
          : <TextField label="Email" value={i.email} readOnly autoComplete="username" hint="You sign in with it." />}
        <TextField label="Phone number, if you like" name="phone" type="tel" autoComplete="tel" defaultValue={i.phone} error={e('phone')} />
        <TextField label="Choose a password" name="password" type="password" autoComplete="new-password" required minLength={8} error={e('password')} />
        {go.isError && !['name', 'username', 'phone', 'password'].some(e) && <p className="field-error" role="alert">{problem(go.error)}</p>}
        <Button kind="main" type="submit" busy={go.isPending}>Join the team</Button>
      </form>
    </Door>
  )
}

/** App download page, shown after joining and linked from the settings. */
export function Welcome() {
  const user = useSession((s) => s.user)!
  const navigate = useNavigate()
  const { data, isPending } = useQuery({ queryKey: ['app'], retry: false, queryFn: () => api<{ url: string }>('/api/app/') })
  if (isPending) return <Door title={`Welcome to ${user.company_name}`}><Loading /></Door>
  if (!data?.url) return <Navigate to="/" replace />
  return (
    <Door title={`Welcome to ${user.company_name}`} lead="Your account is ready. Now get the app on your Android phone.">
      <div className="form">
        <ol className="steps">
          <li>Open this page or your invitation email on the phone.</li>
          <li>Download the app, open the file and press Install.</li>
          <li>Sign in with {user.signs_in_with} and your password.</li>
        </ol>
        <a className="btn btn-main" href={data.url}>Download the Android app</a>
        <Button onClick={() => void navigate('/', { replace: true })}>Go on in the browser</Button>
      </div>
    </Door>
  )
}
