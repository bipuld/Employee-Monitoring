import { useEffect } from 'react'

import { api, me, post, setUser } from './api'
import { checkRinging, onCall } from './calls'
import { arrive, onReactions, onTicks, onTyping, patchChat, reading } from './chat'
import { setSocket, signal } from './link'
import { again, cache, calendarChanged, tasksChanged } from './queries'
import { play } from './sound'
import { toast, useLink } from './store'
import type { Call, ChatMessage, Person, Reaction, User } from './types'

type Message =
  | { type: 'task'; id: number; gone: boolean }
  | { type: 'alarm_off'; task: number }
  | { type: 'notice'; id: number; kind: string; title: string; body: string; task: number | null; person: number | null; day: string | null; quiet: boolean }
  | { type: 'message'; message: ChatMessage; name: string }
  | { type: 'ticks'; chat: string; got: number; read: number }
  | { type: 'seen'; chat: string }
  | { type: 'typing'; chat: string; name: string }
  | { type: 'reactions'; chat: string; id: number; reactions: Reaction[] }
  | { type: 'person'; person: Partial<Person> & { id: number } }
  | { type: 'presence'; user: number; online: boolean; last_seen: string | null }
  | { type: 'call'; call: Call }
  | { type: 'mail' }
  | { type: 'calendar' }
  | { type: 'company' }

const patchPerson = (id: number, change: Partial<Person>) => cache.setQueryData<Person[]>(['people'], (all) => all?.map((p) => (p.id === id ? { ...p, ...change } : p)))

function handle(m: Message) {
  switch (m.type) {
    case 'task':
      if (m.gone) cache.removeQueries({ queryKey: ['task', m.id] })
      else void cache.invalidateQueries({ queryKey: ['task', m.id] })
      return tasksChanged()
    case 'alarm_off':
      return again('alarms')
    case 'notice':
      again('notices')
      if (m.kind === 'joined') again('people', 'invitations', 'chats', 'desks')
      if (m.quiet || m.kind === 'task_alarm') return // an alarm has its own screen
      play('notice')
      return toast({ title: m.title, body: m.body, to: m.day ? `/calendar?day=${m.day}` : m.kind === 'mail_new' ? '/mail' : m.task ? `?task=${m.task}` : m.person ? `/messages/direct-${m.person}` : '/notices' })
    case 'message': {
      onTyping(m.message.chat)
      arrive(m.message)
      if (m.message.sender === me()?.id || reading(m.message.chat)) return
      play('note_drop')
      const words = m.message.text || { photo: 'Photo', video: 'Video', file: 'File', '': '' }[m.message.media]
      const team = m.message.chat === 'team'
      return toast({ title: team ? me()?.company_name ?? 'Team' : m.name, body: team ? `${m.message.sender_name}: ${words}` : words, to: `/messages/${m.message.chat}` })
    }
    case 'ticks':
      return onTicks(m.chat, m.got, m.read)
    case 'seen':
      return patchChat(m.chat, { unread: 0 })
    case 'typing':
      return onTyping(m.chat, m.name)
    case 'reactions':
      return onReactions(m.chat, m.id, m.reactions)
    case 'person': {
      again('people', 'chats', 'desks')
      const user = me()
      if (user?.id === m.person.id) void api<User>('/api/me/').then(setUser, () => undefined)
      return
    }
    case 'presence':
      patchPerson(m.user, { online: m.online, ...(m.last_seen && { last_seen: m.last_seen }) })
      return patchChat(`direct-${m.user}`, { online: m.online, ...(m.last_seen && { last_seen: m.last_seen }) })
    case 'call':
      return onCall(m.call)
    case 'calendar':
      return calendarChanged()
    case 'company':
      again('company', 'weather', 'people')
      tasksChanged()
      return void api<User>('/api/me/').then(setUser, () => undefined)
    case 'mail':
      return again('mails', 'mail-state')
  }
}

/** Maintains the live WebSocket connection. Use once, at the root of the app. */
export function useLive(user?: number) {
  useEffect(() => {
    if (!user) return
    let socket: WebSocket | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let wait = 1000
    let running = true

    const retry = () => {
      if (!running) return
      timer = setTimeout(() => void connect(), wait)
      wait = Math.min(wait * 2, 30000)
    }
    async function connect() {
      try {
        const { ticket } = await post<{ ticket: string }>('/api/live/ticket/')
        if (!running) return
        const ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/ws/live/?ticket=${encodeURIComponent(ticket)}`)
        socket = ws
        ws.onopen = () => {
          wait = 1000
          setSocket(ws)
          useLink.setState({ connected: true })
          void cache.invalidateQueries() // catch up on what was missed
          void checkRinging()
          setTimeout(() => signal({ type: 'hello' }), 2500) // after a reload, the goodbye of the old page may come last
        }
        ws.onmessage = (e) => handle(JSON.parse(e.data))
        ws.onclose = () => {
          if (socket !== ws) return
          setSocket(null)
          useLink.setState({ connected: false })
          retry()
        }
      } catch {
        retry()
      }
    }
    void connect()
    const alive = setInterval(() => signal({ type: 'hello' }), 30000)
    return () => {
      running = false
      clearTimeout(timer)
      clearInterval(alive)
      setSocket(null)
      const ws = socket
      socket = null
      ws?.close()
      useLink.setState({ connected: false })
    }
  }, [user])
}
