import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { TaskList, finished, isLate } from '@/components/Task';
import { Top } from '@/components/Top';
import { Body, Button, Empty, IconButton, Loading, Trouble, Txt } from '@/components/ui';
import { me } from '@/lib/api';
import { bsText } from '@/lib/bs';
import { useTasks } from '@/lib/queries';
import { useColors } from '@/lib/theme';
import { addDays, dayName, daysFromToday, isoDay, startOfDay } from '@/lib/time';

/** Sunday in Nepal and the United States, Monday elsewhere, as on the server. */
function firstOfWeek(d: Date) {
  const country = me()?.country;
  return addDays(startOfDay(d), -(country === 'NP' || country === 'US' ? d.getDay() : (d.getDay() + 6) % 7));
}
const short = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export default function Week() {
  const c = useColors();
  const [first, setFirst] = useState(() => firstOfWeek(new Date()));
  const [day, setDay] = useState(() => startOfDay(new Date()));
  const { data, error, refetch } = useTasks({ view: 'week', scope: 'mine', start: isoDay(first) });
  const days = Array.from({ length: 7 }, (_, i) => addDays(first, i));
  const of = (d: Date) => data?.filter((t) => t.due_at && isoDay(new Date(t.due_at)) === isoDay(d)).sort((a, b) => +finished(a) - +finished(b) || +new Date(a.due_at!) - +new Date(b.due_at!)) ?? [];
  const most = Math.max(4, ...days.map((d) => of(d).length));
  const go = (n: number) => {
    const next = addDays(first, n);
    setFirst(next);
    setDay(daysFromToday(next) <= 0 && daysFromToday(addDays(next, 6)) >= 0 ? startOfDay(new Date()) : next);
  };
  const list = of(day);
  return (
    <View style={{ flex: 1 }}>
      <Top title="Week" over={me()?.country === 'NP' ? `${bsText(isoDay(first))} to ${bsText(isoDay(days[6]))}` : `${short(first)} to ${short(days[6])}`} />
      <Body refresh={refetch}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Txt weight={600} style={{ flex: 1 }}>{`${short(first)} to ${short(days[6])}`}</Txt>
          <IconButton icon="calendar-month-outline" label="Calendar" onPress={() => router.push('/calendar')} />
          <IconButton icon="chevron-left" label="Week before" onPress={() => go(-7)} />
          <IconButton icon="chevron-right" label="Week after" onPress={() => go(7)} />
        </View>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {days.map((d) => {
            const on = isoDay(d) === isoDay(day);
            const today = daysFromToday(d) === 0;
            const tasks = of(d);
            return (
              <Pressable
                key={+d} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}, ${tasks.length} tasks`} onPress={() => setDay(d)}
                style={{ flex: 1, alignItems: 'center', borderRadius: 18, paddingVertical: 10, gap: 4, borderWidth: 1.5, borderColor: on ? c.ink : today ? c.sun : c.line, backgroundColor: on ? c.ink : c.card }}
              >
                <Txt size={12.5} color={on ? c.page : c.soft}>{d.toLocaleDateString('en-GB', { weekday: 'short' })}</Txt>
                <Txt size={19} weight={800} color={on ? c.page : c.ink}>{String(d.getDate())}</Txt>
                {/* As high as the day is full; the finished part is green. */}
                <View style={{ height: 46, width: 8, justifyContent: 'flex-end', gap: 2 }}>
                  {tasks.filter((t) => !finished(t)).length > 0 && <View style={{ height: (tasks.filter((t) => !finished(t)).length / most) * 44, borderRadius: 4, backgroundColor: tasks.some(isLate) ? '#E5423B' : c.sun }} />}
                  {tasks.filter(finished).length > 0 && <View style={{ height: (tasks.filter(finished).length / most) * 44, borderRadius: 4, backgroundColor: '#2BB36B' }} />}
                </View>
              </Pressable>
            );
          })}
        </View>
        <View style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Txt size={20} weight={800} style={{ flex: 1 }} accessibilityRole="header">{dayName(day)}</Txt>
            <Button small icon="plus" title="Add" onPress={() => router.push({ pathname: '/task/form', params: { day: isoDay(day) } })} />
          </View>
          {error && !data ? <Trouble retry={() => void refetch()} /> : !data ? <Loading /> : list.length ? <TaskList tasks={list} /> : <Empty icon="calendar-blank-outline" title="Nothing on this day" />}
        </View>
      </Body>
    </View>
  );
}
