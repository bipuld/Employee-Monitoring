import { router, usePathname } from 'expo-router';
import { useEffect } from 'react';

import { useSession } from '@/lib/api';

/** Redirects to the home screen or the login. */
export default function Index() {
  const user = useSession((s) => s.user);
  const here = usePathname() === '/';
  useEffect(() => {
    if (!here) return;
    const timer = setTimeout(() => router.replace(user ? '/today' : '/login'), 0); // after the closed screens are gone
    return () => clearTimeout(timer);
  }, [here, user]);
  return null;
}
