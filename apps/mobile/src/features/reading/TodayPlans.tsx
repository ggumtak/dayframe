import { onlineManager } from '@tanstack/react-query';
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Pressable, View } from 'react-native';

import { Icon, ProgressBar, Txt } from '@/components/ui';
import { useSession } from '@/data/session';
import { QuietLine } from '@/features/today/QuietLine';
import { onRecordChange, readingSnapshot, recordStorage } from '@/features/sync/storage';
import { CARD_INSET, radius, space, useTheme } from '@/theme';

import * as c from './copy';
import { offlineStripKey, readingPrefix } from './state';
import { type DailyStrip, offlineStrip, todaySelector } from './today';

const Entry = lazy(() => import('./ReadingSheet').then(m => ({ default: m.TodayReadingSheet })));

/**
 * `quiet`: one line of 할 일. It stays once today's pages are read, so more can be recorded. `onSheetDay` tells the day of
 * the open sheet, for a screen that draws itself anew as the day turns.
 */
export const TodayPlans = memo(function TodayPlans({ day, quiet, onSheetDay }: {
  day: string; quiet?: boolean; onSheetDay?: (day?: string) => void;
}) {
  const { account } = useSession();
  return account ? <Plans key={account.id} owner={account.id} day={day} quiet={quiet} onSheetDay={onSheetDay} /> : null;
});

/** An open sheet stays with the day it was opened on: closing it as the day turns would lose what is typed in it. */
function Plans({ owner, day, quiet, onSheetDay }: { owner: string; day: string; quiet?: boolean; onSheetDay?: (day?: string) => void }) {
  const [sheet, setSheet] = useState<string>();
  useEffect(() => {
    if (!sheet) return;
    onSheetDay?.(sheet);
    return () => onSheetDay?.(undefined);
  }, [sheet, onSheetDay]);
  return <>
    <ReadingStrip key={day} owner={owner} day={day} quiet={quiet} onOpen={() => setSheet(day)} />
    {sheet ? <Suspense fallback={null}><Entry owner={owner} day={sheet} close={() => setSheet(undefined)} /></Suspense> : null}
  </>;
}

function ReadingStrip({ owner, day, quiet, onOpen }: { owner: string; day: string; quiet?: boolean; onOpen: () => void }) {
  const { colors } = useTheme();
  const [hint, setHint] = useState<DailyStrip | null>(null);
  const read = useMemo(() => todaySelector(() => readingSnapshot(owner), day), [owner, day]);
  const subscribe = useCallback((fn: () => void) => onRecordChange(readingPrefix(owner), fn), [owner]);
  const live = useSyncExternalStore(subscribe, read, read);
  useEffect(() => {
    if (live !== undefined || onlineManager.isOnline()) return;
    let mounted = true;
    void recordStorage.getItem(offlineStripKey(owner)).then(raw => {
      if (mounted) setHint(offlineStrip(raw, day));
    }).catch(() => {});
    return () => { mounted = false; };
  }, [live, day, owner]);
  const row = live === undefined ? hint : live;
  if (!row) return null;
  const next = !row.title ? c.firstBook : row.finish ? c.status.confirmFinish
    : row.read >= row.target ? c.todayDoneShort : row.through !== null ? c.pageTo(row.through) : c.todayReview;
  const settled = !!row.title && !row.finish && row.read >= row.target;
  return quiet ? (
      <QuietLine title={row.title && !row.finish && !settled && row.through !== null ? c.quietPage(row.through) : row.title ? c.quietTitle : next}
        detail={row.title && (row.finish || settled || row.through === null) ? next : undefined} label={c.todayOpen}
        hint={[row.title, next, row.target ? c.amount(row.read, row.target) : ''].filter(Boolean).join(' · ')} onPress={onOpen} />
    ) : <Pressable accessibilityLabel={c.todayOpen} accessibilityRole="button"
      accessibilityHint={[row.title, next, row.target ? c.amount(row.read, row.target) : ''].filter(Boolean).join(' · ')}
      onPress={onOpen} style={({ pressed }) => ({
        marginHorizontal: CARD_INSET, paddingHorizontal: space.md, height: 46, borderRadius: radius.md,
        justifyContent: 'center', gap: space.xs, backgroundColor: pressed ? colors.surfaceMuted : colors.surface,
      })}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        <Icon name="book-open" size={16} color={colors.accentText} />
        {row.title ? <Txt variant="smallStrong" numberOfLines={1} style={{ flex: 1 }}>{row.title}</Txt> : null}
        <Txt variant="smallStrong" numberOfLines={1} tabular style={{ flexShrink: 1 }}>{next}</Txt>
        {row.target ? <Txt variant="small" tone="muted" numberOfLines={1} tabular>{c.amountShort(row.read, row.target)}</Txt> : null}
        <Icon name="chevron-right" size={15} color={colors.textFaint} />
      </View>
      {row.target ? <ProgressBar value={row.read / row.target} height={2} /> : null}
    </Pressable>;
}
