import AsyncStorage from '@react-native-async-storage/async-storage';
import { useColorScheme } from 'react-native';
import { create } from 'zustand';

import { useSession } from './api';

const light = {
  page: '#E4E9F1', card: '#FFFFFF', lift: '#EEF2F8', line: '#D9E0EA', ink: '#151B28', soft: '#526077',
  sun: '#2F6BFF', sunLit: '#2457D6', sunSoft: '#E1E9FC', onSun: '#FFFFFF', bad: '#BF2C26', badSoft: '#FDECEB', good: '#17733F', info: '#2857CF', dock: '#FFFFFF', dark: false,
};
const dark: typeof light = {
  page: '#10141D', card: '#1A202D', lift: '#232B3B', line: '#2F384A', ink: '#EEF2F9', soft: '#A9B4C8',
  sun: '#2F6BFF', sunLit: '#86A8FF', sunSoft: '#1F2F5A', onSun: '#FFFFFF', bad: '#FF8078', badSoft: '#3A2027', good: '#55C98F', info: '#8FB0FF', dock: '#1A202D', dark: true,
};
export type Colors = typeof light;
export type Look = 'auto' | 'light' | 'dark';
export const useLook = create<{ look: Look }>(() => ({ look: 'dark' }));
export async function loadLook() {
  const look = await AsyncStorage.getItem('look').catch(() => null);
  if (look === 'light' || look === 'dark' || look === 'auto') useLook.setState({ look });
}
export function setLook(look: Look) {
  useLook.setState({ look });
  void AsyncStorage.setItem('look', look).catch(() => undefined);
}
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hex = (c: number[]) => `#${c.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`;
const mix = (a: number[], b: number[], part: number) => a.map((n, i) => n + (b[i] - n) * part);
const light1 = (c: number[]) => {
  const [r, g, b] = c.map((n) => (n / 255 <= 0.04045 ? n / 255 / 12.92 : ((n / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: number[], b: number[]) => {
  const [x, y] = [light1(a), light1(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
const made = new Map<string, Colors>();
/** Theme colours with the company accent, memoised. Same logic as portal/src/lib/brand.ts. */
function branded(accent: string, night: boolean): Colors {
  const base = night ? dark : light;
  if (!/^#[0-9a-f]{6}$/i.test(accent)) return base;
  const key = accent + night;
  const old = made.get(key);
  if (old) return old;
  const c = rgb(accent), card = rgb(base.card), end = night ? [255, 255, 255] : [0, 0, 0];
  let lit = c;
  for (let i = 0; i < 20 && contrast(lit, rgb(night ? base.lift : base.card)) < 4.5; i++) lit = mix(lit, end, 0.1);
  const now = { ...base, sun: accent, sunLit: hex(lit), sunSoft: hex(mix(card, c, night ? 0.24 : 0.13)), onSun: contrast(c, [255, 255, 255]) >= contrast(c, [16, 20, 29]) * 0.8 ? '#FFFFFF' : '#10141D' };
  made.set(key, now);
  return now;
}
export function useColors() {
  const phone = useColorScheme();
  const look = useLook((s) => s.look);
  const accent = useSession((s) => s.user?.company_accent) ?? '';
  return branded(accent, (look === 'auto' ? phone : look) === 'dark');
}

const TILES = [['#FFE29A', '#5B4000'], ['#CFDEFC', '#1C3A86'], ['#C9ECD7', '#0F5130'], ['#FCD5D6', '#812428'], ['#E0D8FB', '#47318C'], ['#C5E9EC', '#0E4F56']];
export const tileOf = (name: string) => TILES[[...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % TILES.length];
