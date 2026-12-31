import AsyncStorage from '@react-native-async-storage/async-storage';
import type * as Kit from 'react-native-notify-kit';
import { AppState, Platform } from 'react-native';

import { ApiError, loadSession, me, post } from './api';
import { kit } from './kit';
import type { Task } from './types';

/**
 * The phone keeps its own copy of the coming alarms, so they ring on time with the app closed and
 * without internet. On Android each is a real alarm: it wakes the phone, shows over the lock screen and
 * goes on until someone answers. iPhones allow an app only notifications with a sound, so there
 * each alarm knocks three times, a minute apart.
 */
const CHANNEL = 'karya-alarm';
const GIVE_UP = 10 * 60000; // as on the server
const native = Platform.OS !== 'web';
const nameOf = (id: number) => `alarm-${id}`;
const load = () => import('expo-notifications');

interface Bell { id: number; title: string; at: number }
/** What the phone has been told already, so that nothing is set twice. */
let known: Record<string, string> = {};
/** Answers the server has not heard yet. */
interface Answer { task: number; minutes: number; at: number }
let answers: Answer[] = [];
let read: Promise<void> | null = null;
const recall = () =>
  (read ??= (async () => {
    const [k, a] = await Promise.all([AsyncStorage.getItem('alarms'), AsyncStorage.getItem('alarm-answers')]).catch(() => [null, null]);
    known = JSON.parse(k ?? '{}');
    answers = JSON.parse(a ?? '[]');
  })().catch(() => undefined));
const keep = () => Promise.all([AsyncStorage.setItem('alarms', JSON.stringify(known)), AsyncStorage.setItem('alarm-answers', JSON.stringify(answers))]).catch(() => undefined);

// --- Setting and removing on the phone ---

async function set({ id, title, at }: Bell) {
  if (kit) {
    const { AndroidImportance, AndroidVisibility, AndroidCategory, AlarmType, TriggerType } = kit;
    await kit.default.createChannel({ id: CHANNEL, name: 'Alarms', importance: AndroidImportance.HIGH, visibility: AndroidVisibility.PUBLIC, sound: 'alarm', vibration: true, vibrationPattern: [300, 900, 500, 900], bypassDnd: true });
    await kit.default.createTriggerNotification(
      {
        id: nameOf(id), title, body: 'Time for this task', data: { task: String(id), title, alarm: '1' },
        android: {
          channelId: CHANNEL, smallIcon: 'notification_icon', color: '#2F6BFF', importance: AndroidImportance.HIGH, category: AndroidCategory.ALARM, visibility: AndroidVisibility.PUBLIC,
          loopSound: true, lightUpScreen: true, ongoing: true, autoCancel: false, timeoutAfter: GIVE_UP, showTimestamp: true, timestamp: at,
          pressAction: { id: 'default', launchActivity: 'default' }, fullScreenAction: { id: 'default', launchActivity: 'default' },
          actions: [{ title: 'Snooze 10 min', pressAction: { id: 'snooze' } }, { title: 'Stop', pressAction: { id: 'stop' } }],
        },
      },
      { type: TriggerType.TIMESTAMP, timestamp: at, alarmManager: { type: AlarmType.SET_ALARM_CLOCK } },
    );
    return;
  }
  const N = await load();
  for (const n of [0, 1, 2])
    await N.scheduleNotificationAsync({
      identifier: `${nameOf(id)}-${n}`,
      content: { title, body: 'Time for this task', sound: 'alarm.wav', categoryIdentifier: 'alarm', interruptionLevel: 'timeSensitive', priority: N.AndroidNotificationPriority.MAX, data: { task: id, title, alarm: true } },
      trigger: { type: N.SchedulableTriggerInputTypes.DATE, date: at + n * 60000, channelId: 'alarms' },
    });
}
async function unset(name: string) {
  if (kit) {
    await kit.default.cancelTriggerNotification(name);
    await kit.default.cancelNotification(name);
    return;
  }
  const N = await load();
  for (const n of [0, 1, 2]) {
    await N.cancelScheduledNotificationAsync(`${name}-${n}`);
    await N.dismissNotificationAsync(`${name}-${n}`);
  }
}

let work: Promise<unknown> = Promise.resolve();
/** One change at a time, or an old list could undo a newer one. */
function inTurn(job: () => Promise<unknown>) {
  if (!native) return Promise.resolve();
  const next = work.then(job, job).catch(() => undefined);
  work = next;
  return next;
}

/** Makes the phone's alarms the same as this list from the server. */
export const setAlarms = (tasks: Task[]) =>
  inTurn(async () => {
    await recall();
    const waiting = new Set(answers.map((a) => a.task));
    const wanted: Record<string, Bell> = {};
    for (const t of tasks) if (t.alarm === 'set' && t.alarm_at && +new Date(t.alarm_at) > Date.now() && !waiting.has(t.id)) wanted[nameOf(t.id)] = { id: t.id, title: t.title, at: +new Date(t.alarm_at) };
    for (const name of Object.keys(known)) {
      if (wanted[name] || waiting.has(Number(name.slice(6)))) continue;
      // One that rings now goes on, until the server says that it is over.
      if (tasks.some((t) => nameOf(t.id) === name && t.alarm !== 'off')) continue;
      await unset(name);
      delete known[name];
    }
    // iPhones keep at most 64 notifications, and each alarm uses three.
    for (const [name, bell] of Object.entries(wanted).sort(([, a], [, b]) => a.at - b.at).slice(0, 20)) {
      const mark = `${bell.at} ${bell.title}`;
      if (known[name] === mark) continue;
      if (known[name]) await unset(name);
      await set(bell);
      known[name] = mark;
    }
    await keep();
  });

/** After signing out: a shared phone does not ring for the person before. */
export const clearAlarms = () =>
  inTurn(async () => {
    await recall();
    for (const name of Object.keys(known)) await unset(name).catch(() => undefined);
    known = {};
    answers = [];
    await keep();
  });

/** The app is open and rings by itself. */
export const quietBell = (task: number) => inTurn(() => unset(nameOf(task)));

// --- Answers: Stop, or Snooze for some minutes ---

/** Works at once and without internet. The server, and so everyone's other devices, hear of it as soon as possible. */
export async function answerAlarm(task: { id: number; title: string }, minutes: number) {
  await recall();
  answers = [...answers.filter((a) => a.task !== task.id), { task: task.id, minutes, at: Date.now() }];
  void inTurn(async () => {
    await unset(nameOf(task.id));
    delete known[nameOf(task.id)];
    if (minutes) {
      const at = Date.now() + minutes * 60000;
      await set({ id: task.id, title: task.title, at });
      known[nameOf(task.id)] = `${at} ${task.title}`;
    }
    await keep();
  });
  await sendAnswers();
}

let sending: Promise<void> | null = null;
export function sendAnswers() {
  sending ??= (async () => {
    await Promise.all([recall(), loadSession()]);
    for (const a of [...answers]) {
      if (!me()) return;
      try {
        // Late news of a snooze: only what is left of it counts.
        const left = Math.ceil((a.at + a.minutes * 60000 - Date.now()) / 60000);
        if (a.minutes && left > 0) await post(`/api/tasks/${a.task}/snooze/`, { minutes: left });
        else await post(`/api/tasks/${a.task}/stop/`);
      } catch (e) {
        if (!(e instanceof ApiError) || e.status === 0 || e.status >= 500) return; // tried again later
      }
      answers = answers.filter((x) => x !== a);
    }
    await keep();
  })().finally(() => {
    sending = null;
  });
  return sending;
}

// --- The buttons of the notification ---

let open: (task: number) => void = () => undefined;
export const setOpenTask = (f: typeof open) => {
  open = f;
};
async function onEvent({ type, detail }: Kit.Event) {
  const task = Number(detail.notification?.data?.task);
  if (!kit || !task || !detail.notification?.data?.alarm) return;
  const { EventType } = kit;
  if (type === EventType.DELIVERED && AppState.currentState === 'active') return void (await kit.default.cancelNotification(nameOf(task)));
  if (type === EventType.PRESS) return open(task);
  if (type !== EventType.ACTION_PRESS) return;
  const title = String(detail.notification.data.title ?? detail.notification.title ?? '');
  if (detail.pressAction?.id === 'snooze') await answerAlarm({ id: task, title }, 10);
  if (detail.pressAction?.id === 'stop') await answerAlarm({ id: task, title }, 0);
}
if (kit)
  try {
    kit.default.onBackgroundEvent(onEvent);
    kit.default.onForegroundEvent((e) => void onEvent(e));
  } catch {
    // the simple notifications go on
  }

/** Whether Android lets this app ring on the minute. Some phones ask the person for that. */
export async function mayRing() {
  if (!kit) return true;
  const { android } = await kit.default.getNotificationSettings();
  return android.alarm === kit.AndroidNotificationSetting.ENABLED;
}
export const askToRing = () => kit?.default.openAlarmPermissionSettings();
