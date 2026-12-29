import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Loading, safeBack, SectionCard, Txt } from '@/components/ui';
import { useSession } from '@/data/session';
import * as copy from '@/features/insights/copy';
import { LineRow } from '@/features/insights/LineRow';
import { activeResolution, type Insight, type ResolutionSelection } from '@/features/insights/model';
import type { ResolutionTarget } from '@/features/insights/resolutionDraft';
import { NoResolution, Saying, SayingScreen } from '@/features/insights/SayingScreen';
import { insights, resolutionLines, resolutionSelection, setResolution } from '@/features/insights/store';
import { ResolutionPicker } from '@/features/insights/TodayResolution';
import { useResolutionsReady } from '@/features/insights/useDaily';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { useLogicalTodayKey } from '@/lib/clock';
import { Temporal, weekdayName } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { space, useTheme } from '@/theme';

import { linesOf } from '../../../../../packages/shared/resolutionLines';

/** 이번 주의 말: recalled first, then read again with the week's lines, then kept or changed. */
export default function SundayRoute() {
  const { account } = useSession();
  const list = insights.useValue(), selection = resolutionSelection.useValue();
  const ready = useResolutionsReady();
  if (!account || !ready) return <SayingScreen title={copy.sundayTitle}><Loading /></SayingScreen>;
  const item = activeResolution(list, selection);
  return item && selection ? <Sunday key={account.id} item={item} selection={selection} />
    : <SayingScreen title={copy.sundayTitle}><NoResolution target={{ selection }} /></SayingScreen>;
}

function Sunday({ item, selection }: { item: Insight; selection: ResolutionSelection }) {
  const { colors } = useTheme();
  const [recalled, setRecalled] = useState(false);
  const [replacing, setReplacing] = useState<ResolutionTarget | null>(null);
  const today = useLogicalTodayKey(usePersonalPrefs().dayStartHour);
  const first = Temporal.PlainDate.from(today).subtract({ days: 6 }).toString();
  const lines = linesOf(resolutionLines.useValue(), item.id, first, today);

  if (!recalled) return (
    <SayingScreen title={copy.sundayTitle} footer={<Button label={copy.recalled} onPress={() => setRecalled(true)} />}>
      <Txt>{copy.recall}</Txt>
      <View style={styles.blanks} importantForAccessibility="no-hide-descendants">
        <View style={[styles.blank, { backgroundColor: colors.border }]} />
        <View style={[styles.blank, styles.short, { backgroundColor: colors.border }]} />
      </View>
    </SayingScreen>
  );

  const keep = () => {
    if (setResolution(item.id, selection)) {
      haptic.success();
      showToast(copy.keptOn, { why: 'unseen' });
    } else showToast(copy.changedElsewhere, { tone: 'error' });
    safeBack();
  };
  return (
    <SayingScreen title={copy.sundayTitle} footer={<>
      <Button label={copy.keep} onPress={keep} />
      <Button label={copy.change} kind="secondary" onPress={() => setReplacing({ item, selection })} />
    </>}>
      <Saying text={item.text} />
      {(['moment', 'meaning'] as const).map(name => item[name] ? (
        <View key={name} style={styles.block}>
          <Txt variant="smallStrong" tone="muted">{copy.extraLabel[name]}</Txt>
          <Txt>{item[name]}</Txt>
        </View>
      ) : null)}
      {lines.length ? (
        <SectionCard flush title={copy.weekLines}>
          {lines.map(({ day, line }) => (
            <LineRow key={line.id} when={weekdayName(Temporal.PlainDate.from(day))} day={day} line={line} />
          ))}
        </SectionCard>
      ) : <Txt tone="muted">{copy.noLines}</Txt>}
      {replacing ? <ResolutionPicker current={replacing} onExited={() => {
        setReplacing(null);
        if (resolutionSelection.get()?.at !== replacing.selection?.at) safeBack();
      }} /> : null}
    </SayingScreen>
  );
}

const styles = StyleSheet.create({
  blanks: { gap: space.xl, paddingVertical: space.xl },
  blank: { height: 2, borderRadius: 1 },
  short: { width: '60%' },
  block: { gap: space.xs },
});
