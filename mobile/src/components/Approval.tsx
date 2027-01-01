import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { me } from '@/lib/api';
import { setStatus, useSummary, useTaskAction } from '@/lib/queries';
import { toast } from '@/lib/store';
import { useColors } from '@/lib/theme';
import type { TaskDetail } from '@/lib/types';
import { Button, Card, Field, Icon, Txt, type IconName } from './ui';

export const useWaitColor = () => (useColors().dark ? '#FFBE4A' : '#A86400');

function Box({ icon, color, title, text, children }: { icon: IconName; color: string; title: string; text?: string; children?: ReactNode }) {
  return (
    <Card style={{ backgroundColor: `${color}22` }}>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Icon name={icon} size={24} color={color} />
        <View style={{ flex: 1, gap: 2 }}><Txt weight={600} size={16.5}>{title}</Txt>{!!text && <Txt selectable>{text}</Txt>}</View>
      </View>
      {children}
    </Card>
  );
}

/** Finished work: accept it, send it back, or wait for the answer. */
export function Approval({ task }: { task: TaskDetail }) {
  const c = useColors();
  const wait = useWaitColor();
  const [back, setBack] = useState(false);
  const [reason, setReason] = useState('');
  const act = useTaskAction();
  const mine = task.assignee === me()!.id;
  const who = mine ? 'You' : task.assignee_name || 'Someone who left';
  const waits = task.status === 'review';
  const send = () => act.mutate({ id: task.id, path: 'review', body: { accept: false, reason: reason.trim() } }, { onSuccess: () => { setBack(false); setReason(''); } });
  const accept = () => act.mutate({ id: task.id, path: 'review', body: { accept: true } }, { onSuccess: () => toast({ title: 'Accepted', body: task.title, tone: 'good' }) });
  if (task.sent_back && !waits && task.status !== 'done' && task.status !== 'cancelled') return <Box icon="undo-variant" color={c.bad} title={mine ? 'Sent back to you' : `Sent back to ${who}`} text={task.sent_back} />;
  if (!waits && !(task.status === 'done' && task.approval)) return null;
  if (back) {
    return (
      <Card>
        <Field label="What is missing?" value={reason} onChangeText={setReason} multiline autoFocus maxLength={500} placeholder="The ticket is not attached yet" />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button title="Cancel" style={{ flex: 1 }} onPress={() => setBack(false)} />
          <Button kind="main" title="Send back" style={{ flex: 1 }} busy={act.isPending} disabled={!reason.trim()} onPress={send} />
        </View>
      </Card>
    );
  }
  if (!waits) return <Box icon="check-decagram-outline" color={c.good} title="Accepted">{task.may_approve && !mine && <Button small icon="undo-variant" title="Send back" onPress={() => setBack(true)} />}</Box>;
  if (!task.may_approve) {
    return (
      <Box icon="clipboard-check-outline" color={wait} title="Waiting for approval" text={`${mine ? 'You have finished. ' : ''}${task.created_by_name || 'A manager'} checks the work.`}>
        {mine && <Button small title="Take it back" onPress={() => void setStatus(task, 'doing')} />}
      </Box>
    );
  }
  return (
    <Box icon="clipboard-check-outline" color={wait} title={`${who} finished this`} text="Check the work, then accept it or send it back.">
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button icon="undo-variant" title="Send back" style={{ flex: 1 }} onPress={() => setBack(true)} />
        <Button kind="main" icon="check-all" title="Accept" style={{ flex: 1 }} busy={act.isPending} onPress={accept} />
      </View>
    </Box>
  );
}

/** Opens the finished work that waits for this user. */
export function ToApprove() {
  const c = useColors();
  const wait = useWaitColor();
  const n = useSummary().data?.review;
  if (!n) return null;
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push('/review')} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 22, backgroundColor: `${wait}22` }}>
      <Icon name="clipboard-check-outline" size={24} color={wait} />
      <Txt weight={600} style={{ flex: 1 }}>{n === 1 ? '1 task waits for your approval' : `${n} tasks wait for your approval`}</Txt>
      <Icon name="chevron-right" size={22} color={c.soft} />
    </Pressable>
  );
}
