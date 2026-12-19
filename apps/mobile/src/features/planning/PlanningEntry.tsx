import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Pressable, View } from 'react-native';

import { Icon, Txt } from '@/components/ui';
import { radius, space, useTheme } from '@/theme';

import * as copy from './copy';
import { usePlanning } from './usePlanning';

/** The native links only select a destination. The account book decides whether today is pending. */
export function PlanningEntry({ today, focused }: { today: boolean; focused: boolean }) {
  const { colors } = useTheme();
  const { settings, day, error } = usePlanning();
  const { planningBoot, planningSettings } = useLocalSearchParams<{ planningBoot?: string; planningSettings?: string }>();
  const handled = useRef(false);
  useEffect(() => {
    if (!planningBoot && !planningSettings) { handled.current = false; return; }
    if (!focused || handled.current || (!settings && !error && planningSettings !== '1')) return;
    handled.current = true;
    router.setParams({ planningBoot: undefined, planningSettings: undefined });
    if (planningSettings === '1') router.push('/settings/planning');
    else if (planningBoot && /^\d+$/.test(planningBoot) && settings?.enabled && !day) router.push('/morning-plan');
  }, [focused, planningBoot, planningSettings, settings, day, error]);

  if (!today || (!settings?.enabled && !error)) return null;
  const title = error ? copy.planningError : !day ? copy.planningTitle
    : day.status === 'done' ? copy.planningComplete : copy.planningSkipped;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title}
      onPress={() => router.push(error ? '/settings/planning' : '/morning-plan')}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: space.md, marginHorizontal: space.md,
        backgroundColor: day ? colors.surface : colors.accentSoft, opacity: pressed ? 0.65 : 1,
        paddingHorizontal: space.md, borderRadius: radius.md, minHeight: 44, paddingVertical: space.sm,
      })}>
      <Icon name={error ? 'alert-circle' : !day ? 'sunrise' : day.status === 'done' ? 'check-circle' : 'skip-forward'}
        size={day ? 16 : 21} color={colors.accentText} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt variant={day ? 'smallStrong' : 'bodyStrong'} tone={day ? 'muted' : 'accent'}>{title}</Txt>
        {!day && !error ? <Txt variant="caption" tone="muted">{copy.planningHint}</Txt> : null}
      </View>
      <Icon name="chevron-right" size={17} color={colors.textMuted} />
    </Pressable>
  );
}
