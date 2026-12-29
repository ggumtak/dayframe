import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';

import { useConnections } from '@/data/connections';
import { useHabits } from '@/data/habits';
import { useNewTaskDate, useSession } from '@/data/session';
import { useAiKeyStatus } from '@/features/ai/keyStore';
import { AI_MODELS } from '@/features/ai/models';
import { useAiPrefs } from '@/features/ai/prefs';
import { useAbout } from '@/features/diagnostics/useAbout';
import { useFocusPrefs } from '@/features/focus/prefs';
import { guard } from '@/features/focusGuard/settings';
import { usePlanning } from '@/features/planning/usePlanning';
import { leadLabel } from '@/features/reminders/lead';
import { useReminderOverrides } from '@/features/reminders/overrides';
import { useReminderSettings } from '@/features/reminders/settings';
import { useOtaPending } from '@/features/update/ota';
import { useUpdate } from '@/features/update/useUpdate';
import { useTheme } from '@/theme';

import resolutionWall from '../../../modules/resolution-wall';

import {
  DAY_START_OPTIONS, DENSITY_LABELS, labelOf, START_OF_WEEK_LABELS, STARTUP_LABELS, SWIPE_RIGHT_OPTIONS, TIME_FORMAT_LABELS,
} from './labels';
import { accentPalette, MODE_LABELS } from './palettes';
import { usePersonalPrefs } from './prefsStore';
import type { SettingsScreenId } from './settingsIndex';
import { visibleTabs } from './tabBar';
import { useTabBarConfig } from './tabBarStore';

/** Whether this phone's 집중 앱 차단 service is on; read again on coming back from the phone's settings. */
function useGuardEnabled(): boolean {
  const [enabled, setEnabled] = useState(() => guard?.isEnabled() ?? false);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setEnabled(guard?.isEnabled() ?? false);
    });
    return () => sub.remove();
  }, []);
  return enabled;
}

/** What each settings screen is set to now, in a few words, for the hub's rows. */
export function useSettingsSummaries(): Partial<Record<SettingsScreenId, string>> {
  const { mode, accent } = useTheme();
  const prefs = usePersonalPrefs();
  const tabBar = useTabBarConfig();
  const focus = useFocusPrefs();
  const [newTaskDate] = useNewTaskDate();
  const { data: habits } = useHabits();
  const reminders = useReminderSettings();
  const overrides = useReminderOverrides();
  const aiKey = useAiKeyStatus();
  const aiPrefs = useAiPrefs();
  const { data: connections } = useConnections();
  const about = useAbout();
  const update = useUpdate();
  const otaReady = useOtaPending() || update.ota === 'ready';
  const guardOn = useGuardEnabled();
  const { account } = useSession();
  const { settings: planning } = usePlanning();

  const habitAlerts = habits
    ? habits.filter((habit) => !habit.archived_at && Boolean(overrides.habits[habit.id])).length
    : Object.keys(overrides.habits).length;
  const modelName = AI_MODELS.find((model) => model.id === aiPrefs.model)?.name;

  return {
    account: account?.email ?? undefined,
    appearance: `${MODE_LABELS[mode]} · ${accentPalette(accent).label} · ${DENSITY_LABELS[prefs.density]}`,
    tabBar: `탭 ${visibleTabs(tabBar).length}개 · 시작 화면: ${STARTUP_LABELS[prefs.startupTab]}`,
    lockScreen: resolutionWall?.lockScreen().on ? '켜져 있어요' : '꺼져 있어요',
    today: `하루 시작 ${labelOf(DAY_START_OPTIONS, prefs.dayStartHour)} · ${START_OF_WEEK_LABELS[prefs.startOfWeek]} 시작 · ${TIME_FORMAT_LABELS[prefs.timeFormat]}제`,
    gestures: `기본 날짜: ${newTaskDate === 'today' ? '오늘' : '날짜 없음'} · 오른쪽 밀기: ${labelOf(SWIPE_RIGHT_OPTIONS, prefs.swipeLeft)}`,
    focus: `뽀모도로 ${focus.focusMinutes}분 · 휴식 ${focus.shortBreakMinutes}분`
      + (prefs.focusDailyGoalMinutes > 0 ? ` · 목표 ${prefs.focusDailyGoalMinutes}분` : ''),
    focusBlock: guardOn ? '이 기기에서 차단 켜짐' : '이 기기에서 차단 꺼짐',
    reminders: Platform.OS !== 'android' ? 'Android 앱에서 설정'
      : (reminders.enabled ? `할 일 ${leadLabel(reminders.leadMinutes)}` : '할 일 알림 꺼짐')
        + (habitAlerts > 0 ? ` · 습관 ${habitAlerts}개` : ''),
    aiKey: !aiKey.ready ? undefined : aiKey.hasKey ? `AI 연결 키 저장됨 · ${modelName ?? ''}` : 'AI 연결 키 필요',
    mcp: connections ? (connections.length ? `연결 ${connections.length}개` : '연결 없음') : undefined,
    planning: !planning ? undefined : !planning.enabled ? '하루 계획 꺼짐'
      : `하루 계획 켜짐 · 자동 열기 ${planning.openOnBoot ? '켜짐' : '꺼짐'}`,
    data: `마지막 동기화 ${about.lastSync}`,
    keyboard: prefs.singleKeyShortcuts ? '한 글자 단축키 켜짐' : '한 글자 단축키 꺼짐',
    appUpdate: otaReady ? '업데이트 준비됨' : update.available && update.release ? `새 버전 ${update.release.version}` : `현재 ${about.version}`,
  };
}
