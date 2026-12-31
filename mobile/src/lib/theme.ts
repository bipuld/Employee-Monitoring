import AsyncStorage from '@react-native-async-storage/async-storage';
import { useColorScheme } from 'react-native';
import { create } from 'zustand';

const light = {
  page: '#ECEEEC', card: '#FFFFFF', lift: '#F3F4F3', line: '#E2E5E3', ink: '#14171A', soft: '#57606A',
  sun: '#F5B301', sunSoft: '#FFF3CF', onSun: '#14171A', bad: '#BF2C26', badSoft: '#FDECEB', good: '#17733F', info: '#2857CF', dock: '#14171A', dark: false,
};
const dark: typeof light = {
  page: '#0D0F11', card: '#16191C', lift: '#1E2226', line: '#2B3036', ink: '#F0F2F4', soft: '#AAB3BC',
  sun: '#F5B301', sunSoft: '#33290A', onSun: '#14171A', bad: '#FF8078', badSoft: '#351A19', good: '#55C98F', info: '#8FB0FF', dock: '#1E2226', dark: true,
};
export type Colors = typeof light;
export type Look = 'auto' | 'light' | 'dark';
export const useLook = create<{ look: Look }>(() => ({ look: 'auto' }));
export async function loadLook() {
  const look = await AsyncStorage.getItem('look').catch(() => null);
  if (look === 'light' || look === 'dark') useLook.setState({ look });
}
export function setLook(look: Look) {
  useLook.setState({ look });
  void AsyncStorage.setItem('look', look).catch(() => undefined);
}
export function useColors() {
  const phone = useColorScheme();
  const look = useLook((s) => s.look);
  return (look === 'auto' ? phone : look) === 'dark' ? dark : light;
}

const TILES = [['#FFE29A', '#5B4000'], ['#CFDEFC', '#1C3A86'], ['#C9ECD7', '#0F5130'], ['#FCD5D6', '#812428'], ['#E0D8FB', '#47318C'], ['#C5E9EC', '#0E4F56']];
export const tileOf = (name: string) => TILES[[...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % TILES.length];
