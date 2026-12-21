import { object } from '../../../../../packages/shared/bucket.ts';
import { READING_LIMITS, type ReadingEdition, readingIsbn } from '../../../../../packages/shared/reading.ts';

export type CatalogResult<T> = { status: 'ok'; value: T } | {
  status: 'invalid' | 'notFound' | 'cancelled' | 'timeout' | 'limited' | 'unavailable';
};
export type CatalogMatch = { workId: string; title: string; author: string | null; editionId: string | null };
export type CatalogEdition = {
  id: string;
  book: ReadingEdition;
  published: string | null;
  language: string | null;
  format: string | null;
};
export type EditionList = { choices: CatalogEdition[]; nextOffset: number | null };

const base = 'https://openlibrary.org';
const pageSize = 20;
const cacheSize = 24;
const cacheMs = 15 * 60_000;
const timeoutMs = 8_000;
const workId = (key: unknown) => typeof key === 'string' ? /^(?:\/works\/)?(OL\d{1,16}W)$/.exec(key)?.[1] : undefined;
const editionId = (key: unknown) => typeof key === 'string' ? /^(?:\/books\/)?(OL\d{1,16}M)$/.exec(key)?.[1] : undefined;
export function text(v: unknown, limit: number): string | null {
  if (typeof v !== 'string' || v.includes('\0') || /[\uD800-\uDFFF]/u.test(v)) return null;
  const s = v.trim().replace(/\s+/g, ' ');
  return s && s.length <= limit ? s : null;
}
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
const first = (v: unknown, limit: number) => text(list(v)[0], limit);

function matches(data: unknown): CatalogMatch[] | null {
  if (!object(data) || !Array.isArray(data.docs)) return null;
  const result = new Map<string, CatalogMatch>();
  for (const work of data.docs.slice(0, 8)) {
    if (!object(work)) continue;
    const id = workId(work.key);
    if (!id || result.has(id)) continue;
    const preferred = object(work.editions) ? list(work.editions.docs)[0] : null;
    const hit = object(preferred) ? preferred : {};
    const title = text(hit.title, READING_LIMITS.title) ?? text(work.title, READING_LIMITS.title);
    if (title) result.set(id, { workId: id, title, author: first(work.author_name, READING_LIMITS.author),
      editionId: editionId(hit.key) ?? null });
  }
  return result.size ? [...result.values()] : null;
}

// Only an edition's own number_of_pages is evidence. Work medians, arbitrary
// pagination strings and other editions' page counts never enter a book.
function edition(data: unknown, expectedId?: string, expectedIsbn?: string): CatalogEdition | null {
  if (!object(data)) return null;
  const id = editionId(data.key);
  const title = text(data.title, READING_LIMITS.title);
  if (!id || (expectedId && id !== expectedId) || !title) return null;
  const codes = [...list(data.isbn_13), ...list(data.isbn_10)]
    .map(v => typeof v === 'string' ? readingIsbn(v) : null).filter(v => v !== null);
  if (expectedIsbn && !codes.includes(expectedIsbn)) return null;
  const n = data.number_of_pages;
  const totalPages = typeof n === 'number' && Number.isSafeInteger(n) && n > 0 && n <= READING_LIMITS.pages ? n : null;
  const languages = list(data.languages).map(v => object(v) && typeof v.key === 'string'
    ? /^\/languages\/([a-z]{3})$/.exec(v.key)?.[1] : null);
  return {
    id, published: text(data.publish_date, 60), format: text(data.physical_format, 60),
    language: languages.includes('kor') ? 'kor' : languages[0] ?? null,
    book: {
      title, author: first(data.author_name, READING_LIMITS.author), publisher: first(data.publishers, READING_LIMITS.publisher),
      isbn13: expectedIsbn ?? codes[0] ?? null, totalPages,
      pageSource: totalPages === null ? null : 'openlibrary', sourceId: totalPages === null ? null : id,
    },
  };
}

function editions(data: unknown, offset: number): EditionList | null {
  if (!object(data) || !Array.isArray(data.entries)) return null;
  const choices = new Map<string, CatalogEdition>();
  for (const raw of data.entries.slice(0, pageSize)) {
    const item = edition(raw);
    if (item && !choices.has(item.id)) choices.set(item.id, item);
  }
  const next = offset + pageSize;
  return choices.size ? {
    choices: [...choices.values()].sort((a, b) => Number(b.language === 'kor') - Number(a.language === 'kor')),
    nextOffset: data.entries.length >= pageSize && typeof data.size === 'number' && data.size > next ? next : null,
  } : null;
}

type FetchCatalog = (url: string, init: { signal: AbortSignal; headers: Record<string, string> }) =>
  Promise<{ status: number; json(): Promise<unknown> }>;

// An editor can close and reopen within a second. Share only a timestamp
// across sessions using the same transport, never search terms or results.
const nextRequest = new WeakMap<FetchCatalog, number>();

// One foreground search session. New requests supersede old ones even while
// throttled. No persistent cache, background retries or timer on idle.
export function createOpenLibrary(fetchCatalog: FetchCatalog = fetch) {
  const cache = new Map<string, { expires: number; json: string }>();
  let cancel: (() => void) | undefined;

  async function request<T>(path: string | null, parse: (data: unknown) => T | null, signal?: AbortSignal): Promise<CatalogResult<T>> {
    cancel?.();
    if (signal?.aborted) return { status: 'cancelled' };
    if (!path) return { status: 'invalid' };
    const cached = cache.get(path);
    if (cached && cached.expires > Date.now()) return { status: 'ok', value: JSON.parse(cached.json) };
    cache.delete(path);
    return new Promise(resolve => {
      let timer: ReturnType<typeof setTimeout>;
      const controller = new AbortController();
      let settled = false;
      function finish(result: CatalogResult<T>) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        cancel = undefined;
        if (result.status === 'cancelled' || result.status === 'timeout') controller.abort();
        resolve(result);
      }
      function abort() { finish({ status: 'cancelled' }); }
      cancel = abort;
      signal?.addEventListener('abort', abort);
      const run = async () => {
        const now = Date.now();
        const wait = (nextRequest.get(fetchCatalog) ?? now) - now;
        // Recheck the slot after waking, but don't strand a request on a
        // clock adjustment. The maximum legitimate gap is one second.
        if (wait > 0 && wait <= 1_000) {
          timer = setTimeout(run, wait);
          return;
        }
        nextRequest.set(fetchCatalog, now + 1_000);
        timer = setTimeout(() => finish({ status: 'timeout' }), timeoutMs);
        try {
          const response = await fetchCatalog(base + path, { signal: controller.signal, headers: { Accept: 'application/json' } });
          if (settled) return;
          if (response.status === 429) return finish({ status: 'limited' });
          if (response.status === 404) return finish({ status: 'notFound' });
          if (response.status !== 200) return finish({ status: 'unavailable' });
          const data = await response.json();
          if (settled) return;
          const value = parse(data);
          if (value === null) return finish({ status: 'notFound' });
          if (cache.size >= cacheSize) cache.delete(cache.keys().next().value!);
          cache.set(path, { expires: Date.now() + cacheMs, json: JSON.stringify(value) });
          finish({ status: 'ok', value });
        } catch {
          finish({ status: 'unavailable' });
        }
      };
      void run();
    });
  }

  return {
    search(title: string, author = '', signal?: AbortSignal) {
      const name = text(title, READING_LIMITS.title);
      const by = text(author, READING_LIMITS.author);
      const path = name && (!author.trim() || by) ? '/search.json?title=' + encodeURIComponent(name)
        + (by ? '&author=' + encodeURIComponent(by) : '') + '&lang=ko&fields=key,title,author_name,editions&limit=8' : null;
      return request(path, matches, signal);
    },
    editions(work: string, offset = 0, signal?: AbortSignal) {
      const id = workId(work);
      const path = id && Number.isSafeInteger(offset) && offset >= 0
        ? '/works/' + id + '/editions.json?limit=' + pageSize + '&offset=' + offset : null;
      return request(path, data => editions(data, offset), signal);
    },
    edition(key: string, signal?: AbortSignal) {
      const id = editionId(key);
      return request(id ? '/books/' + id + '.json' : null, data => edition(data, id), signal);
    },
    isbn(input: string, signal?: AbortSignal) {
      const isbn = readingIsbn(input);
      return request(isbn ? '/isbn/' + isbn + '.json' : null, data => edition(data, undefined, isbn ?? undefined), signal);
    },
    cancel() { cancel?.(); },
    clear() { cancel?.(); cache.clear(); },
  };
}
