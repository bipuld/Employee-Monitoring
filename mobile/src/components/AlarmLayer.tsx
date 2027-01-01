import { useAwake } from '@/lib/awake';
import { useEffect, useRef, useState } from 'react';
import { Animated, AppState, Easing, Modal, Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { answerAlarm, quietBell, setAlarms } from '@/lib/alarms';
import { useCall } from '@/lib/calls';
import { useLock } from '@/lib/lock';
import { again, cache, setStatus, useAlarms } from '@/lib/queries';
import { hush, loop } from '@/lib/sounds';
import { clock, dueText } from '@/lib/time';
import type { Task } from '@/lib/types';
import { Icon, Txt, type IconName } from './ui';

const TOO_OLD = 10 * 60000;
const INK = '#14171A';

/** Schedules alarms on the device and shows the ringing screen while the app is open. */
export function AlarmLayer() {
  const { data } = useAlarms();
  const [now, setNow] = useState(() => new Date());
  const [here, setHere] = useState(AppState.currentState !== 'background');
  const calling = useCall((s) => !!s.call);
  useEffect(() => {
    if (data) void setAlarms(data);
  }, [data]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      setHere(Platform.OS === 'web' || state === 'active');
      setNow(new Date());
    });
    return () => sub.remove();
  }, []);

  const due = (t: Task) => t.alarm === 'ringing' || (t.alarm === 'set' && !!t.alarm_at && +new Date(t.alarm_at) <= +now && +now - +new Date(t.alarm_at) < TOO_OLD);
  const ringing = data?.filter(due) ?? [];
  const next = data?.filter((t) => !due(t) && t.alarm_at && +new Date(t.alarm_at) > +now).map((t) => +new Date(t.alarm_at!)).sort((a, b) => a - b)[0];
  const task = ringing[0];
  const id = here ? task?.id : undefined;
  useEffect(() => {
    if (!next) return;
    const timer = setTimeout(() => setNow(new Date()), Math.min(next - Date.now() + 50, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [next]);
  useEffect(() => {
    if (!id) return;
    void quietBell(id); // from here on the app itself rings
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, [id]);
  useEffect(() => {
    useLock.setState({ alarm: !!id });
    return () => useLock.setState({ alarm: false });
  }, [id]);
  useEffect(() => {
    if (!id || calling) return;
    loop('alarm');
    return () => hush('alarm');
  }, [id, calling]);

  if (!task || !here) return null;
  const answer = (minutes: number, done = false) => {
    cache.setQueryData<Task[]>(['alarms'], (all) => all?.filter((t) => t.id !== task.id));
    void answerAlarm(task, minutes).then(() => (done ? setStatus(task, 'done') : again('alarms', 'tasks', 'task')));
  };
  return <Ringing key={task.id} task={task} now={now} more={ringing.length - 1} answer={answer} />;
}

function Ringing({ task, now, more, answer }: { task: Task; now: Date; more: number; answer: (minutes: number, done?: boolean) => void }) {
  useAwake('AlarmLayer');
  const edge = useSafeAreaInsets();
  const swing = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const step = (toValue: number, duration: number) => Animated.timing(swing, { toValue, duration, easing: Easing.inOut(Easing.quad), useNativeDriver: Platform.OS !== 'web' });
    const all = Animated.loop(Animated.sequence([step(1, 90), step(-1, 160), step(1, 160), step(-1, 160), step(0, 90), Animated.delay(620)]));
    all.start();
    return () => all.stop();
  }, [swing]);
  return (
    <Modal visible animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={() => undefined}>
      <View accessibilityViewIsModal style={{ flex: 1, backgroundColor: '#F5B301', paddingTop: edge.top + 24, paddingBottom: edge.bottom + 24, paddingHorizontal: 24, justifyContent: 'space-between' }}>
        <View style={{ alignItems: 'center', gap: 4, marginTop: 24 }}>
          <Animated.View style={{ transform: [{ rotate: swing.interpolate({ inputRange: [-1, 1], outputRange: ['-14deg', '14deg'] }) }] }}><Icon name="alarm" size={74} color={INK} /></Animated.View>
          <Txt size={84} weight={800} color={INK} style={{ marginTop: 10 }}>{clock(now)}</Txt>
        </View>
        <View style={{ gap: 8 }}>
          <Txt size={30} weight={800} color={INK} style={{ textAlign: 'center' }} accessibilityRole="alert">{task.title}</Txt>
          <Txt size={16} color={INK} style={{ textAlign: 'center' }}>{[task.due_at && `Due ${dueText(task.due_at)}`, more > 0 && `${more} more after this one`].filter(Boolean).join('. ')}</Txt>
        </View>
        <View style={{ gap: 12, width: '100%', maxWidth: 460, alignSelf: 'center' }}>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {[5, 10, 30].map((m) => <Big key={m} label={`${m} min`} say={`Snooze ${m} minutes`} icon="sleep" onPress={() => answer(m)} back="rgba(20,23,26,0.13)" front={INK} />)}
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Big label="Stop" icon="bell-off-outline" onPress={() => answer(0)} back={INK} front="#FFFFFF" />
            <Big label="Task is done" icon="check-bold" onPress={() => answer(0, true)} back="#FFFFFF" front={INK} />
          </View>
        </View>
      </View>
    </Modal>
  );
}
const Big = ({ label, say, icon, onPress, back, front }: { label: string; say?: string; icon: IconName; onPress: () => void; back: string; front: string }) => (
  <Pressable accessibilityRole="button" accessibilityLabel={say ?? label} onPress={onPress} style={({ pressed }) => ({ flex: 1, minHeight: 64, borderRadius: 20, flexDirection: 'row', gap: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: back, opacity: pressed ? 0.75 : 1 })}>
    <Icon name={icon} size={20} color={front} />
    <Txt weight={600} size={16} color={front}>{label}</Txt>
  </Pressable>
);
