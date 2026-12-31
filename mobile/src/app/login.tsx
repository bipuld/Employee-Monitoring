import { useMutation } from '@tanstack/react-query';
import { StatusBar } from 'expo-status-bar';
import { router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, Field, Mark, Txt, Wrong } from '@/components/ui';
import { ApiError, open, problem, startSession, type Signed } from '@/lib/api';
import { API_URL, canChoose, chooseServer } from '@/lib/config';
import { useColors } from '@/lib/theme';

export default function Login() {
  const c = useColors();
  const edge = useSafeAreaInsets();
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [server, setServer] = useState(false);
  const go = useMutation({ mutationFn: () => open<Signed>('/api/auth/login/', { username: phone.trim(), password }), onSuccess: startSession });
  const unreachable = go.error instanceof ApiError && go.error.status === 0;
  const wrong = go.error instanceof ApiError && go.error.status === 401;
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: '#16294F' }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <StatusBar style="light" />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>
        <View style={{ paddingTop: edge.top + 26, paddingHorizontal: 24, paddingBottom: 26 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}><Mark size={38} /><Txt size={21} weight={800} color="#FFFFFF">Staff Management System</Txt></View>
          <Txt size={54} weight={800} color="#FFFFFF" style={{ lineHeight: 56, marginTop: 30, marginBottom: 14 }}>{'Your team,\nin one place'}</Txt>
          <Txt size={18} color="#D5DAE0">Work, given to the right person, at the right time.</Txt>
        </View>
        <View style={{ flex: 1, backgroundColor: c.page, borderTopLeftRadius: 30, borderTopRightRadius: 30, padding: 24, paddingBottom: edge.bottom + 24 }}>
          <View style={{ gap: 16, width: '100%', maxWidth: 460, alignSelf: 'center' }}>
            <Field label="Username or email" hint="Owners use their username. Staff use their email address." value={phone} onChangeText={setPhone} autoCapitalize="none" autoCorrect={false} autoComplete="username" textContentType="username" />
            <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" textContentType="password" onSubmitEditing={() => go.mutate()} returnKeyType="go" />
            {go.isError && <Wrong>{wrong ? 'The username, the email or the password is wrong. Owners sign in with a username, staff with their email.' : problem(go.error)}</Wrong>}
            <Button kind="main" title="Sign in" busy={go.isPending} disabled={!phone || !password} onPress={() => go.mutate()} />
            <Button icon="email-open-outline" title="I have an invitation" onPress={() => router.push('/join')} />
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <Button small kind="quiet" title="Forgot password" onPress={() => router.push('/forgot')} />
              <Button small kind="quiet" title="Start a new company" onPress={() => router.push('/register')} />
            </View>
            {canChoose && (server || unreachable ? <Server /> : <Button small kind="quiet" icon="server-network" title="Server address" onPress={() => setServer(true)} />)}
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Server() {
  const [url, setUrl] = useState(API_URL);
  const go = useMutation({ mutationFn: () => chooseServer(url), onSuccess: (ok) => ok && setUrl(API_URL) });
  return (
    <View style={{ gap: 10 }}>
      <Field label="Server address" value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} keyboardType="url" hint="The address of the office computer, for example 192.168.1.5" error={go.data === false ? 'No server answers there. Is it running, and are you on the same Wi-Fi?' : undefined} />
      <Button small title={go.data ? 'Connected' : 'Use this server'} icon={go.data ? 'check' : undefined} busy={go.isPending} onPress={() => go.mutate()} />
    </View>
  );
}
