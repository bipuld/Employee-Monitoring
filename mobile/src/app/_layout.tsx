import { Mukta_400Regular } from '@expo-google-fonts/mukta/400Regular';
import { Mukta_700Bold } from '@expo-google-fonts/mukta/700Bold';
import { Onest_400Regular } from '@expo-google-fonts/onest/400Regular';
import { Onest_600SemiBold } from '@expo-google-fonts/onest/600SemiBold';
import { Onest_800ExtraBold } from '@expo-google-fonts/onest/800ExtraBold';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import { AlarmLayer } from '@/components/AlarmLayer';
import { CallLayer } from '@/components/CallLayer';
import { LockLayer } from '@/components/LockLayer';
import { Toasts } from '@/components/Toasts';
import { UpdateLayer } from '@/components/UpdateLayer';
import { clearAlarms } from '@/lib/alarms';
import { api, loadSession, setUser, useSession } from '@/lib/api';
import { checkRinging } from '@/lib/calls';
import { useLive } from '@/lib/live';
import { listenForTaps, registerPush } from '@/lib/push';
import { cache, forgetData, persister } from '@/lib/queries';
import { loadLook, useColors } from '@/lib/theme';
import type { User } from '@/lib/types';

void SplashScreen.preventAutoHideAsync();

/** Rendered inside the query provider, so live updates can refresh the cache. */
function SignedIn({ id }: { id: number }) {
  useLive(id);
  useEffect(() => {
    void checkRinging(); // at once, before the live connection: the app may have been opened by a call
    void registerPush();
    void api<User>('/api/me/').then(setUser, () => undefined);
    return listenForTaps();
  }, [id]);
  return (
    <>
      <AlarmLayer />
      <CallLayer />
    </>
  );
}

/** Keeps the tabs behind deep-linked screens, so Back works. */
export const unstable_settings = { anchor: '(tabs)' };

export default function Root() {
  const c = useColors();
  const { ready, user } = useSession();
  const [fonts, trouble] = useFonts({ Onest400: Onest_400Regular, Onest600: Onest_600SemiBold, Onest800: Onest_800ExtraBold, Mukta400: Mukta_400Regular, Mukta700: Mukta_700Bold });
  const loaded = ready && (fonts || !!trouble);
  const id = user?.id;
  useEffect(() => {
    void loadLook();
    void loadSession();
  }, []);
  useEffect(() => {
    if (loaded) void SplashScreen.hideAsync();
  }, [loaded]);
  useEffect(() => {
    if (!ready || id) return;
    forgetData();
    void clearAlarms();
  }, [ready, id]);
  if (!loaded) return null;
  return (
    <PersistQueryClientProvider
      client={cache}
      persistOptions={{ persister, maxAge: 7 * 86400000, buster: String(id ?? 0), dehydrateOptions: { shouldDehydrateQuery: (q) => q.state.status === 'success' && !['media', 'mail', 'mails'].includes(String(q.queryKey[0])) } }}
    >
      <StatusBar style={c.dark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: c.page }, headerTintColor: c.ink, headerTitleStyle: { fontFamily: 'Onest600', fontSize: 18 }, headerShadowVisible: false,
          headerBackButtonDisplayMode: 'minimal', contentStyle: { backgroundColor: c.page },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Protected guard={!user}>
          <Stack.Screen name="login" options={{ headerShown: false }} />
          <Stack.Screen name="forgot" options={{ title: 'Forgot password' }} />
        </Stack.Protected>
        <Stack.Protected guard={!!user}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="task/[id]" options={{ title: 'Task' }} />
          <Stack.Screen name="review" options={{ title: 'To approve' }} />
          <Stack.Screen name="task/form" options={{ title: 'New task', presentation: 'modal' }} />
          <Stack.Screen name="chat/[key]" options={{ title: '' }} />
          <Stack.Screen name="notices" options={{ title: 'Notifications' }} />
          <Stack.Screen name="mail/index" options={{ title: 'Mail' }} />
          <Stack.Screen name="mail/[uid]" options={{ title: '' }} />
          <Stack.Screen name="mail/write" options={{ title: 'New email', presentation: 'modal' }} />
          <Stack.Screen name="calendar/index" options={{ title: 'Calendar' }} />
          <Stack.Screen name="calendar/form" options={{ title: 'New event', presentation: 'modal' }} />
          <Stack.Screen name="team" options={{ title: 'Team' }} />
          <Stack.Screen name="ask" options={{ title: 'Ask' }} />
          <Stack.Screen name="settings" options={{ title: 'Settings' }} />
        </Stack.Protected>
        <Stack.Protected guard={!!user?.manages}>
          <Stack.Screen name="overview" options={{ title: 'Overview' }} />
          <Stack.Screen name="invite" options={{ title: 'Invite someone', presentation: 'modal' }} />
        </Stack.Protected>
        <Stack.Protected guard={user?.role === 'owner'}>
          <Stack.Screen name="department" options={{ title: 'Department', presentation: 'modal' }} />
        </Stack.Protected>
      </Stack>
      {id && <SignedIn key={id} id={id} />}
      <Toasts />
      <UpdateLayer />
      <LockLayer />
    </PersistQueryClientProvider>
  );
}
