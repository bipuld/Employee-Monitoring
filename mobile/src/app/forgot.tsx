import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

import { fieldOf } from '@/components/Door';
import { Body, Button, Field, Txt, Wrong } from '@/components/ui';
import { open, problem, startSession, type Signed } from '@/lib/api';

/** Password reset in three steps: account, code, new password. */
export default function Forgot() {
  const [step, setStep] = useState<'account' | 'code' | 'password'>('account');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const ask = useMutation({ mutationFn: () => open('/api/auth/forgot/', { username: name.trim() }), onSuccess: () => setStep('code') });
  const check = useMutation({
    mutationFn: () => open<{ ticket: string }>('/api/auth/reset/code/', { username: name.trim(), code: code.trim() }),
    onSuccess: () => setStep('password'),
  });
  const save = useMutation({
    mutationFn: () => open<Signed>('/api/auth/reset/', { ticket: check.data?.ticket, password }),
    onSuccess: startSession,
  });
  const again = () => {
    check.reset();
    save.reset();
    setCode('');
    setStep('account');
  };
  if (step === 'account')
    return (
      <Body>
        <Txt tone="soft">Step 1 of 3. We send a 6-digit code to your email.</Txt>
        <Field key="name" label="Username or email" value={name} onChangeText={setName} autoCapitalize="none" autoComplete="username" />
        {ask.isError && <Wrong>{problem(ask.error)}</Wrong>}
        <Button kind="main" title="Send code" disabled={!name.trim()} busy={ask.isPending} onPress={() => ask.mutate()} />
      </Body>
    );
  if (step === 'code')
    return (
      <Body>
        <Txt tone="soft">Step 2 of 3. If this account has a confirmed email, the code is on its way. It works for 10 minutes. Look in the spam folder too. A code from your authenticator app also works.</Txt>
        <Field key="code" label="Code" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" error={fieldOf(check.error, 'code')} />
        {check.isError && !fieldOf(check.error, 'code') && <Wrong>{problem(check.error)}</Wrong>}
        <Button kind="main" title="Check code" disabled={!code.trim()} busy={check.isPending} onPress={() => check.mutate()} />
        <Button small kind="quiet" title="Send another code" onPress={again} />
      </Body>
    );
  return (
    <Body>
      <Txt tone="soft">Step 3 of 3. Choose a new password. Other devices are signed out.</Txt>
      <Field key="password" label="New password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" error={fieldOf(save.error, 'password')} />
      {save.isError && !fieldOf(save.error, 'password') && <Wrong>{problem(save.error)}</Wrong>}
      <Button kind="main" title="Save and sign in" disabled={!password} busy={save.isPending} onPress={() => save.mutate()} />
      <Button small kind="quiet" title="Start again" onPress={again} />
    </Body>
  );
}
