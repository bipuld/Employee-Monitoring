import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import { sendAnswers } from './alarms';
import { api, me, post, setUser } from './api';
import { checkRinging, onCall } from './calls';
import { arrive, onReactions, onTicks, onTyping, patchChat, reading } from './chat';
import { API_URL } from './config';
import { showOnPhone } from './push';
import { again, cache, calendarChanged, tasksChanged } from './queries';
import { play } from './sounds';
import { setSocket, signal, toast, useLink } from './store';
import type { Call, ChatMessage, Person, Reaction, User } from './types';

type Message =
  | { type: 'task'; id: number; gone: boolean }
  | { type: 'alarm_off'; task: number }
  | { type: 'notice'; id: number; kind: string; title: string; body: string; task: number | null; person: number | null; day: string | null; quiet: boolean }
  | { type: 'message'; message: ChatMessage; name: string }
  | { type: 'ticks'; chat: string; got: number; read: number }
  | { type: 'seen'; chat: string }
  | { type: 'typing'; chat: string; name: string }
  | { type: 'reactions'; chat: string; id: number; reactions: Reaction[] }
  | { type: 'person'; person: { id: number } }
  | { type: 'presence'; user: number; online: boolean; last_seen: string | null }
  | { type: 'call'; call: Call }
  | { type: 'mail' }
  | { type: 'calendar' }
  | { type: 'company' };

function handle(m: Message) {
  switch (m.type) {
    case 'task':
      if (m.gone) cache.removeQueries({ queryKey: ['task', m.id] });
      else void cache.invalidateQueries({ queryKey: ['task', m.id] });
      return tasksChanged();
    case 'alarm_off':
      return again('alarms');
    case 'notice': {
      again('notices');
      if (m.kind === 'joined') again('people', 'chats', 'desks');
      if (m.quiet || m.kind === 'task_alarm') return; // an alarm has its own screen, and its own bell on the phone
      play('notice');
      showOnPhone({ title: m.title, body: m.body, data: { ...(m.task ? { task: m.task } : {}), ...(m.day ? { day: m.day } : {}), kind: m.kind } });
      return toast({ title: m.title, body: m.body, to: m.day ? `/calendar?day=${m.day}` : m.kind === 'mail_new' ? '/mail' : m.task ? `/task/${m.task}` : m.person ? `/chat/direct-${m.person}` : '/notices' });
    }
    case 'message': {
      onTyping(m.message.chat);
      arrive(m.message);
      if (m.message.sender === me()?.id || reading(m.message.chat)) return;
      play('note_drop');
      const words = m.message.text || { photo: 'Photo', video: 'Video', file: 'File', '': '' }[m.message.media];
      const team = m.message.chat === 'team';
      const title = team ? me()?.company_name ?? 'Team' : m.name;
      const body = team ? `${m.message.sender_name}: ${words}` : words;
      showOnPhone({ title, body, kind: 'message', data: { chat: m.message.chat } });
      return toast({ title, body, to: `/chat/${m.message.chat}` });
    }
    case 'ticks':
      return onTicks(m.chat, m.got, m.read);
    case 'seen':
      return patchChat(m.chat, { unread: 0 });
    case 'typing':
      return onTyping(m.chat, m.name);
    case 'reactions':
      return onReactions(m.chat, m.id, m.reactions);
    case 'person':
      again('people', 'chats', 'desks');
      if (me()?.id === m.person.id) void api<User>('/api/me/').then(setUser, () => undefined);
      return;
    case 'presence': {
      const change = { online: m.online, ...(m.last_seen && { last_seen: m.last_seen }) };
      cache.setQueryData<Person[]>(['people'], (all) => all?.map((p) => (p.id === m.user ? { ...p, ...change } : p)));
      return patchChat(`direct-${m.user}`, change);
    }
    case 'call':
      return onCall(m.call);
    case 'calendar':
      return calendarChanged();
    case 'company':
      again('weather');
      return void api<User>('/api/me/').then(setUser, () => undefined);
    case 'mail':
      return again('mails', 'mail-state');
  }
}

/** Keeps the app up to date while someone is signed in: once, at the top of the app. */
export function useLive(user?: number) {
  useEffect(() => {
    if (!user) return;
    let socket: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wait = 1000;
    let attempt = 0;
    let running = true;
    let left = 0;

    async function connect() {
      const mine = ++attempt;
      const retry = () => {
        if (!running || mine !== attempt) return;
        timer = setTimeout(() => void connect(), wait);
        wait = Math.min(wait * 2, 30000);
      };
      try {
        const { ticket } = await post<{ ticket: string }>('/api/live/ticket/');
        if (!running || mine !== attempt) return;
        const ws = new WebSocket(`${API_URL.replace(/^http/, 'ws')}/ws/live/?ticket=${encodeURIComponent(ticket)}`);
        socket = ws;
        ws.onopen = () => {
          wait = 1000;
          setSocket(ws);
          useLink.setState({ connected: true });
          // What was answered without internet goes first, so that the list that comes back is right.
          void sendAnswers().finally(() => cache.invalidateQueries());
          void checkRinging();
          setTimeout(() => signal({ type: 'hello' }), 2500);
        };
        ws.onmessage = (e) => handle(JSON.parse(e.data));
        ws.onclose = () => {
          if (socket !== ws) return;
          setSocket(null);
          useLink.setState({ connected: false });
          retry();
        };
      } catch {
        retry();
      }
    }
    function close() {
      attempt++;
      clearTimeout(timer);
      const ws = socket;
      socket = null;
      setSocket(null);
      ws?.close();
      useLink.setState({ connected: false });
    }
    void connect();
    const alive = setInterval(() => signal({ type: 'hello' }), 30000);
    const sub = AppState.addEventListener('change', (s) => {
      if (Platform.OS === 'web') return;
      if (s === 'background') {
        left = Date.now();
        if (Platform.OS === 'ios') close(); // iPhones cut the link; Android lets it live for a while
      } else if (s === 'active' && (!socket || Date.now() - left > 60000)) {
        close(); // after a long rest the link may be dead without knowing it
        wait = 1000;
        void connect();
      }
    });
    return () => {
      running = false;
      clearInterval(alive);
      sub.remove();
      close();
    };
  }, [user]);
}
