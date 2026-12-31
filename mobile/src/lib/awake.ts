import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect } from 'react';

const quiet = () => undefined;

/** Keep the screen on during alarms and calls. Failures are ignored. */
export function useAwake(tag: string) {
  useEffect(() => {
    const on = activateKeepAwakeAsync(tag).then(() => true, () => false);
    return () => void on.then((held) => (held ? deactivateKeepAwake(tag) : undefined)).catch(quiet);
  }, [tag]);
}
