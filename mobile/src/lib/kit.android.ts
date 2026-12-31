import type * as Kit from 'react-native-notify-kit';

/** Null inside Expo Go, which does not contain this library. */
export const kit: typeof Kit | null = (() => {
  try {
    return require('react-native-notify-kit') as typeof Kit;
  } catch {
    return null;
  }
})();
