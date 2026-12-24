import { useLocalSearchParams } from 'expo-router';

import { Loading, Screen } from '@/components/ui';
import { useSession } from '@/data/session';
import { RecordsSearch } from '@/features/records/RecordsSearch';

export default function RecordsSearchRoute() {
  const { account } = useSession();
  const { q } = useLocalSearchParams<{ q?: string }>();
  return account ? <RecordsSearch key={account.id} owner={account.id} initial={typeof q === 'string' ? q : ''} /> : <Screen><Loading /></Screen>;
}
