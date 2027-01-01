import { BadgeCheck, CheckCheck, ClipboardCheck, Undo2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'

import { me } from '../lib/api'
import { setStatus, useSummary, useTaskAction } from '../lib/queries'
import { toast } from '../lib/store'
import type { TaskDetail } from '../lib/types'
import { Button } from './ui'

/** Finished work: accept it, send it back, or wait for the answer. */
export function Approval({ task }: { task: TaskDetail }) {
  const [back, setBack] = useState(false)
  const [reason, setReason] = useState('')
  const act = useTaskAction()
  const mine = task.assignee === me()!.id
  const who = mine ? 'You' : task.assignee_name || 'Someone who left'
  const waits = task.status === 'review'
  function send(e: FormEvent) {
    e.preventDefault()
    act.mutate({ id: task.id, path: 'review', body: { accept: false, reason: reason.trim() } }, { onSuccess: () => { setBack(false); setReason('') } })
  }
  if (task.sent_back && !waits && task.status !== 'done' && task.status !== 'cancelled') {
    return <div className="verdict verdict-back" role="status"><Undo2 size={19} /><div><b>{mine ? 'Sent back to you' : `Sent back to ${who}`}</b><p>{task.sent_back}</p></div></div>
  }
  if (!waits && !(task.status === 'done' && task.approval && !task.group)) return null
  if (back) {
    return (
      <form className="verdict verdict-form" onSubmit={send}>
        <label htmlFor="reason"><b>What is missing?</b></label>
        <textarea id="reason" className="input" rows={2} required autoFocus maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="The ticket is not attached yet" />
        <footer><Button onClick={() => setBack(false)}>Cancel</Button><Button kind="main" type="submit" icon={Undo2} disabled={!reason.trim()} busy={act.isPending}>Send back</Button></footer>
      </form>
    )
  }
  if (!waits) {
    return (
      <div className="verdict verdict-ok"><BadgeCheck size={19} /><div><b>Accepted</b></div>
        {task.may_approve && !mine && <Button small icon={Undo2} onClick={() => setBack(true)}>Send back</Button>}
      </div>
    )
  }
  if (!task.may_approve) {
    return (
      <div className="verdict"><ClipboardCheck size={19} /><div><b>Waiting for approval</b><p>{mine ? 'You have finished. ' : ''}{task.created_by_name || 'A manager'} checks the work.</p></div>
        {mine && <Button small onClick={() => void setStatus(task, 'doing')}>Take it back</Button>}
      </div>
    )
  }
  return (
    <div className="verdict verdict-ask"><ClipboardCheck size={19} /><div><b>{who} finished this</b><p>Check the work, then accept it or send it back.</p></div>
      <footer>
        <Button icon={Undo2} onClick={() => setBack(true)}>Send back</Button>
        <Button kind="main" icon={CheckCheck} busy={act.isPending} onClick={() => act.mutate({ id: task.id, path: 'review', body: { accept: true } }, { onSuccess: () => toast({ title: 'Accepted', body: task.title, tone: 'good' }) })}>Accept</Button>
      </footer>
    </div>
  )
}

/** Link to the finished work that waits for this user. */
export function ToApprove() {
  const n = useSummary().data?.review
  if (!n) return null
  return <Link to="/tasks?view=review" className="to-approve"><ClipboardCheck size={20} /><b>{n === 1 ? '1 task waits' : `${n} tasks wait`} for your approval</b><span>Check</span></Link>
}
