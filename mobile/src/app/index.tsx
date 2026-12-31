import { Redirect } from 'expo-router';

import { useSession } from '@/lib/api';

export default function Index() {
  const user = useSession((s) => s.user);
  return <Redirect href={user ? '/today' : '/login'} />;
}
