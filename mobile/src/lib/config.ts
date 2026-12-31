import Constants from 'expo-constants';
import { Platform } from 'react-native';

/** In development the API runs on the same machine as Metro. */
function near() {
  const host = Platform.OS === 'web' ? globalThis.location?.hostname : Constants.expoConfig?.hostUri?.split(':')[0];
  return `http://${host ?? 'localhost'}:8000`;
}
/** API base URL, set at build time (API_URL variable on GitHub). */
export const API_URL = (process.env.EXPO_PUBLIC_API_URL || near()).replace(/\/+$/, '');
