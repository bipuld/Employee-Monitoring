import type * as Kit from 'react-native-notify-kit';

/** Only Android has the richer alarms. Elsewhere, and inside Expo Go, expo-notifications does the work. */
export const kit = null as typeof Kit | null;
