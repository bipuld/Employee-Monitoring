const DAY = 86400000
export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes())
export const daysFromToday = (d: Date) => Math.round((startOfDay(d).getTime() - startOfDay(new Date()).getTime()) / DAY)

/** A task for a day, without an hour, is due in its last minute. */
export const anyTime = (d: Date) => d.getHours() === 23 && d.getMinutes() === 59
export const clock = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

export function dayName(d: Date) {
  const n = daysFromToday(d)
  if (n === 0) return 'Today'
  if (n === 1) return 'Tomorrow'
  if (n === -1) return 'Yesterday'
  if (n > 1 && n < 7) return d.toLocaleDateString('en-GB', { weekday: 'long' })
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) })
}
export function dueText(iso: string) {
  const d = new Date(iso)
  return anyTime(d) ? dayName(d) : `${dayName(d)}, ${clock(d)}`
}
export function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400 && daysFromToday(new Date(iso)) === 0) return clock(new Date(iso))
  return dayName(new Date(iso))
}
export const seconds = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

const two = (n: number) => String(n).padStart(2, '0')
export const isoDay = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
export const at = (day: string, time: string) => new Date(`${day}T${time || '23:59'}`)
export const timeOf = (d: Date) => (anyTime(d) ? '' : `${two(d.getHours())}:${two(d.getMinutes())}`)

const WEEK = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
/**
 * Reads a day and an hour out of what someone writes: "Call the airline tomorrow 5pm".
 * Without either, `due` is null and the words stay as they are.
 */
export function readWhen(text: string, now = new Date()): { title: string; due: Date | null; timed: boolean } {
  let rest = ` ${text} `
  let day: Date | null = null
  let hour: [number, number] | null = null
  const take = (pattern: RegExp, use: (m: RegExpMatchArray) => boolean | void) => {
    const m = rest.match(pattern)
    if (m && use(m) !== false) rest = rest.replace(m[0], ' ')
  }
  take(/\s(?:at\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)(?=[\s,.])/i, (m) => {
    const h = +m[1], min = +(m[2] ?? 0)
    if (h < 1 || h > 12 || min > 59) return false
    hour = [(h % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0), min]
  })
  if (!hour)
    take(/\s(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)(?=[\s,.])/, (m) => {
      hour = [+m[1], +m[2]]
    })
  take(/\s(today|tomorrow)(?=[\s,.])/i, (m) => {
    day = addDays(startOfDay(now), m[1].toLowerCase() === 'today' ? 0 : 1)
  })
  if (!day)
    take(/\s(?:on\s+)(sunday|monday|tuesday|wednesday|thursday|friday|saturday)(?=[\s,.])/i, (m) => {
      const n = (WEEK.indexOf(m[1].toLowerCase()) - now.getDay() + 7) % 7 || 7
      day = addDays(startOfDay(now), n)
    })
  const title = rest.replace(/\s+/g, ' ').trim()
  if ((!day && !hour) || !title) return { title: text.trim(), due: null, timed: false }
  const due = new Date(day ?? startOfDay(now))
  const [h, m] = hour ?? [23, 59]
  due.setHours(h, m, 0, 0)
  if (!day && due <= now) due.setDate(due.getDate() + 1) // 9am, written in the evening, is tomorrow's
  return { title, due, timed: !!hour }
}
