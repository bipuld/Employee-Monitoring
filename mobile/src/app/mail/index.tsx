import { useMutation } from '@tanstack/react-query';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Linking, Pressable, View } from 'react-native';

import { fieldOf } from '@/components/Door';
import { Body, Button, Card, Empty, Face, Field, Icon, IconButton, Loading, Pick, Section, Trouble, Txt, Wrong } from '@/components/ui';
import { ApiError, api, problem } from '@/lib/api';
import { MAIL_WAIT, again, cache, useMailState, useMails, type Folder } from '@/lib/queries';
import { toast } from '@/lib/store';
import { useColors } from '@/lib/theme';
import { ago } from '@/lib/time';
import type { MailHead, MailState } from '@/lib/types';

const ELSEWHERE = 'New emails for this address go to another service, so this mailbox may only hold old ones. Your web host can change that.';

export default function Mail() {
  const { data, error, refetch } = useMailState();
  if (!data) return error ? <Trouble retry={() => void refetch()} /> : <Loading />;
  return data.connected && !data.broken ? <Box state={data} /> : <Connect state={data} />;
}

function Connect({ state }: { state: MailState }) {
  const [address, setAddress] = useState(state.address);
  const [password, setPassword] = useState('');
  const [server, setServer] = useState('');
  const [byHand, setByHand] = useState(false);
  const gmail = /@(gmail|googlemail)\.com$/i.test(address.trim());
  const joined = (s: MailState) => { setPassword(''); cache.setQueryData(['mail-state'], s); again('mails'); toast(s.elsewhere ? { title: 'Your webmail is connected', body: ELSEWHERE } : { title: 'Your mailbox is connected', tone: 'good' }, s.elsewhere ? 20000 : undefined); };
  // Google's page opens in the browser, which then opens the app again with a code that counts once.
  const back = useLocalSearchParams<{ code?: string; state?: string; refused?: string }>();
  const ask = useMutation({ mutationFn: () => api<{ url: string }>('/api/mail/google/', { method: 'POST', body: { app: true } }), onSuccess: ({ url }) => void Linking.openURL(url) });
  const finish = useMutation({ mutationFn: (body: object) => api<MailState>('/api/mail/google/', { method: 'PUT', body, wait: MAIL_WAIT }), onSuccess: joined });
  const used = useRef('');
  useEffect(() => {
    if (!back.code || used.current === back.code) return;
    used.current = back.code;
    finish.mutate({ code: back.code, state: back.state ?? '' });
  });
  const go = useMutation({
    mutationFn: () => api<MailState>('/api/mail/', { method: 'POST', body: { address: address.trim(), password, server: server.trim() }, wait: MAIL_WAIT }),
    onSuccess: joined,
  });
  const e = (f: string) => fieldOf(go.error, f);
  return (
    <Body>
      <Txt size={27} weight={800}>{state.broken ? 'Connect your mailbox again' : 'Open your email here'}</Txt>
      {state.broken && <Wrong>The mail server no longer lets us in.</Wrong>}
      <Txt tone="soft">Only you can read it. The owner and your colleagues cannot, and no email is copied into Staff Management System.</Txt>
      <Field label="Email" value={address} onChangeText={setAddress} autoCapitalize="none" keyboardType="email-address" placeholder={`you@${state.domain || 'yourcompany.com'}`} hint="Webmail, Gmail, Zoho, Yahoo or another one. The mail server is found by itself." error={e('address')} />
      {gmail && (
        <Card>
          <Txt>Google does not take your usual password here. Switch on 2-step verification, make an app password and paste its 16 letters below.</Txt>
          <Button small icon="open-in-new" title="Open Google app passwords" onPress={() => void Linking.openURL('https://myaccount.google.com/apppasswords')} />
        </Card>
      )}
      <Field label={gmail ? 'Google app password' : 'Email password'} value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="off" hint={gmail ? 'It is kept encrypted.' : 'For webmail, the same password as on the webmail page. It is kept encrypted.'} error={e('password')} />
      {byHand || e('server') ? <Field label="Mail server (optional)" value={server} onChangeText={setServer} autoCapitalize="none" autoCorrect={false} placeholder="mail.yourcompany.com" hint="The IMAP server. Your web host can tell you." error={e('server')} /> : null}
      {go.isError && !e('address') && !e('password') && !e('server') && <Wrong>{problem(go.error)}</Wrong>}
      <Button kind="main" title={go.isPending ? 'Looking for your mail server' : 'Connect mailbox'} busy={go.isPending} disabled={!address.trim() || !password} onPress={() => go.mutate()} />
      {!byHand && !e('server') && <Button small kind="quiet" title="Write the server myself" onPress={() => setByHand(true)} />}
      {state.google && (
        <>
          <Button icon="google" title="Continue with Google" busy={ask.isPending || finish.isPending} onPress={() => ask.mutate()} />
          <Txt size={14} tone="soft">For Gmail and Google Workspace. Sign in on Google's page and tick the box for Gmail, no password is needed here. You can take it back at any time.</Txt>
          {(ask.isError || finish.isError) && <Wrong>{problem(ask.error ?? finish.error)}</Wrong>}
          {!!back.refused && !finish.isError && <Wrong>You did not agree on Google's page, so nothing was connected.</Wrong>}
        </>
      )}
    </Body>
  );
}

function Box({ state }: { state: MailState }) {
  const c = useColors();
  const [folder, setFolder] = useState<Folder>('inbox');
  const [q, setQ] = useState('');
  const [asked, setAsked] = useState('');
  const list = useMails(folder, asked);
  const mails = list.data?.pages.flatMap((p) => p.messages) ?? [];
  const lost = list.error instanceof ApiError && ['reconnect', 'refused', 'off'].includes(String(list.error.body.code));
  const off = useMutation({ mutationFn: () => api('/api/mail/', { method: 'DELETE' }), onSuccess: () => { cache.removeQueries({ queryKey: ['mails'] }); cache.removeQueries({ queryKey: ['mail'] }); again('mail-state'); }, onError: (e) => toast({ title: problem(e), tone: 'bad' }) });
  return (
    <Body refresh={() => list.refetch()} gap={14}>
      <Stack.Screen options={{ headerRight: () => <IconButton icon="pencil-outline" label="Write an email" onPress={() => router.push('/mail/write')} /> }} />
      <Pick<Folder> label="Folder" value={folder} onChange={setFolder} options={[{ value: 'inbox', label: 'Inbox' }, { value: 'sent', label: 'Sent' }, { value: 'trash', label: 'Bin' }]} />
      <Field placeholder="Search email" value={q} onChangeText={(v) => { setQ(v); if (!v) setAsked(''); }} returnKeyType="search" autoCorrect={false} onSubmitEditing={() => setAsked(q.trim())} />
      {list.isError && !list.data ? (
        <Section title="Your mail could not be loaded"><Txt style={{ marginBottom: 12 }}>{problem(list.error)}</Txt><Button title={lost ? 'Connect again' : 'Try again'} onPress={() => (lost ? again('mail-state') : void list.refetch())} /></Section>
      ) : !list.data ? <Loading /> : !mails.length ? <Empty icon="email-open-outline" title={asked ? 'Nothing found' : 'Nothing here'} /> : (
        <View style={{ borderRadius: 26, backgroundColor: c.card, overflow: 'hidden' }}>{mails.map((m) => <Row key={m.uid} mail={m} folder={folder} />)}</View>
      )}
      {list.hasNextPage && <Button title="Older emails" busy={list.isFetchingNextPage} onPress={() => void list.fetchNextPage()} />}
      <Txt size={13.5} tone="soft" style={{ textAlign: 'center' }}>{state.address}</Txt>
      <Button small kind="quiet" title="Disconnect this mailbox" busy={off.isPending} onPress={() => off.mutate()} />
    </Body>
  );
}

function Row({ mail: m, folder }: { mail: MailHead; folder: Folder }) {
  const c = useColors();
  const other = folder === 'sent' ? m.to[0] ?? m.from : m.from;
  const name = other.name || other.address || 'Unknown';
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${m.seen ? '' : 'New, '}${name}: ${m.subject}`} onPress={() => router.push({ pathname: '/mail/[uid]', params: { uid: String(m.uid), folder } })} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 15, paddingVertical: 12, backgroundColor: pressed ? c.lift : 'transparent', borderBottomWidth: 1, borderColor: c.line })}>
      <Face name={name} size={42} />
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', gap: 8 }}><Txt style={{ flex: 1 }} numberOfLines={1} weight={m.seen ? 400 : 800}>{folder === 'sent' ? `To ${name}` : name}</Txt>{m.date && <Txt size={13} tone="soft">{ago(m.date)}</Txt>}</View>
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
          <Txt size={14.5} style={{ flex: 1 }} numberOfLines={1} weight={m.seen ? 400 : 600} tone={m.seen ? 'soft' : 'ink'}>{m.subject || 'No subject'}</Txt>
          {m.star && <Icon name="star" size={16} color={c.sunLit} />}
          {m.files && <Icon name="paperclip" size={16} color={c.soft} />}
          {!m.seen && <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: c.sun }} />}
        </View>
      </View>
    </Pressable>
  );
}
