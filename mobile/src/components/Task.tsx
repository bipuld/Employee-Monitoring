import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Platform, Pressable, View } from 'react-native';

import { me } from '@/lib/api';
import { setStatus } from '@/lib/queries';
import { useColors } from '@/lib/theme';
import { anyTime, clock, dueText } from '@/lib/time';
import type { Repeat, Status, Task } from '@/lib/types';
import { useWaitColor } from './Approval';
import { Icon, Txt, Who, type IconName } from './ui';

export const STATUS: Record<Status, string> = { todo: 'To do', doing: 'Doing', blocked: 'Blocked', review: 'To approve', done: 'Done', cancelled: 'Cancelled' };
export const PRIORITY = ['Low', 'Normal', 'High', 'Urgent'] as const;
export const REPEAT: Record<Repeat, string> = { none: 'Does not repeat', daily: 'Every day', weekdays: 'Every working day', weekly: 'Every week', monthly: 'Every month' };
export const DESK_ICON: Record<string, IconName> = { it_manager: 'monitor-dashboard', reservation: 'airplane', call: 'phone-in-talk-outline', messenger: 'chat-outline', video: 'video-outline', staff: 'account-group-outline' };
export const finished = (t: Pick<Task, 'status'>) => t.status === 'done' || t.status === 'cancelled';
export const isLate = (t: Pick<Task, 'status' | 'due_at'>) => !finished(t) && t.status !== 'review' && !!t.due_at && new Date(t.due_at) < new Date();
export const openTask = (id: number) => router.push({ pathname: '/task/[id]', params: { id: String(id) } });

const TURN = 24;
/** Segmented ring showing group progress. */
export function Progress({ task, size = 28 }: { task: Task; size?: number }) {
  const c = useColors();
  const all = Math.min(Math.max(task.parts_all, 1), TURN);
  const full = Math.round((task.parts_done / Math.max(task.parts_all, 1)) * all);
  return (
    <View accessible accessibilityLabel={`${task.parts_done} of ${task.parts_all} people have finished`} style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      {Array.from({ length: all }, (_, i) => (
        <View key={i} style={{ position: 'absolute', width: Math.max(3, size * 0.12), height: size, transform: [{ rotate: `${(i / all) * 360}deg` }] }}>
          <View style={{ height: size * 0.18, borderRadius: size, backgroundColor: i < full ? '#2BB36B' : task.status === 'blocked' ? c.bad : c.dark ? '#444B53' : '#CDD2CF' }} />
        </View>
      ))}
      <Icon name={task.status === 'done' ? 'check-bold' : 'account-multiple'} size={size * 0.46} color={task.status === 'done' ? '#1C8A4C' : c.ink} />
    </View>
  );
}

export function Tick({ task, size = 28 }: { task: Task; size?: number }) {
  const c = useColors();
  const wait = useWaitColor();
  // Group tasks complete automatically when all members are done.
  if (task.group) return <Progress task={task} size={size} />;
  if (task.removed) return <Icon name="cancel" size={size} color={c.soft} />;
  // Waiting work is answered inside the task, where it can be checked first.
  if (task.status === 'review') return <View accessible accessibilityLabel="Waiting for approval"><Icon name="timer-sand" size={size} color={wait} /></View>;
  const done = task.status === 'done';
  const off = task.may_work === false || (done && task.approval && !task.may_approve);
  const edge = done ? '#1C8A4C' : task.status === 'blocked' ? c.bad : task.status === 'doing' ? c.info : c.soft;
  return (
    <Pressable
      accessibilityRole="checkbox" disabled={off} accessibilityState={{ checked: done, disabled: off }} accessibilityLabel={done ? `Reopen: ${task.title}` : `Mark as done: ${task.title}`} hitSlop={10}
      onPress={() => {
        if (!done && Platform.OS !== 'web') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        void setStatus(task, done ? 'todo' : 'done');
      }}
      style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: edge, backgroundColor: done ? edge : 'transparent', alignItems: 'center', justifyContent: 'center' }}
    >
      {done ? <Icon name="check-bold" size={size * 0.6} color="#FFFFFF" /> : task.status === 'doing' ? <View style={{ width: size * 0.4, height: size * 0.4, borderRadius: size, backgroundColor: edge }} /> : task.status === 'blocked' ? <Icon name="minus-thick" size={size * 0.55} color={edge} /> : null}
    </Pressable>
  );
}

const Bit = ({ icon, children, color }: { icon?: IconName; children?: string; color?: string }) => {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      {icon && <Icon name={icon} size={15} color={color ?? c.soft} />}
      {children && <Txt size={13.5} weight={color ? 600 : 400} color={color ?? c.soft}>{children}</Txt>}
    </View>
  );
};
/** Set `time` to false when the time is already shown next to it. */
export function Meta({ task: t, time = true }: { task: Task; time?: boolean }) {
  const c = useColors();
  const wait = useWaitColor();
  const due = t.due_at ? new Date(t.due_at) : null;
  const from = t.created_by !== me()?.id && t.created_by_name;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 2 }}>
      {due && (time || isLate(t)) && <Bit color={isLate(t) ? c.bad : undefined}>{`${isLate(t) ? 'Late' : ''}${isLate(t) && time ? ', ' : ''}${time ? dueText(t.due_at!) : ''}`}</Bit>}
      {t.priority > 1 && !finished(t) && <Bit icon="flag" color={t.priority === 3 ? c.bad : c.ink}>{PRIORITY[t.priority]}</Bit>}
      {t.status === 'blocked' && <Bit color={c.bad}>Blocked</Bit>}
      {t.status === 'review' && <Bit color={wait}>{t.may_approve ? 'Waits for your approval' : 'Waiting for approval'}</Bit>}
      {!!t.sent_back && !finished(t) && t.status !== 'review' && <Bit icon="undo-variant" color={c.bad}>Sent back</Bit>}
      {t.alarm !== 'off' && t.alarm_at && !finished(t) && <Bit icon="alarm">{clock(new Date(t.alarm_at))}</Bit>}
      {t.repeat !== 'none' && <Bit icon="repeat" />}
      {t.steps_all > 0 && <Bit icon="format-list-checks">{`${t.steps_done}/${t.steps_all}`}</Bit>}
      {t.files_all > 0 && <Bit icon="paperclip">{String(t.files_all)}</Bit>}
      {t.comments_all > 0 && <Bit icon="message-outline">{String(t.comments_all)}</Bit>}
      {t.group && <Bit icon="account-multiple-outline" color={c.ink}>{`${t.parts_done} of ${t.parts_all} ${t.everyone ? 'staff ' : ''}done`}</Bit>}
      {!!t.part_of && <Bit icon="account-multiple-outline">Group task</Bit>}
      {!!t.desk && <Bit icon={DESK_ICON[t.desk] ?? 'inbox-outline'}>{t.desk_name}</Bit>}
      {t.private && <Bit icon="lock-outline" />}
      {from && <Bit>{`from ${from}`}</Bit>}
    </View>
  );
}

export function TaskRow({ task, time = true, last }: { task: Task; time?: boolean; last?: boolean }) {
  const c = useColors();
  const over = finished(task);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={task.title} onPress={() => openTask(task.id)} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 13, paddingVertical: 13, paddingHorizontal: 15, backgroundColor: pressed ? c.lift : 'transparent', borderBottomWidth: last ? 0 : 1, borderColor: c.line }]}>
      <Tick task={task} />
      <View style={{ flex: 1, gap: 3 }}>
        <Txt weight={600} size={16} tone={over ? 'soft' : 'ink'} style={over && { textDecorationLine: 'line-through' }}>{task.title}</Txt>
        <Meta task={task} time={time} />
      </View>
      {task.assignee && task.assignee !== me()?.id ? <Who id={task.assignee} name={task.assignee_name} size={30} /> : null}
    </Pressable>
  );
}
export function TaskList({ tasks, time }: { tasks: Task[]; time?: boolean }) {
  const c = useColors();
  return <View style={{ borderRadius: 26, backgroundColor: c.card, overflow: 'hidden' }}>{tasks.map((t, i) => <TaskRow key={t.id} task={t} time={time} last={i === tasks.length - 1} />)}</View>;
}
export const hourOf = (t: Task) => (t.due_at && !anyTime(new Date(t.due_at)) ? clock(new Date(t.due_at)) : '');
