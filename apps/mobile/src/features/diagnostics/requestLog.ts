// Only known route shapes are printable. In particular, never fall back to a raw path segment.
const routes = [
  '/me', '/app/version', '/updates/manifest', '/projects', '/sections', '/tags', '/tasks',
  '/task-completions', '/task-tags', '/habits', '/focus-sessions', '/mcp-connections',
  '/projects/:id', '/sections/:id', '/tags/:id', '/tasks/reschedule-overdue', '/tasks/parse',
  '/tasks/:id', '/tasks/:id/complete', '/tasks/:id/reopen', '/tasks/:id/tags/:id',
  '/habits/:id', '/habits/:id/logs', '/habits/:id/logs/:date', '/habits/:id/stats',
  '/focus-sessions/:id', '/focus-sessions/:id/finish', '/mcp-connections/:id', '/mcp/:token',
];
const rpc = [
  'dayframe_exchange_records', 'dayframe_personal_access', 'dayframe_mcp_change',
  'dayframe_save_day_types', 'dayframe_save_weekly_memo', 'dayframe_save_workout_routines',
];
const tables = ['projects', 'sections', 'tags', 'tasks', 'task_tags', 'habits', 'habit_logs', 'focus_sessions'];
const authRoutes = ['token', 'user', 'signup', 'logout', 'verify', 'recover', 'resend', 'reauthenticate'];

export function endpoint(url: string): string {
  const path = url.split(/[?#]/, 1)[0].replace(/^https?:\/\/[^/]+/, '').replace(/\/$/, '');
  const [, service, version, name, fn] = path.split('/', 5);
  if (service === 'auth' && version === 'v1') return authRoutes.includes(name) ? 'auth/' + name : 'auth';
  if (service === 'rest' && version === 'v1') {
    if (name === 'rpc') return rpc.includes(fn) ? fn : 'rpc';
    return tables.includes(name) ? 'rest/' + name : 'rest';
  }
  const parts = path.replace(/^(?:\/functions\/v1)?\/api(?:\/v1)?\//, '/').split('/');
  return routes.find(route => {
    const shape = route.split('/');
    return shape.length === parts.length && shape.every((part, i) => part.startsWith(':') || part === parts[i]);
  }) ?? 'api';
}

// Codes returned by Dayframe or assigned by the app. Arbitrary server text must stay out of both logs.
const codes = [
  'AUTH_UNAVAILABLE', 'BODY_TOO_LARGE', 'CONFLICT', 'DATABASE_UNAVAILABLE', 'FORBIDDEN', 'INVALID_INPUT',
  'INVALID_JSON', 'INVALID_QUERY', 'INVALID_REFERENCE', 'INVALID_SCHEDULE', 'METHOD_NOT_ALLOWED', 'NETWORK',
  'NOT_FOUND', 'RATE_LIMITED', 'RECOVERY_RPC_MISSING', 'SERVER', 'SERVICE_UNAVAILABLE', 'STALE_RESOURCE', 'TOO_LARGE',
  'UNAUTHORIZED', 'UNSIGNED_UPDATE', 'UNSUPPORTED_MEDIA_TYPE', 'UNSUPPORTED_PROTOCOL',
];

export function appCode(code: unknown): string | undefined {
  return typeof code === 'string' && (codes.includes(code) || /^HTTP_\d{3}$/.test(code)) ? code : undefined;
}

const LIMIT = 20;
const KEY = 'dayframe-request-log';
const idHeaders = ['sb-request-id', 'x-request-id', 'cf-ray'] as const;
type IdHeader = typeof idHeaders[number];
export interface RequestTrace {
  at: string;
  endpoint: string;
  status: number;
  code?: string;
  ids: Partial<Record<IdHeader, string>>;
}

function safeTrace(trace: RequestTrace): RequestTrace {
  const ids: RequestTrace['ids'] = {};
  for (const name of idHeaders) {
    const id = trace.ids[name];
    // A single gateway identifier, never a list, bearer token, JWT or MCP secret.
    if (typeof id === 'string' && /^[a-zA-Z0-9_-]{1,40}$/.test(id)) ids[name] = id;
  }
  const { at, endpoint, status, code } = trace;
  return { at, endpoint, status, ids, code: appCode(code) };
}

export function formatTrace(trace: RequestTrace): string {
  const ids = idHeaders.filter(name => trace.ids[name]).map(name => name + '=' + trace.ids[name]);
  return [trace.at, trace.endpoint, 'HTTP ' + trace.status, trace.code, '요청 ID ' + (ids.join(' ') || '없음')]
    .filter(Boolean).join(' · ');
}

interface Storage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

/** Fixed slots, one lazy read and at most one outstanding write, even in a retry burst. */
export class RequestLog {
  private slots: RequestTrace[] = [];
  private next = 0;
  private listeners = new Set<() => void>();
  private loaded?: Promise<void>;
  private saving = false;
  private dirty = false;
  private storage?: Storage;
  private readonly getStorage: () => Storage | Promise<Storage>;

  constructor(getStorage: () => Storage | Promise<Storage>) {
    this.getStorage = getStorage;
  }

  get size() { return this.slots.length; }
  latest = (): RequestTrace | undefined => this.slots[(this.next + LIMIT - 1) % LIMIT];
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    void this.load();
    return () => { this.listeners.delete(listener); };
  };

  // Newest first. Linear work is confined to display and persistence.
  snapshot(): RequestTrace[] {
    return Array.from({ length: this.slots.length }, (_, i) => this.slots[(this.next + LIMIT - 1 - i) % LIMIT]);
  }

  private push(trace: RequestTrace) {
    this.slots[this.next] = trace;
    this.next = (this.next + 1) % LIMIT;
  }

  record(url: string, response: Response, code?: string) {
    try {
      if (!Number.isInteger(response.status)) return;
      const ids: RequestTrace['ids'] = {};
      for (const name of idHeaders) {
        try { ids[name] = response.headers.get(name) ?? undefined; } catch { /* unavailable */ }
      }
      this.push(safeTrace({ at: new Date().toISOString(), endpoint: endpoint(url), status: response.status, code, ids }));
      this.dirty = true;
      if (!this.saving) void this.save();
    } catch { /* Diagnostics must not affect the request. */ }
  }

  private async restore() {
    try {
      this.storage = await this.getStorage();
      const raw = await this.storage.getItem(KEY);
      if (!raw) return;
      const stored: unknown = JSON.parse(raw);
      if (!Array.isArray(stored)) return;
      const early = this.snapshot();
      const prior = stored.slice(0, LIMIT - early.length).filter(item =>
        item?.ids && typeof item.endpoint === 'string' && typeof item.at === 'string'
        && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(item.at) && Number.isInteger(item.status)
        && (routes.includes(item.endpoint) || rpc.includes(item.endpoint)
          || ['api', 'auth', 'rest', 'rpc'].includes(item.endpoint)
          || authRoutes.some(name => item.endpoint === 'auth/' + name)
          || tables.some(name => item.endpoint === 'rest/' + name)));
      this.slots = prior.reverse().map(safeTrace);
      this.next = this.slots.length % LIMIT;
      for (const trace of early.reverse()) this.push(trace);
    } catch { /* Keep the in-memory ring if storage is unavailable. */ }
  }

  load() {
    return this.loaded ??= this.restore().then(() => this.notify());
  }

  private notify() {
    for (const listener of this.listeners) {
      try { listener(); } catch { /* Ignore a failing observer. */ }
    }
  }

  private async save() {
    this.saving = true;
    try {
      await this.load();
      while (this.dirty) {
        this.dirty = false;
        this.notify();
        try { await this.storage?.setItem(KEY, JSON.stringify(this.snapshot())); }
        catch { /* A later failure may still be saved. */ }
      }
    } catch { /* Best effort only. */ }
    finally { this.saving = false; }
  }
}

export const requestLog = new RequestLog(async () => (await import('@react-native-async-storage/async-storage')).default);
