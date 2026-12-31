import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

import { fieldOf } from '@/components/Door';
import { Body, Button, Field, Txt, Wrong } from '@/components/ui';
import { account, open, problem, startSession, type Signed } from '@/lib/api';

export default function Forgot() {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const ask = useMutation({ mutationFn: () => open('/api/auth/forgot/', { phone: account(phone) }) });
  const go = useMutation({ mutationFn: () => open<Signed>('/api/auth/reset/', { phone: account(phone), code: code.trim(), password }), onSuccess: startSession });
  const e = (field: string) => fieldOf(go.error, field);
  if (!ask.isSuccess)
    return (
      <Body>
        <Txt tone="soft">We send a code to your email. If you linked an authenticator app, its code works too.</Txt>
        <Field label="Phone number or email" value={phone} onChangeText={setPhone} autoCapitalize="none" autoComplete="username" />
        {ask.isError && <Wrong>{problem(ask.error)}</Wrong>}
        <Button kind="main" title="Continue" disabled={!phone} busy={ask.isPending} onPress={() => ask.mutate()} />
      </Body>
    );
  return (
    <Body>
      <Txt tone="soft">If the account has a proven email, a code is on its way. No email? Use the code of your authenticator app, or ask the person who runs the server.</Txt>
      <Field label="Code" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" error={e('code')} />
      <Field label="New password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" error={e('password')} />
      {go.isError && !e('code') && !e('password') && <Wrong>{problem(go.error)}</Wrong>}
      <Button kind="main" title="Save and sign in" busy={go.isPending} onPress={() => go.mutate()} />
      <Button small kind="quiet" title="Send another code" onPress={() => ask.reset()} />
    </Body>
  );
}
