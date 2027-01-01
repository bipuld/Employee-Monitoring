import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';

import { problem } from '@/lib/api';
import { askAi, useAi } from '@/lib/queries';
import { toast } from '@/lib/store';
import { useColors } from '@/lib/theme';
import { Chip } from './ui';

const WAYS = [['correct', 'Correct spelling'], ['polite', 'More polite'], ['short', 'Shorter'], ['english', 'To English'], ['nepali', 'To Nepali']] as const;

/** Row of buttons that rewrite a text. The person sees the new text before sending it. */
export function Reword({ text, change }: { text: string; change: (text: string) => void }) {
  const c = useColors();
  const on = useAi();
  const now = useRef(text);
  const [before, setBefore] = useState<{ old: string; made: string }>();
  useEffect(() => { now.current = text; }, [text]);
  const go = useMutation({
    mutationFn: (way: string) => askAi<{ text: string }>('write', { text, way }).then((r) => ({ old: text, made: r.text })),
    // Nothing is replaced if the person wrote on, or sent the text, in the meantime.
    onSuccess: (r) => { if (now.current === r.old && r.made) { setBefore(r); change(r.made); } },
    onError: (e) => toast({ title: problem(e), tone: 'bad' }),
  });
  if (!on || text.trim().length < 3 || text.length > 4000) return null;
  return (
    <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, alignItems: 'center' }}>
      {go.isPending ? <View style={{ height: 36, justifyContent: 'center', paddingHorizontal: 12 }}><ActivityIndicator accessibilityLabel="Writing" color={c.soft} /></View> : (
        <>
          {before?.made === text && <Chip on label="Back to my text" onPress={() => { change(before.old); setBefore(undefined); }} />}
          {WAYS.map(([way, label]) => <Chip key={way} label={label} onPress={() => go.mutate(way)} />)}
        </>
      )}
    </ScrollView>
  );
}
