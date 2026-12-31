import type * as Kit from 'react-native-notify-kit';

/** Full-screen alarms are Android only. Other platforms use expo-notifications. */
export const kit = null as typeof Kit | null;
