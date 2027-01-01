import { useMutation, useQuery } from '@tanstack/react-query'
import { Bell, Building2, Camera, FileText, KeyRound, ListPlus, LogOut, MessageCircleQuestion, Palette, PenLine, Play, Smartphone, Sparkles, Sunrise, UserRound, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'

import { AppCode } from '../components/Iphone'
import { Button, Face, Field, Loading, Logo, Pick, Switch, TextField } from '../components/ui'
import { ApiError, account, api, clearSession, post, problem, setUser, startSession, useSession } from '../lib/api'
import { USUAL, readLogo } from '../lib/brand'
import countries from '../lib/countries.json'
import { again, cache, useAiState } from '../lib/queries'
import { IphoneSteps, canInstall, isIphone } from '../components/Iphone'
import { askPush, permit, stopPush } from '../lib/push'
import { hush, loop, setQuiet, useSound } from '../lib/sound'
import { setLook, toast, useLook, type Look } from '../lib/store'
import type { Company, User } from '../lib/types'

const saved = (title = 'Saved') => toast({ title, tone: 'good' }, 2500)
const values = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault()
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
}
const fieldOf = (e: unknown, name: string) => (e instanceof ApiError ? e.field(name) : undefined)

async function square(file: File) {
  const image = await createImageBitmap(file)
  const side = Math.min(image.width, image.height)
  const canvas = Object.assign(document.createElement('canvas'), { width: 512, height: 512 })
  canvas.getContext('2d')!.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 512, 512)
  return canvas.toDataURL('image/jpeg', 0.86).split(',')[1]
}

interface Part { id: string; icon: LucideIcon; label: string; hint: string; owner?: boolean }
const PARTS: Part[] = [
  { id: 'profile', icon: UserRound, label: 'Profile', hint: 'Your name, photo and language' },
  { id: 'company', icon: Building2, label: 'Company', hint: 'Logo, contact details and region', owner: true },
  { id: 'assistant', icon: Sparkles, label: 'AI assistant', hint: 'What it does, and who may use it', owner: true },
  { id: 'alerts', icon: Bell, label: 'Notifications', hint: 'Alarms, sounds and what you are told about' },
  { id: 'look', icon: Palette, label: 'Appearance', hint: 'Light or dark' },
  { id: 'security', icon: KeyRound, label: 'Password', hint: 'Changing it signs out your other devices' },
  { id: 'phone', icon: Smartphone, label: 'Phone app', hint: 'For Android and iPhone' },
]

export function Settings() {
  const user = useSession((s) => s.user)!
  const { hash } = useLocation()
  const parts = PARTS.filter((p) => !p.owner || user.role === 'owner')
  const part = parts.find((p) => p.id === hash.slice(1)) ?? parts[0]
  useEffect(() => { void document.querySelector('.main')?.scrollTo(0, 0) }, [part.id])
  const file = useRef<HTMLInputElement>(null)
  const patch = useMutation({ mutationFn: (body: object) => api<User>('/api/me/', { method: 'PATCH', body }), onSuccess: (u) => { setUser(u); saved() }, onError: (e) => toast({ title: problem(e), tone: 'bad' }) })
  const photo = useMutation({
    mutationFn: async (f: File | null) => (f ? api<User>('/api/me/photo/', { method: 'PUT', body: { photo: await square(f) } }) : api<User>('/api/me/photo/', { method: 'DELETE' })),
    onSuccess: setUser, onError: (e) => toast({ title: e instanceof ApiError ? problem(e) : 'This picture cannot be read. Choose a JPEG or PNG.', tone: 'bad' }),
  })
  async function leave() {
    await stopPush()
    const refresh = useSession.getState().tokens?.refresh
    await post('/api/auth/logout/', { refresh }).catch(() => undefined)
    clearSession()
  }
  return (
    <div className="page set">
      <header className="page-head"><h1>Settings</h1><Button icon={LogOut} onClick={() => void leave()}>Sign out</Button></header>
      <nav className="set-nav" aria-label="Settings">
        {parts.map(({ id, icon: Icon, label }) => <NavLink key={id} to={`#${id}`} replace className={id === part.id ? 'on' : ''} aria-current={id === part.id ? 'page' : undefined}><Icon size={18} />{label}</NavLink>)}
      </nav>
      <div className="set-main">
      <header className="set-head"><h2>{part.label}</h2><p>{part.hint}</p></header>

      {part.id === 'profile' && <section className="box">
        <div className="me">
          <Face name={user.name} photo={user.photo} size={72} />
          <div>
            <b>{user.role_name}</b>
            <p>{[user.phone, user.email].filter(Boolean).join(', ')}</p>
            <Button small icon={Camera} busy={photo.isPending} onClick={() => file.current?.click()}>{user.photo ? 'Change photo' : 'Add a photo'}</Button>
            {user.photo && <Button small kind="quiet" onClick={() => photo.mutate(null)}>Remove</Button>}
            <input ref={file} hidden type="file" accept="image/*" aria-label="Photo" onChange={(e) => { if (e.target.files?.[0]) photo.mutate(e.target.files[0]); e.target.value = '' }} />
          </div>
        </div>
        <form className="form" onSubmit={(e) => patch.mutate(values(e))}>
          <TextField label="Name" name="name" required defaultValue={user.name} />
          {user.role === 'owner' ? <TextField label="Username" name="username" required minLength={3} maxLength={30} autoCapitalize="none" spellCheck={false} defaultValue={user.username ?? ''} error={fieldOf(patch.error, 'username')} hint="You sign in with it." /> : <p className="field-hint">You sign in with {user.signs_in_with}.</p>}
          <TextField label="About you" name="about" maxLength={140} defaultValue={user.about} placeholder="On the counter until 5" />
          <Field label="Language of notifications and emails">{(id) => <select id={id} name="language" className="input" defaultValue={user.language}><option value="en">English</option><option value="ne">नेपाली</option></select>}</Field>
          <footer><Button kind="main" type="submit" busy={patch.isPending}>Save</Button></footer>
        </form>
      </section>}
      {part.id === 'phone' && <section className="box"><AppCode /><p><Link className="link" to="/get">Get it without the code</Link></p></section>}
      {part.id === 'alerts' && <Sounds user={user} mute={(muted) => patch.mutate({ muted })} />}
      {part.id === 'look' && <LookBox />}
      {part.id === 'company' && <CompanyBox />}
      {part.id === 'assistant' && <AiBox />}
      {part.id === 'security' && <PasswordBox />}
      </div>
    </div>
  )
}

function Sounds({ user, mute }: { user: User; mute: (groups: string[]) => void }) {
  const quiet = useSound((s) => s.quiet)
  const [push, setPush] = useState(permit)
  const [trying, setTrying] = useState(false)
  useEffect(() => {
    if (!trying) return
    loop('alarm')
    const timer = setTimeout(() => setTrying(false), 6000)
    return () => { clearTimeout(timer); hush('alarm') }
  }, [trying])
  const groups = [['tasks', 'Tasks', 'New, changed, finished and late'], ['comments', 'Comments', 'On tasks you take part in'], ['people', 'People', 'Missed calls and new colleagues'], ['mail', 'Email', 'New email in your company mailbox'], ['calendar', 'Calendar', 'Festivals, holidays and events']] as const
  return (
    <section className="box">
      <div className="line"><span><b>Alarm sound</b><small>Keep this tab open, so that alarms can ring here</small></span><Button small icon={Play} onClick={() => setTrying(!trying)}>{trying ? 'Stop' : 'Try it'}</Button></div>
      <div className="line">
        <span><b>{isIphone ? 'While the app is closed' : 'When this tab is in the background'}</b><small>{{ no: canInstall ? 'Put it on the home screen first, see below' : 'This browser gives notifications only at https or localhost', ask: 'Off', on: 'On', blocked: 'Blocked in the settings of the browser' }[push]}</small></span>
        {push === 'ask' && <Button small kind="main" onClick={() => void askPush().then(setPush)}>Allow</Button>}
      </div>
      {canInstall && <IphoneSteps />}
      <Switch label="Small sounds" hint="For messages and news. Alarms and calls always ring" on={!quiet} onChange={(on) => setQuiet(!on)} />
      {groups.map(([id, name, hint]) => (
        <Switch key={id} label={name} hint={hint} on={!user.muted.includes(id)} onChange={(on) => mute(on ? user.muted.filter((g) => g !== id) : [...user.muted, id])} />
      ))}
    </section>
  )
}

function LookBox() {
  const look = useLook((s) => s.look)
  return (
    <section className="box">
      <Pick<Look> label="Look" value={look} onChange={setLook} options={[{ value: 'auto', label: 'Like the computer' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
    </section>
  )
}

function CompanyBox() {
  const { data } = useQuery({ queryKey: ['company'], queryFn: () => api<Company>('/api/company/') })
  const keep = (c: Company) => { cache.setQueryData(['company'], c); again('mail-state', 'weather', 'month', 'soon') }
  const save = useMutation({ mutationFn: (body: object) => api<Company>('/api/company/', { method: 'PATCH', body }), onSuccess: (c) => { keep(c); saved() } })
  const [place, setPlace] = useState<Place>()
  const file = useRef<HTMLInputElement>(null)
  const logo = useMutation({
    mutationFn: async (f: File | null) => {
      if (!f) return api<Company>('/api/company/logo/', { method: 'DELETE' })
      const read = await readLogo(f)
      const c = await api<Company>('/api/company/logo/', { method: 'PUT', body: { logo: read.logo } })
      return read.accent ? api<Company>('/api/company/', { method: 'PATCH', body: { accent: read.accent } }) : c
    },
    onSuccess: keep, onError: (e) => toast({ title: e instanceof ApiError ? problem(e) : 'This picture cannot be read. Choose a PNG or JPEG.', tone: 'bad' }),
  })
  const e = (n: string) => fieldOf(save.error, n)
  const zones = Intl.supportedValuesOf('timeZone')
  if (!data) return <section className="box"><Loading /></section>
  return (
    <>
      <section className="box">
        <h3>Brand</h3>
        <div className="me">
          <Logo src={data.logo} size={84} />
          <div>
            <b>Logo</b>
            <p>PNG or JPEG, shown here and in the app. Its main colour becomes your brand colour.</p>
            <Button small icon={Camera} busy={logo.isPending} onClick={() => file.current?.click()}>{data.logo ? 'Change logo' : 'Add your logo'}</Button>
            {data.logo && <Button small kind="quiet" onClick={() => logo.mutate(null)}>Remove</Button>}
            <input ref={file} hidden type="file" accept="image/png,image/jpeg,image/webp" aria-label="Logo" onChange={(ev) => { if (ev.target.files?.[0]) logo.mutate(ev.target.files[0]); ev.target.value = '' }} />
          </div>
        </div>
        <div className="line">
          <span><b>Brand colour</b><small>Used for buttons and marks</small></span>
          <input key={data.accent} type="color" className="colour" aria-label="Colour of the company" defaultValue={data.accent || USUAL} onBlur={(ev) => ev.target.value.toLowerCase() !== (data.accent || USUAL).toLowerCase() && save.mutate({ accent: ev.target.value })} />
          {data.accent && <Button small kind="quiet" onClick={() => save.mutate({ accent: '' })}>Reset</Button>}
        </div>
      </section>
      <form className="form" onSubmit={(ev) => { const v = values(ev); save.mutate({ ...v, phone: account(v.phone), ...place }) }}>
        <section className="box">
          <h3>Company details</h3>
          <TextField label="Name" name="name" required defaultValue={data.name} error={e('name')} />
          <TextField label="What the company does" name="about" maxLength={500} defaultValue={data.about} error={e('about')} />
          <div className="two">
            <TextField label="Phone" name="phone" type="tel" defaultValue={data.phone} error={e('phone')} />
            <TextField label="Email for customers" name="email" type="email" defaultValue={data.email} error={e('email')} />
          </div>
          <div className="two">
            <TextField label="Website" name="website" defaultValue={data.website} error={e('website')} placeholder="yourcompany.com" />
            <TextField label="Address" name="address" defaultValue={data.address} error={e('address')} />
          </div>
          <TextField label="Company email domain" name="email_domain" defaultValue={data.email_domain} error={e('email_domain')} placeholder="yourcompany.com" hint="Shown as the example when staff connect their mailbox. Any address works." />
        </section>
        <section className="box">
          <h3>Region</h3>
          <div className="two">
            <Field label="Country" hint="Decides the calendar, the first day of the week and the working days." error={e('country')}>{(id) => <select id={id} name="country" className="input" defaultValue={data.country}>{countries.map(([c, name]) => <option key={c} value={c}>{name}</option>)}</select>}</Field>
            <Field label="Time zone" error={e('time_zone')}>
              {(id) => (
                <select id={id} name="time_zone" className="input" defaultValue={data.time_zone}>
                  <option value="">The usual one of the country</option>
                  {data.time_zone && !zones.includes(data.time_zone) && <option>{data.time_zone}</option>}
                  {zones.map((z) => <option key={z}>{z}</option>)}
                </select>
              )}
            </Field>
          </div>
          <CityField company={data} change={setPlace} error={e('city') ?? e('latitude') ?? e('longitude')} />
          {save.isError && <p className="field-error" role="alert">{problem(save.error)}</p>}
          <footer><Button kind="main" type="submit" busy={save.isPending}>Save changes</Button></footer>
        </section>
      </form>
    </>
  )
}

interface Place { city: string; latitude: number | null; longitude: number | null }
/** City for the weather on the first page. The place of a person is never asked for. */
function CityField({ company: c, change, error }: { company: Company; change: (place: Place) => void; error?: string }) {
  const places = useQuery({ queryKey: ['places'], staleTime: Infinity, queryFn: () => api<{ name: string; latitude: number; longitude: number }[]>('/api/places/') }).data ?? []
  const [v, setV] = useState({ city: c.city, latitude: String(c.latitude ?? ''), longitude: String(c.longitude ?? '') })
  const [other, setOther] = useState(false)
  const listed = places.some((p) => p.name === v.city && String(p.latitude) === v.latitude)
  const custom = other || (!!v.latitude && !listed && places.length > 0)
  const number = (text: string) => (text === '' ? null : +text)
  const put = (next: typeof v) => { setV(next); change({ city: next.city.trim(), latitude: number(next.latitude), longitude: number(next.longitude) }) }
  return (
    <>
      <Field label="City for the weather" hint="Shows the weather and sunrise on the first page. Choose “No weather” to hide them." error={error}>
        {(id) => (
          <select id={id} className="input" value={custom ? '?' : v.city} onChange={(e) => {
            const p = places.find((x) => x.name === e.target.value)
            setOther(e.target.value === '?')
            if (e.target.value !== '?') put({ city: p?.name ?? '', latitude: String(p?.latitude ?? ''), longitude: String(p?.longitude ?? '') })
          }}>
            <option value="">No weather</option>{places.map((p) => <option key={p.name}>{p.name}</option>)}<option value="?">Another city</option>
          </select>
        )}
      </Field>
      {custom && (
        <div className="three">
          <TextField label="City" required maxLength={60} value={v.city} onChange={(e) => put({ ...v, city: e.target.value })} />
          <TextField label="Latitude" type="number" step="any" min={-90} max={90} required value={v.latitude} onChange={(e) => put({ ...v, latitude: e.target.value })} />
          <TextField label="Longitude" type="number" step="any" min={-180} max={180} required value={v.longitude} onChange={(e) => put({ ...v, longitude: e.target.value })} />
        </div>
      )}
    </>
  )
}

const SKILLS: [LucideIcon, string, string][] = [
  [MessageCircleQuestion, 'Answers questions', 'What is late, who is free, what is due this week'],
  [ListPlus, 'Writes tasks', 'From one sentence or from an email, with steps'],
  [Sunrise, 'Sums up the day', 'What matters most, for owners and managers'],
  [FileText, 'Shortens emails', 'What the sender wants, in a few lines'],
  [PenLine, 'Helps you write', 'Email replies, better wording, English and Nepali'],
]
function AiBox() {
  const state = useAiState()
  const turn = useMutation({
    mutationFn: (assistant: boolean) => api<Company>('/api/company/', { method: 'PATCH', body: { assistant } }),
    onSuccess: (c) => { cache.setQueryData(['company'], c); again('ai'); saved(c.assistant ? 'The assistant is on' : 'The assistant is off') }, onError: (e) => toast({ title: problem(e), tone: 'bad' }),
  })
  if (!state) return <section className="box"><Loading /></section>
  return (
    <>
      <section className="box">
        <div className="line"><span><b>Status</b><small>{!state.set_up ? 'The administrator of this system has not added a key yet.' : state.on ? 'Ready for everyone in your company.' : 'Switched off for your company.'}</small></span><em className={`pill ${state.on ? 'pill-on' : ''}`}>{!state.set_up ? 'Not set up' : state.on ? 'On' : 'Off'}</em></div>
        {state.set_up && <Switch label="Use the assistant in this company" hint="Everyone can use it, each for the work they can see" on={state.on} onChange={(on) => turn.mutate(on)} />}
        {state.on && <div className="line"><span><b>Try it</b><small>Ask something about your open work</small></span><Link to="/ask" className="btn btn-main btn-small"><Sparkles size={15} />Ask</Link></div>}
      </section>
      <section className="box">
        <h3>What it does</h3>
        <ul className="skills">{SKILLS.map(([Icon, name, hint]) => <li key={name}><i aria-hidden><Icon size={19} /></i><span><b>{name}</b><small>{hint}</small></span></li>)}</ul>
      </section>
      <section className="box">
        <h3>Privacy</h3>
        <p className="lead">It works only when somebody presses its button. The text needed for that answer, such as the email or the task list, goes to the AI service that the administrator has set up. Private tasks and passwords are never sent. It changes nothing by itself: a person checks and saves.</p>
      </section>
    </>
  )
}

function PasswordBox() {
  const form = useRef<HTMLFormElement>(null)
  const go = useMutation({
    mutationFn: (v: Record<string, string>) => post<{ access: string; refresh: string; user: User }>('/api/auth/change-password/', v),
    onSuccess: (r) => { startSession(r); form.current?.reset(); saved('Password changed. Other devices are signed out.') },
  })
  return (
    <section className="box">
      <form ref={form} className="form" onSubmit={(e) => go.mutate(values(e))}>
        <TextField label="Current password" name="old" type="password" autoComplete="current-password" required error={fieldOf(go.error, 'old')} />
        <TextField label="New password" name="new" type="password" autoComplete="new-password" required minLength={8} error={fieldOf(go.error, 'password')} />
        {go.isError && !fieldOf(go.error, 'old') && !fieldOf(go.error, 'password') && <p className="field-error" role="alert">{problem(go.error)}</p>}
        <footer><Button type="submit" busy={go.isPending}>Change password</Button></footer>
      </form>
    </section>
  )
}
