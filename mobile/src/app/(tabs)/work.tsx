import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { DESK_ICON, TaskList, TaskRow } from '@/components/Task';
import { Top } from '@/components/Top';
import { Body, Button, Empty, Icon, Loading, Pick, Section, Trouble, Txt } from '@/components/ui';
import { me } from '@/lib/api';
import { useDesks, useTaskAction, useTasks } from '@/lib/queries';
import { useColors } from '@/lib/theme';

export default function Work() {
  const [show, setShow] = useState<'desk' | 'sent' | 'all'>('desk');
  const manages = !!me()?.manages;
  return (
    <View style={{ flex: 1 }}>
      <Top title="Departments" />
      <Body>
        <Pick label="Show" value={show} onChange={setShow} options={[{ value: 'desk', label: 'By department' }, { value: 'sent', label: 'Sent by me' }, ...(manages ? [{ value: 'all' as const, label: 'Everyone' }] : [])]} />
        {show === 'desk' ? <Desks /> : <Open key={show} scope={show} />}
      </Body>
    </View>
  );
}

function Open({ scope }: { scope: 'sent' | 'all' }) {
  const { data, error, refetch } = useTasks({ scope, view: 'open' });
  if (error && !data) return <Trouble retry={() => void refetch()} />;
  if (!data) return <Loading />;
  if (!data.length) return <Empty icon="send-check-outline" title={scope === 'sent' ? 'Nothing you sent is open' : 'Nothing is open'} />;
  return <TaskList tasks={data} />;
}

function Desks() {
  const c = useColors();
  const user = me()!;
  const desks = useDesks().data;
  const [asked, setAsked] = useState(user.role === 'owner' ? 'it_manager' : user.role as string);
  const desk = desks?.find((d) => d.value === asked) ?? desks?.[0];
  if (!desks || !desk) return <Loading />;
  return (
    <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9 }}>
        {desks.map((d) => {
          const on = d.value === desk.value;
          return (
            <Pressable key={d.value} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${d.label}, ${d.open} open`} onPress={() => setAsked(d.value)} style={{ flexGrow: 1, flexBasis: '30%', gap: 6, padding: 13, borderRadius: 18, borderWidth: 1, backgroundColor: on ? c.sunSoft : c.card, borderColor: on ? c.sunLit : c.line }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Icon name={DESK_ICON[d.value] ?? 'inbox-outline'} size={24} color={on ? c.sunLit : c.ink} /><Txt weight={800} size={18} color={c.ink}>{String(d.open)}</Txt></View>
              <Txt size={14} weight={600} color={c.ink}>{d.label}</Txt>
            </Pressable>
          );
        })}
      </View>
      {!!desk.about && <Txt tone="soft">{desk.about}</Txt>}
      {user.role === 'owner' && (
        <View style={{ flexDirection: 'row', gap: 9 }}>
          <Button small icon="plus" title="Add a department" onPress={() => router.push('/department')} />
          {!desk.fixed && <Button small icon="pencil-outline" title={`Change ${desk.label}`} onPress={() => router.push({ pathname: '/department', params: { key: desk.value } })} />}
        </View>
      )}
      <Desk key={desk.value} value={desk.value} label={desk.label} />
    </>
  );
}

function Desk({ value, label }: { value: string; label: string }) {
  const c = useColors();
  const user = me()!;
  const inside = user.role === value || user.manages;
  const { data, error, refetch } = useTasks({ scope: 'desk', desk: value, view: 'open' });
  const act = useTaskAction();
  const waiting = data?.filter((t) => !t.assignee && !t.group) ?? [];
  const taken = data?.filter((t) => t.assignee) ?? [];
  return (
    <>
      <Button kind="main" icon="send" title={`Send a task to ${label}`} onPress={() => router.push({ pathname: '/task/form', params: { desk: value } })} />
      {error && !data ? <Trouble retry={() => void refetch()} /> : !data ? <Loading /> : !data.length ? <Empty icon="inbox-outline" title={inside ? 'This department has nothing open' : 'You have nothing open with this department'} /> : null}
      {waiting.length > 0 && (
        <Section title="Waiting for someone">
          <View style={{ borderRadius: 26, backgroundColor: c.card, overflow: 'hidden' }}>
            {waiting.map((t, i) => (
              <View key={t.id} style={{ flexDirection: 'row', alignItems: 'center', borderBottomWidth: i < waiting.length - 1 ? 1 : 0, borderColor: c.line }}>
                <View style={{ flex: 1 }}><TaskRow task={t} last /></View>
                {inside && <Button small title="Take" icon="hand-back-right-outline" disabled={act.isPending} style={{ marginRight: 12 }} onPress={() => act.mutate({ id: t.id, path: 'take' })} />}
              </View>
            ))}
          </View>
        </Section>
      )}
      {taken.length > 0 && <Section title="Someone is on it"><TaskList tasks={taken} /></Section>}
      {!inside && <Txt size={14} tone="soft">You see the tasks you sent. The department sees all of its own.</Txt>}
    </>
  );
}
