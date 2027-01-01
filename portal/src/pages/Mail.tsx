import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query'
import { ArrowLeft, ImageOff, Inbox, ListPlus, Mail as MailIcon, MailOpen, Paperclip, PenLine, Reply, ReplyAll, Search, Send, Sparkles, Star, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'

import { Reword } from '../components/Reword'
import { Button, Empty, Face, IconButton, Loading, Pick, Sheet, TextField, Trouble } from '../components/ui'
import { ApiError, api, problem } from '../lib/api'
import { again, cache, askAi, draftTask, useAi } from '../lib/queries'
import { newTask, toast } from '../lib/store'
import { ago } from '../lib/time'
import type { MailFull, MailHead, MailPage, MailState } from '../lib/types'

type Folder = 'inbox' | 'sent' | 'trash'
const ELSEWHERE = 'New emails for this address go to another service, so this mailbox may only hold old ones. Your web host can change that.'
const WAIT = 60000 // a mail server far away takes its time
const useMailState = () => useQuery({ queryKey: ['mail-state'], queryFn: () => api<MailState>('/api/mail/') })

export function Mail() {
  const { data, error, refetch } = useMailState()
  if (!data) return <div className="mail-pad">{error ? <Trouble retry={() => void refetch()} /> : <Loading />}</div>
  return data.connected && !data.broken ? <Box state={data} /> : <Connect state={data} />
}

const PUBLIC_GOOGLE = /@(gmail|googlemail)\.com$/i

function Connect({ state }: { state: MailState }) {
  const [params, set] = useSearchParams()
  const joined = (s: MailState) => { cache.setQueryData(['mail-state'], s); again('mails'); toast(s.elsewhere ? { title: 'Your webmail is connected', body: ELSEWHERE } : { title: 'Your mailbox is connected', tone: 'good' }, s.elsewhere ? 20000 : undefined) }
  const ask = useMutation({
    mutationFn: () => api<{ url: string }>('/api/mail/google/', { method: 'POST', body: {} }),
    onSuccess: ({ url }) => location.assign(url),
  })
  const finish = useMutation({ mutationFn: (body: object) => api<MailState>('/api/mail/google/', { method: 'PUT', body, wait: WAIT }), onSuccess: joined })
  // Google comes back here with a code that counts once.
  const code = params.get('code')
  const refused = useRef(params.has('refused')).current
  const used = useRef('')
  useEffect(() => {
    if (!code || used.current === code) return
    used.current = code
    finish.mutate({ code, state: params.get('state') ?? '' })
    set({}, { replace: true })
  })
  const [address, setAddress] = useState(state.address)
  const [byHand, setByHand] = useState(false)
  const gmail = PUBLIC_GOOGLE.test(address.trim())
  const go = useMutation({
    mutationFn: (body: object) => api<MailState>('/api/mail/', { method: 'POST', body, wait: WAIT }),
    onSuccess: joined,
  })
  const wrong = (f: string) => (go.error instanceof ApiError ? go.error.field(f) : undefined)
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    go.mutate(Object.fromEntries(new FormData(e.currentTarget)))
  }
  return (
    <div className="mail-pad">
      <div className="page page-narrow">
        <header className="page-head"><h1>{state.broken ? 'Connect your mailbox again' : 'Open your email here'}</h1></header>
        <section className="box">
          {state.broken && <p className="field-error">The mail server no longer lets us in.</p>}
          <p className="lead">Only you can read it. The owner and your colleagues cannot, and no email is copied into Staff Management System.</p>
          <form className="form" onSubmit={save}>
            <TextField label="Email" name="address" type="email" required value={address} onChange={(e) => setAddress(e.target.value)} placeholder={`you@${state.domain || 'yourcompany.com'}`} hint="Webmail, Gmail, Zoho, Yahoo or another one. The mail server is found by itself." error={wrong('address')} />
            <TextField label={gmail ? 'Google app password' : 'Email password'} name="password" type="password" autoComplete="off" required error={wrong('password')} hint={gmail ? 'Google does not take your usual password here.' : 'For webmail, the same password as on the webmail page. It is kept encrypted.'} />
            {gmail && (
              <ol className="how">
                <li>Switch on 2-step verification in your Google account, if it is off.</li>
                <li>Open <a className="link" href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">Google app passwords</a> and make one.</li>
                <li>Paste its 16 letters above.</li>
              </ol>
            )}
            {(byHand || wrong('server')) && <TextField label="Mail server (optional)" name="server" placeholder="mail.yourcompany.com" hint="The IMAP server. Your web host can tell you." error={wrong('server')} />}
            {go.isError && !wrong('address') && !wrong('password') && !wrong('server') && <p className="field-error" role="alert">{problem(go.error)}</p>}
            <footer>
              {!byHand && !wrong('server') && <Button type="button" kind="quiet" onClick={() => setByHand(true)}>Write the server myself</Button>}
              <Button kind="main" type="submit" busy={go.isPending}>{go.isPending ? 'Looking for your mail server' : 'Connect mailbox'}</Button>
            </footer>
          </form>
          {state.google && (
            <div className="form">
              <Button icon={MailIcon} busy={ask.isPending || finish.isPending} onClick={() => ask.mutate()}>Continue with Google</Button>
              <p className="field-hint">For Gmail and Google Workspace. Sign in on Google's page and tick the box for Gmail, no password is needed here. You can take it back at any time.</p>
              {(ask.isError || finish.isError) && <p className="field-error" role="alert">{problem(ask.error ?? finish.error)}</p>}
              {refused && !finish.isError && <p className="field-error" role="alert">You did not agree on Google's page, so nothing was connected.</p>}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

interface Writing { to: string; cc: string; subject: string; quote: string; about?: { folder: Folder; mail: MailFull } }
const blank: Writing = { to: '', cc: '', subject: '', quote: '' }

function Box({ state }: { state: MailState }) {
  const [params, set] = useSearchParams()
  const [folder, setFolder] = useState<Folder>('inbox')
  const [q, setQ] = useState('')
  const [asked, setAsked] = useState('')
  const [writing, setWriting] = useState<Writing | null>(null)
  const uid = Number(params.get('mail')) || 0
  const open = (id: number) => set((p) => { if (id) p.set('mail', String(id)); else p.delete('mail'); return p })
  const list = useInfiniteQuery({
    queryKey: ['mails', folder, asked], initialPageParam: 0, refetchInterval: 120000,
    queryFn: ({ pageParam }) => api<MailPage>(`/api/mail/list/?${new URLSearchParams({ folder, q: asked, before: String(pageParam) })}`, { wait: WAIT }),
    getNextPageParam: (last) => last.more ?? undefined,
  })
  const mails = list.data?.pages.flatMap((p) => p.messages) ?? []
  const lost = list.error instanceof ApiError && ['reconnect', 'refused', 'off'].includes(String(list.error.body.code))
  return (
    <div className={uid ? 'talk mail talk-open' : 'talk mail'}>
      <section className="talk-list">
        <header className="mail-head"><h1>Mail</h1><Button small kind="main" icon={PenLine} onClick={() => setWriting(blank)}>Write</Button></header>
        <div className="mail-tools">
          <Pick<Folder> label="Folder" value={folder} onChange={(f) => { setFolder(f); open(0) }} options={[{ value: 'inbox', label: 'Inbox' }, { value: 'sent', label: 'Sent' }, { value: 'trash', label: 'Bin' }]} />
          <form className="search" onSubmit={(e) => { e.preventDefault(); setAsked(q.trim()) }}>
            <Search size={16} /><input aria-label="Search email" placeholder="Search, then Enter" value={q} onChange={(e) => { setQ(e.target.value); if (!e.target.value) setAsked('') }} />
          </form>
        </div>
        {list.isError && !list.data ? (
          <div className="empty"><h3>Your mail could not be loaded</h3><p>{problem(list.error)}</p><Button onClick={() => (lost ? again('mail-state') : void list.refetch())}>{lost ? 'Connect again' : 'Try again'}</Button></div>
        ) : !list.data ? <Loading /> : !mails.length ? <Empty icon={Inbox} title={asked ? 'Nothing found' : 'Nothing here'} /> : (
          <>
            {mails.map((m) => <Row key={m.uid} mail={m} sent={folder === 'sent'} on={m.uid === uid} open={() => open(m.uid)} />)}
            {list.hasNextPage && <Button className="mail-more" busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>Older emails</Button>}
          </>
        )}
        <Leave address={state.address} />
      </section>
      {uid ? <Reader key={`${folder}-${uid}`} folder={folder} uid={uid} close={() => open(0)} write={setWriting} mine={state.address} /> : <div className="talk-none"><Empty icon={MailOpen} title="Choose an email" /></div>}
      {writing && <Write start={writing} close={() => setWriting(null)} />}
    </div>
  )
}

function Leave({ address }: { address: string }) {
  const off = useMutation({ mutationFn: () => api('/api/mail/', { method: 'DELETE' }), onSuccess: () => { cache.removeQueries({ queryKey: ['mails'] }); cache.removeQueries({ queryKey: ['mail'] }); again('mail-state') } })
  return <p className="mail-foot">{address} <button type="button" className="link" disabled={off.isPending} onClick={() => off.mutate()}>Disconnect</button></p>
}

function Row({ mail: m, sent, on, open }: { mail: MailHead; sent: boolean; on: boolean; open: () => void }) {
  const other = sent ? m.to[0] ?? m.from : m.from
  const name = other.name || other.address || 'Unknown'
  return (
    <button type="button" className={`talk-row ${on ? 'on' : ''} ${m.seen ? '' : 'mail-new'}`} onClick={open}>
      <Face name={name} size={40} />
      <span className="talk-name"><b>{sent ? `To ${name}` : name}</b>{m.date && <time>{ago(m.date)}</time>}</span>
      <span className="talk-last"><span>{m.subject || 'No subject'}</span><span className="mail-signs">{m.star && <Star size={14} fill="currentColor" aria-label="Starred" />}{m.files && <Paperclip size={14} aria-label="Has files" />}</span></span>
    </button>
  )
}

const change = (uid: number, by: Partial<MailHead> | null) =>
  cache.setQueriesData<{ pages: MailPage[]; pageParams: unknown[] }>({ queryKey: ['mails'] }, (d) => d && { ...d, pages: d.pages.map((p) => ({ ...p, messages: by ? p.messages.map((m) => (m.uid === uid ? { ...m, ...by } : m)) : p.messages.filter((m) => m.uid !== uid) })) })

function Reader({ folder, uid, close, write, mine }: { folder: Folder; uid: number; close: () => void; write: (w: Writing) => void; mine: string }) {
  const [pictures, setPictures] = useState(false)
  const [busy, setBusy] = useState(false)
  const ai = useAi()
  const path = `/api/mail/${folder}/${uid}/`
  const { data: m, error, refetch } = useQuery({
    queryKey: ['mail', folder, uid, pictures], staleTime: 300000,
    queryFn: async () => { const full = await api<MailFull>(`${path}${pictures ? '?pictures=1' : ''}`, { wait: WAIT }); change(uid, { seen: true }); return full },
  })
  const fail = (e: unknown) => toast({ title: problem(e), tone: 'bad' })
  const brief = useMutation({ mutationFn: () => askAi<{ about: string; points: string[]; answer_needed: boolean }>('mail', { text: m!.text.slice(0, 20000), subject: m!.subject.slice(0, 500), sender: m!.from.name || m!.from.address }), onError: fail })
  const star = useMutation({ mutationFn: (on: boolean) => api(path, { method: 'PATCH', body: { star: on }, wait: WAIT }), onSuccess: (_, on) => { change(uid, { star: on }); cache.setQueriesData<MailFull>({ queryKey: ['mail', folder, uid] }, (x) => x && { ...x, star: on }) }, onError: fail })
  const drop = useMutation({ mutationFn: () => api(path, { method: 'DELETE', wait: WAIT }), onSuccess: () => { change(uid, null); close(); toast({ title: 'Moved to the bin', tone: 'good' }) }, onError: fail })
  if (!m) return <div className="room">{error ? <div className="empty"><h3>{problem(error)}</h3><Button onClick={() => void refetch()}>Try again</Button><Button kind="quiet" onClick={close}>Back</Button></div> : <Loading />}</div>

  const quote = `\n\n${m.date ? new Date(m.date).toLocaleString('en-GB') : ''} ${m.from.name || m.from.address}:\n${m.text.split('\n').map((l) => `> ${l}`).join('\n')}`
  const others = [...m.to, ...m.cc].map((p) => p.address).filter((a) => a.toLowerCase() !== mine.toLowerCase() && a !== m.from.address)
  const answer = (cc: string) => write({ to: folder === 'sent' ? m.to.map((p) => p.address).join(', ') : m.from.address, cc, subject: /^re:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`, quote, about: { folder, mail: m } })
  async function task() {
    const plain = { title: (m!.subject || 'Answer an email').slice(0, 200), notes: `Email from ${m!.from.name || m!.from.address} <${m!.from.address}>\n\n${m!.text}`.slice(0, 4000) }
    if (!ai) return newTask(plain)
    setBusy(true)
    try {
      newTask({ ...(await draftTask(`Make a task for me from this email.\nFrom: ${m!.from.name}\nSubject: ${m!.subject}\n\n${m!.text}`.slice(0, 2000))), notes: plain.notes })
    } catch (e) {
      fail(e)
      newTask(plain)
    } finally {
      setBusy(false)
    }
  }
  return (
    <article className="room mail-read">
      <header>
        <IconButton icon={ArrowLeft} label="Back" className="room-back" onClick={close} />
        <Face name={m.from.name || m.from.address} size={42} />
        <div><h2>{m.subject || 'No subject'}</h2><p>{m.from.name && <b>{m.from.name} </b>}{m.from.address}{m.date && `, ${new Date(m.date).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`}</p></div>
        <IconButton icon={Star} label={m.star ? 'Remove the star' : 'Star'} className={m.star ? 'star-on' : ''} onClick={() => star.mutate(!m.star)} />
        {folder !== 'trash' && <IconButton icon={Trash2} label="Move to the bin" disabled={drop.isPending} onClick={() => drop.mutate()} />}
      </header>
      <div className="mail-do">
        <Button small kind="main" icon={Reply} onClick={() => answer('')}>Reply</Button>
        {others.length > 0 && <Button small icon={ReplyAll} onClick={() => answer(others.join(', '))}>Reply to all</Button>}
        <Button small icon={ListPlus} busy={busy} onClick={() => void task()}>Make a task</Button>
        {ai && m.text.length > 200 && !brief.data && <Button small icon={Sparkles} busy={brief.isPending} onClick={() => brief.mutate()}>In short</Button>}
        {m.remote && !pictures && <Button small kind="quiet" icon={ImageOff} title="Pictures tell the sender that you opened the email" onClick={() => setPictures(true)}>Show pictures</Button>}
      </div>
      {brief.data && <div className="mail-brief" role="status"><Sparkles size={17} /><div><b>{brief.data.about}</b>{brief.data.points.length > 0 && <ul>{brief.data.points.map((p) => <li key={p}>{p}</li>)}</ul>}{brief.data.answer_needed && <small>The sender waits for an answer.</small>}</div></div>}
      {m.files.length > 0 && <div className="mail-files">{m.files.map((f) => <a key={f.n} href={f.url} className="chip" download><Paperclip size={14} /> {f.name} <small>{f.size > 1e6 ? `${(f.size / 1e6).toFixed(1)} MB` : `${Math.ceil(f.size / 1000)} KB`}</small></a>)}</div>}
      {/* No scripts, no forms, no access to this page: the email is shown in a closed box. */}
      {m.html ? <iframe title={m.subject || 'Email'} className="mail-body" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={m.html} /> : <pre className="mail-text">{m.text || 'This email has no text.'}</pre>}
    </article>
  )
}

const addresses = (text: string) => text.split(/[,;\s]+/).filter(Boolean)
function Write({ start, close }: { start: Writing; close: () => void }) {
  const [to, setTo] = useState(start.to)
  const [cc, setCc] = useState(start.cc)
  const [subject, setSubject] = useState(start.subject)
  const [text, setText] = useState('')
  const [wish, setWish] = useState('')
  const ai = useAi()
  const about = start.about
  const send = useMutation({
    mutationFn: () => api<{ refused: string[] }>('/api/mail/send/', { method: 'POST', wait: WAIT, body: { to: addresses(to), cc: addresses(cc), subject, text: text + start.quote.slice(0, 40000), ...(about && { folder: about.folder, uid: about.mail.uid }) } }),
    onSuccess: ({ refused }) => { close(); again('mails'); toast(refused.length ? { title: 'Not everyone got it', body: refused.join(', '), tone: 'bad' } : { title: 'Email sent', tone: 'good' }) },
  })
  const help = useMutation({
    mutationFn: () => api<{ text: string }>('/api/ai/reply/', { method: 'POST', wait: 90000, body: { text: about!.mail.text, subject: about!.mail.subject.slice(0, 500), sender: about!.mail.from.name || about!.mail.from.address, wish } }),
    onSuccess: (r) => setText(r.text), onError: (e) => toast({ title: problem(e), tone: 'bad' }),
  })
  return (
    <Sheet title={about ? 'Reply' : 'New email'} onClose={close} wide>
      <form className="form" onSubmit={(e) => { e.preventDefault(); send.mutate() }}>
        <TextField label="To" value={to} onChange={(e) => setTo(e.target.value)} required placeholder="name@example.com, second@example.com" />
        <TextField label="Copy to" value={cc} onChange={(e) => setCc(e.target.value)} />
        <TextField label="Subject" value={subject} maxLength={250} onChange={(e) => setSubject(e.target.value)} />
        {about && ai && (
          <div className="ask-ai">
            <Sparkles size={17} />
            <input aria-label="What the answer should say" placeholder="What should the answer say? For example: yes, but on Friday" value={wish} maxLength={500} onChange={(e) => setWish(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); help.mutate() } }} />
            <Button small busy={help.isPending} onClick={() => help.mutate()}>Write a draft</Button>
          </div>
        )}
        <div className="field">
          <div className="field-top"><label htmlFor="mail-text">Message</label><Reword text={text} change={setText} /></div>
          <textarea id="mail-text" className="input" rows={10} required maxLength={9000} value={text} onChange={(e) => setText(e.target.value)} />
          {start.quote && <p className="field-hint">The email you answer is added below your message.</p>}
        </div>
        {send.isError && <p className="field-error" role="alert">{send.error instanceof ApiError && (send.error.body.to || send.error.body.cc) ? 'One of the addresses is not right.' : problem(send.error)}</p>}
        <footer><Button onClick={close}>Cancel</Button><Button kind="main" type="submit" icon={Send} busy={send.isPending}>Send email</Button></footer>
      </form>
    </Sheet>
  )
}
