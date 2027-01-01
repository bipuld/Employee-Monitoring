import AsyncStorage from '@react-native-async-storage/async-storage';
import type * as Kit from 'react-native-notify-kit';

import { loadSession, me, post } from './api';
import { kit } from './kit';
import { allowOverLock } from './lock';

/**
 * Rings for a call while the app is not on screen: over the lock screen, with the ringtone going on
 * until someone answers, as other calling apps do. Android only, where `kit` exists.
 */
export const PUSH_TASK = 'sms-push';
const CHANNEL = 'sms-calls';
const RING_MS = 45000; // as on the server
const nameOf = (call: string) => `call-${call}`;

interface Ring { id: string; title: string; body: string; group: boolean }

export async function ringPhone({ id, title, body, group }: Ring) {
  if (!kit) return;
  await allowOverLock();
  const { AndroidImportance, AndroidVisibility, AndroidCategory } = kit;
  const colour = { decline: '#E5423B', answer: '#1FA85C' };
  await kit.default.createChannel({ id: CHANNEL, name: 'Incoming calls', importance: AndroidImportance.HIGH, visibility: AndroidVisibility.PUBLIC, sound: 'ring', vibration: true, vibrationPattern: [300, 900, 600, 900] });
  await kit.default.displayNotification({
    id: nameOf(id), title, body, data: { call: id, group: group ? '1' : '' },
    android: {
      channelId: CHANNEL, smallIcon: 'notification_icon', color: '#2F6BFF', importance: AndroidImportance.HIGH, category: AndroidCategory.CALL, visibility: AndroidVisibility.PUBLIC,
      loopSound: true, lightUpScreen: true, ongoing: true, autoCancel: false, onlyAlertOnce: true, timeoutAfter: RING_MS,
      pressAction: { id: 'default', launchActivity: 'default' }, fullScreenAction: { id: 'default', launchActivity: 'default' },
      actions: [
        { title: `<font color="${colour.decline}">Decline</font>`, pressAction: { id: 'decline' } },
        { title: `<font color="${colour.answer}">Answer</font>`, pressAction: { id: 'answer', launchActivity: 'default' } },
      ],
    },
  });
}
export const quietPhone = (call: string) => kit?.default.cancelNotification(nameOf(call)).catch(() => undefined);

/** Set by calls.ts. This file also runs without the rest of the app, when a message wakes the phone. */
export const onRing = { answer: (_call: string) => undefined as void, over: (_call: string) => undefined as void };

/** Answer pressed in the notification. Kept, because the app may still have to start. */
let wanted = '';
export async function onCallEvent(type: Kit.EventType, detail: Kit.EventDetail) {
  const call = String(detail.notification?.data?.call ?? '');
  if (!kit || !call || type !== kit.EventType.ACTION_PRESS) return;
  void quietPhone(call);
  if (detail.pressAction?.id === 'answer') {
    wanted = call;
    await AsyncStorage.setItem('answer', call).catch(() => undefined);
    onRing.answer(call);
  }
  if (detail.pressAction?.id === 'decline') {
    onRing.over(call);
    await loadSession();
    if (me() && !detail.notification?.data?.group) await post(`/api/calls/${call}/decline/`).catch(() => undefined);
  }
}
/** Whether this call was already answered in the notification. True only once. */
export async function takeAnswer(call: string) {
  if (!kit) return false;
  const [kept, first] = await Promise.all([AsyncStorage.getItem('answer').catch(() => null), kit.default.getInitialNotification().catch(() => null)]);
  const yes = [wanted, kept].includes(call) || (first?.pressAction.id === 'answer' && first.notification.data?.call === call);
  wanted = '';
  if (kept) await AsyncStorage.removeItem('answer').catch(() => undefined);
  return yes;
}
