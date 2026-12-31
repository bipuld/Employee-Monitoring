import { router, usePathname, type Href } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useChats } from '@/lib/chat';
import { useSummary } from '@/lib/queries';
import { useColors } from '@/lib/theme';
import { Icon, Txt, type IconName } from '@/components/ui';

const TABS: { name: string; title: string; icon: IconName; on: IconName }[] = [
  { name: 'today', title: 'Today', icon: 'white-balance-sunny', on: 'white-balance-sunny' },
  { name: 'week', title: 'Week', icon: 'calendar-week-outline', on: 'calendar-week' },
  { name: 'work', title: 'Departments', icon: 'inbox-multiple-outline', on: 'inbox-multiple' },
  { name: 'messages', title: 'Messages', icon: 'message-text-outline', on: 'message-text' },
];

export const unstable_settings = { anchor: 'today' };

export default function TabsLayout() {
  const c = useColors();
  return (
    <Tabs screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: c.page }, freezeOnBlur: true }} tabBar={() => <Dock />}>
      {TABS.map((t) => <Tabs.Screen key={t.name} name={t.name} options={{ title: t.title }} />)}
    </Tabs>
  );
}

function Dock() {
  const c = useColors();
  const edge = useSafeAreaInsets();
  const here = usePathname().slice(1);
  const unread = useChats().data?.unread ?? 0;
  const late = useSummary().data?.late ?? 0;
  const one = (t: (typeof TABS)[number]) => {
    const on = here === t.name;
    const count = t.name === 'messages' ? unread : t.name === 'today' ? late : 0;
    return (
      <Pressable key={t.name} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={count ? `${t.title}, ${count} ${t.name === 'today' ? 'late' : 'new'}` : t.title} onPress={() => router.navigate(`/${t.name}` as Href)} style={{ flex: on ? 2.3 : 1, height: 48, borderRadius: 24, flexDirection: 'row', gap: count ? 13 : 7, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? c.lift : 'transparent' }}>
        <View>
          <Icon name={on ? t.on : t.icon} size={23} color={on ? c.sunLit : c.soft} />
          {count > 0 && <View style={{ position: 'absolute', top: -5, left: 15, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: '#E5423B', alignItems: 'center', justifyContent: 'center' }}><Txt size={11} weight={600} color="#FFFFFF" style={{ lineHeight: 15 }}>{Math.min(count, 99)}</Txt></View>}
        </View>
        {on && <Txt size={13.5} weight={600} numberOfLines={1} color={c.ink}>{t.title}</Txt>}
      </Pressable>
    );
  };
  return (
    <View style={{ backgroundColor: c.page, paddingBottom: edge.bottom + 10, paddingHorizontal: 12, paddingTop: 4 }}>
      <View accessibilityRole="tablist" style={{ flexDirection: 'row', alignItems: 'center', width: '100%', maxWidth: 480, alignSelf: 'center', padding: 8, gap: 2, borderRadius: 32, backgroundColor: c.dock }}>
        {TABS.slice(0, 2).map(one)}
        <Pressable accessibilityRole="button" accessibilityLabel="New task" onPress={() => router.push('/task/form')} style={({ pressed }) => ({ width: 48, height: 48, marginHorizontal: 3, borderRadius: 24, backgroundColor: c.sun, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.85 : 1 })}>
          <Icon name="plus" size={27} color={c.onSun} />
        </Pressable>
        {TABS.slice(2).map(one)}
      </View>
    </View>
  );
}
