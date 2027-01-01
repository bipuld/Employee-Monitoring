import { useEffect, useRef } from 'react';
import { AppState, StyleSheet, View } from 'react-native';

import { useCall } from '@/lib/calls';
import { endOverLock, isLocked, useLock } from '@/lib/lock';
import { Txt } from './ui';

const LOOK_MS = 12000; // time to hear from the server who is calling

/** Above the lock screen only the call or the alarm is shown. When it is over, the lock screen returns. */
export function LockLayer() {
  const { locked, alarm } = useLock();
  const calling = useCall((s) => !!s.call);
  const rang = useRef(false);
  const busy = alarm || calling;
  useEffect(() => {
    const look = () => useLock.setState({ locked: AppState.currentState === 'active' && isLocked() });
    look();
    const sub = AppState.addEventListener('change', look);
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!locked) {
      rang.current = false;
      return;
    }
    const timer = setInterval(() => useLock.setState({ locked: isLocked() }), 1000); // until it is unlocked
    return () => clearInterval(timer);
  }, [locked]);
  useEffect(() => {
    if (busy) rang.current = true;
    if (!locked || busy) return;
    const timer = setTimeout(() => void endOverLock(), rang.current ? 400 : LOOK_MS);
    return () => clearTimeout(timer);
  }, [locked, busy]);
  if (!locked || busy) return null;
  return <View style={s.cover}><Txt size={17} color="#B7BFC7">Connecting</Txt></View>;
}
const s = StyleSheet.create({ cover: { ...StyleSheet.absoluteFill, backgroundColor: '#0D0F11', zIndex: 60, alignItems: 'center', justifyContent: 'center' } });
