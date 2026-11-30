import { onlineManager } from '@tanstack/react-query';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { redrawWidgets } from '@/features/widget/render';
import { auth } from '@/lib/auth';
import { env } from '@/lib/env';

import { onPreferenceEdit, syncPreferences } from './accountPreferences';
import { type Fields, safeFields } from './preferenceFields';

// Bind the request to the captured account's token, even if sign-out happens mid-flight.
// Supabase Auth merges the supplied top-level user metadata keys. Other user metadata is never sent back.
export function usePreferenceSync(id: string | undefined) {
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    let debounce: ReturnType<typeof setTimeout>;
    const exchange = async (patch?: Fields) => {
      const { data } = await auth.getSession();
      if (controller.signal.aborted || data.session?.user.id !== id) throw new Error('Session changed');
      const response = await fetch(env.supabaseUrl + '/auth/v1/user', {
        method: patch ? 'PUT' : 'GET',
        headers: { apikey: env.supabaseKey, Authorization: 'Bearer ' + data.session.access_token, 'Content-Type': 'application/json' },
        body: patch ? JSON.stringify({ data: patch }) : undefined,
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('Account preferences unavailable');
      const user = await response.json();
      if (user.id !== id) throw new Error('Session changed');
      return safeFields(user.user_metadata);
    };
    const refresh = () => {
      if (AppState.currentState !== 'background' && onlineManager.isOnline()) {
        void syncPreferences(id, exchange).then((keys) => {
          if (!controller.signal.aborted && keys?.some((key) =>
            ['dayframe-accent', 'dayframe-focus-prefs', 'dayframe-personal-prefs-v1'].includes(key))) {
            return redrawWidgets();
          }
        }).catch(() => { /* Pending fields are persisted for retry. */ });
      }
    };
    const edited = onPreferenceEdit(() => {
      clearTimeout(debounce);
      debounce = setTimeout(refresh, 350);
    });
    const foreground = AppState.addEventListener('change', (state) => { if (state === 'active') refresh(); });
    const online = onlineManager.subscribe((connected) => { if (connected) refresh(); });
    const timer = setInterval(refresh, 60_000);
    refresh();
    return () => {
      controller.abort();
      clearInterval(timer);
      clearTimeout(debounce);
      foreground.remove();
      online();
      edited();
    };
  }, [id]);
}
