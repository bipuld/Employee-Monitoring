import { Camera, LoaderCircle, Mic, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { api, problem } from '../lib/api'
import { asPhoto } from '../lib/photo'
import { taskOf, useAiState } from '../lib/queries'
import { toast } from '../lib/store'
import type { Draft, TaskInput } from '../lib/types'
import { Button, Sheet } from './ui'

const LONGEST = 60 // seconds

/** Microphone button: press, speak, press again. `names`: the speech can name colleagues. */
export function Speak({ done, names, label = 'Speak', disabled }: { done: (text: string) => unknown; names?: boolean; label?: string; disabled?: boolean }) {
  const on = useAiState()?.voice
  const [state, setState] = useState<'' | 'asking' | 'on' | 'reading'>('')
  const [seconds, setSeconds] = useState(0)
  const recorder = useRef<MediaRecorder>(null)
  const here = useRef(true)
  const latest = useRef(done)
  useEffect(() => { latest.current = done })
  useEffect(() => {
    here.current = true
    return () => { here.current = false; recorder.current?.stop() }
  }, [])
  useEffect(() => {
    if (state !== 'on') return
    const began = Date.now()
    const timer = setInterval(() => {
      const passed = Math.floor((Date.now() - began) / 1000)
      setSeconds(passed)
      if (passed >= LONGEST) recorder.current?.stop()
    }, 250)
    return () => clearInterval(timer)
  }, [state])

  async function start() {
    setSeconds(0)
    setState('asking')
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    } catch (e) {
      const blocked = e instanceof DOMException && e.name === 'NotAllowedError'
      toast({ title: blocked ? 'The microphone is blocked. Allow it for this site in the browser.' : 'No microphone was found.', tone: 'bad' })
      return setState('')
    }
    const quiet = () => stream.getTracks().forEach((t) => t.stop())
    if (!here.current) return quiet()
    const r = new MediaRecorder(stream, { audioBitsPerSecond: 32000 })
    const parts: Blob[] = []
    r.ondataavailable = (e) => { parts.push(e.data) }
    r.onstop = () => {
      quiet()
      recorder.current = null
      if (here.current) void read(new Blob(parts))
    }
    recorder.current = r
    r.start()
    setState('on')
  }
  async function read(raw: Blob) {
    setState('reading')
    try {
      const { text } = await api<{ text: string }>(`/api/ai/voice/${names ? '?task=1' : ''}`, { method: 'POST', raw })
      if (here.current) await latest.current(text)
    } catch (e) {
      toast({ title: problem(e), tone: 'bad' })
    }
    if (here.current) setState('')
  }
  if (!on || !navigator.mediaDevices || !window.MediaRecorder) return null
  const words = state === 'on' ? 'Stop and use what I said' : state === 'reading' ? 'Writing down what you said' : label
  return (
    <button type="button" className={`icon-btn speak ${state === 'on' ? 'speak-on' : ''}`} aria-label={words} title={words} disabled={state === 'asking' || state === 'reading' || (disabled && !state)} onClick={() => (state === 'on' ? recorder.current?.stop() : void start())}>
      {state === 'on' ? <><Square size={13} fill="currentColor" /><time>{`0:${String(Math.min(seconds, 59)).padStart(2, '0')}`}</time></> : state ? <LoaderCircle size={18} className="spin" /> : <Mic size={18} />}
    </button>
  )
}

/** Camera button: a task prepared from a photo. */
export function PhotoTask({ done, disabled }: { done: (task: Partial<TaskInput>) => void; disabled?: boolean }) {
  const on = useAiState()?.photo
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const here = useRef(true)
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])
  async function read(f?: File) {
    if (!f) return
    setBusy(true)
    try {
      const photo = await asPhoto(f).catch(() => null)
      if (!photo) toast({ title: 'This photo cannot be opened. Use a JPEG or PNG photo.', tone: 'bad' })
      else {
        const draft = await api<Draft>('/api/ai/photo/', { method: 'POST', raw: photo.blob })
        if (here.current) { setOpen(false); done(taskOf(draft)) }
      }
    } catch (e) {
      toast({ title: problem(e), tone: 'bad' })
    }
    if (here.current) setBusy(false)
  }
  if (!on) return null
  return (
    <>
      <button type="button" className="icon-btn" aria-label="Task from a photo" title="Task from a photo" disabled={disabled} onClick={() => setOpen(true)}><Camera size={18} /></button>
      {open && (
        <Sheet title="Task from a photo" onClose={() => setOpen(false)}>
          <div className="form">
            <p>Use a photo of a ticket, a letter, a note or a screenshot. The names, dates and times in it are filled in, and you check them before you save.</p>
            <p className="photo-warn"><b>No passports, identity cards or bank cards.</b> The photo is sent to the AI service to be read. It is not kept here.</p>
            <input ref={file} type="file" accept="image/*" hidden aria-label="Photo" onChange={(e) => { void read(e.target.files?.[0]); e.target.value = '' }} />
            <Button kind="main" icon={Camera} busy={busy} onClick={() => file.current?.click()}>{busy ? 'Reading the photo' : 'Choose a photo'}</Button>
          </div>
        </Sheet>
      )}
    </>
  )
}
