import { useMutation } from '@tanstack/react-query'
import { Languages, LoaderCircle, Scissors, Smile, SpellCheck, Undo2, WandSparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { problem } from '../lib/api'
import { askAi, useAi } from '../lib/queries'
import { toast } from '../lib/store'

const WAYS = [['correct', 'Correct spelling', SpellCheck], ['polite', 'More polite', Smile], ['short', 'Shorter', Scissors], ['english', 'To English', Languages], ['nepali', 'To Nepali', Languages]] as const

/** Button that rewrites the text of a field. The person sees the new text before sending it. */
export function Reword({ text, change }: { text: string; change: (text: string) => void }) {
  const on = useAi()
  const box = useRef<HTMLSpanElement>(null)
  const now = useRef(text)
  const [open, setOpen] = useState(false)
  const [before, setBefore] = useState<{ old: string; made: string }>()
  useEffect(() => { now.current = text }, [text])
  const go = useMutation({
    mutationFn: (way: string) => askAi<{ text: string }>('write', { text, way }).then((r) => ({ old: text, made: r.text })),
    // Nothing is replaced if the person wrote on, or sent the text, in the meantime.
    onSuccess: (r) => { if (now.current === r.old && r.made) { setBefore(r); change(r.made) } },
    onError: (e) => toast({ title: problem(e), tone: 'bad' }),
  })
  useEffect(() => {
    if (!open) return
    const shut = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) { e.stopPropagation(); setOpen(false) } }
    document.addEventListener('pointerdown', shut)
    document.addEventListener('keydown', shut)
    return () => { document.removeEventListener('pointerdown', shut); document.removeEventListener('keydown', shut) }
  }, [open])
  if (!on) return null
  return (
    <span className="reword" ref={box}>
      {before && before.made === text && <button type="button" className="icon-btn" aria-label="Back to my text" title="Back to my text" onClick={() => { change(before.old); setBefore(undefined) }}><Undo2 size={18} /></button>}
      <button type="button" className="icon-btn" aria-label="Improve the text" title="Improve the text" aria-expanded={open} disabled={!text.trim() || text.length > 4000 || go.isPending} onClick={() => setOpen(!open)}>{go.isPending ? <LoaderCircle size={18} className="spin" /> : <WandSparkles size={18} />}</button>
      {open && <span className="reword-list">{WAYS.map(([way, label, Icon]) => <button key={way} type="button" onClick={() => { setOpen(false); go.mutate(way) }}><Icon size={16} />{label}</button>)}</span>}
    </span>
  )
}
