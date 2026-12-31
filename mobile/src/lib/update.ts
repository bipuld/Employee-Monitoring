import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { AppState, Linking, Platform } from 'react-native';
import { create } from 'zustand';

import { API_URL } from './config';

/**
 * Tells people about a new version of the app. GitHub gives every build a higher number, and the server
 * knows the newest. The app asks when it opens, and every few hours while it is closed.
 */
export interface Newer { code: number; version: string; url: string }
export const TASK = 'app-update';
const NOTICE = 'app-update';
const HOUR = 3600000;
const mine = Constants.expoConfig?.android?.versionCode ?? 0;
/** Only the installed Android app of the live server: not the browser, and not while developing. */
const possible = Platform.OS === 'android' && !__DEV__ && API_URL.startsWith('https://');

export const version = Constants.expoConfig?.version ?? '';
export const useUpdate = create<{ newer: Newer | null; hidden: boolean }>(() => ({ newer: null, hidden: false }));
let asked = 0;

/** The version after this one, if the server knows of any. */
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
/** "Later" is quiet for a day, for this version. */
export function later() {
  const { newer } = useUpdate.getState();
  useUpdate.setState({ hidden: true });
  if (newer) void AsyncStorage.setItem('update-later', `${newer.code} ${Date.now()}`).catch(() => undefined);
}
/** The browser downloads the file, and Android asks to install it over this app. Nobody is signed out. */
export const getUpdate = (url = useUpdate.getState().newer?.url) => (url ? Linking.openURL(url).catch(() => undefined) : undefined);

/** While the app is open. */
export function watchUpdates() {
  if (!possible) return () => undefined;
  void look();
  void import('expo-background-task').then((B) => B.registerTaskAsync(TASK, { minimumInterval: 6 * 60 })).catch(() => undefined);
  const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void look(); });
  const timer = setInterval(() => void look(), HOUR);
  return () => { sub.remove(); clearInterval(timer); };
}

/** While the app is closed: one notification for each new version. */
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
