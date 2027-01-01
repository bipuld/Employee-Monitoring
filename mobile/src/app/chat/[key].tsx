import * as ImagePicker from 'expo-image-picker';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, AppState, FlatList, Image, Linking, Platform, Pressable, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Lift } from '@/components/Lift';
import { Reword } from '@/components/Reword';
import { Speak } from '@/components/Speak';
import { Icon, IconButton, Loading, Trouble, Txt, Who } from '@/components/ui';
import { me } from '@/lib/api';
import { startCall } from '@/lib/calls';
import { markRead, mediaLink, open, react, say, typing, useChats, useMedia, useMessages, useTyping } from '@/lib/chat';
import { toast } from '@/lib/store';
import { useColors } from '@/lib/theme';
import { ago, clock, dayName, isoDay } from '@/lib/time';
import type { ChatMessage } from '@/lib/types';

const SIGNS = ['❤️', '😂', '😮', '😢', '👍', '🙏'];

export default function ChatScreen() {
  const { key } = useLocalSearchParams<{ key: string }>();
  const c = useColors();
  const edge = useSafeAreaInsets();
  const chat = useChats().data?.chats.find((x) => x.key === key);
  const { data, error, refetch, fetchNextPage, hasNextPage, isFetchingNextPage } = useMessages(key);
  const writing = useTyping((s) => s[key]);
  const [text, setText] = useState('');
  const messages = data?.pages.flatMap((p) => p.messages) ?? [];
  const newest = messages.find((m) => m.id && m.sender !== me()?.id)?.id;
  const { got = 0, read = 0 } = data?.pages[0] ?? {};
  useEffect(() => {
    open.chat = key;
    return () => {
      open.chat = null;
    };
  }, [key]);
  const unread = chat?.unread;
  useEffect(() => {
    const now = () => newest && AppState.currentState === 'active' && markRead(key, newest);
    if (unread !== 0) now();
    const sub = AppState.addEventListener('change', now);
    return () => sub.remove();
  }, [key, newest, unread]);

  function send() {
    const words = text.trim();
    if (!words) return;
    setText('');
    void say(key, words);
  }
  async function photo() {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.75 }).catch(() => null);
    const a = r?.assets?.[0];
    if (a) void say(key, '', { uri: a.uri, width: a.width, height: a.height });
  }
  const under = writing ? `${writing} is writing` : !chat ? '' : chat.kind === 'team' ? `${chat.people} people` : chat.online ? 'Online' : chat.last_seen ? `Last here ${ago(chat.last_seen)}` : chat.role;
  return (
    <Lift style={{ flex: 1 }} offset={edge.top + 44}>{(lifted) => <>
      <Stack.Screen
        options={{
          headerTitle: () => <View><Txt weight={600} size={17} numberOfLines={1}>{chat?.name ?? ''}</Txt><Txt size={13} tone={writing ? 'good' : 'soft'}>{under}</Txt></View>,
          headerRight: () => <View style={{ flexDirection: 'row' }}><IconButton icon="phone-outline" label="Call" onPress={() => void startCall(key, false)} /><IconButton icon="video-outline" label="Video call" onPress={() => void startCall(key, true)} /></View>,
        }}
      />
      {error && !data ? <Trouble retry={() => void refetch()} /> : !data ? <Loading /> : (
        <FlatList
          inverted data={messages} keyExtractor={(m) => m.client_id} style={{ flex: 1 }} contentContainerStyle={{ padding: 14, gap: 4, flexGrow: 1 }} keyboardShouldPersistTaps="handled"
          onEndReached={() => hasNextPage && !isFetchingNextPage && void fetchNextPage()} ListFooterComponent={isFetchingNextPage ? <ActivityIndicator color={c.soft} /> : undefined}
          renderItem={({ item, index }) => <Bubble m={item} before={messages[index + 1]} team={chat?.kind === 'team'} tick={item.id <= read ? 'read' : item.id <= got ? 'got' : 'sent'} />}
        />
      )}
      {text.trim().length > 2 && <View style={{ paddingHorizontal: 10, paddingTop: 8, backgroundColor: c.card }}><Reword text={text} change={(words) => setText(words.slice(0, 4000))} /></View>}
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6, padding: 10, paddingBottom: (lifted ? 0 : edge.bottom) + 10, borderTopWidth: 1, borderColor: c.line, backgroundColor: c.card }}>
        <IconButton icon="image-outline" label="Send a photo" onPress={() => void photo()} />
        <TextInput
          accessibilityLabel="Message" placeholder="Write a message" placeholderTextColor={c.soft} multiline maxLength={4000} value={text}
          onChangeText={(v) => { setText(v); if (v) typing(key); }}
          onKeyPress={(e) => { if (Platform.OS === 'web' && e.nativeEvent.key === 'Enter' && !(e as unknown as KeyboardEvent).shiftKey) { e.preventDefault(); send(); } }}
          style={{ flex: 1, minWidth: 0, minHeight: 44, maxHeight: 130, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 11, backgroundColor: c.lift, color: c.ink, fontFamily: 'Onest400', fontSize: 16, outlineWidth: 0 }}
        />
        <Speak label="Speak instead of typing" done={(said) => setText((old) => `${old.trim()} ${said}`.trim().slice(0, 4000))} />
        <IconButton icon="send" label="Send" color={c.onSun} back={c.sun} onPress={send} />
      </View>
    </>}</Lift>
  );
}

function Bubble({ m, before, team, tick }: { m: ChatMessage; before?: ChatMessage; team?: boolean; tick: 'sent' | 'got' | 'read' }) {
  const c = useColors();
  const [pick, setPick] = useState(false);
  const mine = m.sender === me()?.id;
  const at = new Date(m.created_at);
  const newDay = !before || isoDay(new Date(before.created_at)) !== isoDay(at);
  const first = newDay || before?.sender !== m.sender;
  const own = m.reactions.find((r) => r.user === me()?.id)?.sign;
  const signs = [...new Set(m.reactions.map((r) => r.sign))];
  const front = mine ? c.onSun : c.ink;
  return (
    <View style={{ gap: 4 }}>
      {newDay && <Txt size={13} weight={600} tone="soft" style={{ alignSelf: 'center', marginVertical: 12 }}>{dayName(at)}</Txt>}
      <View style={{ flexDirection: 'row', justifyContent: mine ? 'flex-end' : 'flex-start', gap: 8, marginTop: first ? 6 : 0, marginBottom: signs.length ? 12 : 0 }}>
        {team && !mine && <View style={{ width: 30 }}>{first && <Who id={m.sender} name={m.sender_name} size={30} />}</View>}
        <Pressable accessibilityHint="Hold to react" onLongPress={() => m.id && setPick(!pick)} onPress={() => { if (m.local === 'failed') void say(m.chat, m.text, m.uri ? { uri: m.uri, width: m.media_width, height: m.media_height } : undefined, m); else setPick(false); }} style={{ maxWidth: '80%', borderRadius: 20, borderBottomRightRadius: mine ? 6 : 20, borderBottomLeftRadius: mine ? 20 : 6, paddingHorizontal: 13, paddingVertical: 8, backgroundColor: mine ? '#FFDC7A' : c.card, borderWidth: mine ? 0 : 1, borderColor: c.line }}>
          {team && !mine && first && <Txt size={13} weight={600} tone="soft">{m.sender_name}</Txt>}
          {m.media === 'photo' ? <Photo m={m} /> : m.media ? <OtherFile m={m} color={front} /> : null}
          {!!m.text && <Txt size={16} color={front} selectable>{m.text}</Txt>}
          <View style={{ flexDirection: 'row', alignSelf: 'flex-end', alignItems: 'center', gap: 4 }}>
            <Txt size={11.5} color={mine ? '#5C4A12' : c.soft}>{m.local === 'failed' ? `${m.problem}. Tap to try again` : clock(at)}</Txt>
            {mine && m.local !== 'failed' && <Icon name={m.local === 'sending' ? 'clock-outline' : tick === 'sent' ? 'check' : 'check-all'} size={15} color={tick === 'read' && !m.local ? '#1F4FBF' : '#5C4A12'} />}
          </View>
          {signs.length > 0 && <View style={{ position: 'absolute', bottom: -13, right: mine ? undefined : 8, left: mine ? 8 : undefined, flexDirection: 'row', backgroundColor: c.card, borderRadius: 12, borderWidth: 1, borderColor: c.line, paddingHorizontal: 6 }}><Txt size={13}>{`${signs.join('')}${m.reactions.length > 1 ? ` ${m.reactions.length}` : ''}`}</Txt></View>}
        </Pressable>
      </View>
      {pick && (
        <View style={{ flexDirection: 'row', alignSelf: mine ? 'flex-end' : 'flex-start', backgroundColor: c.card, borderRadius: 24, borderWidth: 1, borderColor: c.line, padding: 4 }}>
          {SIGNS.map((sign) => <Pressable key={sign} accessibilityRole="button" accessibilityState={{ selected: sign === own }} accessibilityLabel={`React with ${sign}`} onPress={() => { setPick(false); void react(m, sign === own ? '' : sign); }} style={{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: sign === own ? c.sunSoft : undefined }}><Txt size={23}>{sign}</Txt></Pressable>)}
        </View>
      )}
    </View>
  );
}
function Photo({ m }: { m: ChatMessage }) {
  const { data } = useMedia(m);
  const width = 230;
  const height = m.media_width ? Math.min(320, Math.max(110, (width * m.media_height) / m.media_width)) : 230;
  const uri = m.uri ?? data;
  return uri ? <Image accessibilityLabel={`Photo from ${m.sender_name}`} source={{ uri }} style={{ width, height, borderRadius: 13, marginVertical: 4 }} /> : <View style={{ width, height }} />;
}
/** Open videos and files in an external app. */
const OtherFile = ({ m, color }: { m: ChatMessage; color: string }) => (
  <Pressable accessibilityRole="button" onPress={() => void mediaLink(m.id).then(Linking.openURL).catch(() => toast({ title: 'This file could not be opened', tone: 'bad' }))} style={{ flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 6 }}>
    <Icon name={m.media === 'video' ? 'play-circle-outline' : 'file-outline'} size={27} color={color} /><Txt weight={600} color={color} style={{ flexShrink: 1 }}>{m.media_name || (m.media === 'video' ? 'Video' : 'File')}</Txt>
  </Pressable>
);
