import { useLocalSearchParams } from 'expo-router';

import { Loading, Screen } from '@/components/ui';
import { useSession } from '@/data/session';
import { NoteScreen } from '@/features/notes/NoteScreen';

import { noteBook } from '../../../../packages/shared/notes';

export default function NoteRoute() {
  const { account } = useSession();
  const { id = '', fresh, book, bookTitle = '' } = useLocalSearchParams<{ id: string; fresh?: string; book?: string; bookTitle?: string }>();
  return account ? <NoteScreen key={account.id + id} owner={account.id} id={id} fresh={fresh === '1'}
    link={noteBook(book, bookTitle)} /> : <Screen><Loading /></Screen>;
}
