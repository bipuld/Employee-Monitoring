import { useMutation } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { fieldOf } from '@/components/Door';
import { Body, Button, Field, Loading, Section, Select, Txt, Wrong } from '@/components/ui';
import { api, post, problem } from '@/lib/api';
import { deskPath, desksChanged, useDesks } from '@/lib/queries';
import { toast } from '@/lib/store';
import type { Desk } from '@/lib/types';

/** The owner adds a department, or changes or removes the one of `key`. */
export default function Department() {
  const { key } = useLocalSearchParams<{ key?: string }>();
  const desks = useDesks().data;
  if (!desks) return <Loading />;
  const desk = desks.find((d) => d.value === key);
  return <Form key={key ?? ''} desk={desk} others={desks.filter((d) => !d.fixed && d.value !== key)} />;
}

function Form({ desk, others }: { desk?: Desk; others: Desk[] }) {
  const [name, setName] = useState(desk?.label ?? '');
  const [about, setAbout] = useState(desk?.about ?? '');
  const [removing, setRemoving] = useState(false);
  const [to, setTo] = useState('');
  const done = (title: string) => { desksChanged(); toast({ title, tone: 'good' }); router.back(); };
  const save = useMutation({
    mutationFn: () => (desk ? api<Desk>(deskPath(desk.value), { method: 'PATCH', body: { name, about } }) : post<Desk>(deskPath(), { name, about })),
    onSuccess: (d) => done(desk ? 'Department saved' : `${d.label} was added`),
  });
  const drop = useMutation({ mutationFn: () => api(deskPath(desk!.value, to), { method: 'DELETE' }), onSuccess: () => done(`${desk!.label} was removed`) });
  const e = (f: string) => fieldOf(save.error, f);
  return (
    <Body gap={16}>
      <Field label="Name" value={name} onChangeText={setName} maxLength={40} placeholder="Accounts" error={e('name')} />
      <Field label="What it does (optional)" value={about} onChangeText={setAbout} maxLength={120} placeholder="Bills, payments and salaries." error={e('about')} />
      {!desk && <Txt size={13.5} tone="soft">Its people get the usual staff rights. Choose it as their role when you invite them.</Txt>}
      {desk?.fixed && <Txt size={13.5} tone="soft">Its people are managers: they see the overview and invite staff. So you can rename it, but not remove it.</Txt>}
      {save.isError && !e('name') && !e('about') && <Wrong>{problem(save.error)}</Wrong>}
      <Button kind="main" title={desk ? 'Save' : 'Add department'} busy={save.isPending} disabled={name.trim().length < 2} onPress={() => save.mutate()} />
      {desk && !desk.fixed && others.length > 0 && !removing && <Button kind="quiet" icon="delete-outline" title="Remove this department" onPress={() => setRemoving(true)} />}
      {desk && removing && (
        <Section title={`Remove ${desk.label}`}>
          <Txt>Its people, all of its tasks and open invitations go to another department. This cannot be undone.</Txt>
          <Select label="Move them to" value={to || null} onChange={setTo} empty="Choose a department" options={others.map((d) => ({ value: d.value, label: d.label }))} />
          {drop.isError && <Wrong>{problem(drop.error)}</Wrong>}
          <Button kind="bad" title="Remove department" disabled={!to} busy={drop.isPending} onPress={() => drop.mutate()} />
        </Section>
      )}
    </Body>
  );
}
