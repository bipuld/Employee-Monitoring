import { requestRecordingPermissionsAsync } from 'expo-audio';
import { requestCameraPermissionsAsync } from 'expo-image-picker';
import { useAwake } from '@/lib/awake';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { WebView } from 'react-native-webview';

import { hangUp, moved, newTicket } from '@/lib/calls';
import { API_URL } from '@/lib/config';
import { toast } from '@/lib/store';

export interface FrameProps { call: string; video: boolean; start: object | null; warm: boolean }
/** Escape JSON for injection into a script. */
const script = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const safe = () => API_URL.replace(/^http:/, 'https:');

/**
 * The page that holds the microphone, the camera and the connection; the portal uses the same one. The app
 * fetches it and talks to the server for it: phones give a page the microphone only at a secure address,
 * so this also lets calls work with a server on the same Wi-Fi.
 */
export function CallFrame({ call, video, start, warm }: FrameProps) {
  useAwake('CallFrame'); // a phone that falls asleep would switch the camera off
  const view = useRef<WebView<object>>(null);
  const socket = useRef<WebSocket | null>(null);
  const [allowed, setAllowed] = useState(false);
  const [html, setHtml] = useState('');
  const [ready, setReady] = useState(false);
  const wanted = !!start || warm; // the caller is asked for the microphone while it rings, not after
  const run = (code: string) => view.current?.injectJavaScript(`${code};true;`);

  useEffect(() => {
    let open = true;
    const load = () =>
      fetch(`${API_URL}/call/${call}/?app=1`)
        .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
        .then((page) => open && setHtml(page))
        .catch(() => open && setTimeout(load, 1500));
    void load();
    return () => {
      open = false;
      const ws = socket.current;
      socket.current = null;
      ws?.close();
    };
  }, [call]);
  useEffect(() => {
    if (!wanted) return;
    void (async () => {
      const mic = await requestRecordingPermissionsAsync().catch(() => null);
      if (video) await requestCameraPermissionsAsync().catch(() => null); // without a camera the call goes on with voice
      if (mic?.granted) return setAllowed(true);
      toast({ title: 'Staff Management System may not use the microphone', body: 'Allow it in the settings of your phone.', tone: 'bad' });
      void hangUp();
    })();
  }, [wanted, video]);
  useEffect(() => {
    // Only the camera: opening the microphone would change how the ringing tone sounds.
    if (ready && allowed && warm && video) run('smsWarm({ video: true })');
  }, [ready, allowed, warm, video]);
  useEffect(() => {
    if (ready && allowed && start) run(`smsStart(${script(start)})`);
  }, [ready, allowed, start]);

  function join(ticket: string) {
    const ws = new WebSocket(`${API_URL.replace(/^http/, 'ws')}/ws/call/${call}/?ticket=${encodeURIComponent(ticket)}`);
    socket.current = ws;
    ws.onopen = () => run('smsOpen()');
    ws.onmessage = (e) => run(`smsSignal(${script(JSON.parse(e.data))})`);
    ws.onclose = () => socket.current === ws && run('smsLost()');
  }
  if (!html) return <View style={{ flex: 1 }} />;
  return (
    <WebView<object>
      ref={view} source={{ html, baseUrl: safe() }} originWhitelist={['*']} style={{ flex: 1, backgroundColor: '#0D0F11' }} mixedContentMode="always" androidLayerType="hardware"
      allowsInlineMediaPlayback mediaPlaybackRequiresUserAction={false} mediaCapturePermissionGrantType="grant"
      onShouldStartLoadWithRequest={({ url }) => url === 'about:blank' || url.startsWith(safe())}
      onMessage={(e) => {
        const m = JSON.parse(e.nativeEvent.data);
        if (m.call === 'ready') setReady(true);
        if (m.call === 'signal' && socket.current?.readyState === 1) socket.current.send(JSON.stringify(m.data));
        if (m.call === 'join') join(m.ticket);
        if (m.call === 'ticket') newTicket(call).then((ticket) => run(`smsTicket(${script(ticket)})`)).catch(() => run('smsLost()'));
        if (m.call === 'end') void hangUp();
        if (m.call === 'moved') moved();
        if (m.call === 'blocked') {
          const ws = socket.current;
          socket.current = null;
          ws?.close();
        }
      }}
    />
  );
}
