/** What the Android guard reports about itself (`guardLog()`), as text for the copied error report. */

/**
 * A window decision (`d`), a notification while focusing or during a run (`n`: `removed`, `dnd` or `kept`), or a
 * screen mark (`m`).
 */
interface GuardEvent {
  t: number; p?: string; c?: string; d?: string; n?: string; r?: string; a?: number; m?: string;
  /** Held back by Do Not Disturb, and Android's suppressed visual effects for it (bitmask). */
  i?: boolean; v?: number;
}

interface GuardLogJson {
  now: number;
  service: boolean;
  listener?: { enabled: boolean; connected: boolean };
  run: { active: boolean; armed: boolean; armedUntil: number; stepApp: string; allowed: string[]; launchable: number; stepApps?: string[] };
  quiet?: { mode: string; status?: string; until: number; focusUntil: number; dnd: boolean; hidden: number; common: string[] };
  block: { apps: string[]; scopes: string[]; focusUntil: number; routine: string; routineUntil: number };
  events: GuardEvent[];
}

const iso = (ms: number): string => (Number.isFinite(ms) && ms > 0 && ms < 8.64e15 ? new Date(ms).toISOString() : '-');

/** Lines for the report, newest decision first; nothing when the guard gave no log or an unreadable one. */
export function formatGuardLog(raw: string | null | undefined): string[] {
  if (!raw) return [];
  let log: GuardLogJson;
  try {
    log = JSON.parse(raw) as GuardLogJson;
  } catch {
    return ['앱 차단 기록: 읽지 못함'];
  }
  const run = log.run ?? { active: false, armed: false, armedUntil: 0, stepApp: '', allowed: [], launchable: 0 };
  const block = log.block ?? { apps: [], scopes: [], focusUntil: 0, routine: '', routineUntil: 0 };
  const events = Array.isArray(log.events) ? log.events : [];
  const lines = [
    '앱 차단 기록',
    '접근성 서비스 ' + (log.service ? '연결됨' : '연결 안 됨'),
    ...(log.listener
      ? ['알림 접근 ' + (log.listener.enabled ? '허용됨' : '허용 안 됨') + ' · ' + (log.listener.connected ? '연결됨' : '연결 안 됨')]
      : []),
    '루틴 실행 ' + (run.active ? (run.armed ? '진행 중, 차단 ' + iso(run.armedUntil) + '까지' : '진행 중, 차단 끝남') : '없음'),
  ];
  if (run.active) {
    lines.push('지금 루틴 앱 ' + (run.stepApp || '-') + ' · 루틴 앱 전체 ' + ((run.stepApps ?? []).join(', ') || '-'));
    lines.push('허용 ' + (run.allowed ?? []).length + '개: ' + (run.allowed ?? []).join(', '));
    lines.push('실행 가능 앱 ' + run.launchable + '개');
  }
  if (log.quiet) {
    const quiet = log.quiet;
    lines.push('집중 · 루틴 중 알림 ' + quiet.mode + (quiet.status ? '/' + quiet.status : '') + ' · ' + (quiet.until > log.now ? iso(quiet.until) + '까지' : '지금 아님')
      + ' · 집중 ' + iso(quiet.focusUntil) + ' · 방해금지 ' + (quiet.dnd ? '켬' : '안 켬') + ' · 숨긴 알림 ' + quiet.hidden + '개');
    lines.push('허용 앱 목록 ' + ((quiet.common ?? []).join(', ') || '-'));
  }
  lines.push('집중 차단 앱 ' + ((block.apps ?? []).join(', ') || '-') + ' · ' + ((block.scopes ?? []).join(', ') || '-')
    + ' · 뽀모도로 ' + iso(block.focusUntil) + (block.routine ? ' · 루틴 ' + block.routine + ' ' + iso(block.routineUntil) : ''));
  lines.push('최근 ' + events.length + '건 (새것부터)');
  for (const event of [...events].reverse()) {
    if (event.m) lines.push(iso(event.t) + ' · ' + event.m);
    else if (event.n) {
      lines.push(iso(event.t) + ' 알림 ' + event.n + ' ' + (event.p ?? '?') + ' ' + (event.r ?? '')
        + (typeof event.i === 'boolean' ? (event.i ? ' 방해금지가잡음' : ' 방해금지통과') : '')
        + (typeof event.v === 'number' ? ' fx' + event.v : ''));
    }
    else {
      lines.push(iso(event.t) + ' ' + (event.d ?? '?') + ' ' + (event.p ?? '?') + ' ' + (event.r ?? '')
        + (event.c ? ' ' + event.c : '') + (typeof event.a === 'number' ? ' 허용' + event.a : ''));
    }
  }
  return lines;
}
