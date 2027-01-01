import { useMutation } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { fieldOf } from '@/components/Door';
import { Body, Button, Card, Face, Field, Logo, Pick, Section, Select, SwitchRow, Txt, Wrong } from '@/components/ui';
import { api, clearSession, post, problem, refreshToken, setUser, startSession, useSession, type Signed } from '@/lib/api';
import { unregisterPush } from '@/lib/push';
import { hush, loop } from '@/lib/sounds';
import { toast } from '@/lib/store';
import { setLook, useLook, type Look } from '@/lib/theme';
import { getUpdate, useUpdate, version } from '@/lib/update';
import type { User } from '@/lib/types';

const GROUPS = [['tasks', 'Tasks', 'New, changed, finished and late'], ['comments', 'Comments', 'On tasks you take part in'], ['people', 'People', 'Missed calls and new colleagues'], ['mail', 'Email', 'New email in your company mailbox'], ['calendar', 'Calendar', 'Festivals, holidays and events']] as const;
const fail = (e: unknown) => toast({ title: problem(e), tone: 'bad' });

export default function Settings() {
  const user = useSession((s) => s.user);
  return user && <Inside user={user} />;
}
function Inside({ user }: { user: User }) {
  const [name, setName] = useState(user.name);
  const [about, setAbout] = useState(user.about);
  const [username, setUsername] = useState(user.username ?? '');
  const owner = user.role === 'owner';
  const [trying, setTrying] = useState(false);
  const look = useLook((s) => s.look);
  const newer = useUpdate((s) => s.newer);
  const patch = useMutation({ mutationFn: (body: Partial<User>) => api<User>('/api/me/', { method: 'PATCH', body }), onSuccess: (u) => { void setUser(u); toast({ title: 'Saved', tone: 'good' }, 2500); }, onError: fail });
  const photo = useMutation({ mutationFn: (b64: string) => api<User>('/api/me/photo/', { method: 'PUT', body: { photo: b64 } }), onSuccess: setUser, onError: fail });
  useEffect(() => {
    if (!trying) return;
    loop('alarm');
    const timer = setTimeout(() => setTrying(false), 6000);
    return () => { clearTimeout(timer); hush('alarm'); };
  }, [trying]);
  async function choose() {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.5, base64: true }).catch(() => null);
    const b64 = r?.assets?.[0]?.base64;
    if (b64) photo.mutate(b64);
  }
  async function leave() {
    await unregisterPush();
    await post('/api/auth/logout/', { refresh: refreshToken() }).catch(() => undefined);
    await clearSession();
  }
  return (
    <Body>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 15 }}>
        <Face name={user.name} photo={user.photo} size={76} />
        <View style={{ flex: 1, gap: 3 }}>
          <Txt size={21} weight={800}>{user.name}</Txt>
          <Txt tone="soft">{`${user.role_name}, ${user.company_name}`}</Txt>
          <Button small kind="plain" icon="camera-outline" title={user.photo ? 'Change photo' : 'Add a photo'} busy={photo.isPending} style={{ alignSelf: 'flex-start', marginTop: 5 }} onPress={() => void choose()} />
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button icon="account-group-outline" title="Team" style={{ flex: 1 }} onPress={() => router.push('/team')} />
        {user.manages && <Button icon="chart-box-outline" title="Overview" style={{ flex: 1 }} onPress={() => router.push('/overview')} />}
      </View>
      <Card>
        <Field label="Name" value={name} onChangeText={setName} />
        {owner ? <Field label="Username" value={username} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} maxLength={30} hint="You sign in with it." error={fieldOf(patch.error, 'username')} /> : <Txt size={14} tone="soft">{`You sign in with ${user.signs_in_with}.`}</Txt>}
        <Field label="About you" value={about} onChangeText={setAbout} maxLength={140} placeholder="On the counter until 5" />
        <Select label="Language of notifications and emails" value={user.language} onChange={(language) => patch.mutate({ language })} options={[{ value: 'en', label: 'English' }, { value: 'ne', label: 'नेपाली' }]} />
        <Button title="Save" busy={patch.isPending} disabled={!name.trim() || (name === user.name && about === user.about && username === (user.username ?? ''))} onPress={() => patch.mutate({ name: name.trim(), about, ...(owner && { username: username.trim() }) })} />
      </Card>
      <Button icon="calendar-month-outline" title="Calendar" onPress={() => router.push('/calendar')} />
      <Button icon="email-outline" title="Company mailbox" onPress={() => router.push('/mail')} />
      <Section title="Alarms and notifications">
        <Card>
          <Button icon={trying ? 'stop' : 'play'} title={trying ? 'Stop' : 'Hear the alarm'} onPress={() => setTrying(!trying)} />
          {GROUPS.map(([id, label, hint]) => <SwitchRow key={id} label={label} hint={hint} on={!user.muted.includes(id)} onChange={(on) => patch.mutate({ muted: on ? user.muted.filter((g) => g !== id) : [...user.muted, id] })} />)}
          <Txt size={13.5} tone="soft">Alarms and calls always ring.</Txt>
        </Card>
      </Section>
      <Section title="Look"><Pick<Look> label="Look" value={look} onChange={setLook} options={[{ value: 'auto', label: 'Like the phone' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} /></Section>
      {owner && <Section title="Company"><Card><View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}><Logo size={54} /><View style={{ flex: 1 }}><Txt weight={600}>{user.company_name}</Txt><Txt size={14} tone="soft">Logo, colour, address, weather and the AI assistant are set in the portal, under Settings.</Txt></View></View></Card></Section>}
      <Password />
      <Button kind="bad" icon="logout" title="Sign out" onPress={() => void leave()} />
      {newer && <Button icon="download" title={`Update to version ${newer.version}`} onPress={() => void getUpdate()} />}
      <Txt size={13} tone="soft" style={{ textAlign: 'center' }}>{`Version ${version}`}</Txt>
    </Body>
  );
}

function Password() {
  const [old, setOld] = useState('');
  const [next, setNext] = useState('');
  const go = useMutation({ mutationFn: () => post<Signed>('/api/auth/change-password/', { old, new: next }), onSuccess: async (r) => { await startSession(r); setOld(''); setNext(''); toast({ title: 'Password changed. Other devices are signed out.', tone: 'good' }); } });
  const e = (f: string) => fieldOf(go.error, f);
  return (
    <Section title="Password">
      <Card>
        <Field label="Current password" value={old} onChangeText={setOld} secureTextEntry autoComplete="current-password" error={e('old')} />
        <Field label="New password" value={next} onChangeText={setNext} secureTextEntry autoComplete="new-password" error={e('password')} />
        {go.isError && !e('old') && !e('password') && <Wrong>{problem(go.error)}</Wrong>}
        <Button title="Change password" disabled={!old || !next} busy={go.isPending} onPress={() => go.mutate()} />
      </Card>
    </Section>
  );
}
