import { useMutation, useQuery } from '@tanstack/react-query'
import { Bell, CalendarPlus, ChevronLeft, ChevronRight, PenLine, RotateCcw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { awayText } from '../components/DateRow'
import { DatePick } from '../components/DatePick'
import { useOfficeClock } from '../components/Hero'
import { Button, Field, IconButton, Loading, Pick, Sheet, Switch, TextField, Trouble } from '../components/ui'
import { ApiError, api, me, post, problem } from '../lib/api'
import { bsText, toBs } from '../lib/bs'
import { calendarChanged, useMonth } from '../lib/queries'
import { newTask, toast } from '../lib/store'
import { at } from '../lib/time'
import type { CalendarDay, EntryInput, EntryKind, Happening, MovedFestival } from '../lib/types'

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const DAYS_NE = ['आइत', 'सोम', 'मंगल', 'बुध', 'बिही', 'शुक्र', 'शनि']
export const KINDS: { value: EntryKind; label: string }[] = [
  { value: 'office', label: 'Office event' }, { value: 'meeting', label: 'Meeting' }, { value: 'trip', label: 'Trip or group' }, { value: 'birthday', label: 'Birthday' }, { value: 'holiday', label: 'Office closed' }, { value: 'other', label: 'Something else' },
]
const REMIND = [[0, 'That morning'], [1, 'The day before'], [2, '2 days before'], [3, '3 days before'], [7, 'A week before']] as const
const fail = (e: unknown) => toast({ title: problem(e), tone: 'bad' })
const nameOf = (e: Happening) => (me()?.language === 'ne' && e.title_ne) || e.title

export function Calendar() {
  const user = me()!
  const nepal = user.country === 'NP'
  const today = useOfficeClock().day
  const [params, setParams] = useSearchParams()
  const asked = params.get('day')
  const day = asked && toBs(asked) ? asked : today
  const [system, setSystem] = useState<'bs' | 'ad'>(nepal ? 'bs' : 'ad')
  const [form, setForm] = useState<Partial<Happening> | null>(null)
  const b = toBs(day)!
  const [year, month] = system === 'bs' ? [b.year, b.month] : [+day.slice(0, 4), +day.slice(5, 7)]
  const { data, error, refetch } = useMonth(system, year, month)
  const choose = (iso: string) => setParams(iso === today ? {} : { day: iso }, { replace: true })
  const chosen = data?.days.find((d) => d.ad === day)

  function step(n: number) {
    if (!data) return
    const edge = new Date(`${data.days[n < 0 ? 0 : data.days.length - 1].ad}T12:00Z`)
    edge.setUTCDate(edge.getUTCDate() + n)
    const iso = edge.toISOString().slice(0, 10)
    const e = toBs(iso)
    if (!e || iso < '1944-02' || iso > '2034-01-31') return
    // Backwards lands on the last day of the month before; the first is nicer to start from.
    const first = new Date(edge)
    first.setUTCDate(edge.getUTCDate() - (n > 0 ? 0 : (system === 'bs' ? e.day : edge.getUTCDate()) - 1))
    choose(first.toISOString().slice(0, 10))
  }
  const ends = data && [data.days[0], data.days[data.days.length - 1]]
  const other = ends && (system === 'bs'
    ? ends.map((d) => new Date(`${d.ad}T12:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }))
    : ends.map((d) => `${d.month_name} ${d.year}`))
  return (
    <div className="page page-wide">
      <header className="page-head">
        <div>
          <h1 className="month-name">{data ? system === 'bs' ? <><span lang="ne">{data.name_ne} {data.days[0].year_ne}</span> <small>{data.name} {data.year}</small></> : <>{data.name} {data.year}</> : 'Calendar'}</h1>
          {other && nepal && <p className="lead">{other[0] === other[1] ? other[0] : `${other[0]} to ${other[1]}`}</p>}
        </div>
        <div className="head-tools">
          {nepal && <Pick<'bs' | 'ad'> label="Which calendar" value={system} onChange={setSystem} options={[{ value: 'bs', label: 'नेपाली' }, { value: 'ad', label: 'English' }]} />}
          <IconButton icon={ChevronLeft} label="Month before" onClick={() => step(-1)} />
          <Button small disabled={day === today} onClick={() => choose(today)}>Today</Button>
          <IconButton icon={ChevronRight} label="Month after" onClick={() => step(1)} />
          <Button kind="main" icon={CalendarPlus} onClick={() => setForm({ date: day })}>Add an event</Button>
        </div>
      </header>
      {error && !data ? <Trouble retry={() => void refetch()} /> : !data ? <Loading /> : (
        <div className="cal-in">
          <section className="box cal-box" aria-label="Month">
            <div className="cal-names" aria-hidden>{DAYS.map((d, i) => <span key={d} className={i === 6 && nepal ? 'bad' : ''}>{nepal && <b lang="ne">{DAYS_NE[i]}</b>} {d.slice(0, 3)}</span>)}</div>
            <div className="cal">
              {data.days.map((d, i) => (
                <button
                  key={d.ad} type="button" style={i ? undefined : { gridColumnStart: d.weekday + 1 }} aria-pressed={d.ad === day}
                  className={`cal-day ${d.off ? 'cal-off' : ''} ${d.ad === today ? 'cal-today' : ''} ${d.ad === day ? 'on' : ''}`}
                  aria-label={`${DAYS[d.weekday]}, ${bsText(d.ad)}, ${d.ad}${d.events.length ? `: ${d.events.map((e) => e.title).join(', ')}` : ''}`}
                  onClick={() => choose(d.ad)} onDoubleClick={() => setForm({ date: d.ad })}
                >
                  <span className="cal-no">{system === 'bs' ? <b lang="ne">{d.day_ne}</b> : <b>{+d.ad.slice(8)}</b>}{nepal && <small lang={system === 'bs' ? 'en' : 'ne'}>{system === 'bs' ? +d.ad.slice(8) : d.day_ne}</small>}</span>
                  {d.events.slice(0, 2).map((e) => <span key={e.key} className={`cal-event kind-${e.kind} ${e.off === 'all' ? 'cal-event-off' : ''}`}>{nameOf(e)}</span>)}
                  {d.events.length > 2 && <span className="cal-more">{d.events.length - 2} more</span>}
                </button>
              ))}
            </div>
            {nepal && !data.listed && <p className="field-hint">The dates of festivals in this year are calculated. The government publishes its list shortly before the year begins, and may decide otherwise.{user.manages && ' You can correct a date for your company: choose the day.'}</p>}
          </section>
          <aside className="cal-side">
            {chosen && <DayBox day={chosen} nepal={nepal} edit={setForm} />}
            {nepal && <Converter />}
            {user.manages && nepal && <Changes />}
          </aside>
        </div>
      )}
      {form && <EventForm key={form.id ?? 'new'} start={form} nepal={nepal} onClose={() => setForm(null)} onSaved={(iso) => { setForm(null); choose(iso) }} />}
    </div>
  )
}

function DayBox({ day: d, nepal, edit }: { day: CalendarDay; nepal: boolean; edit: (e: Partial<Happening>) => void }) {
  const [moving, setMoving] = useState<Happening | null>(null)
  const drop = useMutation({ mutationFn: (id: number) => api(`/api/calendar/events/${id}/`, { method: 'DELETE' }), onSuccess: calendarChanged, onError: fail })
  return (
    <section className="box day-box" aria-live="polite">
      <header>
        {nepal && <b className={d.off ? 'day-no bad' : 'day-no'} lang="ne">{d.day_ne}</b>}
        <div>
          {nepal ? <><h2 lang="ne">{d.month_name_ne} {d.year_ne}, {d.weekday_ne}</h2><p className="lead">{new Date(`${d.ad}T12:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p><p className="lead"><span lang="ne">{d.tithi_name_ne}</span> ({d.tithi_name})</p></>
            : <h2>{new Date(`${d.ad}T12:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</h2>}
        </div>
      </header>
      {!d.events.length && <p className="lead">{awayText(d.ad) === 'Going on' ? 'Nothing was on this day.' : 'Nothing on this day yet.'}</p>}
      {d.events.map((e) => (
        <article key={e.key} className={`event kind-${e.kind}`}>
          <div>
            <h3>{e.time && `${e.time} `}{nameOf(e)}</h3>
            {e.title_ne && <p lang="ne">{me()?.language === 'ne' ? e.title : e.title_ne}</p>}
            {e.off === 'all' && <p className="event-off">{e.kind === 'holiday' ? 'The office is closed' : 'Public holiday'}{e.who && `: ${e.who}`}</p>}
            {e.off === 'some' && <p>Holiday for: {e.who}</p>}
            {!e.off && e.who && <p>{e.who}</p>}
            {e.expected && <p>Expected date, calculated</p>}
            {e.moved && <p>Date set by your company</p>}
            {e.days > 1 && <p>{e.days} days, from {bsText(e.date)}</p>}
            {e.notes && <p className="event-notes">{e.notes}</p>}
            {e.id && <p>{e.everyone ? `For all staff, from ${e.by}` : 'Only you see this'}{e.yearly && ', every year'}</p>}
          </div>
          {e.mine && <span className="person-do"><IconButton icon={PenLine} label={`Change ${e.title}`} onClick={() => edit(e)} /><IconButton icon={Trash2} label={`Delete ${e.title}`} disabled={drop.isPending} onClick={() => drop.mutate(e.id!)} /></span>}
          {e.kind === 'festival' && nepal && me()?.manages && <IconButton icon={PenLine} label={`Correct the date of ${e.title}`} onClick={() => setMoving(e)} />}
        </article>
      ))}
      <div className="day-do">
        <Button small icon={CalendarPlus} onClick={() => edit({ date: d.ad })}>Add an event</Button>
        <Button small kind="quiet" onClick={() => newTask({ due_at: at(d.ad, '').toISOString() })}>Add a task</Button>
      </div>
      {moving && <MoveFestival event={moving} onClose={() => setMoving(null)} />}
    </section>
  )
}

function MoveFestival({ event: e, onClose }: { event: Happening; onClose: () => void }) {
  const [day, setDay] = useState(e.date)
  const url = `/api/calendar/festivals/${e.year}/${e.key}/`
  const go = useMutation({ mutationFn: (date: string | null) => api(url, { method: 'PUT', body: { date } }), onSuccess: () => { calendarChanged(); onClose() } })
  const back = useMutation({ mutationFn: () => api(url, { method: 'DELETE' }), onSuccess: () => { calendarChanged(); onClose() }, onError: fail })
  return (
    <Sheet title={e.title} onClose={onClose}>
      <div className="form">
        <Field label="Date in your company" hint="Everyone in your company sees it on this day, and is reminded for it. Other companies are not affected." error={go.error ? problem(go.error) : undefined}>{() => <DatePick name="Date" value={day} onChange={setDay} from={2080} />}</Field>
        <div className="day-do">
          <Button small busy={go.isPending} onClick={() => go.mutate(null)}>We do not keep this day</Button>
          {e.moved && <Button small kind="quiet" icon={RotateCcw} busy={back.isPending} onClick={() => back.mutate()}>Usual date</Button>}
        </div>
        <footer><Button onClick={onClose}>Cancel</Button><Button kind="main" busy={go.isPending} disabled={day === e.date} onClick={() => go.mutate(day)}>Save the date</Button></footer>
      </div>
    </Sheet>
  )
}

function Changes() {
  const { data } = useQuery({ queryKey: ['moved'], queryFn: () => api<MovedFestival[]>('/api/calendar/festivals/') })
  const back = useMutation({ mutationFn: (m: MovedFestival) => api(`/api/calendar/festivals/${m.year}/${m.key}/`, { method: 'DELETE' }), onSuccess: calendarChanged, onError: fail })
  if (!data?.length) return null
  return (
    <section className="box">
      <h2>Festivals you changed</h2>
      {data.map((m) => (
        <div key={m.key + m.year} className="line">
          <span><b>{m.title}</b><small>{m.date ? `${bsText(m.date)}, usually ${bsText(m.usual)}` : `Hidden in ${m.year}`}</small></span>
          <IconButton icon={RotateCcw} label={`Usual date of ${m.title}`} onClick={() => back.mutate(m)} />
        </div>
      ))}
    </section>
  )
}

function Converter() {
  const [day, setDay] = useState(() => new Date().toLocaleDateString('en-CA'))
  return (
    <section className="box">
      <h2>Change a date</h2>
      <DatePick name="Date" value={day} onChange={setDay} />
      <p className="convert"><b lang="ne">{bsText(day, true)}</b><span>{new Date(`${day}T12:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span></p>
    </section>
  )
}

function EventForm({ start, nepal, onClose, onSaved }: { start: Partial<Happening>; nepal: boolean; onClose: () => void; onSaved: (iso: string) => void }) {
  const user = me()!
  const [v, setV] = useState<EntryInput>({
    title: start.title ?? '', notes: start.notes ?? '', kind: (start.kind as EntryKind) ?? 'office', date: start.id ? start.first! : start.date!, days: start.days ?? 1, time: start.time ?? null,
    yearly: start.yearly ?? '', everyone: start.everyone ?? user.manages, remind: start.remind ?? [0, 1],
  })
  const set = (part: Partial<EntryInput>) => setV((old) => ({ ...old, ...part }))
  const go = useMutation({
    mutationFn: () => (start.id ? api<Happening>(`/api/calendar/events/${start.id}/`, { method: 'PATCH', body: v }) : post<Happening>('/api/calendar/events/', v)),
    onSuccess: (e) => {
      calendarChanged()
      toast({ title: v.everyone ? 'In everyone\'s calendar' : 'In your calendar', body: e.title, tone: 'good' }, 3000)
      onSaved(start.id ? start.date! : e.date)
    },
  })
  const e = (n: string) => (go.error instanceof ApiError ? go.error.field(n) : undefined)
  return (
    <Sheet title={start.id ? 'Change the event' : 'New event'} onClose={onClose} wide>
      <form className="form" onSubmit={(ev) => { ev.preventDefault(); go.mutate() }}>
        <TextField label="What" required maxLength={120} value={v.title} onChange={(ev) => set({ title: ev.target.value })} error={e('title')} placeholder="Staff dinner" />
        <Field label="Day" error={e('date')}>{() => <DatePick name="Day" value={v.date} onChange={(date) => set({ date })} nepali={nepal} from={v.kind === 'birthday' || v.yearly ? 2000 : 2080} />}</Field>
        <div className="two">
          <TextField label="Time, if it has one" type="time" value={v.time ?? ''} onChange={(ev) => set({ time: ev.target.value || null })} error={e('time')} hint={v.time ? 'A reminder also comes 30 minutes before.' : undefined} />
          <TextField label="How many days" type="number" min={1} max={60} required value={v.days || ''} onChange={(ev) => set({ days: +ev.target.value })} error={e('days')} />
        </div>
        <div className="two">
          <Field label="Kind">{(id) => <select id={id} className="input" value={v.kind} onChange={(ev) => set({ kind: ev.target.value as EntryKind })}>{KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</select>}</Field>
          <Field label="Again">{(id) => <select id={id} className="input" value={v.yearly} onChange={(ev) => set({ yearly: ev.target.value as EntryInput['yearly'] })}><option value="">Only once</option>{nepal && <option value="bs">Every year, Nepali date</option>}<option value="ad">Every year{nepal && ', English date'}</option></select>}</Field>
        </div>
        <fieldset className="field">
          <legend className="label">Remind</legend>
          <div className="chips">
            {REMIND.map(([n, name]) => <button key={n} type="button" className={v.remind.includes(n) ? 'chip on' : 'chip'} aria-pressed={v.remind.includes(n)} onClick={() => set({ remind: v.remind.includes(n) ? v.remind.filter((x) => x !== n) : [...v.remind, n] })}><Bell size={13} /> {name}</button>)}
          </div>
        </fieldset>
        {user.manages && <Switch label="For all staff" hint="Everyone sees it, is told now and is reminded. Otherwise only you." on={v.everyone} onChange={(everyone) => set({ everyone })} />}
        <Field label="Notes" error={e('notes')}>{(id) => <textarea id={id} className="input" rows={2} maxLength={2000} value={v.notes} onChange={(ev) => set({ notes: ev.target.value })} />}</Field>
        {go.isError && !['title', 'date', 'time', 'days', 'notes'].some(e) && <p className="field-error" role="alert">{problem(go.error)}</p>}
        <footer><Button onClick={onClose}>Cancel</Button><Button kind="main" type="submit" busy={go.isPending}>{start.id ? 'Save' : 'Add to the calendar'}</Button></footer>
      </form>
    </Sheet>
  )
}
