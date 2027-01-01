import { useMutation } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Share } from 'react-native';

import { fieldOf } from '@/components/Door';
import { DESK_ICON } from '@/components/Task';
import { Body, Button, Field, Select, Txt, Wrong } from '@/components/ui';
import { account, me, post, problem } from '@/lib/api';
import { again, useDesks } from '@/lib/queries';
import type { Invitation, Role } from '@/lib/types';

export default function Invite() {
  // Owners can assign any role, IT managers only non-manager roles.
  const roles = useDesks().data?.filter((r) => me()?.role === 'owner' || !r.fixed) ?? [];
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [chosen, setRole] = useState<Role>('');
  const role = chosen || (roles.find((r) => !r.fixed) ?? roles[0])?.value || '';
  const go = useMutation({ mutationFn: () => post<Invitation>('/api/invitations/', { name, email: email.trim(), phone: account(phone), role, language: 'en' }), onSuccess: () => again('invitations') });
  const e = (field: string) => fieldOf(go.error, field);
  if (go.data) {
    const { link } = go.data;
    return (
      <Body>
        <Txt size={24} weight={800}>{link ? 'Pass this link on' : 'Invitation sent'}</Txt>
        <Txt>{link ? `Email is not set up on this server yet. Send this link to ${go.data.name} yourself. It works once, for 72 hours.` : `${go.data.name} gets an email at ${go.data.email}. The link in it works once, for 72 hours.`}</Txt>
        {link && <Txt size={14} selectable tone="soft">{link}</Txt>}
        {link && <Button kind="main" icon="share-variant-outline" title="Share the link" onPress={() => void Share.share({ message: link }).catch(() => undefined)} />}
        <Button title="Finish" onPress={() => router.back()} />
      </Body>
    );
  }
  return (
    <Body gap={16}>
      <Field label="Name" value={name} onChangeText={setName} maxLength={100} error={e('name')} />
      <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" error={e('email')} />
      <Field label="Phone number, if you know it" value={phone} onChangeText={setPhone} keyboardType="phone-pad" error={e('phone')} />
      <Select label="Role" value={role} onChange={setRole} options={roles.map((r) => ({ value: r.value as Role, label: r.label, icon: DESK_ICON[r.value] ?? 'account-group-outline' }))} />
      <Txt size={13.5} tone="soft">{`The role is their department.${me()?.role === 'owner' ? ` ${roles.find((r) => r.fixed)?.label ?? 'The manager department'} also sees the overview and can invite.` : ''}`}</Txt>
      {!!e('role') && <Wrong>{e('role')}</Wrong>}
      {go.isError && !['name', 'email', 'phone', 'role'].some(e) && <Wrong>{problem(go.error)}</Wrong>}
      <Button kind="main" title="Send invitation" busy={go.isPending} disabled={!name || !email || !role} onPress={() => go.mutate()} />
    </Body>
  );
}
