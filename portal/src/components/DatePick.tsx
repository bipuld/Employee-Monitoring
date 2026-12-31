import { useState } from 'react'

import { LAST, MONTHS, MONTHS_NE, digits, monthLength, toAd, toBs } from '../lib/bs'

/** One day, chosen in either calendar. Both always show the same day. */
export function DatePick({ value, onChange, name, nepali = true, from = 2000 }: { value: string; onChange: (iso: string) => void; name: string; nepali?: boolean; from?: number }) {
  const [typed, setTyped] = useState(value)
  const [last, setLast] = useState(value)
  if (last !== value) {
    setLast(value)
    setTyped(value)
  }
  const b = toBs(value)
  const set = (part: object) => b && onChange(toAd({ ...b, ...part }))
  return (
    <div className="date-pick">
      <input
        className="input" type="date" aria-label={`${name}, English date`} value={typed} min="1944-01-01" max="2034-03-01" required
        onChange={(e) => {
          setTyped(e.target.value)
          if (e.target.value >= '1944-01-01' && e.target.value <= '2034-03-01') onChange(e.target.value)
        }}
      />
      {nepali && b && (
        <div className="date-ne" lang="ne">
          <select className="input" aria-label={`${name}, Nepali year`} value={b.year} onChange={(e) => set({ year: +e.target.value })}>{Array.from({ length: LAST - from + 1 }, (_, i) => from + i).map((y) => <option key={y} value={y}>{digits(y)}</option>)}</select>
          <select className="input" aria-label={`${name}, Nepali month`} value={b.month} onChange={(e) => set({ month: +e.target.value })}>{MONTHS_NE.map((m, i) => <option key={m} value={i + 1}>{m} ({MONTHS[i]})</option>)}</select>
          <select className="input" aria-label={`${name}, Nepali day`} value={b.day} onChange={(e) => set({ day: +e.target.value })}>{Array.from({ length: monthLength(b.year, b.month) }, (_, i) => <option key={i} value={i + 1}>{digits(i + 1)}</option>)}</select>
        </div>
      )}
    </div>
  )
}
