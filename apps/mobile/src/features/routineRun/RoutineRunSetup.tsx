import { useState } from 'react';
import { View } from 'react-native';

import { Chip, Txt } from '@/components/ui';
import type { HabitMeta } from '@/features/habits/habitMeta';
import { space } from '@/theme';

import { AppPickerSheet } from './AppPicker';
import { stepLengthLabel } from './plan';

const LENGTHS: readonly (number | undefined)[] = [undefined, 5, 10, 15, 25, 30, 45, 60, 90];

/**
 * How a habit behaves in a routine run: the app it opens, and whether it ends by itself after a set time or
 * when the owner marks it done.
 */
export function RoutineRunSetup({ value, onChange }: {
  value: Pick<HabitMeta, 'app' | 'appLabel' | 'minutes'>;
  onChange: (patch: Pick<HabitMeta, 'app' | 'appLabel' | 'minutes'>) => void;
}) {
  const [picking, setPicking] = useState(false);
  return (
    <View style={{ gap: space.sm }}>
      <Txt variant="eyebrow" tone="muted" accessibilityRole="header">루틴 실행</Txt>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        <Chip icon="smartphone" label={value.app ? value.appLabel || value.app : '실행할 앱 고르기'} selected={!!value.app} onPress={() => setPicking(true)} />
        {value.app ? <Chip icon="x" label="앱 연결 해제" onPress={() => onChange({ ...value, app: undefined, appLabel: undefined })} /> : null}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {LENGTHS.map((minutes) => (
          <Chip key={minutes ?? 0} label={stepLengthLabel(minutes)} selected={value.minutes === minutes}
            onPress={() => onChange({ ...value, minutes })} />
        ))}
      </View>
      <Txt variant="small" tone="muted">시간을 정하면 타이머가 끝날 때 자동으로 완료되고 다음 루틴으로 넘어가요.</Txt>
      <AppPickerSheet
        visible={picking} title="루틴을 시작하면 열 앱" selected={value.app ? [value.app] : []}
        onPick={(app) => {
          onChange({ ...value, app: app.package, appLabel: app.label });
          setPicking(false);
        }}
        onClose={() => setPicking(false)} />
    </View>
  );
}
