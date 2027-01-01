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
/** While the microphone records, short sounds would be heard in the recording. */
export const recording = { on: false };
/** Vibration pattern, starting with a pause. */
const BUZZ: Partial<Record<Name, number[]>> = { alarm: [0, 900, 500, 900, 1100], ring: [0, 700, 900], notice: [0, 240], note_drop: [0, 120, 90, 160] };

/** Playback errors are ignored. Browsers block audio until the first interaction. */
function start(name: Name, loop: boolean) {
  try {
    const p = (players[name] ??= createAudioPlayer(files[name]));
    // Play in silent mode too, like the system alarm.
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
  if (!looping.size && !recording.on) start(name, false);
}
