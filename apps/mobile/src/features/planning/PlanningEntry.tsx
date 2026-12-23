import { router, useLocalSearchParams } from 'expo-router';
import { memo, useEffect, useRef } from 'react';
import { Pressable, View } from 'react-native';

import { Icon, Txt } from '@/components/ui';
import { useHabitActions } from '@/data/habits';
import { haptic } from '@/lib/haptics';
import { radius, space, useTheme } from '@/theme';

import * as copy from './copy';
import type { RoleState } from './settlement';
import { useFinishPlanningRole } from './useFinishPlanningRole';
import { usePlanning } from './usePlanning';
import { usePlanningRoles } from './usePlanningRoles';

/**
 * The morning entry, pinned at the very top of 할 일. A bound morning habit shows as itself (current name,
 * today's log); otherwise the 3.6.0 planning entry. The native links only select a destination: the account
 * book and the habit log decide whether today is pending. This is the only planning deep-link handler.
 */
export const PlanningEntry = memo(function PlanningEntry({ today, focused }: { today: boolean; focused: boolean }) {
  const { colors } = useTheme();
  const { settings, day, error } = usePlanning();
  const { morning, date } = usePlanningRoles();
  const { planningBoot, planningSettings } = useLocalSearchParams<{ planningBoot?: string; planningSettings?: string }>();
  const handled = useRef(false);
  const pending = morning.availability === 'live' ? morning.status === 'pending' : !day;
  useEffect(() => {
    if (!planningBoot && !planningSettings) { handled.current = false; return; }
    if (!focused || handled.current || (!settings && !error && planningSettings !== '1')) return;
    handled.current = true;
    router.setParams({ planningBoot: undefined, planningSettings: undefined });
    if (planningSettings === '1') router.push('/settings/planning');
    else if (planningBoot && /^\d+$/.test(planningBoot) && settings?.enabled && !day && pending) router.push('/morning-plan');
  }, [focused, planningBoot, planningSettings, settings, day, error, pending]);

  if (!today) return null;
  if (morning.availability === 'live') return <RoleEntry role={morning} date={date} />;
  // Bound, with the habit list still loading: don't flash the old entry first.
  if (morning.availability === 'loading' && morning.id) return null;
  // Archived, deleted or no longer daily: the 3.6.0 entry keeps planning working, plus a repair row.
  const repair = morning.id && morning.availability !== 'unbound' ? <RepairRow /> : null;
  if (!settings?.enabled && !error) return repair;
  const title = error ? copy.planningError : !day ? copy.planningTitle
    : day.status === 'done' ? copy.planningComplete : copy.planningSkipped;
  const entry = (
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
  return repair ? <View style={{ gap: space.xs }}>{entry}{repair}</View> : entry;
});

/** The evening entry, pinned at the very bottom of today's work, before the folded completed section. */
export const PlanningEveningEntry = memo(function PlanningEveningEntry({ today }: { today: boolean }) {
  const { evening, date } = usePlanningRoles();
  if (!today || !evening.id || evening.availability === 'loading' || evening.availability === 'unbound') return null;
  if (evening.availability === 'live') return <RoleEntry role={evening} date={date} />;
  // Archived, deleted or no longer daily: offer repair instead of a synthetic log.
  return <RepairRow />;
});

/** 내일 계획 as an entry of its own from the evening on, while no evening habit already stands for it. */
export const EveningPlanEntry = memo(function EveningPlanEntry() {
  const { colors } = useTheme();
  const { settings } = usePlanning();
  const { evening } = usePlanningRoles();
  if (!settings?.enabled || evening.availability !== 'unbound') return null;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={copy.eveningTitle}
      onPress={() => router.push({ pathname: '/morning-plan', params: { mode: 'evening' } })}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: space.md, marginHorizontal: space.md, marginTop: space.xs,
        backgroundColor: colors.surface, opacity: pressed ? 0.65 : 1,
        paddingHorizontal: space.md, borderRadius: radius.md, minHeight: 44, paddingVertical: space.sm,
      })}>
      <Icon name="moon" size={19} color={colors.accentText} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt variant="bodyStrong">{copy.eveningTitle}</Txt>
        <Txt variant="caption" tone="muted">{copy.planningEveningHint}</Txt>
      </View>
      <Icon name="chevron-right" size={17} color={colors.textMuted} />
    </Pressable>
  );
});

/** A bound role whose habit is archived, deleted or no longer once a day: fix it in settings. */
function RepairRow() {
  const { colors } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={copy.planningRepair}
      onPress={() => router.push('/settings/planning')}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: space.md, marginHorizontal: space.md, opacity: pressed ? 0.65 : 1,
        paddingHorizontal: space.md, borderRadius: radius.md, minHeight: 44, paddingVertical: space.sm,
        backgroundColor: colors.surface,
      })}>
      <Icon name="alert-circle" size={16} color={colors.textMuted} />
      <Txt variant="small" tone="muted" style={{ flex: 1 }}>{copy.planningRepair}</Txt>
      <Icon name="chevron-right" size={17} color={colors.textMuted} />
    </Pressable>
  );
}

function RoleEntry({ role, date }: { role: RoleState; date: string }) {
  const { colors } = useTheme();
  const finish = useFinishPlanningRole();
  const { setLog } = useHabitActions();
  const morning = role.role === 'morning';
  const name = role.name ?? (morning ? copy.planningTitle : copy.planningEveningHabit);
  const done = role.status === 'done';
  const excused = role.status === 'skipped' || role.status === 'frozen';
  const settledLook = done || excused;
  const detail = done ? copy.planningRoleDone : role.status === 'skipped' ? copy.planningRoleSkipped
    : role.status === 'frozen' ? copy.planningRoleFrozen : morning ? copy.planningHint : copy.planningEveningHint;
  const toggle = () => {
    haptic.tap();
    // Clearing reopens the achievement only. A settled morning stays settled, and DND is never reopened.
    if (done && role.id) setLog({ habitId: role.id, date, status: null, count: 0 });
    else void finish(date, role.role, 'done', role.id);
  };
  const open = () => {
    if (morning) router.push('/morning-plan');
    // B: the evening entry drafts tomorrow. Saving there logs this habit; the checkbox stays a plain check.
    else router.push({ pathname: '/morning-plan', params: { mode: 'evening' } });
  };
  return (
    <View style={{
      flexDirection: 'row', alignItems: 'center', marginHorizontal: space.md, borderRadius: radius.md, minHeight: 48,
      backgroundColor: settledLook || !morning ? colors.surface : colors.accentSoft,
    }}>
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: done }}
        accessibilityLabel={done ? copy.planningUncheck(name) : copy.planningCheck(name)} onPress={toggle} hitSlop={4}
        style={({ pressed }) => ({ width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
        <Icon name={done ? 'check-circle' : excused ? 'skip-forward' : 'circle'} size={22}
          color={done ? colors.accent : colors.textFaint} />
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={copy.planningOpen(name)} onPress={open}
        style={({ pressed }) => ({
          flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingRight: space.md,
          paddingVertical: space.sm, minHeight: 48, opacity: pressed ? 0.65 : 1,
        })}>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt variant={settledLook ? 'smallStrong' : 'bodyStrong'} tone={settledLook ? 'muted' : morning ? 'accent' : undefined}
            numberOfLines={2}>{name}</Txt>
          <Txt variant="caption" tone="muted" numberOfLines={1}>{detail}</Txt>
        </View>
        <Icon name="chevron-right" size={17} color={colors.textMuted} />
      </Pressable>
    </View>
  );
}
