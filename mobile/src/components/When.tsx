import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { Platform, Pressable, View } from 'react-native';

import { useColors } from '@/lib/theme';
import { clock, dayName } from '@/lib/time';
import { Icon, Txt, s } from './ui';

export interface WhenProps { day: Date | null; timed: boolean; onChange: (day: Date, timed: boolean) => void }

/** The phone's own calendar and clock. */
export function When({ day, timed, onChange }: WhenProps) {
  const c = useColors();
  const now = day ?? new Date();
  const set = (mode: 'date' | 'time') => (picked?: Date) => {
    if (!picked) return;
    const d = new Date(now);
    if (mode === 'date') d.setFullYear(picked.getFullYear(), picked.getMonth(), picked.getDate());
    else d.setHours(picked.getHours(), picked.getMinutes(), 0, 0);
    if (mode === 'date' && !day) d.setHours(23, 59, 0, 0);
    onChange(d, mode === 'time' || timed);
  };
  if (Platform.OS === 'ios')
    return (
      <View style={s.row}>
        <DateTimePicker mode="date" value={now} themeVariant={c.dark ? 'dark' : 'light'} onChange={(_, d) => set('date')(d)} />
        {day && <DateTimePicker mode="time" value={now} themeVariant={c.dark ? 'dark' : 'light'} onChange={(_, d) => set('time')(d)} />}
      </View>
    );
  const start = new Date(now);
  if (!timed) start.setHours(9, 0, 0, 0);
  const open = (mode: 'date' | 'time') => DateTimePickerAndroid.open({ mode, value: mode === 'time' ? start : now, is24Hour: true, onChange: (e, d) => e.type === 'set' && set(mode)(d) });
  const box = [s.input, s.row, { flex: 1, backgroundColor: c.card, borderColor: c.line }];
  return (
    <View style={s.row}>
      <Pressable accessibilityRole="button" onPress={() => open('date')} style={box}><Icon name="calendar-blank-outline" size={19} /><Txt tone={day ? 'ink' : 'soft'}>{day ? dayName(day) : 'Day'}</Txt></Pressable>
      <Pressable accessibilityRole="button" disabled={!day} onPress={() => open('time')} style={[box, !day && { opacity: 0.5 }]}><Icon name="clock-outline" size={19} /><Txt tone={timed ? 'ink' : 'soft'}>{timed ? clock(now) : 'Time'}</Txt></Pressable>
    </View>
  );
}
