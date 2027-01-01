import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Image, Pressable, View } from 'react-native';

import { me } from '@/lib/api';
import { addFile, choose, fileLink, openFile, sizeText, type Chosen } from '@/lib/files';
import { useTaskAction } from '@/lib/queries';
import { useColors } from '@/lib/theme';
import type { TaskDetail, TaskFile } from '@/lib/types';
import { Button, Icon, IconButton, Section, Txt } from './ui';

export function PickFiles({ add, busy }: { add: (files: Chosen[]) => void; busy?: boolean }) {
  const pick = (camera: boolean) => void choose(camera).then((files) => files.length && add(files));
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      <Button small icon="paperclip" title="Add files" busy={busy} onPress={() => pick(false)} />
      <Button small icon="camera-outline" title="Take a photo" disabled={busy} onPress={() => pick(true)} />
    </View>
  );
}

/** Files chosen for a task that is not saved yet. */
export const ChosenFiles = ({ files, drop }: { files: Chosen[]; drop: (n: number) => void }) =>
  files.map((f, i) => (
    <View key={i} style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Txt style={{ flex: 1 }} numberOfLines={1}>{f.name}</Txt>
      <IconButton icon="close" label={`Remove file: ${f.name}`} onPress={() => drop(i)} />
    </View>
  ));

export function Files({ task }: { task: TaskDetail }) {
  const user = me()!;
  const [sending, setSending] = useState('');
  const files = task.files ?? []; // missing in tasks that were saved on the phone by an older version
  const gave = user.manages || task.created_by === user.id;
  const settled = task.status === 'done' || task.status === 'cancelled';
  async function send(chosen: Chosen[]) {
    for (const [i, file] of chosen.entries()) {
      setSending(chosen.length > 1 ? `Sending ${i + 1} of ${chosen.length}` : 'Sending');
      if (!(await addFile(task.id, file))) break;
    }
    setSending('');
  }
  return (
    <Section title={files.length ? `Files, ${files.length}` : 'Files'}>
      {files.map((f) => <One key={f.id} task={task.id} file={f} mayDrop={gave || (f.by === user.id && !settled)} />)}
      {!!sending && <Txt size={14} tone="soft" accessibilityLiveRegion="polite" style={{ marginBottom: 8 }}>{sending}</Txt>}
      {!task.removed && <PickFiles busy={!!sending} add={(chosen) => void send(chosen)} />}
    </Section>
  );
}

function One({ task, file, mayDrop }: { task: number; file: TaskFile; mayDrop: boolean }) {
  const c = useColors();
  const [sure, setSure] = useState(false);
  const act = useTaskAction();
  const picture = useQuery({ queryKey: ['file', file.id], enabled: file.photo, staleTime: 3600000, gcTime: 3600000, queryFn: () => fileLink(task, file.id) }).data;
  return (
    <View style={{ marginBottom: 10, gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Pressable accessibilityRole="button" accessibilityLabel={`Open ${file.name}`} onPress={() => openFile(task, file.id)} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ width: 52, height: 52, borderRadius: 14, overflow: 'hidden', backgroundColor: c.card, alignItems: 'center', justifyContent: 'center' }}>
            {picture ? <Image source={{ uri: picture }} style={{ width: 52, height: 52 }} /> : <Icon name={file.photo ? 'image-outline' : 'file-document-outline'} size={25} color={c.soft} />}
          </View>
          <View style={{ flex: 1 }}>
            <Txt weight={600} numberOfLines={1} ellipsizeMode="middle">{file.name}</Txt>
            <Txt size={13.5} tone="soft" numberOfLines={1}>{`${sizeText(file.size)}${file.by_name ? `, ${file.by_name}` : ''}`}</Txt>
          </View>
        </Pressable>
        {mayDrop && !sure && <IconButton icon="close" color={c.soft} label={`Remove file: ${file.name}`} onPress={() => setSure(true)} />}
      </View>
      {sure && (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button small title="Keep it" style={{ flex: 1 }} onPress={() => setSure(false)} />
          <Button small kind="bad" title="Remove file" style={{ flex: 1 }} busy={act.isPending} onPress={() => act.mutate({ id: task, path: `files/${file.id}`, method: 'DELETE' })} />
        </View>
      )}
    </View>
  );
}
