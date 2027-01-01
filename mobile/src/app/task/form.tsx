import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { DESK_ICON, PRIORITY, REPEAT } from '@/components/Task';
import { ChosenFiles, PickFiles } from '@/components/Files';
import { PhotoTask, Speak } from '@/components/Speak';
import { When } from '@/components/When';
import { Body, Button, Card, Chip, Field, Icon, IconButton, Loading, Pick, Section, Select, SwitchRow, Txt, Who, Wrong } from '@/components/ui';
import { ApiError, api, me, problem } from '@/lib/api';
import { bsText } from '@/lib/bs';
import { addFile, type Chosen } from '@/lib/files';
import { draftTask, useAddTask, useAi, useDesks, useEditTask, usePeople, useTask } from '@/lib/queries';
import { handed, toast } from '@/lib/store';
import { useColors } from '@/lib/theme';
import { addDays, anyTime, at, dayName, isoDay } from '@/lib/time';
import type { Repeat, TaskDetail, TaskInput } from '@/lib/types';

const ALARMS = [[-1, 'No alarm'], [0, 'At the time'], [5, '5 minutes before'], [10, '10 minutes before'], [15, '15 minutes before'], [30, '30 minutes before'], [60, '1 hour before'], [1440, '1 day before']] as const;

/** Create a task, or edit it when `id` is set. `desk`, `person` and `day` prefill the form. */
export default function FormScreen() {
  const p = useLocalSearchParams<{ id?: string; desk?: string; person?: string; day?: string }>();
  const { data } = useTask(Number(p.id) || 0);
  const [given] = useState(() => handed.task);
  useEffect(() => { handed.task = undefined; }, []);
  if (p.id && !data) return <Loading />;
  return <Form key={p.id} task={data} start={given ?? { desk: p.desk ?? '', assignee: Number(p.person) || null, due_at: p.day ? at(p.day, '').toISOString() : null }} />;
}

type To = 'me' | 'person' | 'group' | 'desk';
const toOf = (from: Partial<TaskInput>, mine: number): To => (from.everyone || (from.people?.length ?? 0) > 1 ? 'group' : from.assignee && from.assignee !== mine ? 'person' : from.desk ? 'desk' : 'me');

function Form({ task, start }: { task?: TaskDetail; start: Partial<TaskInput> }) {
  const user = me()!;
  const c = useColors();
  const from: Partial<TaskInput> = task ? { ...task, steps: undefined, people: task.parts.filter((p) => !p.removed && p.person).map((p) => p.person!) } : start;
  const [title, setTitle] = useState(from.title ?? '');
  const [notes, setNotes] = useState(from.notes ?? '');
  const other = from.assignee && from.assignee !== user.id ? from.assignee : null;
  const [to, setTo] = useState<To>(task?.group ? 'group' : toOf(from, user.id));
  const [everyone, setEveryone] = useState(from.everyone ?? false);
  const [some, setSome] = useState<number[]>(from.people ?? []);
  const [person, setPerson] = useState<number | null>(other);
  const [desk, setDesk] = useState(from.desk ?? '');
  const [day, setDay] = useState(from.due_at ? new Date(from.due_at) : null);
  const [timed, setTimed] = useState(!!day && !anyTime(day));
  const [alarm, setAlarm] = useState<number>(from.alarm_before ?? (task ? -1 : 0));
  const [repeat, setRepeat] = useState<Repeat>(from.repeat ?? 'none');
  const [priority, setPriority] = useState<number>(from.priority ?? 1);
  const [secret, setSecret] = useState(from.private ?? false);
  const [steps, setSteps] = useState<string[]>(from.steps ?? []);
  const [step, setStep] = useState('');
  const [approval, setApproval] = useState(from.approval ?? false);
  const [files, setFiles] = useState<Chosen[]>([]);
  const [sending, setSending] = useState(false);
  const [missing, setMissing] = useState('');
  const people = usePeople().data?.filter((p) => p.active && p.id !== user.id) ?? [];
  const desks = useDesks().data ?? [];
  const add = useAddTask();
  const edit = useEditTask();
  const work = task ? edit : add;
  const wrong = (field: string) => (work.error instanceof ApiError ? work.error.field(field) : undefined);
  const when = (d: Date, h?: number) => {
    const next = new Date(d);
    if (h === undefined) next.setHours(23, 59, 0, 0);
    else next.setHours(h, 0, 0, 0);
    setDay(next);
    setTimed(h !== undefined);
  };
  const addStep = () => {
    if (step.trim()) setSteps([...steps, step.trim()]);
    setStep('');
  };
  const ai = useAi();
  const [words, setWords] = useState('');
  const [thinking, setThinking] = useState('');
  /** Fill the form with the assistant's suggestion, for review before saving. */
  function fill(d: Partial<TaskInput>) {
    const due = d.due_at ? new Date(d.due_at) : null;
    setTitle(d.title ?? '');
    setNotes(d.notes ?? '');
    setTo(toOf(d, user.id));
    setPerson(d.assignee && d.assignee !== user.id ? d.assignee : null);
    setEveryone(!!d.everyone);
    setSome(d.people ?? []);
    setDesk(d.desk ?? '');
    setDay(due);
    setTimed(!!due && !anyTime(due));
    setAlarm(d.alarm_before ?? -1);
    setPriority(d.priority ?? 1);
    setSteps(d.steps ?? []);
  }
  async function ask(what: 'task' | 'steps', said = words) {
    setThinking(what);
    try {
      if (what === 'task') fill(await draftTask(said.trim()));
      else setSteps((await api<{ steps: string[] }>('/api/ai/steps/', { method: 'POST', body: { title: title.trim(), notes }, wait: 90000 })).steps);
    } catch (e) {
      toast({ title: problem(e), tone: 'bad' });
    }
    setThinking('');
  }
  function save() {
    if (!title.trim()) return setMissing('Write what needs to be done.');
    if (to === 'person' && !person) return setMissing('Choose who should do it.');
    if (to === 'group' && !everyone && !some.length) return setMissing('Choose at least one person.');
    if (to === 'desk' && !desk) return setMissing('Choose a department.');
    setMissing('');
    const more = step.trim() ? [...steps, step.trim()] : steps;
    const body: TaskInput = {
      title: title.trim(), notes: notes.trim(), priority, repeat: day ? repeat : 'none', due_at: day?.toISOString() ?? null,
      alarm_before: day && timed && alarm >= 0 ? alarm : null, private: to === 'me' && secret, desk: to === 'desk' ? desk : '',
      // Work of one's own keeps the setting of whoever gave it.
      approval: to === 'me' ? approval && !!task && !secret : approval,
      // Keep the current assignee unless the department changed.
      assignee: to === 'me' ? user.id : to === 'person' ? person : to === 'desk' && task?.desk === desk ? task.assignee : null,
      ...(to === 'group' && (everyone ? { everyone } : { people: some })),
      ...(!task && more.length ? { steps: more } : {}),
    };
    if (task) edit.mutate({ id: task.id, ...body }, { onSuccess: () => router.back() });
    else {
      add.mutate(body, {
        onSuccess: async (t) => {
          setSending(true);
          for (const file of files) await addFile(t.id, file);
          router.back();
        },
      });
    }
  }
  const today = new Date();
  return (
    <Body>
      <Stack.Screen options={{ title: task ? 'Edit task' : 'New task' }} />
      {!task && ai && (
        <Card style={{ backgroundColor: c.sunSoft }}>
          <Field label="Say it in your own words" value={words} onChangeText={setWords} multiline maxLength={2000} placeholder="Tell all staff to read the refund rules by Friday 5pm" />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Button small icon="creation" title="Fill in the task" busy={thinking === 'task'} disabled={!words.trim() || !!thinking} onPress={() => void ask('task')} style={{ flex: 1, marginRight: 6 }} />
            <Speak names label="Say the task" done={(said) => { setWords(said); return ask('task', said); }} />
            <PhotoTask done={fill} />
          </View>
        </Card>
      )}
      <Field label="What needs to be done" value={title} onChangeText={setTitle} maxLength={200} autoFocus={!task && !ai} placeholder="Reissue the Doha ticket for Mrs. Karki" error={wrong('title')} />
      <View style={{ gap: 12 }}>
        <Txt weight={600} size={14.5}>Who does it</Txt>
        {!task?.group && <Pick<To> label="Who does it" value={to} onChange={(v) => { setTo(v); setMissing(''); }} options={[{ value: 'me', label: 'Me' }, { value: 'person', label: 'One person' }, ...(user.manages && !task ? [{ value: 'group' as const, label: 'Group' }] : []), { value: 'desk', label: 'Department' }]} />}
        {to === 'group' && (
          <Card>
            <SwitchRow label="All staff" hint={`${people.length} people, and everyone who joins while it is open`} on={everyone} onChange={(on) => { setEveryone(on); setMissing(''); }} />
            {!everyone && people.map((p) => {
              const on = some.includes(p.id);
              return (
                <Pressable key={p.id} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={p.name} onPress={() => { setSome(on ? some.filter((i) => i !== p.id) : [...some, p.id]); setMissing(''); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <Who id={p.id} name={p.name} size={36} />
                  <View style={{ flex: 1 }}><Txt weight={600}>{p.name}</Txt><Txt size={13.5} tone="soft">{p.role_name}</Txt></View>
                  <Icon name={on ? 'check-circle' : 'circle-outline'} size={27} color={on ? c.ink : c.soft} />
                </Pressable>
              );
            })}
            <Txt size={13.5} tone="soft">Each person gets a notification and a part of their own. You see who has opened, started and finished it.</Txt>
          </Card>
        )}
        {to === 'person' && <Select label="Colleague" value={person} onChange={setPerson} find={people.length > 8} options={people.map((p) => ({ value: p.id, label: p.name, hint: p.role_name }))} />}
        {to === 'desk' && (
          <>
            <Select label="Department" value={desk || null} onChange={setDesk} options={desks.map((d) => ({ value: d.value, label: d.label, icon: DESK_ICON[d.value] ?? 'inbox-outline', hint: `${d.people === 1 ? '1 person' : `${d.people} people`}, ${d.open} open` }))} />
            <Txt size={13.5} tone="soft">Everyone in the department sees it. The first one to take it does it.</Txt>
          </>
        )}
        {to !== 'me' && <SwitchRow label="Needs approval" hint="When it is done, you or a manager accept the work or send it back" on={approval} onChange={setApproval} />}
        {to === 'me' && <SwitchRow label="Private" hint="Hidden from everyone, managers too" on={secret} onChange={setSecret} />}
        <Wrong>{missing || wrong('assignee') || wrong('private') || wrong('people') || wrong('approval')}</Wrong>
      </View>
      <View style={{ gap: 12 }}>
        <Txt weight={600} size={14.5}>{day ? `When: ${dayName(day)}` : 'When'}</Txt>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Chip label="Today" onPress={() => when(today)} />
          <Chip label="Tomorrow 09:00" onPress={() => when(addDays(today, 1), 9)} />
          <Chip label="In a week" onPress={() => when(addDays(today, 7), 9)} />
          {day && <Chip label="No date" onPress={() => { setDay(null); setTimed(false); }} />}
        </View>
        <When day={day} timed={timed} onChange={(d, t) => { setDay(d); setTimed(t); }} />
        {day && me()?.country === 'NP' && <Txt size={14} tone="soft">{bsText(isoDay(day), true)}</Txt>}
        <Wrong>{wrong('due_at')}</Wrong>
        <Select label="Alarm" value={timed ? alarm : -1} disabled={!timed} onChange={setAlarm} options={ALARMS.map(([value, label]) => ({ value: value as number, label }))} />
        {!timed && <Txt size={13.5} tone="soft">Set a time to get an alarm.</Txt>}
        <Select label="Repeat" value={repeat} disabled={!day} onChange={setRepeat} options={(Object.keys(REPEAT) as Repeat[]).map((value) => ({ value, label: REPEAT[value] }))} />
      </View>
      <View style={{ gap: 8 }}>
        <Txt weight={600} size={14.5}>Priority</Txt>
        <Pick label="Priority" value={priority} onChange={setPriority} options={PRIORITY.map((label, value) => ({ value, label }))} />
      </View>
      <Field label="Notes" value={notes} onChangeText={setNotes} multiline maxLength={4000} />
      {!task && (
        <Section title="Steps">
          {ai && !!title.trim() && !steps.length && <Button small icon="creation" title="Suggest steps" busy={thinking === 'steps'} disabled={!!thinking} style={{ alignSelf: 'flex-start', marginBottom: 10 }} onPress={() => void ask('steps')} />}
          {steps.map((text, i) => (
            <View key={i} style={{ flexDirection: 'row', alignItems: 'center' }}><Txt style={{ flex: 1 }}>{text}</Txt><IconButton icon="close" label={`Remove step: ${text}`} onPress={() => setSteps(steps.filter((_, n) => n !== i))} /></View>
          ))}
          <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}><View style={{ flex: 1 }}><Field placeholder="Add a step" value={step} onChangeText={setStep} maxLength={200} submitBehavior="submit" onSubmitEditing={addStep} /></View><IconButton icon="plus" label="Add step" onPress={addStep} /></View>
        </Section>
      )}
      {!task && (
        <Section title="Files">
          <ChosenFiles files={files} drop={(n) => setFiles(files.filter((_, i) => i !== n))} />
          <PickFiles add={(more) => setFiles([...files, ...more].slice(0, 20))} />
        </Section>
      )}
      {work.isError && !['title', 'assignee', 'private', 'people', 'approval', 'due_at'].some(wrong) && <Wrong>{problem(work.error)}</Wrong>}
      <Button kind="main" title={task ? 'Save changes' : to === 'me' ? 'Add task' : 'Send task'} busy={work.isPending || sending} onPress={save} />
    </Body>
  );
}
