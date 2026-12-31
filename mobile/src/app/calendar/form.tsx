import { useMutation } from '@tanstack/react-query';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { fieldOf } from '@/components/Door';
import { When } from '@/components/When';
import { Body, Button, Chip, Field, Section, Select, SwitchRow, Txt, Wrong } from '@/components/ui';
import { api, me, post, problem } from '@/lib/api';
import { LAST, MONTHS, MONTHS_NE, digits, monthLength, toAd, toBs, type Bs } from '@/lib/bs';
import { calendarChanged } from '@/lib/queries';
import { toast } from '@/lib/store';
import { at, isoDay, timeOf } from '@/lib/time';
import type { EntryInput, EntryKind, Happening } from '@/lib/types';

const KINDS: { value: EntryKind; label: string }[] = [
  { value: 'office', label: 'Office event' }, { value: 'meeting', label: 'Meeting' }, { value: 'trip', label: 'Trip or group' }, { value: 'birthday', label: 'Birthday' }, { value: 'holiday', label: 'Office closed' }, { value: 'other', label: 'Something else' },
];
const REMIND = [[0, 'That morning'], [1, 'The day before'], [3, '3 days before'], [7, 'A week before']] as const;

export default function EventForm() {
  const p = useLocalSearchParams<{ day?: string; event?: string }>();
  const [old] = useState(() => (p.event ? (JSON.parse(p.event) as Happening) : null));
  const user = me();
  const nepal = user?.country === 'NP';
  const [v, setV] = useState<EntryInput>({
    title: old?.title ?? '', notes: old?.notes ?? '', kind: (old?.kind as EntryKind) ?? 'office', date: old?.first ?? p.day ?? isoDay(new Date()), days: old?.days ?? 1, time: old?.time ?? null, yearly: old?.yearly ?? '',
    everyone: old?.everyone ?? !!user?.manages, remind: old?.remind ?? [0, 1],
  });
  const set = (part: Partial<EntryInput>) => setV((o) => ({ ...o, ...part }));
  const [days, setDays] = useState(String(v.days));
  const b = nepal ? toBs(v.date) : null;
  const move = (part: Partial<Bs>) => b && set({ date: toAd({ ...b, ...part }) });
  const from = Math.min(b?.year ?? 2083, v.yearly || v.kind === 'birthday' ? 2000 : 2080);
  const go = useMutation({
    mutationFn: () => {
      const body = { ...v, title: v.title.trim(), days: Number(days) || 0 };
      return old ? api(`/api/calendar/events/${old.id}/`, { method: 'PATCH', body }) : post('/api/calendar/events/', body);
    },
    onSuccess: () => { calendarChanged(); toast({ title: v.everyone ? "In everyone's calendar" : 'In your calendar', body: v.title, tone: 'good' }, 3000); if (router.canGoBack()) router.back(); else router.replace('/calendar'); },
  });
  const e = (n: string) => fieldOf(go.error, n);
  return (
    <Body gap={16}>
      <Stack.Screen options={{ title: old ? 'Change the event' : 'New event' }} />
      <Field label="What" value={v.title} onChangeText={(title) => set({ title })} maxLength={120} placeholder="Staff dinner" error={e('title')} />
      <View style={{ gap: 8 }}>
        <Txt weight={600} size={14.5}>Day and time</Txt>
        <When day={at(v.date, v.time ?? '')} timed={!!v.time} onChange={(d, timed) => set({ date: isoDay(d), time: timed ? timeOf(d) || null : null })} />
        {v.time && <Button small kind="quiet" title="No time" style={{ alignSelf: 'flex-start' }} onPress={() => set({ time: null })} />}
        <Wrong>{e('date') ?? e('time')}</Wrong>
      </View>
      {b && (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}><Select label="वर्ष" value={b.year} onChange={(year) => move({ year })} options={Array.from({ length: LAST - from + 1 }, (_, i) => ({ value: from + i, label: digits(from + i) }))} /></View>
          <View style={{ flex: 1.3 }}><Select label="महिना" value={b.month} onChange={(month) => move({ month })} options={MONTHS_NE.map((m, i) => ({ value: i + 1, label: m, hint: MONTHS[i] }))} /></View>
          <View style={{ flex: 0.9 }}><Select label="गते" value={b.day} onChange={(day) => move({ day })} options={Array.from({ length: monthLength(b.year, b.month) }, (_, i) => ({ value: i + 1, label: digits(i + 1) }))} /></View>
        </View>
      )}
      <Field label="How many days" value={days} onChangeText={setDays} keyboardType="number-pad" maxLength={2} error={e('days')} />
      <Select label="Kind" value={v.kind} onChange={(kind) => set({ kind })} options={KINDS} />
      <Select<string> label="Again" value={v.yearly} onChange={(yearly) => set({ yearly: yearly as EntryInput['yearly'] })} options={[{ value: '', label: 'Only once' }, ...(nepal ? [{ value: 'bs', label: 'Every year, Nepali date' }] : []), { value: 'ad', label: nepal ? 'Every year, English date' : 'Every year' }]} />
      <Section title="Remind">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{REMIND.map(([n, label]) => <Chip key={n} label={label} on={v.remind.includes(n)} onPress={() => set({ remind: v.remind.includes(n) ? v.remind.filter((x) => x !== n) : [...v.remind, n] })} />)}</View>
      </Section>
      {user?.manages && <SwitchRow label="For all staff" hint="Everyone sees it, is told now and is reminded. Otherwise only you." on={v.everyone} onChange={(everyone) => set({ everyone })} />}
      <Field label="Notes" value={v.notes} onChangeText={(notes) => set({ notes })} multiline maxLength={2000} error={e('notes')} />
      {go.isError && !['title', 'date', 'time', 'days', 'notes'].some(e) && <Wrong>{problem(go.error)}</Wrong>}
      <Button kind="main" title={old ? 'Save' : 'Add to the calendar'} disabled={!v.title.trim()} busy={go.isPending} onPress={() => go.mutate()} />
    </Body>
  );
}
