import { Maximize2, Minimize2, Phone, PhoneOff, Video } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { me } from '../lib/api'
import { answer, decline, hangUp, moved, newTicket, useCall } from '../lib/calls'
import { usePerson } from '../lib/queries'
import { Face } from './ui'

const WORDS = {
  connecting: 'Connecting', again: 'Connecting again', failed: 'The connection failed', denied: 'Allow the microphone in the browser to talk.',
  insecure: 'The browser gives the microphone only at https or localhost.', weak: 'Weak connection', mic: 'Microphone', cam: 'Camera', flip: 'Turn camera',
  end: 'End call', waiting: 'Waiting for the others', people: '{n} people',
}

/** Incoming and active calls, shown above all pages. */
export function CallLayer() {
  const { call, setup, inside, small } = useCall()
  const other = usePerson(call?.person)
  const starter = usePerson(call?.caller)
  const title = call?.group ? 'Team call' : call?.name ?? ''
  const photo = other?.photo ?? ''
  const start = useMemo(
    () => (setup ? { ...setup, name: title, photo, base: location.origin, top: 0, bottom: 0, text: WORDS } : null),
    [setup, title, photo],
  )
  const box = useRef<HTMLDialogElement>(null)
  const id = call?.id
  const talking = !!call && inside && !!start
  // An incoming call covers the page. During a call the portal stays usable.
  useEffect(() => {
    if (!id || !box.current) return
    if (box.current.open) box.current.close()
    if (talking) box.current.show()
    else box.current.showModal()
  }, [id, talking])
  if (!call) return null
  const mine = call.caller === me()?.id
  return (
    <dialog ref={box} onCancel={(e) => e.preventDefault()} className={`call ${talking ? (small ? 'call-small' : call.group ? 'call-on call-wide' : 'call-on') : 'call-ring'}`} aria-label={title}>
      {/* Loaded while it still rings, so the two are connected sooner after answering. */}
      <div className={talking ? 'call-frame' : 'call-frame call-frame-off'}>
        <Frame key={call.id} id={call.id} start={start} warm={mine && !call.group} video={call.video} />
      </div>
      {talking ? (
        <button type="button" className="call-size" aria-label={small ? 'Make the call larger' : 'Make the call smaller'} onClick={() => useCall.setState({ small: !small })}>
          {small ? <Maximize2 size={17} /> : <Minimize2 size={17} />}
        </button>
      ) : (
        <div className="call-in">
          <div className={mine ? 'call-face' : 'call-face call-waves'}><Face name={title} photo={call.group ? starter?.photo : photo} size={112} /></div>
          <h2>{title}</h2>
          <p>
            {inside ? 'Connecting' : mine ? 'Calling' : `${call.video ? 'Video' : 'Voice'} call`}
            {call.group && !mine && starter ? ` from ${starter.name}, ${call.members.length} inside` : ''}
          </p>
          <div className="call-do">
            {mine || inside ? (
              <button type="button" className="call-no" onClick={() => void hangUp()}><PhoneOff size={26} /><span>Cancel</span></button>
            ) : (
              <>
                <button type="button" className="call-no" onClick={() => void decline()}><PhoneOff size={26} /><span>Decline</span></button>
                <button type="button" className="call-yes" onClick={() => void answer()}>{call.video ? <Video size={26} /> : <Phone size={26} />}<span>Answer</span></button>
              </>
            )}
          </div>
        </div>
      )}
    </dialog>
  )
}

/** Iframe with the call page, shared with the phone app. */
function Frame({ id, start, warm, video }: { id: string; start: object | null; warm: boolean; video: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [ready, setReady] = useState(false)
  // The caller's camera and microphone open while it rings.
  useEffect(() => {
    if (ready && warm) frame.current?.contentWindow?.postMessage({ smsWarm: { audio: true, video } }, location.origin)
  }, [ready, warm, video])
  useEffect(() => {
    if (ready && start) frame.current?.contentWindow?.postMessage({ smsCall: start }, location.origin)
  }, [ready, start])
  useEffect(() => {
    let retry: ReturnType<typeof setTimeout>
    const fresh = () =>
      void newTicket(id)
        .then((smsTicket) => frame.current?.contentWindow?.postMessage({ smsTicket }, location.origin))
        .catch(() => (retry = setTimeout(fresh, 3000)))
    const listen = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow || e.origin !== location.origin || typeof e.data !== 'string') return
      const kind = JSON.parse(e.data).call
      if (kind === 'ready') setReady(true)
      if (kind === 'ticket') fresh()
      if (kind === 'end') void hangUp()
      if (kind === 'moved') moved()
    }
    window.addEventListener('message', listen)
    return () => {
      clearTimeout(retry)
      window.removeEventListener('message', listen)
    }
  }, [id])
  return <iframe ref={frame} title="Call" src={`/call/${id}/`} allow="camera; microphone; autoplay" />
}
