import { useMutation } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Body, Button, Card, IconButton, Loading, Pick, Trouble, Txt } from '@/components/ui';
import { api, me, problem } from '@/lib/api';
import { bsText, toBs } from '@/lib/bs';
import { calendarChanged, useMonth } from '@/lib/queries';
import { toast } from '@/lib/store';
import { useColors } from '@/lib/theme';
import { isoDay } from '@/lib/time';
import type { CalendarDay, Happening } from '@/lib/types';

const DAYS_NE = ['आइत', 'सोम', 'मंगल', 'बुध', 'बिही', 'शुक्र', 'शनि'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const long = (iso: string) => new Date(`${iso}T12:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

export default function Calendar() {
  const c = useColors();
  const nepal = me()?.country === 'NP';
  const asked = useLocalSearchParams<{ day?: string }>().day;
  const today = isoDay(new Date());
  const [day, setDay] = useState(asked && toBs(asked) ? asked : today);
  const [seen, setSeen] = useState(asked);
  if (asked !== seen) {
    setSeen(asked);
    if (asked && toBs(asked)) setDay(asked);
  }
  const [system, setSystem] = useState<'bs' | 'ad'>(nepal ? 'bs' : 'ad');
  const b = toBs(day)!;
  const [year, month] = system === 'bs' ? [b.year, b.month] : [+day.slice(0, 4), +day.slice(5, 7)];
  const { data, error, refetch } = useMonth(system, year, month);
  if (!data) return error ? <Trouble retry={() => void refetch()} /> : <Loading />;
  const step = (n: number) => {
    const d = new Date(`${data.days[n < 0 ? 0 : data.days.length - 1].ad}T12:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    const e = toBs(d.toISOString().slice(0, 10));
    if (!e) return;
    if (n < 0) d.setUTCDate(d.getUTCDate() - (system === 'bs' ? e.day : d.getUTCDate()) + 1);
    const iso = d.toISOString().slice(0, 10);
    if (iso > '1944-02' && iso < '2034-01-31') setDay(iso);
  };
  const cells: (CalendarDay | null)[] = [...Array<null>(data.days[0].weekday).fill(null), ...data.days];
  while (cells.length % 7) cells.push(null);
  const chosen = data.days.find((d) => d.ad === day);
  return (
    <Body refresh={refetch} gap={16}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          <Txt size={27} weight={800}>{system === 'bs' ? `${data.name_ne} ${data.days[0].year_ne}` : `${data.name} ${data.year}`}</Txt>
          {nepal && <Txt size={14} tone="soft">{system === 'bs' ? `${data.name} ${data.year}` : `${data.days[0].month_name} to ${data.days[data.days.length - 1].month_name} ${data.days[data.days.length - 1].year}`}</Txt>}
        </View>
        <IconButton icon="chevron-left" label="Month before" onPress={() => step(-1)} />
        <Button small title="Today" disabled={day === today} onPress={() => setDay(today)} />
        <IconButton icon="chevron-right" label="Month after" onPress={() => step(1)} />
      </View>
      {nepal && <Pick<'bs' | 'ad'> label="Which calendar" value={system} onChange={setSystem} options={[{ value: 'bs', label: 'नेपाली' }, { value: 'ad', label: 'English' }]} />}
      <Card style={{ padding: 10, gap: 4 }}>
        <View style={{ flexDirection: 'row' }}>{(nepal ? DAYS_NE : DAYS).map((d, i) => <Txt key={d} size={13} weight={600} tone={i === 6 && nepal ? 'bad' : 'soft'} style={{ flex: 1, textAlign: 'center' }}>{d}</Txt>)}</View>
        {Array.from({ length: cells.length / 7 }, (_, r) => (
          <View key={r} style={{ flexDirection: 'row' }}>
            {cells.slice(r * 7, r * 7 + 7).map((d, i) => {
              if (!d) return <View key={i} style={{ flex: 1, margin: 1.5, borderWidth: 2, borderColor: 'transparent' }} />;
              const on = d.ad === day, now = d.ad === today;
              const front = now ? c.onSun : d.off ? c.bad : c.ink;
              return (
                <Pressable
                  key={d.ad} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${bsText(d.ad)}, ${long(d.ad)}${d.events.length ? `: ${d.events.map((e) => e.title).join(', ')}` : ''}`} onPress={() => setDay(d.ad)}
                  style={{ flex: 1, height: 58, margin: 1.5, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: now ? c.sun : on ? c.lift : 'transparent', borderWidth: 2, borderColor: on ? c.sunLit : 'transparent' }}
                >
                  <Txt size={19} weight={600} color={front} style={{ lineHeight: 25 }}>{system === 'bs' ? d.day_ne : String(+d.ad.slice(8))}</Txt>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, height: 14 }}>
                    {nepal && <Txt size={11} color={now ? c.onSun : c.soft} style={{ lineHeight: 14 }}>{system === 'bs' ? String(+d.ad.slice(8)) : d.day_ne}</Txt>}
                    {d.events.length > 0 && <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: now ? c.onSun : d.events.some((e) => e.off === 'all') ? c.bad : c.sunLit }} />}
                  </View>
                </Pressable>
              );
            })}
          </View>
        ))}
      </Card>
      {chosen && <Day day={chosen} nepal={nepal} />}
      {nepal && !data.listed && <Txt size={13.5} tone="soft">The dates of festivals in this year are calculated. The government may decide otherwise.</Txt>}
    </Body>
  );
}

function Day({ day: d, nepal }: { day: CalendarDay; nepal: boolean }) {
  const c = useColors();
  const ne = me()?.language === 'ne';
  const drop = useMutation({ mutationFn: (id: number) => api(`/api/calendar/events/${id}/`, { method: 'DELETE' }), onSuccess: calendarChanged, onError: (e) => toast({ title: problem(e), tone: 'bad' }) });
  const notes = (e: Happening) => [
    e.off === 'some' && `Holiday for: ${e.who}`, !e.off && e.who, e.expected && 'Expected date, calculated', e.moved && 'Date set by your company', e.days > 1 && `${e.days} days, from ${nepal ? bsText(e.date) : long(e.date)}`, e.notes,
    e.id && (e.everyone ? `For all staff, from ${e.by}` : 'Only you see this'),
  ].filter(Boolean).join('\n');
  return (
    <View style={{ gap: 10 }}>
      <View>
        <Txt size={19} weight={800}>{nepal ? `${d.month_name_ne} ${d.day_ne}, ${d.weekday_ne}` : long(d.ad)}</Txt>
        {nepal && <Txt size={14} tone="soft">{`${long(d.ad)}, ${d.tithi_name}`}</Txt>}
      </View>
      {!d.events.length && <Txt tone="soft">Nothing on this day.</Txt>}
      {d.events.map((e) => (
        <View key={e.key} style={{ flexDirection: 'row', alignItems: 'flex-start', backgroundColor: c.card, borderRadius: 18, padding: 15 }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Txt weight={600}>{`${e.time ? `${e.time} ` : ''}${(ne && e.title_ne) || e.title}`}</Txt>
            {!!e.title_ne && <Txt size={14.5} tone="soft">{ne ? e.title : e.title_ne}</Txt>}
            {e.off === 'all' && <Txt size={14.5} weight={600} tone="bad">{`${e.kind === 'holiday' ? 'The office is closed' : 'Public holiday'}${e.who ? `: ${e.who}` : ''}`}</Txt>}
            {!!notes(e) && <Txt size={14} tone="soft">{notes(e)}</Txt>}
          </View>
          {e.mine && <IconButton icon="pencil-outline" label={`Change ${e.title}`} onPress={() => router.push({ pathname: '/calendar/form', params: { event: JSON.stringify(e) } })} />}
          {e.mine && <IconButton icon="trash-can-outline" label={`Delete ${e.title}`} onPress={() => drop.mutate(e.id!)} />}
        </View>
      ))}
      <Button icon="calendar-plus" title="Add an event" onPress={() => router.push({ pathname: '/calendar/form', params: { day: d.ad } })} />
    </View>
  );
}
