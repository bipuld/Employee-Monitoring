import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect } from 'react';

const quiet = () => undefined;

/** Keeps the screen on while something rings or a call runs. A browser may refuse, and that is fine. */
export function useAwake(tag: string) {
  useEffect(() => {
    const on = activateKeepAwakeAsync(tag).then(() => true, () => false);
    return () => void on.then((held) => (held ? deactivateKeepAwake(tag) : undefined)).catch(quiet);
  }, [tag]);
}
