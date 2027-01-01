import { BellRing, Smartphone } from 'lucide-react'
import { useState } from 'react'

import { askPush, permit } from '../lib/push'
import { Button } from './ui'

/** iPads call themselves a Mac, but no Mac has a touch screen. */
export const isIphone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
/** Opened from the icon on the home screen. */
const installed = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
export const canInstall = isIphone && !installed

/** iPhones only give notifications to websites that are on the home screen. */
export const IphoneSteps = () => (
  <ol className="steps">
    <li>Open this page in Safari on the iPhone.</li>
    <li>Press <b>Share</b>, the square with the arrow, and then <b>Add to Home Screen</b>.</li>
    <li>Open <b>Staff</b> from the home screen and sign in again.</li>
    <li>Press <b>Allow</b> for notifications, so that alarms, messages and calls reach you.</li>
  </ol>
)

/** Opens the page with the app for that phone. */
export const AppCode = () => (
  <figure className="app-code">
    <img src="/api/app/qr.png" width={200} height={200} alt="QR code to get the app" />
    <figcaption>Point the camera of your phone at this code. It works for Android and iPhone.</figcaption>
  </figure>
)

function useLater(key: string) {
  const [later, set] = useState(() => localStorage.getItem(key) === 'later')
  return [later, () => { localStorage.setItem(key, 'later'); set(true) }] as const
}

export function IphoneHint() {
  const [later, hide] = useLater('sms-iphone')
  const [open, setOpen] = useState(false)
  if (!canInstall || later) return null
  return (
    <div className="banner banner-ask banner-wrap">
      <Smartphone size={18} />
      <span>Put this on your iPhone like an app, with notifications.</span>
      <Button small kind="main" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Close' : 'Show how'}</Button>
      <Button small kind="quiet" onClick={hide}>Not now</Button>
      {open && <IphoneSteps />}
    </div>
  )
}

export function AskPermit() {
  const [state, setState] = useState(permit)
  const [later, hide] = useLater('sms-permit')
  if (state !== 'ask' || later) return null
  return (
    <div className="banner banner-ask">
      <BellRing size={18} />
      <span>{isIphone ? 'Let your iPhone show alarms, messages and calls while the app is closed.' : 'Let the browser show alarms and messages when this tab is in the background.'}</span>
      <Button small kind="main" onClick={() => void askPush().then(setState)}>Allow</Button>
      <Button small kind="quiet" onClick={hide}>Not now</Button>
    </div>
  )
}
