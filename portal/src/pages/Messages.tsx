import { ArrowLeft, Check, CheckCheck, Clock3, Download, FileText, MessagesSquare, Paperclip, Phone, RotateCw, SendHorizontal, SmilePlus, Users, Video } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'

import { Reword } from '../components/Reword'
import { Speak } from '../components/Speak'
import { Empty, IconButton, Loading, Trouble, Who } from '../components/ui'
import { me } from '../lib/api'
import { startCall } from '../lib/calls'
import { download, markRead, open, react, say, typing, useChats, useMedia, useMessages, useTyping } from '../lib/chat'
import { ago, clock, dayName, isoDay } from '../lib/time'
import type { Chat, ChatMessage } from '../lib/types'

const SIGNS = ['❤️', '😂', '😮', '😢', '👍', '🙏']
const words = (m: ChatMessage) => m.text || { photo: 'Photo', video: 'Video', file: m.media_name || 'File', '': '' }[m.media]

export function Messages() {
  const { key } = useParams()
  const { data, error, refetch } = useChats()
  const typist = useTyping()
  const chat = data?.chats.find((c) => c.key === key)
  return (
    <div className={key ? 'talk talk-open' : 'talk'}>
      <section className="talk-list">
        <h1>Messages</h1>
        {error && !data ? <Trouble retry={() => void refetch()} /> : !data ? <Loading /> : data.chats.map((c) => (
          <Link key={c.key} to={`/messages/${c.key}`} className={c.key === key ? 'talk-row on' : 'talk-row'} aria-current={c.key === key ? 'page' : undefined}>
            <ChatFace chat={c} size={44} />
            <span className="talk-name"><b>{c.name}</b><time>{c.last && ago(c.last.created_at)}</time></span>
            <span className="talk-last">
              <span>{typist[c.key] ? `${typist[c.key]} is writing` : c.last ? `${c.last.sender === me()?.id ? 'You: ' : c.kind === 'team' ? `${c.last.sender_name}: ` : ''}${words(c.last)}` : c.kind === 'team' ? `Everyone, ${c.people} people` : 'No messages yet'}</span>
              {c.unread > 0 && <b className="count">{c.unread}</b>}
            </span>
          </Link>
        ))}
      </section>
      {chat ? <Room key={chat.key} chat={chat} /> : <section className="talk-none"><Empty icon={MessagesSquare} title="Choose a conversation">Write, call or start a video call with anyone in the team.</Empty></section>}
    </div>
  )
}

const ChatFace = ({ chat, size }: { chat: Chat; size: number }) =>
  chat.kind === 'team' ? <span className="face face-team" style={{ width: size, height: size }}><Users size={size * 0.48} /></span>
    : <span className="face-hold"><Who id={chat.person} name={chat.name} size={size} />{chat.online && <i className="face-on" />}</span>

function Room({ chat }: { chat: Chat }) {
  const { data, error, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } = useMessages(chat.key)
  const typist = useTyping((s) => s[chat.key])
  const list = useRef<HTMLDivElement>(null)
  const messages = data?.pages.flatMap((p) => p.messages) ?? []
  const newest = messages.find((m) => m.id && m.sender !== me()?.id)?.id
  const { got = 0, read = 0 } = data?.pages[0] ?? {}

  useEffect(() => {
    open.chat = chat.key
    const look = () => document.visibilityState === 'visible' && newest && chat.unread > 0 && markRead(chat.key, newest)
    look()
    document.addEventListener('visibilitychange', look)
    return () => {
      open.chat = null
      document.removeEventListener('visibilitychange', look)
    }
  }, [chat.key, chat.unread, newest])

  return (
    <section className="room">
      <header>
        <Link to="/messages" className="icon-btn room-back" aria-label="All conversations"><ArrowLeft size={19} /></Link>
        <ChatFace chat={chat} size={40} />
        <div>
          <h2>{chat.name}</h2>
          <p>{typist ? `${typist} is writing` : chat.kind === 'team' ? `Everyone, ${chat.people} people` : chat.online ? 'Online' : chat.last_seen ? `Last here ${ago(chat.last_seen)}` : 'Not here yet'}</p>
        </div>
        <IconButton icon={Phone} label={chat.kind === 'team' ? 'Call the whole team' : `Call ${chat.name}`} onClick={() => void startCall(chat.key, false)} />
        <IconButton icon={Video} label={chat.kind === 'team' ? 'Video call with the whole team' : `Video call with ${chat.name}`} onClick={() => void startCall(chat.key, true)} />
      </header>
      {/* The newest is first and the list runs upwards, so it always rests at the end. */}
      <div className="room-list" ref={list} onScroll={(e) => { const b = e.currentTarget; if (hasNextPage && !isFetchingNextPage && b.scrollHeight + b.scrollTop - b.clientHeight < 300) void fetchNextPage() }}>
        {error && !data ? <Trouble retry={() => void refetch()} /> : !data ? <Loading /> : !messages.length ? <Empty icon={MessagesSquare} title="No messages yet">Say hello.</Empty> : messages.map((m, i) => {
          const before = messages[i + 1]
          const newDay = !before || isoDay(new Date(before.created_at)) !== isoDay(new Date(m.created_at))
          return (
            <div key={m.client_id}>
              {newDay && <p className="room-day">{dayName(new Date(m.created_at))}</p>}
              <Bubble m={m} first={newDay || before.sender !== m.sender} team={chat.kind === 'team'} got={got} read={read} />
            </div>
          )
        })}
      </div>
      <Write chat={chat.key} />
    </section>
  )
}

function Bubble({ m, first, team, got, read }: { m: ChatMessage; first: boolean; team: boolean; got: number; read: number }) {
  const mine = m.sender === me()?.id
  const [pick, setPick] = useState(false)
  const signs = [...new Set(m.reactions.map((r) => r.sign))]
  const own = m.reactions.find((r) => r.user === me()?.id)?.sign
  return (
    <div className={`msg ${mine ? 'msg-mine' : ''} ${first ? 'msg-first' : ''}`}>
      {team && !mine && <span className="msg-face">{first && <Who id={m.sender} name={m.sender_name} size={28} />}</span>}
      <div className="bubble">
        {team && !mine && first && <b className="msg-name">{m.sender_name}</b>}
        <Media m={m} />
        {m.text && <p>{m.text}</p>}
        <span className="msg-end">
          {clock(new Date(m.created_at))}
          {mine && !team && (m.local === 'sending' ? <Clock3 size={13} aria-label="Sending" /> : m.local ? null : m.id <= read ? <CheckCheck size={14} className="read" aria-label="Read" /> : m.id <= got ? <CheckCheck size={14} aria-label="Received" /> : <Check size={14} aria-label="Sent" />)}
        </span>
        {signs.length > 0 && <span className="signs">{signs.join('')}{m.reactions.length > 1 && <small>{m.reactions.length}</small>}</span>}
      </div>
      {m.local === 'failed' ? (
        <button type="button" className="msg-again" onClick={() => void say(m.chat, m.text, m.file, m)}><RotateCw size={14} /> {m.problem}. Try again</button>
      ) : m.id > 0 && (
        <span className="msg-act">
          <IconButton icon={SmilePlus} size={16} label="React" aria-expanded={pick} onClick={() => setPick(!pick)} />
          {pick && <span className="sign-pick">{SIGNS.map((s) => <button key={s} type="button" aria-pressed={s === own} onClick={() => { setPick(false); void react(m, s === own ? '' : s) }}>{s}</button>)}</span>}
        </span>
      )}
    </div>
  )
}

function Media({ m }: { m: ChatMessage }) {
  const { data } = useMedia(m)
  if (!m.media) return null
  if (m.media === 'file')
    return (
      <button type="button" className="file" disabled={!m.id} onClick={() => void download(m).catch(() => undefined)}>
        <FileText size={22} /><span><b>{m.media_name}</b><small>{m.media_size > 1e6 ? `${(m.media_size / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(m.media_size / 1000))} kB`}</small></span><Download size={17} />
      </button>
    )
  if (m.media === 'video') return data ? <video src={data} controls preload="metadata" className="msg-media" /> : <div className="msg-media msg-blank" />
  return data ? <a href={data} target="_blank" rel="noreferrer"><img src={data} alt={m.text || `Photo from ${m.sender_name}`} className="msg-media" width={m.media_width || undefined} height={m.media_height || undefined} /></a> : <div className="msg-media msg-blank" />
}

function Write({ chat }: { chat: string }) {
  const [text, setText] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  function send(e?: FormEvent) {
    e?.preventDefault()
    if (!text.trim()) return
    void say(chat, text.trim())
    setText('')
    box.current?.focus()
  }
  return (
    <form className="write" onSubmit={send}>
      <input ref={file} type="file" hidden multiple aria-label="Files" onChange={(e) => { for (const f of e.target.files ?? []) void say(chat, '', f); e.target.value = '' }} />
      <IconButton icon={Paperclip} label="Send a photo, video or file" onClick={() => file.current?.click()} />
      <textarea
        ref={box} rows={1} aria-label="Message" placeholder="Write a message" value={text} maxLength={2000} autoFocus
        onChange={(e) => { setText(e.target.value); if (e.target.value) typing(chat) }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }}
      />
      <Speak label="Speak instead of typing" done={(said) => { setText((old) => `${old.trim()} ${said}`.trim().slice(0, 2000)); box.current?.focus() }} />
      <Reword text={text} change={(words) => { setText(words.slice(0, 2000)); box.current?.focus() }} />
      <button type="submit" className="write-send" aria-label="Send" disabled={!text.trim()}><SendHorizontal size={18} /></button>
    </form>
  )
}
