import { useMutation, useQuery } from '@tanstack/react-query'
import { Camera, LogOut, MapPin, Play } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'

import { Button, Face, Field, Loading, Logo, Pick, Switch, TextField } from '../components/ui'
import { ApiError, account, api, clearSession, post, problem, setUser, startSession, useSession } from '../lib/api'
import { USUAL, readLogo } from '../lib/brand'
import countries from '../lib/countries.json'
import { again, cache, useAi } from '../lib/queries'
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

export function Settings() {
  const user = useSession((s) => s.user)!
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
    <div className="page page-narrow">
      <header className="page-head"><h1>Settings</h1><Button icon={LogOut} onClick={() => void leave()}>Sign out</Button></header>

      <section className="box">
        <h2>You</h2>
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
      </section>

      <section className="box">
        <h2>Phone app</h2>
        <p>Tasks, alarms and messages on your Android phone. <Link className="link" to="/welcome">Get the app</Link></p>
      </section>

      <Sounds user={user} mute={(muted) => patch.mutate({ muted })} />
      <LookBox />
      {user.role === 'owner' && <CompanyBox />}
      {user.role === 'owner' && <AiBox />}
      <PasswordBox />
      <AppBox />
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
      <h2>Alarms and notifications</h2>
      <div className="line"><span><b>Alarm sound</b><small>Keep this tab open, so that alarms can ring here</small></span><Button small icon={Play} onClick={() => setTrying(!trying)}>{trying ? 'Stop' : 'Try it'}</Button></div>
      <div className="line">
        <span><b>When this tab is in the background</b><small>{{ no: 'This browser gives notifications only at https or localhost', ask: 'Off', on: 'On', blocked: 'Blocked in the settings of the browser' }[push]}</small></span>
        {push === 'ask' && <Button small kind="main" onClick={() => void askPush().then(setPush)}>Allow</Button>}
      </div>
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
      <h2>Look</h2>
      <Pick<Look> label="Look" value={look} onChange={setLook} options={[{ value: 'auto', label: 'Like the computer' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
    </section>
  )
}

function CompanyBox() {
  const { data } = useQuery({ queryKey: ['company'], queryFn: () => api<Company>('/api/company/') })
  const keep = (c: Company) => { cache.setQueryData(['company'], c); again('mail-state', 'weather', 'month', 'soon') }
  const save = useMutation({ mutationFn: (body: object) => api<Company>('/api/company/', { method: 'PATCH', body }), onSuccess: (c) => { keep(c); saved() } })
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
  if (!data) return <section className="box"><h2>Company</h2><Loading /></section>
  return (
    <>
      <section className="box">
        <h2>Company</h2>
        <div className="me">
          <Logo src={data.logo} size={84} />
          <div>
            <b>Logo</b>
            <p>PNG or JPEG. Everyone sees it here and in the app, and its main colour becomes the colour of the buttons.</p>
            <Button small icon={Camera} busy={logo.isPending} onClick={() => file.current?.click()}>{data.logo ? 'Change logo' : 'Add your logo'}</Button>
            {data.logo && <Button small kind="quiet" onClick={() => logo.mutate(null)}>Remove</Button>}
            <input ref={file} hidden type="file" accept="image/png,image/jpeg,image/webp" aria-label="Logo" onChange={(ev) => { if (ev.target.files?.[0]) logo.mutate(ev.target.files[0]); ev.target.value = '' }} />
          </div>
        </div>
        <div className="line">
          <span><b>Colour</b><small>Of the buttons and marks</small></span>
          <input key={data.accent} type="color" className="colour" aria-label="Colour of the company" defaultValue={data.accent || USUAL} onBlur={(ev) => ev.target.value.toLowerCase() !== (data.accent || USUAL).toLowerCase() && save.mutate({ accent: ev.target.value })} />
          {data.accent && <Button small kind="quiet" onClick={() => save.mutate({ accent: '' })}>Usual</Button>}
        </div>
        <form className="form" onSubmit={(ev) => { const v = values(ev); save.mutate({ ...v, phone: account(v.phone) }) }}>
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
          <div className="two">
            <TextField label="Company email domain" name="email_domain" defaultValue={data.email_domain} error={e('email_domain')} placeholder="yourcompany.com" hint="Everyone with an address there can open their own mailbox under Mail. Another domain disconnects the mailboxes of the old one." />
            <Field label="Who runs your email" error={e('mail_provider')}>{(id) => <select id={id} name="mail_provider" className="input" defaultValue={data.mail_provider}><option value="google">Google (Gmail, Workspace)</option><option value="zoho">Zoho</option><option value="own">Our web host (cPanel)</option></select>}</Field>
          </div>
          {save.isError && <p className="field-error" role="alert">{problem(save.error)}</p>}
          <footer><Button kind="main" type="submit" busy={save.isPending}>Save company</Button></footer>
        </form>
      </section>
      <PlaceBox company={data} save={(body) => save.mutateAsync(body)} />
    </>
  )
}

/** Where the office is, for the weather. It is one place for the company. Nobody's own position is ever kept. */
function PlaceBox({ company: c, save }: { company: Company; save: (body: object) => Promise<Company> }) {
  const places = useQuery({ queryKey: ['places'], staleTime: Infinity, queryFn: () => api<{ name: string; latitude: number; longitude: number }[]>('/api/places/') }).data ?? []
  const [v, setV] = useState({ city: c.city, latitude: c.latitude === null ? '' : String(c.latitude), longitude: c.longitude === null ? '' : String(c.longitude) })
  const [wrong, setWrong] = useState('')
  const [busy, setBusy] = useState(false)
  const listed = places.some((p) => p.name === v.city && String(p.latitude) === v.latitude)
  const [other, setOther] = useState(false)
  function here() {
    setBusy(true)
    navigator.geolocation.getCurrentPosition(
      (p) => { setBusy(false); setOther(true); setV((old) => ({ city: other || !listed ? old.city : '', latitude: p.coords.latitude.toFixed(2), longitude: p.coords.longitude.toFixed(2) })) },
      () => { setBusy(false); setWrong('The browser does not say where this computer is. Choose the city from the list.') }, { timeout: 10000 },
    )
  }
  async function go(e: FormEvent) {
    e.preventDefault()
    setWrong('')
    try {
      await save({ city: v.city.trim(), latitude: v.latitude === '' ? null : +v.latitude, longitude: v.longitude === '' ? null : +v.longitude })
    } catch (x) {
      setWrong(problem(x))
    }
  }
  const custom = other || (!!v.latitude && !listed && places.length > 0)
  return (
    <section className="box" id="place">
      <h2>Office location</h2>
      <p className="lead">For the weather and the sunrise on the first page. Only the place of the office is saved, never where people are.</p>
      <form className="form" onSubmit={(e) => void go(e)}>
        <Field label="City">
          {(id) => (
            <select id={id} className="input" value={custom ? '?' : v.city} onChange={(e) => {
              const p = places.find((x) => x.name === e.target.value)
              setOther(e.target.value === '?')
              setV(p ? { city: p.name, latitude: String(p.latitude), longitude: String(p.longitude) } : { ...v, ...(e.target.value === '' && { city: '', latitude: '', longitude: '' }) })
            }}>
              <option value="">Not set</option>{places.map((p) => <option key={p.name}>{p.name}</option>)}<option value="?">Another place</option>
            </select>
          )}
        </Field>
        {custom && (
          <>
            <TextField label="Name of the place" required maxLength={80} value={v.city} onChange={(e) => setV({ ...v, city: e.target.value })} />
            <div className="two">
              <TextField label="Latitude" type="number" step="any" min={-90} max={90} required value={v.latitude} onChange={(e) => setV({ ...v, latitude: e.target.value })} />
              <TextField label="Longitude" type="number" step="any" min={-180} max={180} required value={v.longitude} onChange={(e) => setV({ ...v, longitude: e.target.value })} />
            </div>
          </>
        )}
        {wrong && <p className="field-error" role="alert">{wrong}</p>}
        <footer>{'geolocation' in navigator && window.isSecureContext && <Button kind="quiet" icon={MapPin} busy={busy} onClick={here}>This computer is in the office</Button>}<Button kind="main" type="submit">Save location</Button></footer>
      </form>
    </section>
  )
}

function AiBox() {
  const on = useAi()
  return (
    <section className="box">
      <h2>Assistant</h2>
      <p className="lead">{on ? 'On. It fills in tasks from a sentence, suggests steps, drafts answers to emails and sums up the day. What it reads goes to Anthropic, which runs Claude. Private tasks are never sent.'
        : 'Off. It writes tasks from a sentence, suggests steps, drafts answers to emails and sums up the day. To switch it on, put your Anthropic key in backend/.env on the server. The README says how.'}</p>
    </section>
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
      <h2>Password</h2>
      <form ref={form} className="form" onSubmit={(e) => go.mutate(values(e))}>
        <TextField label="Current password" name="old" type="password" autoComplete="current-password" required error={fieldOf(go.error, 'old')} />
        <TextField label="New password" name="new" type="password" autoComplete="new-password" required minLength={8} error={fieldOf(go.error, 'password')} />
        {go.isError && !fieldOf(go.error, 'old') && !fieldOf(go.error, 'password') && <p className="field-error" role="alert">{problem(go.error)}</p>}
        <footer><Button type="submit" busy={go.isPending}>Change password</Button></footer>
      </form>
    </section>
  )
}

/** Its codes reset a forgotten password, which matters while the server cannot send email. */
function AppBox() {
  const { data, refetch } = useQuery({ queryKey: ['authenticator'], queryFn: () => api<{ on: boolean }>('/api/auth/authenticator/') })
  const start = useMutation({ mutationFn: (v: Record<string, string>) => post<{ secret: string; qr: string }>('/api/auth/authenticator/', v) })
  const prove = useMutation({ mutationFn: (v: Record<string, string>) => api('/api/auth/authenticator/', { method: 'PUT', body: v }), onSuccess: () => { start.reset(); void refetch(); saved('The app is linked') } })
  const off = useMutation({ mutationFn: (v: Record<string, string>) => api('/api/auth/authenticator/', { method: 'DELETE', body: v }), onSuccess: () => void refetch() })
  if (!data) return null
  const now = data.on ? off : start
  return (
    <section className="box">
      <h2>Authenticator app</h2>
      <p className="lead">{data.on ? 'Linked. Its codes let you in when you forget your password.' : 'Link an app such as Google Authenticator. Its codes let you in when you forget your password.'}</p>
      {start.data && !data.on ? (
        <form className="form" onSubmit={(e) => prove.mutate(values(e))}>
          <img src={start.data.qr} alt="QR code for the authenticator app" width={180} height={180} className="qr" />
          <p className="field-hint">Or type this key into the app: <code>{start.data.secret}</code></p>
          <TextField label="Code from the app" name="code" inputMode="numeric" autoComplete="one-time-code" required error={fieldOf(prove.error, 'code')} />
          <footer><Button kind="main" type="submit" busy={prove.isPending}>Link the app</Button></footer>
        </form>
      ) : (
        <form className="form" onSubmit={(e) => now.mutate(values(e))}>
          <TextField label="Your password" name="password" type="password" autoComplete="current-password" required error={fieldOf(now.error, 'password')} />
          <footer><Button type="submit" busy={now.isPending}>{data.on ? 'Unlink the app' : 'Link an app'}</Button></footer>
        </form>
      )}
    </section>
  )
}
