import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

/** The computer that runs Metro is also where the server runs while developing. */
function near() {
  const host = Platform.OS === 'web' ? globalThis.location?.hostname : Constants.expoConfig?.hostUri?.split(':')[0];
  return `http://${host ?? 'localhost'}:8000`;
}
const FIXED = process.env.EXPO_PUBLIC_API_URL;
export let API_URL = (FIXED || near()).replace(/\/+$/, '');
/** Without a built-in server, the person types the address once, on the sign-in screen. */
export const canChoose = !FIXED;

export async function loadServer() {
  if (canChoose) API_URL = (await AsyncStorage.getItem('server').catch(() => null)) || API_URL;
}
/** Accepts 192.168.1.5 as well as a full address. False if no server of ours answers there. */
export async function chooseServer(typed: string) {
  let url = typed.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//.test(url)) url = /^([\d.]+|localhost)(:\d+)?$/.test(url) ? `http://${url}${url.includes(':') ? '' : ':8000'}` : `https://${url}`;
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 10000);
  const ok = await fetch(`${url}/healthz`, { signal: stop.signal }).then((r) => r.json()).then((r) => r.app === 'karya').catch(() => false);
  clearTimeout(timer);
  if (ok) {
    API_URL = url;
    await AsyncStorage.setItem('server', url);
  }
  return ok;
}
