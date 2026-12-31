import type * as Kit from 'react-native-notify-kit';

/** Null in Expo Go, which does not include this native module. */
export const kit: typeof Kit | null = (() => {
  try {
    return require('react-native-notify-kit') as typeof Kit;
  } catch {
    return null;
  }
})();
