import { onlineManager } from '@tanstack/react-query';
import { lazy, memo, type Ref, Suspense, useCallback, useEffect, useImperativeHandle, useMemo, useState, useSyncExternalStore } from 'react';
import { Pressable, View } from 'react-native';

import { Icon, ProgressBar, Txt } from '@/components/ui';
import { useSession } from '@/data/session';
import { useScreenFocused } from '@/features/keyboard';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { QuietLine } from '@/features/today/QuietLine';
import { onRecordChange, readingSnapshot, recordStorage } from '@/features/sync/storage';
import { useLogicalTodayKey } from '@/lib/clock';
import { CARD_INSET, radius, space, useTheme } from '@/theme';

import * as c from './copy';
import { offlineStripKey, readingPrefix } from './state';
import { type DailyStrip, offlineStrip, todaySelector } from './today';

const Entry = lazy(() => import('./ReadingSheet').then(m => ({ default: m.TodayReadingSheet })));

/**
 * `quiet`: one line of 할 일. It stays once today's pages are read, so more can be recorded. `onOpen` asks the screen's
 * `TodayReading` for the sheet.
 */
export const TodayPlans = memo(function TodayPlans({ day, quiet, onOpen }: { day: string; quiet?: boolean; onOpen: (day: string) => void }) {
  const { account } = useSession();
  return account ? <ReadingStrip key={account.id + day} owner={account.id} day={day} quiet={quiet} onOpen={onOpen} /> : null;
});

/**
 * The sheet of the line above, on the day it was opened. The screen keeps it outside everything it draws anew as the day
 * turns, which would take away what is typed. That day is the sheet's alone: the screen itself follows the clock, and is
 * not drawn again for the sheet. Left behind on another screen, a sheet of a past day would only keep the keys.
 */
export const TodayReading = memo(function TodayReading({ ref }: { ref: Ref<(day: string) => void> }) {
  const owner = useSession().account?.id;
  const today = useLogicalTodayKey(usePersonalPrefs().dayStartHour);
  const focused = useScreenFocused();
  const [sheet, setSheet] = useState<{ owner: string; day: string }>();
  const close = useCallback(() => setSheet(undefined), []);
  useImperativeHandle(ref, () => day => { if (owner) setSheet({ owner, day }); }, [owner]);
  const over = !!sheet && (sheet.owner !== owner || (!focused && sheet.day !== today));
  useEffect(() => { if (over) close(); }, [over, close]);
  return sheet && !over ? <Suspense fallback={null}><Entry owner={sheet.owner} day={sheet.day} close={close} /></Suspense> : null;
});

function ReadingStrip({ owner, day, quiet, onOpen }: { owner: string; day: string; quiet?: boolean; onOpen: (day: string) => void }) {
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
      hint={[row.title, next, row.target ? c.amount(row.read, row.target) : ''].filter(Boolean).join(' · ')} onPress={() => onOpen(day)} />
  ) : <Pressable accessibilityLabel={c.todayOpen} accessibilityRole="button"
    accessibilityHint={[row.title, next, row.target ? c.amount(row.read, row.target) : ''].filter(Boolean).join(' · ')}
    onPress={() => onOpen(day)} style={({ pressed }) => ({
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
