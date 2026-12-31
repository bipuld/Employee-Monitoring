import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Device from 'expo-device';
import { router } from 'expo-router';
import { AppState, Linking, Platform } from 'react-native';

import { answerAlarm, setOpenTask } from './alarms';
import { api, post } from './api';

// While the app is running, notifications arrive over the WebSocket. When it is closed, Expo push delivers them,
// which requires a custom build and an EAS project id (`npx eas init`).
const native = Platform.OS !== 'web';
const projectId: string | undefined = Constants.expoConfig?.extra?.eas?.projectId;
const possible = native && Constants.executionEnvironment !== ExecutionEnvironment.StoreClient && Device.isDevice && !!projectId;
const load = () => import('expo-notifications');
let token: string | null = null;
let allowed = false;

export async function registerPush() {
  if (!native) return;
  try {
    const N = await load();
    N.setNotificationHandler({
      handleNotification: async () => {
        // In the foreground the app shows its own toasts and sounds.
        const away = AppState.currentState !== 'active';
        return { shouldShowBanner: away, shouldShowList: away, shouldPlaySound: away, shouldSetBadge: false };
      },
    });
    if (Platform.OS === 'android') {
      const { HIGH, MAX } = N.AndroidImportance;
      const lockscreenVisibility = N.AndroidNotificationVisibility.PUBLIC;
      await N.setNotificationChannelAsync('tasks', { name: 'Tasks', importance: HIGH, vibrationPattern: [0, 240] });
      await N.setNotificationChannelAsync('messages', { name: 'Messages', importance: HIGH, vibrationPattern: [0, 120, 90, 160] });
      await N.setNotificationChannelAsync('calls', { name: 'Calls', importance: MAX, sound: 'ring.wav', vibrationPattern: [0, 700, 500, 700, 500, 700], lockscreenVisibility });
      await N.setNotificationChannelAsync('alarms', { name: 'Alarms from the server', importance: MAX, sound: 'alarm.wav', vibrationPattern: [0, 900, 500, 900, 500, 900], lockscreenVisibility, bypassDnd: true });
    }
    await N.setNotificationCategoryAsync('alarm', [
      { identifier: 'snooze', buttonTitle: 'Snooze 10 min', options: { opensAppToForeground: false } },
      { identifier: 'stop', buttonTitle: 'Stop', options: { opensAppToForeground: false } },
    ]);
    allowed = (await N.requestPermissionsAsync()).granted;
    if (!allowed || !possible) return;
    token = (await N.getExpoPushTokenAsync({ projectId })).data;
    await post('/api/push-device/', { token });
  } catch {
    // retried on the next start
  }
}
export async function unregisterPush() {
  if (token) await api('/api/push-device/', { method: 'DELETE', body: { token } }).catch(() => undefined);
  token = null;
}

interface News { title: string; body: string; id?: string; kind?: 'call' | 'message'; data: Record<string, string | number> }
/** Local notification while in the background. Skipped when push is active. */
export function showOnPhone({ title, body, id, kind, data }: News) {
  if (!allowed || token || AppState.currentState === 'active') return;
  void load()
    .then((N) =>
      N.scheduleNotificationAsync({
        identifier: id,
        content: { title, body, data, sound: kind === 'call' ? 'ring.wav' : 'default', priority: N.AndroidNotificationPriority.MAX },
        trigger: Platform.OS === 'android' ? { channelId: kind === 'call' ? 'calls' : kind === 'message' ? 'messages' : 'tasks' } : null,
      }),
    )
    .catch(() => undefined);
}
export const hideOnPhone = (id: string) => native && void load().then((N) => N.dismissNotificationAsync(id)).catch(() => undefined);

/** Handle notification taps and actions, including the one that launched the app. */
export function listenForTaps() {
  if (!native) return () => undefined;
  const openTask = (id: number) => router.push({ pathname: '/task/[id]', params: { id: String(id) } });
  setOpenTask(openTask);
  let gone = false;
  let sub: { remove(): void } | undefined;
  void load()
    .then((N) => {
      if (gone) return;
      type Response = NonNullable<ReturnType<typeof N.getLastNotificationResponse>>;
      const go = (r: Response | null) => {
        const data = r?.notification.request.content.data;
        if (!r || !data) return;
        const task = Number(data.task);
        if (task && (r.actionIdentifier === 'snooze' || r.actionIdentifier === 'stop'))
          return void answerAlarm({ id: task, title: String(data.title ?? r.notification.request.content.body ?? '') }, r.actionIdentifier === 'snooze' ? 10 : 0);
        if (typeof data.update === 'string') void Linking.openURL(data.update).catch(() => undefined);
        else if (typeof data.day === 'string') router.push({ pathname: '/calendar', params: { day: data.day } });
        else if (data.kind === 'mail_new') router.push('/mail');
        else if (task) openTask(task);
        else if (typeof data.chat === 'string') router.push({ pathname: '/chat/[key]', params: { key: data.chat } });
        else if (!data.call) router.push('/notices');
      };
      go(N.getLastNotificationResponse());
      N.clearLastNotificationResponse();
      sub = N.addNotificationResponseReceivedListener(go);
    })
    .catch(() => undefined);
  return () => {
    gone = true;
    sub?.remove();
  };
}
