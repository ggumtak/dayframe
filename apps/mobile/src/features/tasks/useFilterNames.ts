import { useEffect } from 'react';

import { claimedAccountId, queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import type { Project, Tag } from '@/lib/shared';

import { filterFollower, type Named, renamesBetween } from './filterNames';
import { editFilters } from './savedFilters';

/** Filters find lists and tags by name. Keeps the saved filters on the lists and tags they were made for, wherever one of those gets a new name. */
export function useFilterNames(owner?: string) {
  useEffect(() => {
    if (!owner) return;
    const read = () => ({
      lists: queryClient.getQueryData<Project[]>(keys.projects) as Named[] | undefined,
      tags: queryClient.getQueryData<Tag[]>(keys.tags) as Named[] | undefined,
    });
    let last = read();
    const follow = filterFollower();
    return queryClient.getQueryCache().subscribe(({ query }) => {
      const [name] = query.queryKey;
      if (name !== keys.projects[0] && name !== keys.tags[0]) return;
      const now = read();
      if (now.lists === last.lists && now.tags === last.tags) return;
      const lists = renamesBetween(last.lists, now.lists), tags = renamesBetween(last.tags, now.tags);
      last = { lists: now.lists ?? last.lists, tags: now.tags ?? last.tags };
      if (!lists.changes.length && !tags.changes.length) return;
      void editFilters(filters => follow(filters, lists, tags), () => claimedAccountId() === owner);
    });
  }, [owner]);
}
