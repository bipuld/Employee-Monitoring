import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { Platform, Vibration } from 'react-native';

const files = {
  alarm: require('../../assets/sounds/alarm.wav'),
  ring: require('../../assets/sounds/ring.wav'),
  calling: require('../../assets/sounds/calling.wav'),
  notice: require('../../assets/sounds/notice.wav'),
  note_drop: require('../../assets/sounds/note_drop.wav'),
  sent: require('../../assets/sounds/sent.wav'),
};
type Name = keyof typeof files;
const players: Partial<Record<Name, AudioPlayer>> = {};
const looping = new Set<Name>();
/** Pause first, then buzz, pause, buzz. */
const BUZZ: Partial<Record<Name, number[]>> = { alarm: [0, 900, 500, 900, 1100], ring: [0, 700, 900], notice: [0, 240], note_drop: [0, 120, 90, 160] };

/** Sound is a help, never a reason to fail: browsers block it until the first click. */
function start(name: Name, loop: boolean) {
  try {
    const p = (players[name] ??= createAudioPlayer(files[name]));
    // An alarm sounds with the ring switch off too, as the phone's own alarm does.
    if (Platform.OS !== 'web') void setAudioModeAsync({ playsInSilentMode: name === 'alarm', interruptionMode: name === 'alarm' ? 'doNotMix' : 'mixWithOthers' }).catch(() => undefined);
    p.loop = loop;
    void Promise.resolve(p.seekTo(0)).then(() => (loop && !looping.has(name) ? undefined : p.play())).catch(() => undefined);
  } catch {
    // no sound here
  }
  const buzz = BUZZ[name];
  if (buzz && Platform.OS !== 'web') Vibration.vibrate(buzz, loop);
}
export function loop(name: Name) {
  if (looping.has(name)) return;
  looping.add(name);
  start(name, true);
}
export function hush(name: Name) {
  if (!looping.delete(name)) return;
  try {
    players[name]?.pause();
  } catch {
    // was not playing
  }
  if (!looping.size) Vibration.cancel();
}
export function play(name: Name) {
  if (!looping.size) start(name, false);
}
