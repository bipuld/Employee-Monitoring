import { Bell, CalendarDays, Columns3, Inbox, LayoutDashboard, ListTodo, Mail, MessagesSquare, Plus, Sparkles, Sun, Users, WifiOff, X, type LucideIcon } from 'lucide-react'
import { useEffect } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'

import { api, setUser, useSession } from '../lib/api'
import { startCall, useCall } from '../lib/calls'
import { useChats } from '../lib/chat'
import { setGo } from '../lib/link'
import { useLive } from '../lib/live'
import { startPush } from '../lib/push'
import { useAi, useNotices, useSummary } from '../lib/queries'
import { dismiss, newTask, useLink, useToasts } from '../lib/store'
import type { User } from '../lib/types'
import { AlarmLayer } from './AlarmLayer'
import { CallLayer } from './CallLayer'
import { AskPermit, IphoneHint, isIphone } from './Iphone'
import { NewTaskSheet } from './TaskForm'
import { TaskPanel } from './TaskPanel'
import { Button, Face, Logo } from './ui'

function Item({ to, icon: Icon, label, count, bad, end }: { to: string; icon: LucideIcon; label: string; count?: number; bad?: boolean; end?: boolean }) {
  return (
    <NavLink to={to} end={end} className="tab" title={label}>
      <Icon size={18} strokeWidth={2} />
      <span>{label}</span>
      {!!count && <b className={bad ? 'count count-bad' : 'count'}>{count > 99 ? '99+' : count}</b>}
    </NavLink>
  )
}

export function Shell() {
  const user = useSession((s) => s.user)!
  useLive(user.id)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  useEffect(() => setGo((to) => void navigate(to)), [navigate])
  useEffect(() => void startPush(), [user.id])
  useEffect(() => void api<User>('/api/me/').then(setUser, () => undefined), [user.id])
  const summary = useSummary().data
  const ai = useAi()
  const unread = useChats().data?.unread
  const news = useNotices().data?.unread
  const connected = useLink((s) => s.connected)
  const group = useCall((s) => (s.call ? null : s.group))
  return (
    <div className="shell">
      <header className="top">
        <Link to="/" className="brand"><Logo src={user.company_logo} size={42} /><span>{user.company_name || 'Staff Management System'}</span></Link>
        <nav className="tabs" aria-label="Main">
          {user.manages && <Item to="/" end icon={LayoutDashboard} label="Overview" />}
          <Item to={user.manages ? '/today' : '/'} end icon={Sun} label="Today" count={summary?.today} bad={!!summary?.late} />
          <Item to="/week" icon={Columns3} label="Week" />
          <Item to="/tasks" icon={ListTodo} label="Tasks" />
          <Item to="/desks" icon={Inbox} label="Departments" />
          <Item to="/calendar" icon={CalendarDays} label="Calendar" />
          <Item to="/messages" icon={MessagesSquare} label="Messages" count={unread} />
          <Item to="/mail" icon={Mail} label="Mail" />
          <Item to="/team" icon={Users} label="Team" />
        </nav>
        <div className="top-do">
          <Button kind="main" icon={Plus} onClick={() => newTask()} aria-label="New task"><span>New task</span></Button>
          {ai && <NavLink to="/ask" className="round" aria-label="Ask the assistant" title="Ask the assistant"><Sparkles size={19} /></NavLink>}
          <NavLink to="/notices" className="round" aria-label={news ? `Notifications, ${news} new` : 'Notifications'} title="Notifications"><Bell size={19} />{!!news && <b className="count count-bad">{news > 99 ? '99+' : news}</b>}</NavLink>
          <NavLink to="/settings" className="round" aria-label={`${user.name}, settings`} title={`${user.name}, ${user.role_name}. Settings`}><Face name={user.name} photo={user.photo} size={40} /></NavLink>
        </div>
      </header>
      <main className={pathname.startsWith('/messages') || pathname === '/mail' ? 'main main-full' : 'main'}>
        {!connected && <Offline />}
        <IphoneHint />
        {isIphone && <AskPermit />}
        {group && !group.members.includes(user.id) && (
          <div className="banner">
            <span>The team is in a call, {group.members.length} inside.</span>
            <Button small kind="main" onClick={() => void startCall('team', group.video)}>Join</Button>
          </div>
        )}
        <Outlet />
      </main>
      <NewTaskSheet />
      <TaskPanel />
      <Toasts />
      <CallLayer />
      <AlarmLayer />
    </div>
  )
}

/** Delayed, so short reconnects do not flicker. */
const Offline = () => (
  <div className="banner banner-late" role="status">
    <WifiOff size={16} />
    <span>No live connection. Trying again. Alarms you have already loaded still ring.</span>
  </div>
)

function Toasts() {
  const all = useToasts((s) => s.all)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  return (
    <div className="toasts" role="status" aria-live="polite">
      {all.map((t) => (
        <div key={t.id} className={`toast ${t.tone ? `toast-${t.tone}` : ''}`}>
          <button
            type="button" className="toast-main" disabled={!t.to}
            onClick={() => {
              dismiss(t.id)
              void navigate(t.to!.startsWith('?') ? pathname + t.to : t.to!)
            }}
          >
            <b>{t.title}</b>
            {t.body && <span>{t.body}</span>}
          </button>
          {t.act && <button type="button" className="toast-act" onClick={() => { dismiss(t.id); t.act!.run() }}>{t.act.label}</button>}
          <button type="button" className="toast-x" aria-label="Close" onClick={() => dismiss(t.id)}><X size={15} /></button>
        </div>
      ))}
    </div>
  )
}
