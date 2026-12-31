/** Bikram Sambat, as in backend/days/bs.py: the days above 29 of each month, one digit a month, one word a year. */
const FIRST = 2000
const LENGTHS = (
  '132321110102 223222101011 223321101011 232321110012 132321110102 223222101011 223321101011 ' +
  '232321110012 222322011002 223222101011 223321101011 232321110012 222322011011 223222101011 ' +
  '223321101011 232321110012 222322011011 223222101011 232321101011 232321110102 222322101011 ' +
  '223222101011 232321110011 232321110102 222322101011 223222101011 232321110012 132321110102 ' +
  '223222101011 223231101011 232321110012 132321110102 223222101011 223321101011 232321110012 ' +
  '132322011002 223222101011 223321101011 232321110012 222322011011 223222101011 223321101011 ' +
  '232321110012 222322011011 223222101011 232321101011 232321110012 222322101011 223222101011 ' +
  '232321110011 232321110102 222322101011 223222101011 232321110011 232321110102 223222101011 ' +
  '223231101011 232321110012 132321110102 223222101011 223321101011 232321110012 132322010102 ' +
  '223222101011 223321101011 232321110012 222322011002 223222101011 223321101011 232321110012 ' +
  '222322011011 223222101011 232321101011 232321110012 222322101011 223222101011 232321110011 ' +
  '232321110102 222322101011 223222101011 232321110011 232321110102 223222101011 223222101011 ' +
  '223221110111 232312110111 132321110111 223222101111 123312110111 132321110111 132321110111'
).split(' ').map((row) => [...row].map((n) => 29 + +n))
export const LAST = FIRST + LENGTHS.length - 1
const START = Date.UTC(1943, 3, 14), DAY = 86400000
export const MONTHS = ['Baisakh', 'Jestha', 'Asar', 'Shrawan', 'Bhadra', 'Ashwin', 'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra']
export const MONTHS_NE = ['बैशाख', 'जेठ', 'असार', 'साउन', 'भदौ', 'असोज', 'कात्तिक', 'मंसिर', 'पुस', 'माघ', 'फागुन', 'चैत']
export interface Bs { year: number; month: number; day: number }

export const digits = (n: number | string) => String(n).replace(/\d/g, (d) => '०१२३४५६७८९'[+d])
export const monthLength = (year: number, month: number) => LENGTHS[year - FIRST]?.[month - 1] ?? 30
/** `iso` is a day such as 2026-12-31. Null outside the calendar. */
export function toBs(iso: string): Bs | null {
  const [y, m, d] = iso.split('-').map(Number)
  let n = Math.round((Date.UTC(y, m - 1, d) - START) / DAY)
  if (!(n >= 0)) return null
  for (const [i, year] of LENGTHS.entries())
    for (const [j, length] of year.entries()) {
      if (n < length) return { year: FIRST + i, month: j + 1, day: n + 1 }
      n -= length
    }
  return null
}
export function toAd({ year, month, day }: Bs) {
  let n = Math.min(day, monthLength(year, month)) - 1
  for (let y = FIRST; y < year; y++) n += LENGTHS[y - FIRST].reduce((a, b) => a + b)
  for (let m = 1; m < month; m++) n += monthLength(year, m)
  return new Date(START + n * DAY).toISOString().slice(0, 10)
}
export function bsText(iso: string, nepali = false) {
  const b = toBs(iso)
  if (!b) return ''
  return nepali ? `${digits(b.year)} ${MONTHS_NE[b.month - 1]} ${digits(b.day)}` : `${b.day} ${MONTHS[b.month - 1]} ${b.year}`
}
