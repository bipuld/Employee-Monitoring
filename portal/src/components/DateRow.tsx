import { Link } from 'react-router-dom'

import { daysFromToday } from '../lib/time'
import type { BsDay, Happening } from '../lib/types'

export function awayText(iso: string) {
  const n = daysFromToday(new Date(`${iso}T12:00`))
  return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n < 0 ? 'Going on' : `In ${n} days`
}
export const shortDay = (iso: string) => new Date(`${iso}T12:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })

export function DateRow({ event: e, day, nepali, title }: { event: Happening; day: BsDay; nepali: boolean; title: string }) {
  return (
    <Link to={`/calendar?day=${e.date}`} className="date-row">
      <span className={e.off === 'all' ? 'leaf leaf-off' : 'leaf'}>{nepali ? <><b lang="ne">{day.day_ne}</b><small lang="ne">{day.month_name_ne}</small></> : <><b>{+e.date.slice(8)}</b><small>{shortDay(e.date).split(' ')[2]}</small></>}</span>
      <span><b>{title}</b><small>{awayText(e.date)}, {shortDay(e.date)}{e.time && `, ${e.time}`}{e.expected && ', expected'}</small></span>
    </Link>
  )
}
