import { Loading, Screen } from '@/components/ui';
import { useSession } from '@/data/session';
import { DeletedNotes } from '@/features/notes/DeletedNotes';

export default function DeletedNotesRoute() {
  const { account } = useSession();
  return account ? <DeletedNotes key={account.id} owner={account.id} /> : <Screen><Loading /></Screen>;
}
