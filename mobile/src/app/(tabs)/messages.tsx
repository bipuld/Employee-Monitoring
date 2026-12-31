import { router } from 'expo-router';
import { Pressable, View } from 'react-native';

import { Top } from '@/components/Top';
import { Body, Button, Empty, Face, Icon, Loading, Trouble, Txt, Who } from '@/components/ui';
import { me } from '@/lib/api';
import { answer, onCall, useCall } from '@/lib/calls';
import { useChats, useTyping } from '@/lib/chat';
import { useColors } from '@/lib/theme';
import { ago } from '@/lib/time';

export default function Messages() {
  const c = useColors();
  const { data, error, refetch } = useChats();
  const typing = useTyping();
  const group = useCall((s) => s.group);
  const busy = useCall((s) => !!s.call);
  return (
    <View style={{ flex: 1 }}>
      <Top title="Messages" />
      <Body refresh={refetch} gap={14}>
        {group && !busy && !group.members.includes(me()?.id ?? 0) && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 18, backgroundColor: c.sunSoft }}>
            <Icon name="phone-in-talk" size={23} /><Txt weight={600} style={{ flex: 1 }}>{`Team call, ${group.members.length} inside`}</Txt>
            <Button small kind="main" title="Join" onPress={() => { useCall.setState({ call: group }); onCall(group); void answer(); }} />
          </View>
        )}
        {error && !data ? <Trouble retry={() => void refetch()} /> : !data ? <Loading /> : !data.chats.length ? <Empty icon="message-outline" title="No one to write to yet" /> : (
          <View style={{ borderRadius: 18, borderWidth: 1, borderColor: c.line, backgroundColor: c.card, overflow: 'hidden' }}>
            {data.chats.map((chat, i) => {
              const last = chat.last;
              const words = last ? `${last.sender === me()?.id ? 'You: ' : chat.kind === 'team' ? `${last.sender_name.split(' ')[0]}: ` : ''}${last.text || { photo: 'Photo', video: 'Video', file: last.media_name || 'File', '': '' }[last.media]}` : chat.kind === 'team' ? `Everyone, ${chat.people} people` : chat.role;
              return (
                <Pressable key={chat.key} accessibilityRole="button" accessibilityLabel={`${chat.name}${chat.unread ? `, ${chat.unread} new` : ''}`} onPress={() => router.push({ pathname: '/chat/[key]', params: { key: chat.key } })} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 13, padding: 13, backgroundColor: pressed ? c.lift : 'transparent', borderBottomWidth: i < data.chats.length - 1 ? 1 : 0, borderColor: c.line })}>
                  {chat.kind === 'team' ? <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: '#14171A', alignItems: 'center', justifyContent: 'center' }}><Icon name="account-group" size={25} color="#F5B301" /></View> : chat.person ? <Who id={chat.person} name={chat.name} size={48} dot /> : <Face name={chat.name} size={48} />}
                  <View style={{ flex: 1 }}>
                    <Txt weight={600} size={16} numberOfLines={1}>{chat.name}</Txt>
                    <Txt size={14.5} tone={typing[chat.key] ? 'good' : chat.unread ? 'ink' : 'soft'} weight={chat.unread ? 600 : 400} numberOfLines={1}>{typing[chat.key] ? `${typing[chat.key]} is writing` : words}</Txt>
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 5 }}>
                    {last && <Txt size={12.5} tone="soft">{ago(last.created_at)}</Txt>}
                    {chat.unread > 0 && <View style={{ minWidth: 23, height: 23, borderRadius: 12, paddingHorizontal: 6, backgroundColor: c.sun, alignItems: 'center', justifyContent: 'center' }}><Txt size={13} weight={600} color={c.onSun}>{String(chat.unread)}</Txt></View>}
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </Body>
    </View>
  );
}
