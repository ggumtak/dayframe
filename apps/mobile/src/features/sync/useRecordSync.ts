import { onlineManager } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { auth } from '@/lib/auth';
import { env } from '@/lib/env';

import { exchangeRecords, onRecordEdit, reloadWidgetRecord } from './storage';

let status = '연결 대기';
const listeners = new Set<() => void>();
function setStatus(value: string) {
  if (status === value) return;
  status = value;
  listeners.forEach(fn => fn());
}
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const useRecordSyncStatus = () => useSyncExternalStore(subscribe, () => status, () => status);

export function useRecordSync(id?: string) {
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    let running = false;
    let again = false;
    let delay: ReturnType<typeof setTimeout>;
    const run = async () => {
      if (controller.signal.aborted || AppState.currentState === 'background') return;
      if (!onlineManager.isOnline()) { setStatus('연결되면 동기화'); return; }
      if (running) { again = true; return; }
      running = true;
      try {
        do {
          again = false;
          const more = await exchangeRecords(id, async (known, changes) => {
            const { data } = await auth.getSession();
            if (controller.signal.aborted || data.session?.user.id !== id) throw new Error('Session changed');
            const response = await fetch(env.supabaseUrl + '/rest/v1/rpc/dayframe_exchange_records', {
              method: 'POST', signal: controller.signal,
              headers: { apikey: env.supabaseKey, Authorization: 'Bearer ' + data.session.access_token, 'Content-Type': 'application/json' },
              body: JSON.stringify({ known, changes }),
            });
            if (!response.ok) throw new Error('Record exchange failed');
            return response.json();
          });
          again ||= more;
        } while (again && !controller.signal.aborted && AppState.currentState !== 'background');
        if (!controller.signal.aborted) setStatus('최근 확인 ' + new Date().toLocaleTimeString('ko-KR'));
      } catch {
        if (!controller.signal.aborted) setStatus('동기화 대기 · 자동 재시도');
      } finally { running = false; }
    };
    const edit = onRecordEdit(() => {
      setStatus('동기화 대기');
      clearTimeout(delay);
      delay = setTimeout(run, 450);
    });
    const timer = setInterval(run, 15_000);
    const focus = AppState.addEventListener('change', value => { if (value === 'active') void reloadWidgetRecord(id).then(run).catch(() => {}); });
    const online = onlineManager.subscribe(value => { if (value) void run(); });
    void run();
    return () => { controller.abort(); clearTimeout(delay); clearInterval(timer); focus.remove(); online(); edit(); setStatus('연결 대기'); };
  }, [id]);
}
