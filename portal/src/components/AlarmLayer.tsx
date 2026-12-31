import { AlarmClock, BellOff, Check, Volume2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { post } from '../lib/api'
import { useCall } from '../lib/calls'
import { cache, setStatus, useAlarms, useTaskAction } from '../lib/queries'
import { hush, loop, useSound } from '../lib/sound'
import { clock, dueText } from '../lib/time'
import type { Task } from '../lib/types'

const TOO_OLD = 10 * 60000

/** Rings over everything until someone stops it, snoozes it or finishes the task. */
export function AlarmLayer() {
  const { data } = useAlarms()
  const [now, setNow] = useState(() => new Date())
  const blocked = useSound((s) => s.blocked)
  const calling = useCall((s) => !!s.call)
  const act = useTaskAction()
  const box = useRef<HTMLDialogElement>(null)

  // Rings on the second by this computer's clock, also if the server is a little behind.
  const due = (t: Task) => t.alarm === 'ringing' || (t.alarm === 'set' && !!t.alarm_at && +new Date(t.alarm_at) <= +now && +now - +new Date(t.alarm_at) < TOO_OLD)
  const ringing = data?.filter(due) ?? []
  const next = data?.filter((t) => !due(t) && t.alarm_at && +new Date(t.alarm_at) > +now).map((t) => +new Date(t.alarm_at!)).sort((a, b) => a - b)[0]
  const task = ringing[0]
  const on = !!task

  useEffect(() => {
    if (!next) return
    const timer = setTimeout(() => setNow(new Date()), Math.min(next - Date.now() + 50, 2 ** 31 - 1))
    return () => clearTimeout(timer)
  }, [next])
  useEffect(() => {
    if (!on) return
    const timer = setInterval(() => setNow(new Date()), 1000)
    const title = document.title
    document.title = 'Alarm'
    if (!box.current?.open) box.current?.showModal()
    box.current?.focus() // not a button: someone who is typing must not answer the alarm by accident
    return () => {
      clearInterval(timer)
      document.title = title
    }
  }, [on])
  // Someone in a call sees the alarm but does not hear it in their ear.
  useEffect(() => {
    if (!on || calling) return
    loop('alarm')
    return () => hush('alarm')
  }, [on, calling])

  if (!task) return null
  const silent = (id: number) => cache.setQueryData<Task[]>(['alarms'], (all) => all?.filter((t) => t.id !== id))
  const snooze = (minutes: number) => {
    silent(task.id)
    act.mutate({ id: task.id, path: 'snooze', body: { minutes } })
  }
  return (
    <dialog ref={box} className="alarm" tabIndex={-1} aria-label={`Alarm: ${task.title}`} onCancel={(e) => e.preventDefault()}>
      <div className="alarm-in">
        <div className="alarm-bell"><AlarmClock size={46} strokeWidth={2} /></div>
        <p className="alarm-clock">{clock(now)}</p>
        <h2>{task.title}</h2>
        <p className="alarm-more">
          {task.due_at && `Due ${dueText(task.due_at)}`}
          {ringing.length > 1 && `. ${ringing.length - 1} more alarm${ringing.length > 2 ? 's' : ''} after this one`}
        </p>
        {blocked && <p className="alarm-blocked"><Volume2 size={17} /> Click anywhere to hear the alarm</p>}
        <div className="alarm-snooze" role="group" aria-label="Snooze">
          {[5, 10, 30].map((m) => <button key={m} type="button" onClick={() => snooze(m)}>Snooze {m} min</button>)}
        </div>
        <div className="alarm-do">
          <button type="button" className="alarm-stop" onClick={() => { silent(task.id); act.mutate({ id: task.id, path: 'stop' }) }}><BellOff size={19} /> Stop</button>
          <button type="button" className="alarm-done" onClick={() => { silent(task.id); void post(`/api/tasks/${task.id}/stop/`).catch(() => undefined).then(() => setStatus(task, 'done')) }}><Check size={19} /> Task is done</button>
        </div>
      </div>
    </dialog>
  )
}
