import { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { me } from '@/lib/api';
import { answer, decline, hangUp, useCall } from '@/lib/calls';
import { API_URL } from '@/lib/config';
import { useLock } from '@/lib/lock';
import { usePerson } from '@/lib/queries';
import { CallFrame } from './CallFrame';
import { Face, Icon, IconButton, Txt, type IconName } from './ui';

const WORDS = {
  connecting: 'Connecting', again: 'Connecting again', failed: 'The connection failed', denied: 'Allow the microphone in the settings of your phone to talk.',
  insecure: 'The browser gives the microphone only at https or localhost.', weak: 'Weak connection', mic: 'Microphone', cam: 'Camera', flip: 'Turn camera',
  end: 'End call', waiting: 'Waiting for the others', people: '{n} people',
};

/** Incoming and active calls, shown above all screens. Can be minimised. */
export function CallLayer() {
  const { call, setup, inside, small: made } = useCall();
  const locked = useLock((l) => l.locked);
  const small = made && !locked; // behind it is the app, which a locked phone must not show
  const edge = useSafeAreaInsets();
  const other = usePerson(call?.person);
  const starter = usePerson(call?.caller);
  const title = call?.group ? 'Team call' : call?.name ?? '';
  const photo = other?.photo ?? '';
  const start = useMemo(
    () => (setup ? { ...setup, name: title, photo, base: API_URL, top: edge.top, bottom: edge.bottom, text: WORDS } : null),
    [setup, title, photo, edge.top, edge.bottom],
  );
  if (!call) return null;
  const talking = inside && !!start;
  const mine = call.caller === me()?.id;
  return (
    <View accessibilityViewIsModal={!small} style={talking && small ? [s.small, { top: edge.top + 66 }] : s.full}>
      {/* Loaded while it still rings, so the two are connected sooner after answering. */}
      <View style={talking ? { flex: 1 } : s.hidden}><CallFrame key={call.id} call={call.id} video={call.video} start={start} warm={mine && !call.group} /></View>
      {talking && locked ? null : talking ? (
        <View style={small ? { position: 'absolute', left: 4, bottom: 4 } : { position: 'absolute', left: 12, top: edge.top + 10 }}>
          <IconButton icon={small ? 'arrow-expand' : 'arrow-collapse'} label={small ? 'Make the call larger' : 'Make the call smaller'} color="#FFFFFF" back="rgba(0,0,0,0.45)" size={small ? 36 : 42} onPress={() => useCall.setState({ small: !small })} />
        </View>
      ) : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'space-between', paddingTop: edge.top + 90, paddingBottom: edge.bottom + 56 }}>
          <View style={{ alignItems: 'center', gap: 10 }}>
            <Face name={title} photo={call.group ? starter?.photo : photo} size={132} />
            <Txt size={32} weight={800} color="#FFFFFF" style={{ marginTop: 18, textAlign: 'center' }}>{title}</Txt>
            <Txt size={17} color="#B7BFC7" style={{ textAlign: 'center' }}>
              {(inside ? 'Connecting' : mine ? 'Calling' : `${call.video ? 'Video' : 'Voice'} call`) + (call.group && !mine && starter ? ` from ${starter.name}, ${call.members.length} inside` : '')}
            </Txt>
          </View>
          <View style={{ flexDirection: 'row', gap: 76 }}>
            {mine || inside ? <Round icon="phone-hangup" label="Cancel" back="#E5423B" onPress={() => void hangUp()} /> : (
              <>
                <Round icon="phone-hangup" label="Decline" back="#E5423B" onPress={() => void decline()} />
                <Round icon={call.video ? 'video' : 'phone'} label="Answer" back="#1FA85C" onPress={() => void answer()} />
              </>
            )}
          </View>
        </View>
      )}
    </View>
  );
}
const Round = ({ icon, label, back, onPress }: { icon: IconName; label: string; back: string; onPress: () => void }) => (
  <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={{ alignItems: 'center', gap: 10 }}>
    <View style={{ width: 74, height: 74, borderRadius: 37, backgroundColor: back, alignItems: 'center', justifyContent: 'center' }}><Icon name={icon} size={33} color="#FFFFFF" /></View>
    <Txt weight={600} color="#FFFFFF">{label}</Txt>
  </Pressable>
);
const s = StyleSheet.create({
  full: { ...StyleSheet.absoluteFill, backgroundColor: '#0D0F11', zIndex: 50 },
  small: { position: 'absolute', right: 12, width: 132, height: 190, borderRadius: 20, overflow: 'hidden', backgroundColor: '#0D0F11', zIndex: 50 },
  hidden: { position: 'absolute', width: 2, height: 2, opacity: 0 },
});
