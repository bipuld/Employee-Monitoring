import * as BackgroundTask from 'expo-background-task';
import type { NotificationTaskPayload } from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { AppState, Platform } from 'react-native';

import { ringNow } from './alarms';
import { loadSession, me } from './api';
import { PUSH_TASK, onRing, quietPhone, ringPhone } from './ringer';
import { TASK, tellOfUpdate } from './update';

/** From the server through Firebase, see for_android in core/notify.py. */
async function wake(d: Record<string, unknown>) {
  const call = String(d.call ?? '');
  if (d.kind === 'call_over') {
    void quietPhone(call);
    return onRing.over(call);
  }
  if (AppState.currentState === 'active') return; // the open app hears it over its own connection
  await loadSession();
  if (!me()) return;
  if (d.kind === 'call') await ringPhone({ id: call, title: String(d.name), body: String(d.text), group: !!d.group });
  if (d.kind === 'alarm') await ringNow(Number(d.task), String(d.name));
}

// Must be defined at startup, because Android can run them without opening the app.
if (Platform.OS !== 'web')
  TaskManager.defineTask(TASK, async () => {
    try {
      await tellOfUpdate();
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
if (Platform.OS === 'android')
  TaskManager.defineTask<NotificationTaskPayload>(PUSH_TASK, async ({ data }) => {
    if (data && !('actionIdentifier' in data) && data.data?.kind) await wake(data.data).catch(() => undefined);
  });
