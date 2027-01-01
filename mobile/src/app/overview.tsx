import { useMutation } from '@tanstack/react-query';
import { router } from 'expo-router';
import { View } from 'react-native';

import { ToApprove } from '@/components/Approval';
import { TaskList } from '@/components/Task';
import { Body, Button, Card, Loading, Section, Trouble, Txt } from '@/components/ui';
import { api, problem } from '@/lib/api';
import { useAi, useDashboard, useTasks } from '@/lib/queries';
import { useColors } from '@/lib/theme';

/** Summary of open tasks from the assistant. Private tasks are excluded. */
function DayInShort() {
  const on = useAi();
  const go = useMutation({ mutationFn: () => api<{ headline: string; points: string[]; next: string[] }>('/api/ai/day/', { method: 'POST', wait: 90000 }) });
  if (!on) return null;
  return (
    <Card style={{ backgroundColor: '#232B45' }}>
      <Txt size={18} weight={800} color="#FFFFFF">The day in short</Txt>
      {go.isError && <Txt color="#FF8078">{problem(go.error)}</Txt>}
      {go.data && <Txt size={21} weight={600} color="#FFFFFF">{go.data.headline}</Txt>}
      {go.data?.points.map((p) => <Txt key={p} color="#D5DADF">{p}</Txt>)}
      {go.data?.next.map((n) => <Txt key={n} weight={600} color="#FFFFFF">{n}</Txt>)}
      {go.data && <Txt size={13} color="#AEB7C0">Written by the assistant. Check it before you act on it.</Txt>}
      <Button small icon="creation" title={go.data ? 'Again' : 'Summarise the day'} busy={go.isPending} onPress={() => go.mutate()} />
    </Card>
  );
}

export default function Overview() {
  const groups = useTasks({ scope: 'all', view: 'open' }).data?.filter((t) => t.group) ?? [];
  const c = useColors();
  const { data, error, refetch } = useDashboard(true);
  if (!data) return error ? <Trouble retry={() => void refetch()} /> : <Loading />;
  const t = data.totals;
  const stats: [string, number, string, boolean?][] = [
    ['Open', t.open, `${t.today} due by tonight`], ['Late', t.late, 'past their time', t.late > 0], ['Waiting', t.waiting, 'nobody has taken them'], ['Blocked', t.blocked, 'need help to go on'],
  ];
  const most = Math.max(1, ...data.desks.map((d) => d.open));
  return (
    <Body refresh={refetch}>
      <ToApprove />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {stats.map(([label, n, hint, bad]) => (
          <View key={label} style={{ flexGrow: 1, flexBasis: '45%', padding: 15, borderRadius: 26, backgroundColor: c.card }}>
            <Txt size={14} weight={600} tone="soft">{label}</Txt>
            <Txt size={44} weight={800} tone={bad ? 'bad' : 'ink'}>{String(n)}</Txt>
            <Txt size={13} tone="soft">{hint}</Txt>
          </View>
        ))}
      </View>
      <Button icon="account-group-outline" title="Team and invitations" onPress={() => router.push('/team')} />
      <DayInShort />
      {groups.length > 0 && <Section title="Group tasks"><TaskList tasks={groups} /></Section>}
      {data.attention.length > 0 && <Section title="Needs a look"><TaskList tasks={data.attention} /></Section>}
      <Section title="Open at each department">
        <Card>
          {data.desks.map((d) => (
            <View key={d.value} accessible accessibilityLabel={`${d.label}: ${d.open} open, ${d.late} late`} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Txt size={14.5} style={{ width: 128 }}>{d.label}</Txt>
              <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}><View style={{ height: 14, borderTopRightRadius: 4, borderBottomRightRadius: 4, width: `${(d.open / most) * 82}%`, backgroundColor: c.dark ? '#5E8DF2' : '#2857CF' }} /><Txt size={14} weight={600}>{String(d.open)}</Txt></View>
              {d.late > 0 && <Txt size={13} tone="bad">{`${d.late} late`}</Txt>}
            </View>
          ))}
        </Card>
      </Section>
      <Section title="People">
        <Card>
          {data.people.map((p) => (
            <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1 }}><Txt weight={600}>{p.name}</Txt><Txt size={13.5} tone="soft">{p.role_name}</Txt></View>
              <Txt size={14}>{`${p.open} open`}</Txt>
              <Txt size={14} tone={p.late ? 'bad' : 'soft'} style={{ width: 52, textAlign: 'right' }}>{`${p.late} late`}</Txt>
            </View>
          ))}
        </Card>
      </Section>
    </Body>
  );
}
