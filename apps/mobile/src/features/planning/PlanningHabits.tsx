import { router } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Button, Divider, Icon, Row, Sheet, Txt } from '@/components/ui';
import { useHabits } from '@/data/habits';
import { useHabitMetaMap } from '@/features/habits/habitMeta';
import { LinkRow, SettingsGroup } from '@/features/settings/SettingsKit';
import { accessPlanningExtras } from '@/features/sync/storage';
import { showToast } from '@/lib/toast';
import { space, useTheme } from '@/theme';

import { bindingProblem, bindPlanningHabit } from './bindings';
import * as copy from './copy';
import { boundHabitId, clearBindingConflict, type PlanningRole } from './extras';
import type { RoleState } from './settlement';
import { useBindingConflict, usePlanningExtras, usePlanningRoles } from './usePlanningRoles';

const label = { morning: copy.planningMorningHabit, evening: copy.planningEveningHabit } as const;

function describe(role: RoleState) {
  switch (role.availability) {
    case 'unbound': return copy.planningHabitNone;
    case 'loading': return copy.planningHabitLoading;
    case 'archived': return copy.planningHabitArchived;
    case 'missing': return copy.planningHabitMissing;
    case 'incompatible': return copy.planningHabitIncompatible;
    default: return role.name ?? copy.planningHabitNone;
  }
}

/**
 * The explicit binding of two existing habits to the morning and evening roles. Never creates a habit and
 * never matches by title. A rename keeps working because only the id is stored.
 */
export function PlanningHabits() {
  const { colors } = useTheme();
  const { owner, bindings, blocked, error, retry } = usePlanningExtras();
  const roles = usePlanningRoles();
  const conflict = useBindingConflict();
  const { data: habits } = useHabits();
  const schedules = useHabitMetaMap();
  const [picking, setPicking] = useState<PlanningRole>();
  const busy = useRef(false);
  const live = useMemo(() => (habits ?? []).filter(habit => !habit.archived_at), [habits]);

  async function choose(role: PlanningRole, habitId: string | null) {
    if (busy.current) return;
    busy.current = true;
    try {
      await accessPlanningExtras(owner, book => bindPlanningHabit(book, role, habitId, habits, schedules, roles.date));
      clearBindingConflict(role);
      setPicking(undefined);
    } catch {
      showToast(copy.planningError, { tone: 'error' });
    } finally {
      busy.current = false;
    }
  }

  const current = picking ? boundHabitId(bindings ?? undefined, picking) : null;
  const other = picking ? boundHabitId(bindings ?? undefined, picking === 'morning' ? 'evening' : 'morning') : null;
  return <>
    <SettingsGroup list title={copy.planningHabitsTitle} note={blocked ? copy.planningHabitBlocked
      : conflict.length ? copy.planningHabitConflict : copy.planningHabitsNote}>
      {error ? <View style={styles.help}>
        <Txt tone="danger" variant="small">{copy.planningError}</Txt>
        <Button kind="secondary" label={copy.planningRetry} onPress={retry} />
      </View> : (['morning', 'evening'] as const).map((role, index) => {
        const state = roles[role];
        const attention = conflict.includes(role) || ['archived', 'missing', 'incompatible'].includes(state.availability);
        return <View key={role}>
          {index ? <Divider /> : null}
          <LinkRow icon={role === 'morning' ? 'sunrise' : 'moon'} label={label[role]} detail={describe(state)}
            tone={attention ? 'danger' : 'default'} disabled={blocked || bindings === undefined}
            onPress={() => setPicking(role)} />
        </View>;
      })}
    </SettingsGroup>
    <Sheet title={picking ? label[picking] : copy.planningHabitPick} visible={!!picking} onClose={() => setPicking(undefined)}>
      {picking ? <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: space.xs }}>
        {!live.length ? <Txt variant="small" tone="muted">{copy.planningHabitEmpty}</Txt> : null}
        {live.map(habit => {
          const problem = habit.id === current ? undefined : bindingProblem(habit, schedules[habit.id], roles.date, other);
          // An ineligible habit links to its editor. A habit used by the other role is shown but not offered.
          return <Row key={habit.id} label={habit.name} radioChecked={habit.id === current}
            detail={problem ? copy.planningHabitProblem[problem] : undefined}
            trailing={problem && problem !== 'otherRole' ? <Icon name="edit-2" size={16} color={colors.textFaint} /> : undefined}
            onPress={problem === 'otherRole' ? undefined : problem
              ? () => { setPicking(undefined); router.push({ pathname: '/habit/[id]', params: { id: habit.id } }); }
              : () => void choose(picking, habit.id)} />;
        })}
        {current ? <Button kind="ghost" label={copy.planningHabitClear} onPress={() => void choose(picking, null)} /> : null}
      </ScrollView> : null}
    </Sheet>
  </>;
}

const styles = StyleSheet.create({
  help: { padding: space.md, gap: space.sm },
});
