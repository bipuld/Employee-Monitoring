import { useMutation } from '@tanstack/react-query';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MailBody } from '@/components/MailBody';
import { Button, Chip, Empty, Face, IconButton, Loading, Txt } from '@/components/ui';
import { api, problem } from '@/lib/api';
import { API_URL } from '@/lib/config';
import { MAIL_WAIT, askAi, cache, draftTask, mailPath, patchMail, useAi, useMail, type Folder } from '@/lib/queries';
import { handed, toast } from '@/lib/store';
import { useColors } from '@/lib/theme';
import type { MailFull } from '@/lib/types';

const fail = (e: unknown) => toast({ title: problem(e), tone: 'bad' });

export default function Read() {
  const p = useLocalSearchParams<{ uid: string; folder: Folder }>();
  const uid = Number(p.uid);
  const folder = p.folder ?? 'inbox';
  const c = useColors();
  const edge = useSafeAreaInsets();
  const ai = useAi();
  const [pictures, setPictures] = useState(false);
  const [busy, setBusy] = useState(false);
  const { data: m, error, refetch } = useMail(folder, uid, pictures);
  const brief = useMutation({ mutationFn: () => askAi<{ about: string; points: string[]; answer_needed: boolean }>('mail', { text: m!.text.slice(0, 20000), subject: m!.subject.slice(0, 500), sender: m!.from.name || m!.from.address }), onError: fail });
  const star = useMutation({ mutationFn: (on: boolean) => api(mailPath(folder, uid), { method: 'PATCH', body: { star: on }, wait: MAIL_WAIT }), onSuccess: (_, on) => { patchMail(uid, { star: on }); cache.setQueriesData<MailFull>({ queryKey: ['mail', folder, uid] }, (x) => x && { ...x, star: on }); }, onError: fail });
  const drop = useMutation({ mutationFn: () => api(mailPath(folder, uid), { method: 'DELETE', wait: MAIL_WAIT }), onSuccess: () => { patchMail(uid, null); router.back(); toast({ title: 'Moved to the bin', tone: 'good' }); }, onError: fail });
  if (!m) return error ? <View><Empty icon="email-off-outline" title={problem(error)} /><Button title="Try again" style={{ alignSelf: 'center' }} onPress={() => void refetch()} /></View> : <Loading />;

  async function task() {
    const plain = { title: (m!.subject || 'Answer an email').slice(0, 200), notes: `Email from ${m!.from.name || m!.from.address} <${m!.from.address}>\n\n${m!.text}`.slice(0, 4000) };
    handed.task = plain;
    if (ai) {
      setBusy(true);
      try {
        handed.task = { ...(await draftTask(`Make a task for me from this email.\nFrom: ${m!.from.name}\nSubject: ${m!.subject}\n\n${m!.text}`.slice(0, 2000))), notes: plain.notes };
      } catch (e) {
        fail(e);
      }
      setBusy(false);
    }
    router.push('/task/form');
  }
  const answer = (all: '' | '1') => router.push({ pathname: '/mail/write', params: { uid: String(uid), folder, all } });
  const pass = () => router.push({ pathname: '/mail/write', params: { uid: String(uid), folder, forward: '1' } });
  return (
    <View style={{ flex: 1, backgroundColor: c.card }}>
      <Stack.Screen options={{ headerRight: () => (
        <View style={{ flexDirection: 'row' }}>
          <IconButton icon={m.star ? 'star' : 'star-outline'} color={m.star ? c.sunLit : c.ink} label={m.star ? 'Remove the star' : 'Star'} onPress={() => star.mutate(!m.star)} />
          {folder !== 'trash' && <IconButton icon="trash-can-outline" label="Move to the bin" onPress={() => { if (!drop.isPending) drop.mutate(); }} />}
        </View>
      ) }} />
      <View style={{ padding: 18, gap: 14, borderBottomWidth: 1, borderColor: c.line }}>
        <Txt size={22} weight={800} numberOfLines={4} selectable>{m.subject || 'No subject'}</Txt>
        <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
          <Face name={m.from.name || m.from.address} size={42} />
          <View style={{ flex: 1 }}><Txt weight={600}>{m.from.name || m.from.address}</Txt><Txt size={13.5} tone="soft" selectable>{`${m.from.address}${m.date ? `, ${new Date(m.date).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}`}</Txt></View>
        </View>
        {ai && m.text.length > 200 && !brief.data && <Button small icon="creation" title="In short" busy={brief.isPending} style={{ alignSelf: 'flex-start' }} onPress={() => brief.mutate()} />}
        {brief.data && (
          <View style={{ backgroundColor: c.sunSoft, borderRadius: 16, padding: 14, gap: 5 }}>
            <Txt weight={600}>{brief.data.about}</Txt>
            {brief.data.points.map((x) => <Txt key={x} size={14.5}>{`• ${x}`}</Txt>)}
            {brief.data.answer_needed && <Txt size={13.5} tone="soft">The sender waits for an answer.</Txt>}
          </View>
        )}
        {(m.files.length > 0 || (m.remote && !pictures)) && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {m.files.map((f) => <Chip key={f.n} label={f.name} onPress={() => void Linking.openURL(API_URL + f.url)} />)}
            {m.remote && !pictures && <Chip label="Show pictures" onPress={() => setPictures(true)} />}
          </ScrollView>
        )}
      </View>
      {m.html ? <MailBody html={m.html} /> : <ScrollView contentContainerStyle={{ padding: 18 }}><Txt selectable>{m.text || 'This email has no text.'}</Txt></ScrollView>}
      <View style={{ flexDirection: 'row', gap: 8, padding: 12, paddingBottom: edge.bottom + 12, borderTopWidth: 1, borderColor: c.line }}>
        <Button small kind="main" icon="reply" title="Reply" style={{ flex: 1 }} onPress={() => answer('')} />
        {m.to.length + m.cc.length > 1 && <Button small icon="reply-all" title="All" onPress={() => answer('1')} />}
        <IconButton icon="share-outline" label="Forward" onPress={pass} />
        <Button small icon="playlist-plus" title="Task" busy={busy} style={{ flex: 1 }} onPress={() => void task()} />
      </View>
    </View>
  );
}
