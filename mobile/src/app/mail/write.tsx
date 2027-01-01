import { useMutation } from '@tanstack/react-query';
import { getDocumentAsync, type DocumentPickerAsset } from 'expo-document-picker';
import { File } from 'expo-file-system';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Reword } from '@/components/Reword';
import { Body, Button, Card, Chip, Field, Loading, Txt, Wrong } from '@/components/ui';
import { ApiError, api, problem } from '@/lib/api';
import { again, cache, useAi, useMail, useMailState, usePeople, type Folder } from '@/lib/queries';
import { toast } from '@/lib/store';
import { useColors } from '@/lib/theme';
import type { MailFull, MailPage } from '@/lib/types';

/** Compose an email, or answer or forward the one of `uid`. */
export default function WriteScreen() {
  const p = useLocalSearchParams<{ uid?: string; folder?: Folder; all?: string; forward?: string }>();
  const folder = p.folder ?? 'inbox';
  const { data } = useMail(folder, Number(p.uid) || 0);
  const mine = useMailState().data?.address;
  if ((p.uid && !data) || mine === undefined) return <Loading />;
  return <Write about={p.uid ? data : undefined} folder={folder} all={!!p.all} forward={!!p.forward} mine={mine} />;
}

const MOST = 10 * 1024 * 1024;
const size = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.ceil(n / 1000)} KB`);
const addresses = (text: string) => text.split(/[,;\s]+/).filter(Boolean);
const day = (date: string | null) => (date ? new Date(date).toLocaleString('en-GB') : '');
const base64 = async (f: DocumentPickerAsset) => (f.base64 ? f.base64.split(',').pop()! : new File(f.uri).base64());

interface Known { address: string; name: string }
/** Colleagues, and the people in the emails that are loaded. */
function useKnown(mine: string) {
  const people = usePeople().data;
  return useMemo(() => {
    const known = new Map<string, string>();
    const add = (name: string, address: string) => { const key = address.toLowerCase(); if (key && key !== mine.toLowerCase() && !/no-?reply|mailer-daemon/.test(key) && !known.get(key)) known.set(key, name); };
    people?.forEach((p) => p.active && p.email && add(p.name, p.email));
    cache.getQueriesData<{ pages: MailPage[] }>({ queryKey: ['mails'] }).forEach(([, d]) => d?.pages.forEach((p) => p.messages.forEach((m) => [m.from, ...m.to].forEach((x) => add(x.name, x.address)))));
    return [...known].map(([address, name]): Known => ({ address, name }));
  }, [people, mine]);
}

/** Several addresses in one field. The word being typed is completed from the known people. */
function Receivers({ label, value, change, known }: { label: string; value: string; change: (text: string) => void; known: Known[] }) {
  const c = useColors();
  const word = (/[^,;\s]*$/.exec(value)?.[0] ?? '').toLowerCase();
  const taken = addresses(value.toLowerCase());
  const found = word ? known.filter((k) => !taken.includes(k.address) && `${k.name} ${k.address}`.toLowerCase().includes(word)).slice(0, 4) : [];
  return (
    <View style={{ gap: 6 }}>
      <Field label={label} value={value} onChangeText={change} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" placeholder="Name or address" />
      {found.map((k) => (
        <Pressable key={k.address} accessibilityRole="button" onPress={() => change(`${value.slice(0, value.length - word.length)}${k.address}, `)} style={{ backgroundColor: c.card, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10 }}>
          <Txt size={15} weight={600} numberOfLines={1}>{k.name || k.address}</Txt>
          {!!k.name && <Txt size={13.5} tone="soft" numberOfLines={1}>{k.address}</Txt>}
        </Pressable>
      ))}
    </View>
  );
}

function Write({ about, folder, all, forward, mine }: { about?: MailFull; folder: Folder; all: boolean; forward: boolean; mine: string }) {
  const c = useColors();
  const answering = about && !forward;
  const others = about && all ? [...about.to, ...about.cc].map((x) => x.address).filter((a) => a.toLowerCase() !== mine.toLowerCase() && a !== about.from.address) : [];
  const [to, setTo] = useState(!answering ? '' : folder === 'sent' ? about.to.map((x) => x.address).join(', ') : about.from.address);
  const [cc, setCc] = useState(others.join(', '));
  const [bcc, setBcc] = useState('');
  const [more, setMore] = useState(others.length > 0);
  const [subject, setSubject] = useState(!about ? '' : forward ? (/^fwd?:/i.test(about.subject) ? about.subject : `Fwd: ${about.subject}`) : /^re:/i.test(about.subject) ? about.subject : `Re: ${about.subject}`);
  const [text, setText] = useState('');
  const [wish, setWish] = useState('');
  const [files, setFiles] = useState<DocumentPickerAsset[]>([]);
  const ai = useAi();
  const known = useKnown(mine);
  const passed = forward && about ? about.files : [];
  const heavy = [...files, ...passed].reduce((n, f) => n + (f.size ?? 0), 0) > MOST;
  const quote = !about ? '' : (forward
    ? `\n\n---------- Forwarded email ----------\nFrom: ${about.from.name} <${about.from.address}>\nDate: ${day(about.date)}\nSubject: ${about.subject}\nTo: ${about.to.map((x) => x.address).join(', ')}\n\n${about.text}`
    : `\n\n${day(about.date)} ${about.from.name || about.from.address}:\n${about.text.split('\n').map((l) => `> ${l}`).join('\n')}`).slice(0, 40000);
  async function attach() {
    try {
      const picked = await getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
      if (!picked.canceled) setFiles((old) => [...old, ...picked.assets].slice(0, 10));
    } catch {
      toast({ title: 'The files could not be opened', tone: 'bad' });
    }
  }
  const send = useMutation({
    mutationFn: async () => api<{ refused: string[]; sender: string }>('/api/mail/send/', { method: 'POST', wait: 120000, body: {
      to: addresses(to), cc: addresses(cc), bcc: addresses(bcc), subject, text: text + quote, files: await Promise.all(files.map(async (f) => ({ name: f.name.slice(-200), data: await base64(f) }))),
      ...(about && { folder, uid: about.uid, forward }),
    } }),
    onSuccess: ({ refused, sender }) => {
      router.back(); again('mails');
      toast(refused.length ? { title: 'Not everyone got it', body: refused.join(', '), tone: 'bad' } : { title: 'Email sent', body: sender ? `It shows your name and comes from ${sender}. Answers go to ${mine}.` : undefined, tone: 'good' });
    },
  });
  const help = useMutation({
    mutationFn: () => api<{ text: string; subject?: string }>('/api/ai/reply/', { method: 'POST', wait: 90000, body: about ? { text: about.text, subject: about.subject.slice(0, 500), sender: about.from.name || about.from.address, wish } : { text: '', wish } }),
    onSuccess: (r) => { setText(r.text); if (r.subject && !subject.trim()) setSubject(r.subject); }, onError: (e) => toast({ title: problem(e), tone: 'bad' }),
  });
  const wrong = send.error instanceof ApiError ? send.error.body : {};
  return (
    <Body gap={16}>
      <Stack.Screen options={{ title: forward ? 'Forward' : about ? 'Reply' : 'New email' }} />
      <Receivers label="To" value={to} change={setTo} known={known} />
      {more ? <><Receivers label="Copy to" value={cc} change={setCc} known={known} /><Receivers label="Hidden copy to" value={bcc} change={setBcc} known={known} /></> : <Button small kind="quiet" title="Add a copy or hidden copy" style={{ alignSelf: 'flex-start' }} onPress={() => setMore(true)} />}
      <Field label="Subject" value={subject} onChangeText={setSubject} maxLength={250} />
      {ai && !forward && (
        <Card style={{ backgroundColor: c.sunSoft }}>
          <Field label={about ? 'What should the answer say?' : 'What should the email say?'} value={wish} onChangeText={setWish} maxLength={500} placeholder={about ? 'Yes, but on Friday' : 'Ask for the passport copies by Sunday'} />
          <Button small icon="creation" title="Write a draft" busy={help.isPending} disabled={!about && !wish.trim()} onPress={() => help.mutate()} />
        </Card>
      )}
      <Field label="Message" value={text} onChangeText={setText} multiline maxLength={9000} style={{ minHeight: 180 }} />
      <Reword text={text} change={setText} />
      {!!quote && <Txt size={13.5} tone="soft">{forward ? 'The forwarded email is added below your message.' : 'The email you answer is added below your message.'}</Txt>}
      {passed.map((f) => <Txt key={f.n} size={14.5}>{`${f.name}, ${size(f.size)}`}</Txt>)}
      {files.length > 0 && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{files.map((f, n) => <Chip key={`${f.uri}${n}`} label={`${f.name}${f.size ? `, ${size(f.size)}` : ''}  ×`} onPress={() => setFiles(files.filter((_, i) => i !== n))} />)}</View>}
      <Button icon="paperclip" title="Attach files" disabled={files.length >= 10} onPress={() => void attach()} />
      {heavy && <Wrong>The files are larger than 10 MB together.</Wrong>}
      {send.isError && <Wrong>{wrong.to || wrong.cc || wrong.bcc ? 'One of the addresses is not right.' : problem(send.error)}</Wrong>}
      <Button kind="main" icon="send" title="Send email" busy={send.isPending} disabled={!addresses(to).length || heavy || (!forward && !text.trim())} onPress={() => send.mutate()} />
    </Body>
  );
}
