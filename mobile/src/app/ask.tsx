import { useMutation } from '@tanstack/react-query';
import { useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Lift } from '@/components/Lift';
import { Speak } from '@/components/Speak';
import { openTask } from '@/components/Task';
import { Button, Card, Chip, Empty, IconButton, Txt, Wrong } from '@/components/ui';
import { problem, useSession } from '@/lib/api';
import { askAi, useAi } from '@/lib/queries';
import { useColors } from '@/lib/theme';

interface Turn { question: string; text?: string; tasks?: { id: number; title: string }[]; wrong?: string }

/** Questions about the work. The talk is kept only while this screen is open. */
export default function Ask() {
  const c = useColors();
  const edge = useSafeAreaInsets();
  const on = useAi();
  const manages = useSession((s) => s.user?.manages);
  const list = useRef<ComponentRef<typeof ScrollView>>(null);
  const [text, setText] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const go = useMutation({
    mutationFn: (question: string) => askAi<{ text: string; tasks: { id: number; title: string }[] }>('ask', { text: question, before: turns.filter((t) => t.text).slice(-3).flatMap((t) => [t.question, t.text]) }),
    onMutate: (question) => { setText(''); setTurns((old) => [...old, { question }]); },
    onSuccess: (r, question) => setTurns((old) => [...old.slice(0, -1), { question, ...r }]),
    onError: (e, question) => setTurns((old) => [...old.slice(0, -1), { question, wrong: problem(e) }]),
  });
  const send = (question: string) => { if (question.trim() && !go.isPending) go.mutate(question.trim()); };
  const ideas = manages ? ['What is late, and who has it?', 'Who has the most open work?', 'What is due this week?', 'What is nobody working on yet?'] : ['What should I do first?', 'What is late?', 'What is due this week?', 'What is free in my department?'];
  if (!on) return <Empty icon="creation" title="The assistant is off">The owner of your company can switch it on in the portal, under Settings.</Empty>;
  return (
    <Lift style={{ flex: 1 }} offset={edge.top + 44}>{(lifted) => <>
      <ScrollView ref={list} style={{ flex: 1 }} contentContainerStyle={{ padding: 18, gap: 16 }} keyboardShouldPersistTaps="handled" onContentSizeChange={() => turns.length && list.current?.scrollToEnd()}>
        <Txt tone="soft">Questions about the work you can see here. Private tasks are left out.</Txt>
        {!turns.length && ideas.map((i) => <Button key={i} title={i} onPress={() => send(i)} />)}
        {turns.map((t, n) => (
          <View key={n} style={{ gap: 12 }}>
            <View style={{ alignSelf: 'flex-end', maxWidth: '85%', backgroundColor: c.sun, borderRadius: 20, borderBottomRightRadius: 6, paddingHorizontal: 15, paddingVertical: 10 }}><Txt color={c.onSun}>{t.question}</Txt></View>
            {t.wrong ? <Wrong>{t.wrong}</Wrong> : !t.text ? <ActivityIndicator accessibilityLabel="Looking at your work" color={c.soft} style={{ alignSelf: 'flex-start' }} /> : (
              <Card>
                <Txt selectable>{t.text}</Txt>
                {!!t.tasks?.length && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{t.tasks.map((x) => <Chip key={x.id} label={x.title} onPress={() => openTask(x.id)} />)}</View>}
              </Card>
            )}
          </View>
        ))}
        {turns.length > 0 && <Txt size={13} tone="soft">It can be wrong. Open the task before you act on it.</Txt>}
      </ScrollView>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: 10, paddingBottom: (lifted ? 0 : edge.bottom) + 10, borderTopWidth: 1, borderColor: c.line, backgroundColor: c.card }}>
        <TextInput accessibilityLabel="Your question" placeholder="Ask about your work" placeholderTextColor={c.soft} value={text} onChangeText={setText} maxLength={500} returnKeyType="send" onSubmitEditing={() => send(text)}
          style={{ flex: 1, minWidth: 0, minHeight: 44, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 11, backgroundColor: c.lift, color: c.ink, fontFamily: 'Onest400', fontSize: 16, outlineWidth: 0 }} />
        <Speak names label="Say your question" done={(said) => send(said.slice(0, 500))} />
        <IconButton icon="arrow-up" label="Ask" color={c.onSun} back={c.sun} onPress={() => send(text)} />
      </View>
    </>}</Lift>
  );
}
