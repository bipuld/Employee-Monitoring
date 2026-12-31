import { router, type Href } from 'expo-router';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { dismiss, useToasts } from '@/lib/store';
import { Icon, Txt } from './ui';

/** Toast messages. Tapping one opens the related screen. */
export function Toasts() {
  const all = useToasts((s) => s.all);
  const edge = useSafeAreaInsets();
  if (!all.length) return null;
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', top: edge.top + 8, left: 12, right: 12, gap: 8, alignItems: 'center', zIndex: 60 }}>
      {all.map((t) => (
        <Pressable
          key={t.id} accessibilityRole="alert" onPress={() => { dismiss(t.id); if (t.to) router.push(t.to as Href); }}
          style={{ width: '100%', maxWidth: 480, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 18, backgroundColor: '#22272C', borderWidth: 1, borderColor: '#3A4149', boxShadow: '0 10px 28px rgba(0,0,0,0.25)' }}
        >
          <Icon name={t.tone === 'bad' ? 'alert-circle' : t.tone === 'good' ? 'check-circle' : 'bell'} size={22} color={t.tone === 'bad' ? '#FF8078' : t.tone === 'good' ? '#55C98F' : '#86A8FF'} />
          <View style={{ flex: 1 }}>
            <Txt weight={600} color="#FFFFFF" numberOfLines={2}>{t.title}</Txt>
            {!!t.body && <Txt size={14} color="#C3CAD1" numberOfLines={2}>{t.body}</Txt>}
          </View>
          {t.act && <Pressable accessibilityRole="button" hitSlop={10} onPress={() => { dismiss(t.id); t.act!.run(); }}><Txt weight={600} color="#FFFFFF">{t.act.label}</Txt></Pressable>}
        </Pressable>
      ))}
    </View>
  );
}
