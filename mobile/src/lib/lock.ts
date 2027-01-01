import { requireOptionalNativeModule } from 'expo';
import { create } from 'zustand';

/** Own native part (modules/ring-lock): the app above the lock screen while it rings. Android only. */
const native = requireOptionalNativeModule<{
  locked(): boolean;
  allow(): Promise<void>;
  end(): Promise<void>;
  mayFill(): boolean;
  askToFill(): Promise<void>;
}>('RingLock');
const quiet = () => undefined;

export const isLocked = () => native?.locked() ?? false;
/** Before something rings, so that it can come up on a locked phone. */
export const allowOverLock = () => native?.allow().catch(quiet);
export const endOverLock = () => native?.end().catch(quiet);
/** Whether calls may fill the screen of a sleeping phone. */
export const mayFill = () => native?.mayFill() ?? true;
export const askToFill = () => native?.askToFill().catch(quiet);

/** `locked` while the app is open above the lock screen, `alarm` while an alarm is on screen. */
export const useLock = create<{ locked: boolean; alarm: boolean }>(() => ({ locked: isLocked(), alarm: false }));
