import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { api, problem } from '@/lib/api';
import { useCall } from '@/lib/calls';
import { taskOf, useAiState } from '@/lib/queries';
import { recording } from '@/lib/sounds';
import { toast } from '@/lib/store';
import { useColors } from '@/lib/theme';
import type { Draft, TaskInput } from '@/lib/types';
import { Button, Icon, IconButton, Txt, s } from './ui';

const LONGEST = 60; // seconds
const SOUND = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 64000 };
const wrong = (title: string) => toast({ title, tone: 'bad' });
const upload = async <T,>(path: string, uri: string) => api<T>(path, { method: 'POST', raw: await (await fetch(uri)).blob() });

/** Microphone button: press, speak, press again. `names`: the speech can name colleagues. */
export function Speak({ done, names, label = 'Speak' }: { done: (text: string) => unknown; names?: boolean; label?: string }) {
  const on = useAiState()?.voice;
  return on ? <Microphone done={done} names={names} label={label} /> : null;
}

function Microphone({ done, names, label }: { done: (text: string) => unknown; names?: boolean; label: string }) {
  const c = useColors();
  const recorder = useAudioRecorder(SOUND);
  const [state, setState] = useState<'' | 'asking' | 'on' | 'reading'>('');
  const [seconds, setSeconds] = useState(0);
  const here = useRef(true);
  const ending = useRef(false);
  const latest = useRef(done);
  useEffect(() => { latest.current = done; });
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);

  const finish = useCallback(async () => {
    if (ending.current) return;
    ending.current = true;
    try {
      await recorder.stop(); // before the sound settings change back, which cuts a recording off
      if (!here.current) return;
      setState('reading');
      if (!recorder.uri) throw new Error('nothing recorded');
      const { text } = await upload<{ text: string }>(`/api/ai/voice/${names ? '?task=1' : ''}`, recorder.uri);
      if (here.current) await latest.current(text);
    } catch (e) {
      if (here.current) wrong(problem(e));
    }
    if (here.current) setState('');
  }, [recorder, names]);

  useEffect(() => {
    if (state !== 'on') return;
    const began = Date.now();
    const timer = setInterval(() => {
      const passed = Math.floor((Date.now() - began) / 1000);
      setSeconds(passed);
      if (passed >= LONGEST) void finish();
    }, 250);
    return () => {
      clearInterval(timer);
      // Also when the screen is left: the hook ends the recording itself, and sounds may play again.
      recording.on = false;
      void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: false }).catch(() => undefined);
    };
  }, [state, finish]);

  async function start() {
    if (useCall.getState().call) return wrong('Finish the call first.');
    ending.current = false;
    setSeconds(0);
    setState('asking');
    try {
      const { granted } = await requestRecordingPermissionsAsync();
      if (!granted) {
        wrong('Allow the microphone for this app in the settings of your phone.');
        return setState('');
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      if (!here.current) return;
      recording.on = true;
      recorder.record();
      setState('on');
    } catch {
      wrong('The microphone did not start. Try again.');
      if (here.current) setState('');
    }
  }
  if (state === 'asking' || state === 'reading') return <View style={{ width: 44, height: 44, justifyContent: 'center' }}><ActivityIndicator accessibilityLabel={state === 'reading' ? 'Writing down what you said' : 'Starting the microphone'} color={c.soft} /></View>;
  if (!state) return <IconButton icon="microphone-outline" label={label} onPress={() => void start()} />;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Stop and use what I said" hitSlop={4} onPress={() => void finish()} style={{ height: 44, borderRadius: 22, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#BF2C26' }}>
      <Icon name="stop" size={20} color="#FFFFFF" />
      <Txt size={14} weight={600} color="#FFFFFF" style={{ fontVariant: ['tabular-nums'] }}>{`0:${String(Math.min(seconds, 59)).padStart(2, '0')}`}</Txt>
    </Pressable>
  );
}

/** Camera button: a task prepared from a photo. */
export function PhotoTask({ done }: { done: (task: Partial<TaskInput>) => void }) {
  const c = useColors();
  const edge = useSafeAreaInsets();
  const on = useAiState()?.photo;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  async function read(camera: boolean) {
    try {
      if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) return wrong('Allow the camera for this app in the settings of your phone.');
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1 };
      const photo = (await (camera ? ImagePicker.launchCameraAsync(options) : ImagePicker.launchImageLibraryAsync(options))).assets?.[0];
      if (!photo) return;
      setBusy(true);
      const job = ImageManipulator.manipulate(photo.uri);
      if (Math.max(photo.width, photo.height) > 2000) job.resize(photo.width > photo.height ? { width: 2000 } : { height: 2000 });
      const small = await (await job.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
      const draft = await upload<Draft>('/api/ai/photo/', small.uri);
      setOpen(false);
      done(taskOf(draft));
    } catch (e) {
      wrong(problem(e));
      setOpen(false); // the message is behind this sheet
    } finally {
      setBusy(false);
    }
  }
  const close = () => { if (!busy) setOpen(false); };
  if (!on) return null;
  return (
    <>
      <IconButton icon="camera-outline" label="Task from a photo" onPress={() => setOpen(true)} />
      <Modal visible={open} transparent animationType="slide" onRequestClose={close}>
        <Pressable accessibilityLabel="Close" style={s.shade} onPress={close} />
        <View style={[s.sheet, { backgroundColor: c.card, padding: 18, paddingBottom: edge.bottom + 18, gap: 14 }]}>
          <Txt weight={800} size={20}>Task from a photo</Txt>
          <Txt>Use a photo of a ticket, a letter, a note or a screenshot. The names, dates and times in it are filled in, and you check them before you save.</Txt>
          <View style={{ backgroundColor: c.sunSoft, borderRadius: 14, padding: 13, gap: 3 }}>
            <Txt weight={600}>No passports, identity cards or bank cards.</Txt>
            <Txt size={14}>The photo is sent to the AI service to be read. It is not kept here.</Txt>
          </View>
          {busy ? <View style={{ paddingVertical: 24, gap: 8 }}><ActivityIndicator color={c.soft} /><Txt tone="soft" style={{ textAlign: 'center' }}>Reading the photo</Txt></View> : (
            <>
              <Button kind="main" icon="camera-outline" title="Take a photo" onPress={() => void read(true)} />
              <Button icon="image-outline" title="Choose a photo" onPress={() => void read(false)} />
            </>
          )}
        </View>
      </Modal>
    </>
  );
}
