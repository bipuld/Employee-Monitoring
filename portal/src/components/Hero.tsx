import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudMoon, CloudRain, CloudSnow, CloudSun, Droplets, MapPin, Moon, Sun, Sunrise, Sunset, Umbrella, Wind, type LucideIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import cloud from '../assets/sky/cloud.jpg'
import dayPhoto from '../assets/sky/day.jpg'
import dusk from '../assets/sky/dusk.jpg'
import night from '../assets/sky/night.jpg'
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

/** Current time and date in the company's time zone. */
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

/** Photo that follows the time of day and the weather, with rain or snow in front. */
export function Scene({ now, sunrise = '06:15', sunset = '17:45', symbol = '' }: { now: number; sunrise?: string; sunset?: string; symbol?: string }) {
  const up = minutes(sunrise), down = minutes(sunset)
  const near = Math.min(Math.abs(now - up), Math.abs(now - down)) < 50
  const phase = near ? 'dusk' : now > up && now < down ? 'day' : 'night'
  const grey = /cloudy|rain|snow|sleet|fog|thunder/.test(symbol) && !symbol.startsWith('partly')
  const wet = /rain|sleet|thunder/.test(symbol), white = /snow/.test(symbol)
  return (
    <div className={`scene scene-${phase}`} aria-hidden>
      <img key={grey ? 'cloud' : phase} className={grey ? 'scene-grey' : undefined} src={grey ? cloud : { day: dayPhoto, dusk, night }[phase]} alt="" />
      {(wet || white) && (
        <svg viewBox="0 0 1200 420" preserveAspectRatio="xMidYMid slice">
          <g className={white ? 'fall fall-snow' : 'fall'}>{Array.from({ length: 60 }, (_, i) => <line key={i} x1={(i * 173) % 1210} y1={(i * 89) % 400} x2={((i * 173) % 1210) - (white ? 1 : 5)} y2={((i * 89) % 400) + (white ? 2 : 19)} />)}</g>
        </svg>
      )}
    </div>
  )
}

/** Banner with time, date and weather. `small` is the staff version. */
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
            : w && user.role === 'owner' ? <Link to="/settings#company" className="hero-pin"><MapPin size={16} />Choose the city for the weather</Link> : <span />}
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
