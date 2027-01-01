import { useMutation } from '@tanstack/react-query';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { Reword } from '@/components/Reword';
import { Body, Button, Card, Field, Loading, Txt, Wrong } from '@/components/ui';
import { ApiError, api, problem } from '@/lib/api';
import { MAIL_WAIT, again, useAi, useMail, useMailState, type Folder } from '@/lib/queries';
import { toast } from '@/lib/store';
import { useColors } from '@/lib/theme';
import type { MailFull } from '@/lib/types';

/** Compose an email, or a reply when `uid` is set. */
export default function WriteScreen() {
  const p = useLocalSearchParams<{ uid?: string; folder?: Folder; all?: string }>();
  const folder = p.folder ?? 'inbox';
  const { data } = useMail(folder, Number(p.uid) || 0);
  const mine = useMailState().data?.address;
  if ((p.uid && !data) || mine === undefined) return <Loading />;
  return <Write about={p.uid ? data : undefined} folder={folder} all={!!p.all} mine={mine} />;
}

const addresses = (text: string) => text.split(/[,;\s]+/).filter(Boolean);
function Write({ about, folder, all, mine }: { about?: MailFull; folder: Folder; all: boolean; mine: string }) {
  const c = useColors();
  const others = about && all ? [...about.to, ...about.cc].map((x) => x.address).filter((a) => a.toLowerCase() !== mine.toLowerCase() && a !== about.from.address) : [];
  const [to, setTo] = useState(!about ? '' : folder === 'sent' ? about.to.map((x) => x.address).join(', ') : about.from.address);
  const [cc, setCc] = useState(others.join(', '));
  const [subject, setSubject] = useState(!about ? '' : /^re:/i.test(about.subject) ? about.subject : `Re: ${about.subject}`);
  const [text, setText] = useState('');
  const [wish, setWish] = useState('');
  const ai = useAi();
  const quote = about ? `\n\n${about.date ? new Date(about.date).toLocaleString('en-GB') : ''} ${about.from.name || about.from.address}:\n${about.text.split('\n').map((l) => `> ${l}`).join('\n')}`.slice(0, 40000) : '';
  const send = useMutation({
    mutationFn: () => api<{ refused: string[] }>('/api/mail/send/', { method: 'POST', wait: MAIL_WAIT, body: { to: addresses(to), cc: addresses(cc), subject, text: text + quote, ...(about && { folder, uid: about.uid }) } }),
    onSuccess: ({ refused }) => { router.back(); again('mails'); toast(refused.length ? { title: 'Not everyone got it', body: refused.join(', '), tone: 'bad' } : { title: 'Email sent', tone: 'good' }); },
  });
  const help = useMutation({
    mutationFn: () => api<{ text: string }>('/api/ai/reply/', { method: 'POST', wait: 90000, body: { text: about!.text, subject: about!.subject.slice(0, 500), sender: about!.from.name || about!.from.address, wish } }),
    onSuccess: (r) => setText(r.text), onError: (e) => toast({ title: problem(e), tone: 'bad' }),
  });
  const badAddress = send.error instanceof ApiError && (send.error.body.to || send.error.body.cc);
  return (
    <Body gap={16}>
      <Stack.Screen options={{ title: about ? 'Reply' : 'New email' }} />
      <Field label="To" value={to} onChangeText={setTo} autoCapitalize="none" keyboardType="email-address" placeholder="name@example.com" />
      <Field label="Copy to" value={cc} onChangeText={setCc} autoCapitalize="none" keyboardType="email-address" />
      <Field label="Subject" value={subject} onChangeText={setSubject} maxLength={250} />
      {about && ai && (
        <Card style={{ backgroundColor: c.sunSoft }}>
          <Field label="What should the answer say?" value={wish} onChangeText={setWish} maxLength={500} placeholder="Yes, but on Friday" />
          <Button small icon="creation" title="Write a draft" busy={help.isPending} onPress={() => help.mutate()} />
        </Card>
      )}
      <Field label="Message" value={text} onChangeText={setText} multiline maxLength={9000} style={{ minHeight: 180 }} />
      <Reword text={text} change={setText} />
      {!!quote && <Txt size={13.5} tone="soft">The email you answer is added below your message.</Txt>}
      {send.isError && <Wrong>{badAddress ? 'One of the addresses is not right.' : problem(send.error)}</Wrong>}
      <Button kind="main" icon="send" title="Send email" busy={send.isPending} disabled={!to.trim() || !text.trim()} onPress={() => send.mutate()} />
    </Body>
  );
}
