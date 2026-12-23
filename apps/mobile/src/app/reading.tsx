import { useLocalSearchParams } from 'expo-router';

import { Loading, Screen } from '@/components/ui';
import { useSession } from '@/data/session';
import { ReadingScreen } from '@/features/reading/ReadingScreen';

export default function ReadingRoute() {
  const { account } = useSession();
  const { book } = useLocalSearchParams<{ book?: string }>();
  return account ? <ReadingScreen key={account.id} owner={account.id} bookId={book} /> : <Screen><Loading /></Screen>;
}
