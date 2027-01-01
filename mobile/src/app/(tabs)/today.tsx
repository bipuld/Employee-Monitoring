import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';

import { TaskList, TaskRow, finished, hourOf } from '@/components/Task';
import { ToApprove } from '@/components/Approval';
import { DayCard } from '@/components/DayCard';
import { PhotoTask, Speak } from '@/components/Speak';
import { Top } from '@/components/Top';
import { Body, Button, Empty, Icon, Loading, Section, Trouble, Txt, Wrong } from '@/components/ui';
import { askToRing, mayRing } from '@/lib/alarms';
import { me, problem } from '@/lib/api';
import { askToFill, mayFill } from '@/lib/lock';
import { again, draftTask, useAddTask, useAi, useAlarms, useSummary, useTasks } from '@/lib/queries';
import { handed, toast } from '@/lib/store';
import { useColors } from '@/lib/theme';
import { anyTime, clock, daysFromToday, dueText, readWhen } from '@/lib/time';
import type { Task, TaskInput } from '@/lib/types';

export default function Today() {
  const { data, error, refetch } = useTasks({ view: 'today', scope: 'mine' });
  const anytime = useTasks({ view: 'anytime', scope: 'mine' }).data ?? [];
  const week = useSummary().data?.week;
  const ai = useAi();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(timer);
  }, []);
  const done = data?.filter(finished) ?? [];
  const waiting = data?.filter((t) => t.status === 'review') ?? [];
  const open = data?.filter((t) => !finished(t) && t.status !== 'review') ?? [];
  const handed = done.length + waiting.length; // finished, whether accepted or not
  const before = open.filter((t) => t.due_at && daysFromToday(new Date(t.due_at)) < 0);
  const today = open.filter((t) => !before.includes(t) && t.due_at).sort((a, b) => +new Date(a.due_at!) - +new Date(b.due_at!));
  const timed = today.filter((t) => !anyTime(new Date(t.due_at!)));
  const loose = today.filter((t) => anyTime(new Date(t.due_at!)));
  const past = timed.filter((t) => +new Date(t.due_at!) <= +now);
  const ahead = timed.filter((t) => +new Date(t.due_at!) > +now);
  return (
    <View style={{ flex: 1 }}>
      <Top title="Today" over={now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} />
      <Body refresh={async () => { again('summary', 'alarms'); await refetch(); }}>
        <DayCard now={now} />
        <Ahead now={now} done={handed} all={open.length + handed} />
        <ToApprove />
        <MayRing />
        <QuickAdd />
        {ai && <Button icon="creation" title="Ask the assistant" onPress={() => router.push('/ask')} />}
        {error && !data ? <Trouble retry={() => void refetch()} /> : !data ? <Loading /> : (
          <>
            {before.length > 0 && <Section title="From earlier days" tone="bad"><TaskList tasks={before} /></Section>}
            {timed.length > 0 && <Hours past={past} ahead={ahead} now={now} />}
            {loose.length > 0 && <Section title="Any time today"><TaskList tasks={loose} time={false} /></Section>}
            {!open.length && <Empty icon="weather-sunny" title={handed ? 'All done for today' : 'Nothing planned for today'}>{week ? `${week} more this week.` : 'Write a task above. With a time, it gets an alarm.'}</Empty>}
            {anytime.length > 0 && <Section title="Without a date"><TaskList tasks={anytime} /></Section>}
            {waiting.length > 0 && <Section title="Waiting for approval"><TaskList tasks={waiting} /></Section>}
            {done.length > 0 && <Section title={`Done today, ${done.length}`}><TaskList tasks={done} /></Section>}
          </>
        )}
      </Body>
    </View>
  );
}

/** Next alarm and today's progress. */
function Ahead({ now, done, all }: { now: Date; done: number; all: number }) {
  const c = useColors();
  const next = useAlarms().data?.filter((t) => t.alarm === 'set' && t.alarm_at && +new Date(t.alarm_at) > +now).sort((a, b) => +new Date(a.alarm_at!) - +new Date(b.alarm_at!))[0];
  const at = next && new Date(next.alarm_at!);
  return (
    <View style={{ backgroundColor: c.card, borderRadius: 26, padding: 20, gap: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <View style={{ flex: 1 }}>
          <Txt size={14} weight={600} tone="soft">{at ? `Next alarm${daysFromToday(at) ? `, ${dueText(next.alarm_at!).split(',')[0]}` : ''}` : 'Next alarm'}</Txt>
          <Txt size={at ? 50 : 26} weight={800} tone="sunLit">{at ? clock(at) : 'None set'}</Txt>
          <Txt numberOfLines={2}>{next?.title ?? 'Give a task a time, and it rings here.'}</Txt>
        </View>
        <Icon name={at ? 'alarm' : 'alarm-off'} size={52} color={c.sunLit} />
      </View>
      {all > 0 && (
        <View style={{ gap: 7 }} accessible accessibilityLabel={`${done} of ${all} done today`}>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: c.line, overflow: 'hidden' }}><View style={{ width: `${(done / all) * 100}%`, height: 8, borderRadius: 4, backgroundColor: c.good }} /></View>
          <Txt size={14} tone="soft">{`${done} of ${all} done today`}</Txt>
        </View>
      )}
    </View>
  );
}

function Hours({ past, ahead, now }: { past: Task[]; ahead: Task[]; now: Date }) {
  const c = useColors();
  const row = (t: Task, i: number, all: Task[]) => (
    <View key={t.id} style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Txt weight={600} size={14} tone={i >= 0 && past.includes(t) ? 'bad' : 'ink'} style={{ width: 52, fontVariant: ['tabular-nums'] }}>{hourOf(t)}</Txt>
      <View style={{ flex: 1, backgroundColor: c.card, borderColor: c.line, borderWidth: 1, borderRadius: 18, overflow: 'hidden', marginBottom: i === all.length - 1 ? 0 : 8 }}><TaskRow task={t} time={false} last /></View>
    </View>
  );
  return (
    <View accessibilityLabel="Today by the hour">
      {past.map(row)}
      <View style={{ flexDirection: 'row', alignItems: 'center', marginVertical: 11 }}>
        <View style={{ backgroundColor: c.sun, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 1 }}><Txt size={13} weight={600} color={c.onSun}>{clock(now)}</Txt></View>
        <View style={{ flex: 1, height: 2, backgroundColor: c.sun }} />
      </View>
      {ahead.map(row)}
      {!ahead.length && <Txt size={14} tone="soft" style={{ marginLeft: 52 }}>Nothing more with a time today.</Txt>}
    </View>
  );
}

/** Quick add: "Call Qatar Airways tomorrow 5pm" sets the due date and an alarm. */
function QuickAdd() {
  const c = useColors();
  const [text, setText] = useState('');
  const [ring, setRing] = useState(true);
  const add = useAddTask();
  const read = useMemo(() => readWhen(text), [text]);
  function save() {
    if (!text.trim() || add.isPending) return;
    const today = new Date();
    today.setHours(23, 59, 0, 0);
    add.mutate({ title: read.title, due_at: (read.due ?? today).toISOString(), assignee: me()!.id, ...(read.timed && ring && { alarm_before: 0 }) }, { onSuccess: () => setText('') });
  }
  /** A spoken or photographed task opens in the form, to be checked before it is saved. */
  function check(task: Partial<TaskInput>) {
    handed.task = task;
    router.push('/task/form');
  }
  async function spoken(said: string) {
    try {
      check(await draftTask(said));
    } catch (e) {
      setText(said.slice(0, 200));
      toast({ title: problem(e), tone: 'bad' });
    }
  }
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: c.card, borderRadius: 18, borderWidth: 1.5, borderColor: text ? c.ink : c.line, paddingLeft: 16, paddingRight: 6, minHeight: 56 }}>
        <TextInput accessibilityLabel="Add a task" placeholder="Call Qatar Airways 5pm" placeholderTextColor={c.soft} value={text} onChangeText={setText} onSubmitEditing={save} returnKeyType="done" maxLength={200} style={{ flex: 1, minWidth: 0, fontFamily: 'Onest400', fontSize: 16, color: c.ink, paddingVertical: 12, outlineWidth: 0 }} />
        <Speak names label="Say a task" done={spoken} />
        {!text && <PhotoTask done={check} />}
        {!!text.trim() && <Pressable accessibilityRole="button" accessibilityLabel="Add task" onPress={save} style={{ width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: c.sun }}><Icon name="arrow-up" size={23} color={c.onSun} /></Pressable>}
      </View>
      {read.due && (
        <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center', marginLeft: 4 }}>
          <Txt size={14} weight={600}>{dueText(read.due.toISOString())}</Txt>
          {read.timed && (
            <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: ring }} hitSlop={8} onPress={() => setRing(!ring)} style={{ flexDirection: 'row', gap: 5, alignItems: 'center' }}>
              <Icon name={ring ? 'alarm-check' : 'alarm-off'} size={18} color={ring ? c.ink : c.soft} /><Txt size={14} tone={ring ? 'ink' : 'soft'}>{ring ? 'Alarm on' : 'No alarm'}</Txt>
            </Pressable>
          )}
        </View>
      )}
      {add.isError && <Wrong>This was not saved. Try again.</Wrong>}
    </View>
  );
}

/** Asks for the exact alarm permission where Android requires it. */
function MayRing() {
  const c = useColors();
  const [ok, setOk] = useState(true);
  useEffect(() => {
    void mayRing().then(setOk, () => undefined);
  }, []);
  const fill = ok && !mayFill();
  if (ok && !fill) return null;
  return (
    <Pressable accessibilityRole="button" onPress={() => { setOk(true); void (fill ? askToFill() : askToRing()); }} style={{ flexDirection: 'row', gap: 12, alignItems: 'center', backgroundColor: c.sunSoft, borderRadius: 18, padding: 15 }}>
      <Icon name="alarm-light-outline" size={24} />
      <View style={{ flex: 1 }}><Txt weight={600}>{fill ? 'Allow full screen calls' : 'Allow exact alarms'}</Txt><Txt size={14}>{fill ? 'Without this, calls and alarms do not open on a locked phone.' : 'Without this, your phone may ring late.'}</Txt></View>
      <Icon name="chevron-right" size={22} />
    </Pressable>
  );
}
