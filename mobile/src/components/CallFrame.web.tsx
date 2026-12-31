import { useEffect, useRef, useState } from 'react';

import { hangUp, moved, newTicket } from '@/lib/calls';
import { API_URL } from '@/lib/config';
import type { FrameProps } from './CallFrame';

export function CallFrame({ call, video, start, warm }: FrameProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready && warm) frame.current?.contentWindow?.postMessage({ smsWarm: { audio: true, video } }, API_URL);
  }, [ready, warm, video]);
  useEffect(() => {
    if (ready && start) frame.current?.contentWindow?.postMessage({ smsCall: start }, API_URL);
  }, [ready, start]);
  useEffect(() => {
    let retry: ReturnType<typeof setTimeout>;
    const fresh = () =>
      void newTicket(call)
        .then((smsTicket) => frame.current?.contentWindow?.postMessage({ smsTicket }, API_URL))
        .catch(() => (retry = setTimeout(fresh, 3000)));
    const listen = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow || e.origin !== API_URL || typeof e.data !== 'string') return;
      const kind = JSON.parse(e.data).call;
      if (kind === 'ready') setReady(true);
      if (kind === 'ticket') fresh();
      if (kind === 'end') void hangUp();
      if (kind === 'moved') moved();
    };
    window.addEventListener('message', listen);
    return () => {
      clearTimeout(retry);
      window.removeEventListener('message', listen);
    };
  }, [call]);
  return <iframe ref={frame} title="Call" src={`${API_URL}/call/${call}/`} allow={`camera ${API_URL}; microphone ${API_URL}; autoplay`} style={{ border: 0, width: '100%', height: '100%', flex: 1 }} />;
}
