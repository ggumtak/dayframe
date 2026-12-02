/** What the Android guard reports about itself (`guardLog()`), as text for the copied error report. */

/** A window decision (`d`), a notification during a run (`n`: `quiet` with Do Not Disturb on, else `kept`), or a screen mark (`m`). */
interface GuardEvent { t: number; p?: string; c?: string; d?: string; n?: string; r?: string; a?: number; m?: string }

interface GuardLogJson {
  now: number;
  service: boolean;
  run: { active: boolean; armed: boolean; armedUntil: number; stepApp: string; allowed: string[]; launchable: number; quiet?: boolean };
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
    '루틴 실행 ' + (run.active ? (run.armed ? '진행 중, 차단 ' + iso(run.armedUntil) + '까지' : '진행 중, 차단 끝남') : '없음'),
  ];
  if (run.active) {
    lines.push('루틴 앱 ' + (run.stepApp || '-'));
    lines.push('허용 ' + (run.allowed ?? []).length + '개: ' + (run.allowed ?? []).join(', '));
    lines.push('실행 가능 앱 ' + run.launchable + '개');
    lines.push('방해 금지 ' + (run.quiet ? '루틴이 켬' : '루틴이 켜지 않음'));
  }
  lines.push('집중 차단 앱 ' + ((block.apps ?? []).join(', ') || '-') + ' · ' + ((block.scopes ?? []).join(', ') || '-')
    + ' · 뽀모도로 ' + iso(block.focusUntil) + (block.routine ? ' · 루틴 ' + block.routine + ' ' + iso(block.routineUntil) : ''));
  lines.push('최근 ' + events.length + '건 (새것부터)');
  for (const event of [...events].reverse()) {
    if (event.m) lines.push(iso(event.t) + ' · ' + event.m);
    else if (event.n) lines.push(iso(event.t) + ' 알림 ' + event.n + ' ' + (event.p ?? '?') + ' ' + (event.r ?? ''));
    else {
      lines.push(iso(event.t) + ' ' + (event.d ?? '?') + ' ' + (event.p ?? '?') + ' ' + (event.r ?? '')
        + (event.c ? ' ' + event.c : '') + (typeof event.a === 'number' ? ' 허용' + event.a : ''));
    }
  }
  return lines;
}
