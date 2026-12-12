import { router } from 'expo-router';

import { useSession } from '@/data/session';
import { BucketList } from '@/features/bucket/BucketList';

export default function BucketListScreen() {
  const { account } = useSession();
  if (!account) return null;
  return (
    <BucketList key={account.id} owner={account.id}
      onBack={() => router.canGoBack() ? router.back() : router.replace('/inbox')} />
  );
}
