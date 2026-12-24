import { onlineManager, useIsRestoring } from '@tanstack/react-query';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { redrawWidgets } from '@/features/widget/render';
import { auth } from '@/lib/auth';
import { env } from '@/lib/env';

import { syncFetchJson } from './http';
import { exchangeRecords, onRecordChange, onRecordEdit, reloadWidgetRecord, retryFailedSaves } from './storage';

// Only widget redraws need an allow-list. All recordKeys, including both daily
// diary stores, use onRecordEdit and exchangeRecords below.
const WIDGET_SYNC_KEYS = [
  'dayframe-day-type-v1',
  'dayframe-habit-meta-v1',
  'dayframe-habit-order-v1',
  'dayframe-today-order-v1',
] as const;

export const IDLE_SYNC_MS = 120_000;
/** The first exchange waits for an idle moment this long at most. React Native adds seconds of its own to an idle callback's limit. */
const FIRST_SYNC_MS = 3000;

let status = '연결 대기';
const listeners = new Set<() => void>();
function setStatus(value: string) {
  if (status === value) return;
  status = value;
  listeners.forEach(fn => fn());
}
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const getStatus = () => status;
/** The two states in which records are not going out. Everything else needs no word. */
export const SYNC_OFFLINE = '연결되면 동기화', SYNC_RETRY = '동기화 대기 · 자동 재시도';
export const useRecordSyncStatus = () => useSyncExternalStore(subscribe, getStatus, getStatus);

export function useRecordSync(id?: string) {
  const restoring = useIsRestoring();
  const screenReady = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    let running = false;
    let again = false;
    let delay: ReturnType<typeof setTimeout> | undefined;
    let widgetRefreshNeeded = false;
    // The first exchange reads and compares every record kept here. The first screen shows the same records without
    // it, so it is drawn before. NetInfo's first answer comes in that time too, and must not start it either.
    let waiting = true;
    let idle: ReturnType<typeof requestIdleCallback> | undefined;
    let limit: ReturnType<typeof setTimeout> | undefined;
    const stopWaiting = () => {
      waiting = false;
      if (idle !== undefined) cancelIdleCallback(idle);
      idle = undefined;
      clearTimeout(limit);
    };
    const unsubs = WIDGET_SYNC_KEYS.map((key) => onRecordChange(key, () => {
      if (running) widgetRefreshNeeded = true;
    }));
    const run = async (leaving = false) => {
      clearTimeout(delay);
      delay = undefined;
      if (controller.signal.aborted || (AppState.currentState === 'background' && !leaving)) return;
      if (!onlineManager.isOnline()) {
        setStatus(SYNC_OFFLINE);
        void retryFailedSaves(id);
        return;
      }
      // Started by an edit, it is the first one.
      stopWaiting();
      if (running) { again = true; return; }
      running = true;
      widgetRefreshNeeded = false;
      try {
        do {
          again = false;
          const more = await exchangeRecords(id, (known, changes) => syncFetchJson({
            url: env.supabaseUrl + '/rest/v1/rpc/dayframe_exchange_records',
            method: 'POST',
            apikey: env.supabaseKey,
            body: JSON.stringify({ known, changes }),
            accountId: id,
            signal: controller.signal,
            errorLabel: 'Record exchange failed',
            getSession: () => auth.getSession(),
            refreshSession: () => auth.refreshSession(),
          }));
          again ||= more;
        } while (again && !controller.signal.aborted && AppState.currentState !== 'background');
        if (!controller.signal.aborted) {
          setStatus('최신');
          if (widgetRefreshNeeded) void redrawWidgets().catch(() => {});
        }
      } catch {
        if (!controller.signal.aborted) setStatus(SYNC_RETRY);
      } finally { running = false; }
    };
    const edit = onRecordEdit(slow => {
      setStatus('동기화 대기');
      // A long text being typed is sent every five seconds: each request also names every record known here. Anything else goes at once, and takes the text along.
      if (slow && delay !== undefined) return;
      clearTimeout(delay);
      delay = setTimeout(() => void run(), slow ? 5000 : 450);
    });
    // Edits, coming to the front and reconnecting sync at once. The idle poll only brings other devices'
    // changes and retries a failed sync while the app stays open. Each poll wakes the radio, so keep it slow.
    const timer = setInterval(() => void run(), IDLE_SYNC_MS);
    const begin = (leaving = false) => {
      if (!waiting) return;
      stopWaiting();
      void run(leaving);
    };
    const focus = AppState.addEventListener('change', value => {
      if (value === 'active') {
        void reloadWidgetRecord(id).then(() => { if (!waiting) void run(); }).catch(() => {});
        return;
      }
      void retryFailedSaves(id);
      // Closed before the screen was idle: what waits from last time still goes out.
      begin(true);
    });
    const online = onlineManager.subscribe(value => { if (value && !waiting) void run(); });
    screenReady.current = () => {
      if (!waiting || limit !== undefined) return;
      if (typeof requestIdleCallback !== 'function') return begin();
      idle = requestIdleCallback(() => begin());
      limit = setTimeout(begin, FIRST_SYNC_MS);
    };
    return () => {
      controller.abort();
      stopWaiting();
      screenReady.current = undefined;
      clearTimeout(delay);
      clearInterval(timer);
      focus.remove();
      online();
      edit();
      unsubs.forEach((unsub) => unsub());
      setStatus('연결 대기');
    };
  }, [id]);
  // The saved lists come first: they are what the first screen shows.
  useEffect(() => { if (!restoring) screenReady.current?.(); }, [id, restoring]);
}
