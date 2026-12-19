import { Loading, Screen } from '@/components/ui';
import { useSession } from '@/data/session';
import { ReadingScreen } from '@/features/reading/ReadingScreen';

export default function ReadingRoute() {
  const { account } = useSession();
  return account ? <ReadingScreen key={account.id} owner={account.id} /> : <Screen><Loading /></Screen>;
}
