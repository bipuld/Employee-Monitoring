import { useMutation } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';

import { fieldOf } from '@/components/Door';
import { Body, Button, Field, Txt, Wrong } from '@/components/ui';
import { account, open, problem, startSession, useSession, type Signed } from '@/lib/api';
import { canChoose, chooseServer } from '@/lib/config';

interface Invited { company: string; role: string; name: string; email: string; phone: string; role_name: string }

/** The person pastes the link from the email. It holds the address of the server and the key. */
export default function Join() {
  const user = useSession((s) => s.user);
  const [link, setLink] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const token = link.trim().split('#')[1] ?? '';
  const look = useMutation({
    mutationFn: async () => {
      const server = link.trim().match(/^https?:\/\/[^/]+/)?.[0];
      if (server && canChoose) await chooseServer(server);
      return open<Invited>('/api/auth/invitation/', { token });
    },
    onSuccess: (i) => { setName(i.name); setPhone(i.phone); },
  });
  const go = useMutation({ mutationFn: () => open<Signed>('/api/auth/join/', { token, name, phone: account(phone), password, ...(look.data?.role === 'owner' && { username: username.trim() }) }), onSuccess: async (r) => { await startSession(r); router.replace('/'); } });
  const e = (field: string) => fieldOf(go.error, field);
  if (user) return <Body><Txt>{`${user.name} is signed in on this phone. Sign out in Settings first.`}</Txt></Body>;
  if (!look.data)
    return (
      <Body>
        <Txt tone="soft">Copy the whole link from your invitation email and paste it here.</Txt>
        <Field label="Invitation link" value={link} onChangeText={setLink} autoCapitalize="none" autoCorrect={false} multiline placeholder="https://…/join#…" />
        {look.isError && <Wrong>{problem(look.error)}</Wrong>}
        <Button kind="main" title="Continue" disabled={!token} busy={look.isPending} onPress={() => look.mutate()} />
      </Body>
    );
  return (
    <Body>
      <Txt size={26} weight={800}>{`Join ${look.data.company}`}</Txt>
      <Txt tone="soft">{`You were invited as ${look.data.role_name} (${look.data.email}).`}</Txt>
      <Field label="Your name" value={name} onChangeText={setName} autoComplete="name" error={e('name')} />
      {look.data.role === 'owner'
        ? <Field label="Username" value={username} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} autoComplete="username" maxLength={30} hint="Owners sign in with it." error={e('username')} />
        : <Txt>{`You sign in with ${look.data.email}.`}</Txt>}
      <Field label="Phone number, if you like" value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" error={e('phone')} />
      <Field label="Choose a password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" error={e('password')} />
      {go.isError && !['name', 'username', 'phone', 'password'].some(e) && <Wrong>{problem(go.error)}</Wrong>}
      <Button kind="main" title="Join the team" busy={go.isPending} onPress={() => go.mutate()} />
    </Body>
  );
}
