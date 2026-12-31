import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudMoon, CloudRain, CloudSnow, CloudSun, Droplets, MapPin, Moon, Sun, Sunrise, Sunset, Umbrella, Wind, type LucideIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import { me } from '../lib/api'
import { MONTHS, MONTHS_NE, digits, toBs } from '../lib/bs'
import { useSoon, useWeather } from '../lib/queries'

export function skyIcon(symbol = ''): LucideIcon {
  const night = symbol.endsWith('_night')
  if (symbol.includes('thunder')) return CloudLightning
  if (symbol.includes('snow') || symbol.includes('sleet')) return CloudSnow
  if (symbol.includes('lightrain')) return CloudDrizzle
  if (symbol.includes('rain')) return CloudRain
  if (symbol.startsWith('fog')) return CloudFog
  if (symbol.startsWith('partly') || symbol.startsWith('fair')) return night ? CloudMoon : CloudSun
  if (symbol.startsWith('cloudy')) return Cloud
  return night ? Moon : Sun
}
const minutes = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3, 5)

/** The hour and the date at the office, also for someone who looks from another country. */
export function useOfficeClock() {
  const zone = useSoon().data?.zone
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])
  const show = (o: Intl.DateTimeFormatOptions, locale = 'en-GB') => new Intl.DateTimeFormat(locale, { ...o, timeZone: zone }).format(now)
  return { time: show({ hour: '2-digit', minute: '2-digit' }), second: show({ second: '2-digit' }).padStart(2, '0'), day: show({ year: 'numeric', month: '2-digit', day: '2-digit' }, 'en-CA'), long: show({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), weekday: show({ weekday: 'long' }) }
}

const RIDGES = [
  'M0 300L70 232L112 262L182 176L232 226L286 158L330 206L400 112L452 176L498 142L560 214L630 150L690 204L752 120L812 186L870 146L936 220L1000 168L1058 222L1120 178L1200 246V430H0z',
  'M0 338C90 300 150 322 236 288C330 252 392 318 486 292C590 262 660 316 760 286C860 256 930 312 1030 288C1100 272 1150 296 1200 284V430H0z',
  'M0 384C120 350 210 372 330 352C470 328 560 376 700 356C840 336 930 372 1060 354C1120 346 1165 356 1200 350V430H0z',
]
const SNOW = 'M182 176L160 203L174 199L184 210L196 196L210 204zM286 158L262 190L278 185L290 198L302 183L314 188zM400 112L366 157L384 151L398 168L412 150L434 153zM630 150L604 180L622 175L632 187L644 173L656 176zM752 120L720 163L738 157L752 173L766 155L784 158zM1000 168L978 190L992 187L1002 197L1012 186L1024 188z'
const STARS = Array.from({ length: 46 }, (_, i) => [(i * 263) % 1200, (i * 97) % 215, 0.7 + ((i * 7) % 5) * 0.28])

/** The sky over the office, drawn here: it follows the hour and the weather. */
export function Scene({ now, sunrise = '06:15', sunset = '17:45', symbol = '' }: { now: number; sunrise?: string; sunset?: string; symbol?: string }) {
  const up = minutes(sunrise), down = minutes(sunset)
  const near = Math.min(Math.abs(now - up), Math.abs(now - down)) < 50
  const day = now > up && now < down
  const phase = near ? 'dusk' : day ? 'day' : 'night'
  const grey = /cloudy|rain|snow|sleet|fog|thunder/.test(symbol) && !symbol.startsWith('partly')
  const part = day ? (now - up) / (down - up) : ((now - down + 1440) % 1440) / ((up - down + 1440) % 1440)
  const x = 480 + part * 640, y = 235 - Math.sin(part * Math.PI) * 170
  const wet = /rain|sleet|thunder/.test(symbol), white = /snow/.test(symbol)
  return (
    <svg className={`scene scene-${phase} ${grey ? 'scene-grey' : ''}`} viewBox="0 0 1200 420" preserveAspectRatio="xMaxYMax slice" aria-hidden>
      <defs>
        <linearGradient id="sky" x2="0" y2="1"><stop offset="0" className="sky-a" /><stop offset="0.75" className="sky-b" /><stop offset="1" className="sky-c" /></linearGradient>
        <radialGradient id="halo"><stop offset="0" stopColor="#fff" stopOpacity="0.55" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
        <linearGradient id="haze" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#fff" stopOpacity="0.2" /></linearGradient>
      </defs>
      <rect width="1200" height="430" fill="url(#sky)" />
      {phase === 'night' && !grey && STARS.map(([sx, sy, r], i) => <circle key={i} cx={sx} cy={sy} r={r} fill="#fff" opacity={0.35 + (i % 4) * 0.17} />)}
      {!grey && (
        <g>
          <circle cx={x} cy={y} r="105" fill="url(#halo)" />
          <circle cx={x} cy={y} r={day ? 30 : 23} className="orb" />
          {!day && <circle cx={x - 9} cy={y - 6} r="20" className="orb-bite" />}
        </g>
      )}
      <path d={RIDGES[0]} className="ridge-a" /><path d={SNOW} className="ridge-snow" />
      <rect y="200" width="1200" height="190" fill="url(#haze)" />
      {(grey || symbol.startsWith('partly')) && (
        <g className="clouds">
          <path d="M610 118c4-24 40-31 55-13 20-22 62-13 66 15 28-2 38 34 8 39H606c-31-3-27-40 4-41z" /><path d="M905 82c3-18 30-23 41-10 15-16 47-10 50 11 21-1 28 26 6 30H902c-23-2-20-30 3-31z" />
          {grey && <path d="M300 78c4-22 37-28 50-12 19-20 57-12 61 14 26-2 35 31 7 36H296c-28-3-24-37 4-38z" />}
        </g>
      )}
      <path d={RIDGES[1]} className="ridge-b" /><path d={RIDGES[2]} className="ridge-c" />
      {(wet || white) && <g className={white ? 'fall fall-snow' : 'fall'}>{Array.from({ length: 60 }, (_, i) => <line key={i} x1={(i * 173) % 1210} y1={(i * 89) % 400} x2={((i * 173) % 1210) - (white ? 1 : 5)} y2={((i * 89) % 400) + (white ? 2 : 19)} />)}</g>}
    </svg>
  )
}

/** Time, date in both calendars, place and weather. `small` is for the pages of the staff. */
export function Hero({ small }: { small?: boolean }) {
  const soon = useSoon().data
  const w = useWeather().data
  const user = me()!
  const { time, second, day, long, weekday } = useOfficeClock()
  const b = toBs(day)
  const ne = soon && soon.today.ad === day ? soon.today : null
  const Sky = skyIcon(w?.symbol)
  const today = ne?.events ?? []
  return (
    <section className={small ? 'hero hero-small' : 'hero'} aria-label="Today at the office">
      <Scene now={minutes(time)} sunrise={w?.sunrise} sunset={w?.sunset} symbol={w?.symbol} />
      <div className="hero-in">
        <div className="hero-top">
          {w?.place ? <span className="hero-pin"><MapPin size={16} />{w.place}</span>
            : w && user.role === 'owner' ? <Link to="/settings#place" className="hero-pin"><MapPin size={16} />Set the office location for the weather</Link> : <span />}
        </div>
        <div className="hero-mid">
          <div>
            <p className="hero-clock" role="timer" aria-label={time}>{time}<small aria-hidden>{second}</small></p>
            {b && soon?.nepali !== false && <p className="hero-ne" lang="ne">{digits(b.year)} {MONTHS_NE[b.month - 1]} {digits(b.day)}{ne && `, ${ne.weekday_ne}`}</p>}
            <p className="hero-date">{long}{b && soon?.nepali !== false && ` · ${b.day} ${MONTHS[b.month - 1]} ${b.year}`}{ne && soon?.nepali && ` · ${ne.tithi_name}`}</p>
          </div>
          {w?.ready && (
            <div className="hero-sky">
              <Sky size={small ? 34 : 44} strokeWidth={1.6} />
              <p className="hero-temp">{w.temperature}°</p>
              <p>{w.words}</p>
              <p className="hero-pills"><span>High {w.high}°</span><span>Low {w.low}°</span></p>
            </div>
          )}
        </div>
        {today.length > 0 && <Link to={`/calendar?day=${day}`} className="hero-today">Today: {today.map((e) => (user.language === 'ne' && e.title_ne) || e.title).join(', ')}</Link>}
        {!small && w?.ready && (
          <ul className="glasses">
            <Glass icon={Droplets} name="Humidity" value={`${w.humidity}%`} />
            <Glass icon={Wind} name="Wind" value={`${w.wind} km/h`} />
            <Glass icon={Umbrella} name="Rain, 24 h" value={`${w.rain} mm`} />
            {minutes(time) < minutes(w.sunrise ?? '0:00') || minutes(time) > minutes(w.sunset ?? '23:59') ? <Glass icon={Sunrise} name="Sunrise" value={w.sunrise ?? ''} /> : <Glass icon={Sunset} name="Sunset" value={w.sunset ?? ''} />}
            {w.days?.slice(0, 3).map((d) => <Glass key={d.date} icon={skyIcon(d.symbol)} name={new Date(`${d.date}T12:00`).toLocaleDateString('en-GB', { weekday: 'long' })} value={`${d.high}° / ${d.low}°`} title={d.words} />)}
          </ul>
        )}
        {w?.ready && !small && <small className="hero-from">Weather: <a href="https://www.met.no/en" target="_blank" rel="noreferrer">MET Norway</a></small>}
        {w && !w.ready && w.place && <small className="hero-from">The weather cannot be reached right now.</small>}
        <span className="sr">{weekday}</span>
      </div>
    </section>
  )
}
const Glass = ({ icon: Icon, name, value, title }: { icon: LucideIcon; name: string; value: string; title?: string }) => (
  <li className="glass" title={title}><Icon size={18} strokeWidth={1.8} /><span>{name}</span><b>{value}</b></li>
)
