import { router } from 'expo-router';
import { Pressable, View } from 'react-native';

import { openTask } from '@/components/Task';
import { Body, Button, Empty, Icon, Loading, Trouble, Txt, type IconName } from '@/components/ui';
import { post } from '@/lib/api';
import { again, useNotices } from '@/lib/queries';
import { useColors } from '@/lib/theme';
import { ago } from '@/lib/time';
import type { Notice } from '@/lib/types';

const ICON: Record<string, IconName> = {
  task_new: 'clipboard-plus-outline', task_desk: 'inbox-arrow-down-outline', task_changed: 'pencil-outline', task_done: 'check-circle-outline', task_comment: 'message-outline',
  task_alarm: 'alarm', task_late: 'clock-alert-outline', missed_call: 'phone-missed', joined: 'account-plus-outline',
  task_blocked: 'alert-octagon-outline', task_all: 'account-multiple-check-outline', task_removed: 'account-minus-outline', task_taken: 'hand-back-right-outline', task_passed: 'share-outline', task_back: 'undo-variant', task_review: 'clipboard-check-outline', task_ok: 'check-decagram-outline', task_return: 'undo-variant', task_file: 'paperclip', mail_new: 'email-outline', event_new: 'calendar-plus', event_soon: 'calendar-star',
};
export default function Notices() {
  const c = useColors();
  const { data, error, refetch } = useNotices();
  const read = (ids?: number[]) => void post('/api/notifications/', ids && { ids }).then(() => again('notices'), () => undefined);
  const go = (n: Notice) => {
    if (!n.read_at) read([n.id]);
    if (n.day) router.push({ pathname: '/calendar', params: { day: n.day } });
    else if (n.kind === 'mail_new') router.push('/mail');
    else if (n.task) openTask(n.task);
    else if (n.person) router.push({ pathname: '/chat/[key]', params: { key: `direct-${n.person}` } });
  };
  return (
    <Body refresh={refetch} gap={10}>
      {!!data?.unread && <Button small icon="check-all" title="Mark all as read" style={{ alignSelf: 'flex-end' }} onPress={() => read()} />}
      {error && !data ? <Trouble retry={() => void refetch()} /> : !data ? <Loading /> : !data.results.length ? <Empty icon="bell-sleep-outline" title="No notifications yet">New tasks, comments, alarms and missed calls show up here.</Empty> : data.results.map((n) => {
        const bad = n.kind === 'task_late' || n.kind === 'missed_call' || n.kind === 'task_blocked';
        return (
          <Pressable key={n.id} accessibilityRole="button" onPress={() => go(n)} style={({ pressed }) => ({ flexDirection: 'row', gap: 12, padding: 14, borderRadius: 18, borderWidth: 1, borderColor: n.read_at ? c.line : c.sun, backgroundColor: pressed ? c.lift : c.card })}>
            <Icon name={ICON[n.kind] ?? 'bell-outline'} size={24} color={bad ? c.bad : c.ink} />
            <View style={{ flex: 1 }}><Txt weight={n.read_at ? 400 : 600}>{n.title}</Txt>{!!n.body && <Txt size={14.5} tone="soft">{n.body}</Txt>}</View>
            <Txt size={13} tone="soft">{ago(n.created_at)}</Txt>
          </Pressable>
        );
      })}
    </Body>
  );
}
