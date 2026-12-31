import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { AppState, Linking, Platform } from 'react-native';
import { create } from 'zustand';

import { API_URL } from './config';

/**
 * In-app update check. CI increases the version code with every build and the server reports the
 * latest one. Checked on startup, and periodically by a background task.
 */
export interface Newer { code: number; version: string; url: string }
export const TASK = 'app-update';
const NOTICE = 'app-update';
const HOUR = 3600000;
const mine = Constants.expoConfig?.android?.versionCode ?? 0;
/** Only for release builds on Android that use the live server. */
const possible = Platform.OS === 'android' && !__DEV__ && API_URL.startsWith('https://');

export const version = Constants.expoConfig?.version ?? '';
export const useUpdate = create<{ newer: Newer | null; hidden: boolean }>(() => ({ newer: null, hidden: false }));
let asked = 0;

/** Return the latest version if it is newer than the installed one. */
export async function findUpdate(): Promise<Newer | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 70000); // a free server may have to wake up first
  try {
    const r = await fetch(`${API_URL}/api/app/`, { signal: stop.signal });
    const found = r.ok ? ((await r.json()) as Newer) : null;
    return found && found.code > mine && found.url.startsWith('https://') ? found : null;
  } finally {
    clearTimeout(timer);
  }
}

async function look() {
  if (!possible || Date.now() - asked < HOUR / 2) return;
  asked = Date.now();
  try {
    const newer = await findUpdate();
    const [code, at] = ((await AsyncStorage.getItem('update-later')) ?? '').split(' ').map(Number);
    useUpdate.setState({ newer, hidden: !!newer && code === newer.code && Date.now() - at < 24 * HOUR });
  } catch {
    asked = 0; // no connection: asked again when the app comes to the front
  }
}
/** Hide the dialog for 24 hours for this version. */
export function later() {
  const { newer } = useUpdate.getState();
  useUpdate.setState({ hidden: true });
  if (newer) void AsyncStorage.setItem('update-later', `${newer.code} ${Date.now()}`).catch(() => undefined);
}
/** Open the APK download. Android installs it over the current version. */
export const getUpdate = (url = useUpdate.getState().newer?.url) => (url ? Linking.openURL(url).catch(() => undefined) : undefined);

/** Check in the foreground and register the background task. */
export function watchUpdates() {
  if (!possible) return () => undefined;
  void look();
  void import('expo-background-task').then((B) => B.registerTaskAsync(TASK, { minimumInterval: 6 * 60 })).catch(() => undefined);
  const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void look(); });
  const timer = setInterval(() => void look(), HOUR);
  return () => { sub.remove(); clearInterval(timer); };
}

/** Background check. Notifies once per version. */
export async function tellOfUpdate() {
  if (!possible) return;
  const newer = await findUpdate();
  if (!newer || (await AsyncStorage.getItem('update-told')) === String(newer.code)) return;
  const N = await import('expo-notifications');
  await N.setNotificationChannelAsync('updates', { name: 'App updates', importance: N.AndroidImportance.DEFAULT });
  await N.scheduleNotificationAsync({
    identifier: NOTICE,
    content: { title: 'Update available', body: `Version ${newer.version} of Staff Management System is ready. Tap to install it.`, data: { update: newer.url } },
    trigger: { channelId: 'updates' },
  });
  await AsyncStorage.setItem('update-told', String(newer.code));
}
