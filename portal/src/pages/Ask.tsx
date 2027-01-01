import { useMutation } from '@tanstack/react-query'
import { ArrowUp, ListTodo, LoaderCircle, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Speak } from '../components/Speak'
import { Button, Empty, Loading } from '../components/ui'
import { useOpenTask } from '../components/Task'
import { problem, useSession } from '../lib/api'
import { askAi, useAiState } from '../lib/queries'

interface Turn { question: string; text?: string; tasks?: { id: number; title: string }[]; wrong?: string }

/** Questions about the work. The talk is kept only while this page is open. */
export function Ask() {
  const user = useSession((s) => s.user)!
  const state = useAiState()
  const open = useOpenTask()
  const [text, setText] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const end = useRef<HTMLDivElement>(null)
  const go = useMutation({
    mutationFn: (question: string) => askAi<{ text: string; tasks: { id: number; title: string }[] }>('ask', { text: question, before: turns.filter((t) => t.text).slice(-3).flatMap((t) => [t.question, t.text]) }),
    onMutate: (question) => { setText(''); setTurns((old) => [...old, { question }]) },
    onSuccess: (r, question) => setTurns((old) => [...old.slice(0, -1), { question, ...r }]),
    onError: (e, question) => setTurns((old) => [...old.slice(0, -1), { question, wrong: problem(e) }]),
  })
  useEffect(() => { void end.current?.scrollIntoView({ block: 'end' }) }, [turns])
  const send = (question: string) => { if (question.trim() && !go.isPending) go.mutate(question.trim()) }
  const ideas = user.manages ? ['What is late, and who has it?', 'Who has the most open work?', 'What is due this week?', 'What is nobody working on yet?'] : ['What should I do first?', 'What is late?', 'What is due this week?', 'What is free in my department?']
  if (!state) return <Loading />
  if (!state.on) return <div className="page page-narrow"><Empty icon={Sparkles} title="The assistant is off">{state.set_up ? 'The owner of your company can switch it on in Settings.' : 'The administrator of this system has not set it up yet.'}</Empty></div>
  return (
    <div className="page page-narrow ask">
      <header className="page-head"><div><h1>Ask</h1><p className="lead">Questions about the work you can see here. Private tasks are left out.</p></div>{turns.length > 0 && <Button onClick={() => setTurns([])} disabled={go.isPending}>Start again</Button>}</header>
      {!turns.length && <div className="ask-ideas">{ideas.map((i) => <button key={i} type="button" onClick={() => send(i)}>{i}</button>)}</div>}
      <div className="ask-talk" aria-live="polite">
        {turns.map((t, n) => (
          <div key={n} className="ask-turn">
            <p className="ask-me">{t.question}</p>
            {t.wrong ? <p className="field-error" role="alert">{t.wrong} <button type="button" className="link" onClick={() => { setTurns((old) => old.filter((_, i) => i !== n)); send(t.question) }}>Try again</button></p>
              : !t.text ? <p className="ask-wait"><LoaderCircle size={17} className="spin" /> Looking at your work</p>
              : <div className="ask-answer"><p>{t.text}</p>{!!t.tasks?.length && <div className="chips">{t.tasks.map((x) => <button key={x.id} type="button" className="chip" onClick={() => open(x.id)}><ListTodo size={14} />{x.title}</button>)}</div>}</div>}
          </div>
        ))}
        <div ref={end} />
      </div>
      <form className="ask-box" onSubmit={(e) => { e.preventDefault(); send(text) }}>
        <input aria-label="Your question" placeholder="Ask about tasks, people or what is due" value={text} maxLength={500} autoFocus onChange={(e) => setText(e.target.value)} />
        <Speak names label="Say your question" disabled={go.isPending} done={(said) => send(said.slice(0, 500))} />
        <button type="submit" className="write-send" aria-label="Ask" disabled={!text.trim() || go.isPending}><ArrowUp size={19} /></button>
      </form>
      <small className="ask-note">It can be wrong. Open the task before you act on it.</small>
    </div>
  )
}
