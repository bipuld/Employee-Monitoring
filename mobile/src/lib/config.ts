import Constants from 'expo-constants';
import { Platform } from 'react-native';

/** While developing, the computer that runs Metro is also where the server runs. */
function near() {
  const host = Platform.OS === 'web' ? globalThis.location?.hostname : Constants.expoConfig?.hostUri?.split(':')[0];
  return `http://${host ?? 'localhost'}:8000`;
}
/** Built into the installed app, so nobody has to type it: the variable API_URL on GitHub. */
export const API_URL = (process.env.EXPO_PUBLIC_API_URL || near()).replace(/\/+$/, '');
