import { AppState } from 'react-native'
import { create } from 'zustand'

import { ApiError, api, me, post } from './api'
import { again } from './queries'
import { hideOnPhone, showOnPhone } from './push'
import { kit } from './kit'
import { isLocked } from './lock'
import { onRing, quietPhone, ringPhone, takeAnswer } from './ringer'
import { hush, loop } from './sounds'
import { toast } from './store'
import type { Call, CallSetup } from './types'

/** `inside` means the user has joined. `setup` is set once the call page can connect. */
interface State { call: Call | null; setup: CallSetup | null; inside: boolean; small: boolean; group: Call | null }
export const useCall = create<State>(() => ({ call: null, setup: null, inside: false, small: false, group: null }))
const RING_MS = 45000
let timer: ReturnType<typeof setTimeout> | undefined
const heard = new Set<string>()
const now = () => useCall.getState().call

function quiet() {
  clearTimeout(timer)
  hush('ring')
  hush('calling')
}
const away = () => AppState.currentState !== 'active'
/** The open app rings by itself. On a locked phone, or behind another app, the phone does, as loud as its ringer. */
function ring(c: Call) {
  const title = c.group ? 'Team call' : c.name
  const body = c.video ? 'Video call' : 'Voice call'
  if (kit && (away() || isLocked())) {
    hush('ring')
    void ringPhone({ id: c.id, title, body, group: c.group }).catch(() => undefined)
    return
  }
  void quietPhone(c.id)
  loop('ring')
  showOnPhone({ id: `call-${c.id}`, kind: 'call', title, body, data: { call: c.id } })
}
/** Someone is calling, and nobody has answered yet. */
function incoming() {
  const { call, inside } = useCall.getState()
  return call && !inside && call.caller !== me()?.id && (call.group || call.state === 'ringing') ? call : null
}
function arrived(c: Call) {
  ring(c)
  void takeAnswer(c.id).then((yes) => { if (yes && incoming()?.id === c.id) void answer() })
}
if (kit) AppState.addEventListener('change', () => { const c = incoming(); if (c) ring(c) })
onRing.answer = (id) => { if (incoming()?.id === id) void answer() }
onRing.over = (id) => { if (incoming()?.id === id) clear() }
function clear() {
  quiet()
  const c = now()
  if (c) {
    hideOnPhone(`call-${c.id}`)
    void quietPhone(c.id)
  }
  useCall.setState({ call: null, setup: null, inside: false, small: false })
  again('calls')
}
/** Asked for while it still rings, so the caller connects the moment the other one answers. */
let early: { id: string; setup: Promise<CallSetup | null> } | undefined
function enter({ setup: given, ...call }: Call) {
  quiet()
  useCall.setState({ call, inside: true })
  const prepared = early?.id === call.id ? early.setup : Promise.resolve(given ?? null)
  early = undefined
  prepared
    .then((ready) => ready ?? post<CallSetup>(`/api/calls/${call.id}/setup/`))
    .then((setup) => now()?.id === call.id && useCall.setState({ setup }))
    .catch(() => void hangUp())
}

/** Handles call updates from the WebSocket and from API responses. */
export function onCall(c: Call) {
  if (c.group) return onGroup(c)
  const id = me()?.id
  const current = now()
  if (c.state === 'ringing') {
    if (current) return
    useCall.setState({ call: c, setup: null, inside: false, small: false })
    if (c.caller === id) loop('calling')
    else arrived(c)
    if (c.caller === id) early = { id: c.id, setup: post<CallSetup>(`/api/calls/${c.id}/setup/`).catch(() => null) }
    clearTimeout(timer)
    timer = setTimeout(() => (c.caller === id ? void hangUp() : now()?.id === c.id && clear()), RING_MS)
    return
  }
  if (current?.id !== c.id) return again('calls')
  if (c.state === 'active') {
    if (c.caller !== id && c.answered_by !== id) return clear()
    if (current.state !== 'active') enter(c)
    return
  }
  clear()
  if (c.caller === id && c.state === 'declined') toast({ title: `${c.name} declined the call` })
  if (c.caller === id && c.state === 'missed') toast({ title: `${c.name} did not answer` })
}

/** Start a team call. Others can join until it ends. */
function onGroup(c: Call) {
  const id = me()?.id ?? 0
  const running = c.state === 'active' && c.members.length > 0
  const current = now()
  useCall.setState({ group: running ? c : null })
  if (current?.id === c.id) {
    if (!running || (!useCall.getState().inside && c.members.includes(id))) return clear()
    return useCall.setState({ call: c })
  }
  if (!running || current || c.members.includes(id) || c.age * 1000 > RING_MS || heard.has(c.id)) return
  heard.add(c.id)
  useCall.setState({ call: c, setup: null, inside: false, small: false })
  arrived(c)
  clearTimeout(timer)
  timer = setTimeout(() => now()?.id === c.id && !useCall.getState().inside && clear(), RING_MS)
}

const reason = (e: unknown, chat = '') =>
  !(e instanceof ApiError) || e.status !== 409 ? 'The call could not start.'
    : e.body.code === 'full' ? 'The call is full. Eight people can join.'
    : e.body.code === 'over' ? 'The call is over.'
    : chat === 'team' ? 'You are in another call.' : 'This person is in another call.'

export async function startCall(chat: string, video: boolean) {
  if (now()) return
  try {
    const c = await post<Call>('/api/calls/', { chat, video })
    if (c.group) enter(c)
    onCall(c)
  } catch (e) {
    toast({ title: reason(e, chat), tone: 'bad' })
  }
}
export async function answer() {
  const c = now()
  if (!c) return
  quiet()
  void quietPhone(c.id)
  try {
    const reply = post<Call>(`/api/calls/${c.id}/answer/`)
    if (!c.group) early = { id: c.id, setup: reply.then((r) => r.setup ?? null).catch(() => null) } // the live update may come first
    const joined = await reply
    if (c.group) enter(joined)
    onCall(joined)
  } catch (e) {
    clear()
    toast({ title: reason(e), tone: 'bad' })
  }
}
export async function decline() {
  const c = now()
  clear()
  if (c && !c.group) await post(`/api/calls/${c.id}/decline/`).catch(() => undefined)
}
export async function hangUp() {
  const c = now()
  clear()
  if (c) await post(`/api/calls/${c.id}/end/`).catch(() => undefined)
}
/** The user joined on another device, so leave here. */
export const moved = () => clear()
export const newTicket = async (id: string) => (await post<CallSetup>(`/api/calls/${id}/setup/`)).ticket
/** Load a call that was already ringing when the app opened. */
export async function checkRinging() {
  const calls = await api<Call[]>('/api/calls/').catch(() => [])
  const ringing = calls.find((c) => !c.group && c.state === 'ringing' && c.caller !== me()?.id)
  if (ringing) onCall(ringing)
  const group = calls.find((c) => c.group && c.state === 'active')
  if (group) onGroup(group)
  else useCall.setState({ group: null })
}
