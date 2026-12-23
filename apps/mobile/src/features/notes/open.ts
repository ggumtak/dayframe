import { router } from 'expo-router';

import { uuid } from '@/lib/ids';

export const openNote = (id: string) => router.push({ pathname: '/note', params: { id } });
/** The note is stored only once something is written in it. */
export const openNewNote = (book?: { id: string; title: string }) =>
  router.push({ pathname: '/note', params: { id: uuid(), fresh: '1', ...(book && { book: book.id, bookTitle: book.title }) } });
