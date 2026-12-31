import { create } from 'zustand'

type Name = 'alarm' | 'ring' | 'calling' | 'notice' | 'note_drop' | 'sent'

/** `blocked` is true until the browser allows audio after an interaction. */
export const useSound = create<{ blocked: boolean; quiet: boolean }>(() => ({ blocked: false, quiet: localStorage.getItem('sms-quiet') === '1' }))
/** Mute message sounds. Alarms and calls are not affected. */
export function setQuiet(quiet: boolean) {
  localStorage.setItem('sms-quiet', quiet ? '1' : '0')
  useSound.setState({ quiet })
}

const made: Partial<Record<Name, HTMLAudioElement>> = {}
function audio(name: Name) {
  return (made[name] ??= Object.assign(new Audio(`/sounds/${name}.wav`), { preload: 'auto' }))
}

const looping = new Set<Name>()
async function start(name: Name) {
  try {
    await audio(name).play()
    useSound.setState({ blocked: false })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'NotAllowedError' && looping.has(name)) useSound.setState({ blocked: true })
  }
}

export function loop(name: Name, volume = 1) {
  if (looping.has(name)) return
  looping.add(name)
  Object.assign(audio(name), { loop: true, volume, currentTime: 0 })
  void start(name)
}
export function hush(name: Name) {
  if (!looping.delete(name)) return
  audio(name).pause()
  if (!looping.size) useSound.setState({ blocked: false })
}
export function play(name: Name, volume = 0.6) {
  if (useSound.getState().quiet || looping.size) return
  Object.assign(audio(name), { loop: false, volume, currentTime: 0 })
  void start(name)
}
// Resume blocked audio on the first interaction.
for (const kind of ['pointerdown', 'keydown'])
  window.addEventListener(kind, () => {
    if (useSound.getState().blocked) looping.forEach((name) => void start(name))
  })
