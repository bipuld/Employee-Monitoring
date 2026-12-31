import { View } from 'react-native';

import { useColors } from '@/lib/theme';
import { at, isoDay, timeOf } from '@/lib/time';
import type { WhenProps } from './When';
import { s } from './ui';

export function When({ day, timed, onChange }: WhenProps) {
  const c = useColors();
  const time = day && timed ? timeOf(day) : '';
  const look = { flex: 1, minWidth: 0, height: 50, boxSizing: 'border-box' as const, borderRadius: 14, border: `1.5px solid ${c.line}`, background: c.card, color: c.ink, padding: '0 12px', font: '16px Onest400', colorScheme: c.dark ? 'dark' : 'light' };
  return (
    <View style={s.row}>
      <input type="date" aria-label="Day" style={look} value={day ? isoDay(day) : ''} onChange={(e) => e.target.value && onChange(at(e.target.value, time), !!time)} />
      <input type="time" aria-label="Time" style={look} disabled={!day} value={time} onChange={(e) => day && onChange(at(isoDay(day), e.target.value), !!e.target.value)} />
    </View>
  );
}
