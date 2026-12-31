import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

import { fieldOf, useOptions } from '@/components/Door';
import { Body, Button, Field, Select, Txt, Wrong } from '@/components/ui';
import { account, open, problem, startSession, type Signed } from '@/lib/api';
import countries from '@/lib/countries.json';

const FIELDS = ['company_name', 'name', 'username', 'country', 'phone', 'email', 'email_code', 'password'] as const;

export default function Register() {
  const options = useOptions();
  const [v, setV] = useState<Record<(typeof FIELDS)[number], string>>({ company_name: '', name: '', username: '', country: 'NP', phone: '', email: '', email_code: '', password: '' });
  const code = useMutation({ mutationFn: () => open('/api/auth/register/code/', { email: v.email.trim() }) });
  const go = useMutation({
    mutationFn: () => open<Signed>('/api/auth/register/', { ...v, email: v.email.trim(), phone: account(v.phone), time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    onSuccess: startSession,
  });
  const field = (name: (typeof FIELDS)[number]) => ({ value: v[name], onChangeText: (text: string) => setV({ ...v, [name]: text }), error: fieldOf(go.error, name) });
  return (
    <Body gap={16}>
      <Txt tone="soft">You become the owner. You invite everyone else by email.</Txt>
      <Field label="Company name" {...field('company_name')} maxLength={120} />
      <Field label="Your name" {...field('name')} autoComplete="name" />
      <Field label="Username" {...field('username')} autoCapitalize="none" autoCorrect={false} autoComplete="username" maxLength={30} hint="You sign in with it." />
      <Select label="Country" find value={v.country} onChange={(country) => setV({ ...v, country })} options={(countries as string[][]).map(([value, label]) => ({ value, label }))} />
      <Field label="Phone number" {...field('phone')} keyboardType="phone-pad" autoComplete="tel" />
      <Field label="Company email" hint="An address at your own domain also links the mailboxes of your staff." {...field('email')} keyboardType="email-address" autoCapitalize="none" autoComplete="email" error={fieldOf(go.error, 'email') ?? fieldOf(code.error, 'email')} />
      {options?.email && (
        <>
          <Button small title={code.isSuccess ? 'Send another code' : 'Send me a code'} disabled={!v.email.includes('@')} busy={code.isPending} onPress={() => code.mutate()} />
          <Field label="Code from the email" {...field('email_code')} keyboardType="number-pad" autoComplete="one-time-code" />
        </>
      )}
      <Field label="Password" {...field('password')} secureTextEntry autoComplete="new-password" />
      {go.isError && !FIELDS.some((f) => fieldOf(go.error, f)) && <Wrong>{problem(go.error)}</Wrong>}
      <Button kind="main" title="Create company" busy={go.isPending} onPress={() => go.mutate()} />
    </Body>
  );
}
