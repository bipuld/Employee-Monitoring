import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSession } from '@/lib/api';
import { useNotices } from '@/lib/queries';
import { useLink } from '@/lib/store';
import { useColors } from '@/lib/theme';
import { Face, IconButton, Txt } from './ui';

/** The head of the four main screens. */
export function Top({ title, over, children }: { title: string; over?: string; children?: ReactNode }) {
  const c = useColors();
  const edge = useSafeAreaInsets();
  const user = useSession((s) => s.user);
  const unread = useNotices().data?.unread;
  const connected = useLink((s) => s.connected);
  return (
    <View style={{ paddingTop: edge.top + 10, paddingHorizontal: 18, backgroundColor: c.page }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, width: '100%', maxWidth: 684, alignSelf: 'center' }}>
        <View style={{ flex: 1 }}>
          <Txt size={13.5} weight={600} tone="soft" numberOfLines={1}>{connected ? over ?? user?.company_name ?? '' : 'Not connected. Showing what was saved.'}</Txt>
          <Txt size={28} weight={800} numberOfLines={1} accessibilityRole="header">{title}</Txt>
        </View>
        {children}
        <IconButton back={c.card} icon="email-outline" label="Mail" onPress={() => router.push('/mail')} />
        {user?.manages && <IconButton back={c.card} icon="chart-box-outline" label="Overview" onPress={() => router.push('/overview')} />}
        <IconButton back={c.card} icon="bell-outline" label="Notifications" count={unread} onPress={() => router.push('/notices')} />
        <Pressable accessibilityRole="button" accessibilityLabel="You and settings" hitSlop={6} onPress={() => router.push('/settings')}>{user && <Face name={user.name} photo={user.photo} size={44} />}</Pressable>
      </View>
    </View>
  );
}
