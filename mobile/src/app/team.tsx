import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { View } from 'react-native';

import { Body, Button, Card, IconButton, Loading, Section, Trouble, Txt, Who } from '@/components/ui';
import { api, me } from '@/lib/api';
import { startCall } from '@/lib/calls';
import { usePeople } from '@/lib/queries';
import { ago } from '@/lib/time';
import type { Invitation } from '@/lib/types';

export default function Team() {
  const user = me()!;
  const { data, error, refetch } = usePeople();
  const waiting = useQuery({ queryKey: ['invitations'], enabled: user.manages, queryFn: () => api<Invitation[]>('/api/invitations/') }).data ?? [];
  return (
    <Body refresh={refetch}>
      {user.manages && <Button kind="main" icon="account-plus-outline" title="Invite someone" onPress={() => router.push('/invite')} />}
      {waiting.length > 0 && (
        <Section title="Invited, not joined yet">
          <Card>{waiting.map((i) => <View key={i.id}><Txt weight={600}>{i.name}</Txt><Txt size={14} tone="soft">{`${i.role_name}, ${i.email}`}</Txt></View>)}</Card>
        </Section>
      )}
      {error && !data ? <Trouble retry={() => void refetch()} /> : !data ? <Loading /> : (
        <Card>
          {data.filter((p) => p.active).map((p) => (
            <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Who id={p.id} name={p.name} size={46} dot />
              <View style={{ flex: 1 }}>
                <Txt weight={600}>{p.id === user.id ? `${p.name} (you)` : p.name}</Txt>
                <Txt size={14} tone="soft">{p.role_name}</Txt>
                <Txt size={13} tone="soft" numberOfLines={1}>{p.about || (p.online ? 'Online' : p.last_seen ? `Last here ${ago(p.last_seen)}` : 'Not here yet')}</Txt>
              </View>
              {p.id !== user.id && (
                <View style={{ flexDirection: 'row' }}>
                  <IconButton size={40} icon="playlist-plus" label={`Give ${p.name} a task`} onPress={() => router.push({ pathname: '/task/form', params: { person: String(p.id) } })} />
                  <IconButton size={40} icon="message-outline" label={`Write to ${p.name}`} onPress={() => router.push({ pathname: '/chat/[key]', params: { key: `direct-${p.id}` } })} />
                  <IconButton size={40} icon="phone-outline" label={`Call ${p.name}`} onPress={() => void startCall(`direct-${p.id}`, false)} />
                </View>
              )}
            </View>
          ))}
        </Card>
      )}
      {user.manages && <Txt size={14} tone="soft">Change roles and close accounts in the portal, on a computer.</Txt>}
    </Body>
  );
}
