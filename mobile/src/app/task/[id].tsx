import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Approval } from '@/components/Approval';
import { Files } from '@/components/Files';
import { DESK_ICON, PRIORITY, Progress, REPEAT, STATUS, Tick, isLate, openTask } from '@/components/Task';
import { Body, Button, Card, Empty, Field, Icon, IconButton, Loading, Pick, Section, Select, Trouble, Txt, Who, type IconName } from '@/components/ui';
import { ApiError, me } from '@/lib/api';
import { setStatus, useDesks, useDropTask, usePassOn, usePeople, useTask, useTaskAction } from '@/lib/queries';
import { toast } from '@/lib/store';
import { useColors } from '@/lib/theme';
import { ago, clock, dueText } from '@/lib/time';
import type { Part, Status, TaskDetail } from '@/lib/types';

const TOLD: Record<string, string> = {
  created: 'made the task', assigned: 'gave it to', taken: 'took the task', passed: 'passed it on to', due: 'changed the time', edited: 'edited the task',
  todo: 'put it back to do', doing: 'started', blocked: 'marked it blocked', done: 'finished it', cancelled: 'cancelled it', seen: 'opened it', removed: 'took off',
  review: 'finished it, to be approved', accepted: 'accepted the work of', returned: 'sent it back to', file: 'added the file', file_off: 'removed the file',
};

export default function TaskScreen() {
  const id = Number(useLocalSearchParams<{ id: string }>().id);
  const { data, error, refetch } = useTask(id);
  if (data) return <Inside task={data} refresh={refetch} />;
  if (error instanceof ApiError && error.status === 404) return <Empty icon="inbox-outline" title="This task is not here">It was deleted, or it is no longer yours to see.</Empty>;
  return error ? <Trouble retry={() => void refetch()} /> : <Loading />;
}

function Fact({ icon, label, children, bad }: { icon: IconName; label: string; children: string; bad?: boolean }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11 }}>
      <Icon name={icon} size={20} color={bad ? c.bad : c.soft} />
      <Txt tone="soft" style={{ width: 74 }}>{label}</Txt>
      <Txt weight={600} tone={bad ? 'bad' : 'ink'} style={{ flex: 1 }}>{children}</Txt>
    </View>
  );
}

const moment = (iso: string) => `${new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${clock(new Date(iso))}`;

/** Progress of each group member. */
function People({ task }: { task: TaskDetail }) {
  const c = useColors();
  const rank = (p: Part) => (p.removed ? 9 : { review: -1, blocked: 0, todo: 1, doing: 2, done: 3, cancelled: 4 }[p.status]) - (p.status === 'todo' && !p.seen_at ? 0.5 : 0);
  const inside = task.parts.filter((p) => !p.removed);
  const says = (p: Part) =>
    p.removed ? 'Taken off' : p.status === 'done' && p.done_at ? `Finished ${moment(p.done_at)}` : p.status === 'review' ? 'Finished, to be approved' : p.status === 'blocked' ? 'Blocked, needs help' : p.status === 'cancelled' ? 'Cancelled'
      : p.status === 'doing' ? `Started${p.started_at ? ` ${moment(p.started_at)}` : ''}` : p.seen_at ? `Opened ${moment(p.seen_at)}, not started` : 'Has not opened it yet';
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
        <Progress task={task} size={66} />
        <View style={{ flex: 1 }}>
          <Txt size={20} weight={800}>{`${task.parts_done} of ${task.parts_all} finished`}</Txt>
          <Txt size={14} tone="soft">{`${inside.filter((p) => p.seen_at).length} have opened it, ${inside.filter((p) => p.status === 'doing').length} working on it, ${inside.filter((p) => p.status === 'blocked').length} blocked`}</Txt>
        </View>
      </View>
      {[...task.parts].sort((a, b) => rank(a) - rank(b)).map((p) => (
        <Pressable key={p.id} accessibilityRole="button" accessibilityLabel={`${p.name}: ${says(p)}`} onPress={() => openTask(p.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, opacity: p.removed ? 0.6 : 1 }}>
          <Who id={p.person} name={p.name} size={38} />
          <View style={{ flex: 1 }}><Txt weight={600}>{p.name || 'Someone who left'}</Txt><Txt size={13.5} tone={p.status === 'blocked' && !p.removed ? 'bad' : 'soft'}>{says(p)}</Txt></View>
          {p.steps_all > 0 && !p.removed && <Txt size={13} tone="soft">{`${p.steps_done}/${p.steps_all} steps`}</Txt>}
          <Icon name={p.status === 'done' ? 'check-circle' : 'chevron-right'} size={22} color={p.status === 'done' ? '#1C8A4C' : c.soft} />
        </Pressable>
      ))}
    </Card>
  );
}

/** Send the task to another department or person, or hand it back. */
function PassOn({ task, done }: { task: TaskDetail; done: () => void }) {
  const [to, setTo] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const pass = usePassOn();
  const desks = (useDesks().data ?? []).filter((d) => task.assignee || d.value !== task.desk);
  const people = (usePeople().data ?? []).filter((p) => p.active && p.id !== task.assignee);
  function send() {
    const [kind, value] = (to ?? '').split(':');
    pass.mutate({ id: task.id, note: note.trim(), ...(kind === 'desk' ? { desk: value } : { assignee: Number(value) }) }, {
      onSuccess: (t) => { toast({ title: 'Passed on', body: task.title, tone: 'good' }); if (t) done(); else router.back(); },
    });
  }
  return (
    <Card>
      <Select
        label="Pass this task on to" value={to} onChange={setTo} find={desks.length + people.length > 8} empty="Choose a department or a person"
        options={[
          ...desks.map((d) => ({ value: `desk:${d.value}`, label: d.value === task.desk ? `Back to ${d.label}` : d.label, hint: 'Department', icon: DESK_ICON[d.value] ?? 'inbox-outline' })),
          ...people.map((p) => ({ value: `person:${p.id}`, label: p.name, hint: p.role_name })),
        ]}
      />
      <Field placeholder="What should they know? (optional)" value={note} onChangeText={setNote} maxLength={2000} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button title="Keep it" style={{ flex: 1 }} onPress={done} />
        <Button kind="main" title="Pass on" style={{ flex: 1 }} busy={pass.isPending} disabled={!to} onPress={send} />
      </View>
    </Card>
  );
}

function Inside({ task, refresh }: { task: TaskDetail; refresh: () => Promise<unknown> }) {
  const c = useColors();
  const user = me()!;
  const [step, setStep] = useState('');
  const [comment, setComment] = useState('');
  const [sure, setSure] = useState(false);
  const [passing, setPassing] = useState(false);
  const [history, setHistory] = useState(false);
  const act = useTaskAction();
  const drop = useDropTask();
  const over = task.status === 'done' || task.status === 'cancelled';
  const part = !!task.part_of;
  const mine = part ? task.assignee === user.id && !task.removed : task.may_work;
  const closed = task.status === 'review' || (task.status === 'done' && task.approval && (!task.may_approve || task.assignee !== user.id));
  const maySteps = task.group ? task.may_edit : !part && task.may_work;
  const mayTake = !!task.desk && !task.assignee && (task.desk === user.role || user.manages) && !over && task.status !== 'review';
  const addStep = () => step.trim() && act.mutate({ id: task.id, path: 'steps', body: { text: step.trim() } }, { onSuccess: () => setStep('') });
  const send = () => comment.trim() && act.mutate({ id: task.id, path: 'comments', body: { text: comment.trim() } }, { onSuccess: () => setComment('') });
  return (
    <Body refresh={refresh}>
      <View style={{ flexDirection: 'row', gap: 14 }}>
        <View style={{ paddingTop: 3 }}><Tick task={task} size={32} /></View>
        <View style={{ flex: 1, gap: 4 }}>
          <Txt size={25} weight={800} accessibilityRole="header">{task.title}</Txt>
          {task.priority > 1 && <Txt weight={600} size={14.5} tone={task.priority === 3 ? 'bad' : 'ink'}>{PRIORITY[task.priority]}</Txt>}
        </View>
      </View>
      {mayTake && <Button kind="main" icon="hand-back-right-outline" title="Take this task" busy={act.isPending} onPress={() => act.mutate({ id: task.id, path: 'take' })} />}
      {part && (user.manages || task.created_by === user.id) && <Button icon="account-multiple-outline" title="See the whole group" onPress={() => openTask(task.part_of!)} />}
      {task.removed && <Txt tone="soft">{task.assignee === user.id ? 'You were taken off this task.' : `${task.assignee_name} was taken off this task.`}</Txt>}
      {part && !mine && !task.removed && <Txt tone="soft">{`This is the part of ${task.assignee_name}, ${STATUS[task.status].toLowerCase()}. Everyone finishes their own part.`}</Txt>}
      {!part && !mine && <Txt tone="soft">{`${task.assignee_name} has this task. You can follow it and write a comment.`}</Txt>}
      {task.group && <People task={task} />}
      {!task.group && <Approval key={task.status} task={task} />}
      {!task.group && mine && !closed && !(part && task.status === 'cancelled') && (task.status !== 'cancelled' || task.may_edit) && <Pick<Status> label="Status" value={task.status} onChange={(v) => { if (v !== task.status) void setStatus(task, v); }} options={(['todo', 'doing', 'blocked', 'done'] as const).map((value) => ({ value, label: STATUS[value] }))} />}
      {task.status === 'cancelled' && <Txt tone="soft">{`This task was cancelled.${task.may_edit && !task.group ? ' Choose a status to bring it back.' : ''}`}</Txt>}
      {task.status === 'cancelled' && task.group && task.may_edit && <Button icon="restore" title="Bring it back" onPress={() => void setStatus(task, 'todo')} />}
      {task.may_pass && (passing ? <PassOn task={task} done={() => setPassing(false)} /> : <Button icon="share-outline" title="Pass on" onPress={() => setPassing(true)} />)}
      <Card>
        <Fact icon="calendar-clock" label="Due" bad={isLate(task)}>{task.due_at ? `${isLate(task) ? 'Late, ' : ''}${dueText(task.due_at)}` : 'No date'}</Fact>
        <Fact icon="alarm" label="Alarm">{task.alarm === 'ringing' ? 'Ringing now' : task.alarm === 'set' && task.alarm_at ? dueText(task.alarm_at) : 'Off'}</Fact>
        {task.repeat !== 'none' && <Fact icon="repeat" label="Repeat">{REPEAT[task.repeat]}</Fact>}
        {!!task.desk && <Fact icon="inbox-outline" label="Department">{task.desk_name}</Fact>}
        {task.group ? <Fact icon="account-multiple-outline" label="For">{task.everyone ? `All staff, ${task.parts_all}` : `${task.parts_all} people`}</Fact> : <Fact icon="account-outline" label="Does it">{task.assignee ? (task.assignee === user.id ? 'You' : task.assignee_name) : 'Nobody has taken it yet'}</Fact>}
        {!task.group && !!task.assignee && task.assignee !== task.created_by && task.assignee !== user.id && <Fact icon="eye-outline" label="Opened">{task.seen_at ? moment(task.seen_at) : 'Not yet'}</Fact>}
        <Fact icon="account-edit-outline" label="Made by">{task.created_by === user.id ? 'You' : task.created_by_name || 'Someone who left'}</Fact>
        {task.approval && <Fact icon="clipboard-check-outline" label="Approval">{task.created_by === user.id ? 'You accept the work' : `${task.created_by_name || 'A manager'} accepts the work`}</Fact>}
        {task.private && <Fact icon="lock-outline" label="Private">Only you can see it</Fact>}
      </Card>
      {!!task.notes && <Txt size={16} selectable>{task.notes}</Txt>}
      <Section title={task.steps.length && !task.group ? `Steps, ${task.steps.filter((x) => x.done).length} of ${task.steps.length}` : 'Steps'}>
        {task.steps.map((x) => (
          <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: x.done }} disabled={!mine || task.group} onPress={() => act.mutate({ id: task.id, path: `steps/${x.id}`, method: 'PATCH', body: { done: !x.done } })} style={{ flex: 1, minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 11 }}>
              <Icon name={task.group ? 'circle-small' : x.done ? 'checkbox-marked' : 'checkbox-blank-outline'} size={24} color={x.done ? '#1C8A4C' : c.soft} />
              <Txt tone={x.done ? 'soft' : 'ink'} style={[{ flex: 1 }, x.done && { textDecorationLine: 'line-through' }]}>{x.text}</Txt>
            </Pressable>
            {maySteps && <IconButton icon="close" size={38} color={c.soft} label={`Remove step: ${x.text}`} onPress={() => act.mutate({ id: task.id, path: `steps/${x.id}`, method: 'DELETE' })} />}
          </View>
        ))}
        {maySteps && <Line placeholder="Add a step" icon="plus" label="Add step" value={step} onChange={setStep} send={addStep} />}
      </Section>
      <Files task={task} />
      <Section title="Comments">
        {task.comments.map((x) => (
          <View key={x.id} style={{ flexDirection: 'row', gap: 11, marginBottom: 14 }}>
            <Who id={x.author} name={x.author_name} size={34} />
            <View style={{ flex: 1 }}><Txt size={14} tone="soft">{`${x.author_name}, ${ago(x.created_at)}`}</Txt><Txt selectable>{x.text}</Txt></View>
          </View>
        ))}
        <Line placeholder="Write a comment" icon="send" label="Send comment" value={comment} onChange={setComment} send={send} />
      </Section>
      <View>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: history }} onPress={() => setHistory(!history)} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 6 }}><Txt weight={600} tone="soft">History</Txt><Icon name={history ? 'chevron-up' : 'chevron-down'} size={20} color={c.soft} /></Pressable>
        {history && task.events.map((e) => (
          <Txt key={e.id} size={14} tone="soft" style={{ marginBottom: 6 }}>
            {`${new Date(e.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${clock(new Date(e.at))}  ${e.what === 'created' && e.detail === 'repeat' ? 'Repeated from the one before' : e.what === 'all_done' ? 'Everyone has finished' : `${e.actor_name || 'Staff Management System'} ${TOLD[e.what] ?? e.what}${e.detail ? ` ${e.detail}` : ''}`}`}
          </Txt>
        ))}
      </View>
      {task.may_edit && (sure ? (
        <View style={{ gap: 10 }}>
          <Txt weight={600}>{task.group ? `Delete it for all ${task.parts_all} people?` : 'Delete this task for everyone?'}</Txt>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button title="Keep it" style={{ flex: 1 }} onPress={() => setSure(false)} />
            <Button title="Delete task" kind="bad" style={{ flex: 1 }} busy={drop.isPending} onPress={() => drop.mutate(task.id, { onSuccess: () => router.back() })} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Button small icon="pencil-outline" title="Edit" onPress={() => router.push({ pathname: '/task/form', params: { id: String(task.id) } })} />
          {!over && <Button small title="Cancel task" onPress={() => void setStatus(task, 'cancelled')} />}
          <Button small kind="quiet" icon="trash-can-outline" title="Delete" onPress={() => setSure(true)} />
        </View>
      ))}
    </Body>
  );
}
const Line = ({ placeholder, icon, label, value, onChange, send }: { placeholder: string; icon: IconName; label: string; value: string; onChange: (v: string) => void; send: () => void }) => (
  <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}><View style={{ flex: 1 }}><Field placeholder={placeholder} value={value} onChangeText={onChange} maxLength={2000} submitBehavior="submit" onSubmitEditing={send} /></View><IconButton icon={icon} label={label} onPress={send} /></View>
);
