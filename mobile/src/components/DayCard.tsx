import { router } from 'expo-router';
import { Image, Pressable, StyleSheet, View } from 'react-native';

import { me } from '@/lib/api';
import { MONTHS_NE, bsText, digits, toBs } from '@/lib/bs';
import { useSoon, useWeather } from '@/lib/queries';
import { isoDay } from '@/lib/time';
import { Icon, Logo, Txt, type IconName } from './ui';

export function skyIcon(symbol = ''): IconName {
  const night = symbol.endsWith('_night');
  if (symbol.includes('thunder')) return 'weather-lightning-rainy';
  if (symbol.includes('snow') || symbol.includes('sleet')) return 'weather-snowy';
  if (symbol.includes('rain')) return symbol.includes('heavy') ? 'weather-pouring' : 'weather-rainy';
  if (symbol.startsWith('fog')) return 'weather-fog';
  if (symbol.startsWith('partly') || symbol.startsWith('fair')) return night ? 'weather-night-partly-cloudy' : 'weather-partly-cloudy';
  if (symbol.startsWith('cloudy')) return 'weather-cloudy';
  return night ? 'weather-night' : 'weather-sunny';
}
const minutes = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
const SKY = { day: require('../../assets/sky/day.jpg'), dusk: require('../../assets/sky/dusk.jpg'), night: require('../../assets/sky/night.jpg'), cloud: require('../../assets/sky/cloud.jpg') } as const;

/** Time, date in both calendars and office weather. Opens the calendar. */
export function DayCard({ now }: { now: Date }) {
  const soon = useSoon().data;
  const w = useWeather().data;
  const timeZone = soon?.zone;
  const show = (o: Intl.DateTimeFormatOptions, locale = 'en-GB') => {
    try {
      return now.toLocaleString(locale, { ...o, timeZone });
    } catch {
      return now.toLocaleString(locale, o); // a phone without the list of time zones
    }
  };
  const time = show({ hour: '2-digit', minute: '2-digit' });
  const day = timeZone ? show({ year: 'numeric', month: '2-digit', day: '2-digit' }, 'en-CA') : isoDay(now);
  const b = me()?.country === 'NP' ? toBs(day) : null;
  const m = minutes(time), up = minutes(w?.sunrise ?? '06:15'), down = minutes(w?.sunset ?? '17:45');
  const phase = Math.min(Math.abs(m - up), Math.abs(m - down)) < 50 ? 'dusk' : m > up && m < down ? 'day' : 'night';
  const grey = /cloudy|rain|snow|sleet|fog|thunder/.test(w?.symbol ?? '') && !w?.symbol?.startsWith('partly');
  const shade = grey && phase === 'night' ? 0.66 : phase === 'day' && !grey ? 0.26 : 0.42; // the white text stays readable on every photo
  const fresh = soon?.today.ad === day ? soon.today : null;
  const ne = me()?.language === 'ne';
  const events = [...(fresh?.events ?? []).map((e) => ({ e, when: 'Today' })), ...(soon?.next ?? []).slice(0, 2).map((e) => ({ e, when: b ? `${MONTHS_NE[e.bs.month - 1]} ${e.bs.day_ne}` : new Date(`${e.date}T12:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) }))].slice(0, 3);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${time}, ${b ? bsText(day) : day}. Open the calendar`} onPress={() => router.push('/calendar')} style={({ pressed }) => ({ backgroundColor: '#1A2650', borderRadius: 28, overflow: 'hidden', opacity: pressed ? 0.9 : 1 })}>
      <Image source={SKY[grey ? 'cloud' : phase]} resizeMode="cover" style={[StyleSheet.absoluteFill, { width: '100%', height: '100%' }]} />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: `rgba(8,14,30,${shade})` }]} />
      <View style={{ padding: 20, gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
          <Logo size={32} />
          <Txt weight={600} color="#FFFFFF" numberOfLines={1} style={{ flex: 1 }}>{me()?.company_name}</Txt>
          {!!w?.place && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}><Icon name="map-marker" size={16} color="#FFFFFF" /><Txt size={14} weight={600} color="#FFFFFF">{w.place}</Txt></View>}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <View>
            <Txt size={60} weight={800} color="#FFFFFF" style={{ lineHeight: 64 }}>{time}</Txt>
            {b && <Txt size={21} weight={600} color="#FFFFFF" style={{ lineHeight: 30 }}>{`${digits(b.year)} ${MONTHS_NE[b.month - 1]} ${digits(b.day)}${fresh ? `, ${fresh.weekday_ne}` : ''}`}</Txt>}
            <Txt size={14.5} color="#FFFFFF">{show({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</Txt>
          </View>
          {w?.ready && (
            <View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Icon name={skyIcon(w.symbol)} size={30} color="#FFFFFF" /><Txt size={38} weight={800} color="#FFFFFF">{`${w.temperature}°`}</Txt></View>
              <Txt size={14} color="#FFFFFF">{`${w.words}, ${w.high}° / ${w.low}°`}</Txt>
            </View>
          )}
        </View>
        {events.length > 0 && (
          <View style={{ gap: 5, backgroundColor: 'rgba(10,16,34,0.5)', borderRadius: 16, paddingHorizontal: 14, paddingVertical: 11 }}>
            {events.map(({ e, when }) => <View key={e.key + e.date} style={{ flexDirection: 'row', gap: 10 }}><Txt size={14} weight={600} color="#FFFFFF" style={{ width: 74 }}>{when}</Txt><Txt size={14} color="#FFFFFF" numberOfLines={1} style={{ flex: 1 }}>{(ne && e.title_ne) || e.title}</Txt></View>)}
          </View>
        )}
        {w?.ready && <Txt size={11.5} color="#FFFFFF" style={{ opacity: 0.85 }}>Weather: MET Norway</Txt>}
      </View>
    </Pressable>
  );
}
