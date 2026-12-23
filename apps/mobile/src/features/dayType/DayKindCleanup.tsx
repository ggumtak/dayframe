import { onlineManager } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Button, Chip, Icon, IconButton, Txt } from '@/components/ui';
import { queryClient } from '@/data/client';
import { useHabits } from '@/data/habits';
import { writes } from '@/data/keys';
import { useSession } from '@/data/session';
import { useHabitMetaHydrated, useHabitMetaMap } from '@/features/habits/habitMeta';
import { refreshAccount, saveDays, useRecovery } from '@/features/sync/assistantSave';
import { syncedRows } from '@/features/sync/storage';
import { api } from '@/lib/api';
import { haptic } from '@/lib/haptics';
import { sayDone } from '@/lib/say';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

import { type DayMeta, dayKeys, type Removal } from '../../../../../packages/shared/dayChanges';
import {
  applyCleanup, buildCleanupView, cleanupBlock, type CleanupBlock, type CleanupDeps, type CleanupFailure,
  type CleanupPreview, type CleanupType, type CleanupView, lastFrameSummary, loadCleanupPreview, loadUndoPreview,
  orphanLabel, previewLines, undoLines, type UndoPreview, undoRefusal, usageSummary,
} from './cleanup';
import { cleanupCopy as copy } from './copy';
import { DayKindEditor } from './DayKindEditor';
import { dayTypes } from './store';

const subscribeOnline = (notify: () => void) => onlineManager.subscribe(notify);
const getOnline = () => onlineManager.isOnline();

/**
 * The usage directory for the mounted management sheet. Computed from the local mirror only, once per changed
 * snapshot (no clock, listener or fetch per row). Opening it never writes anything.
 */
export function useDayCleanupSource() {
  const calendar = dayTypes.useValue();
  const typesReady = dayTypes.useHydrated();
  const meta = useHabitMetaMap();
  const metaReady = useHabitMetaHydrated();
  const { data: habitList } = useHabits();
  const { account } = useSession();
  const online = useSyncExternalStore(subscribeOnline, getOnline, getOnline);
  const habits = useMemo(
    () => (habitList ?? []).map((h) => ({ id: h.id, name: h.name, archived: !!h.archived_at })),
    [habitList],
  );
  const habitsKnown = habitList !== undefined;
  const view = useMemo(
    () => buildCleanupView({ calendar, meta: meta as DayMeta }, habits, habitsKnown),
    [calendar, meta, habits, habitsKnown],
  );
  const block = cleanupBlock({ account: !!account, online, typesReady, metaReady, habitsReady: habitsKnown });
  return { view, block, owner: account?.id ?? '' };
}

function cleanupDeps(owner: string): CleanupDeps {
  return {
    refresh: () => refreshAccount(owner),
    rows: () => syncedRows(owner, dayKeys),
    habits: async () => {
      // A habit created or archived offline is not on the server yet: its name and status would be wrong in the preview.
      // Pending check-ins (habit logs) do not matter here.
      const pending = [writes.createHabit, writes.updateHabit, writes.deleteHabit, writes.replaceHabit]
        .some((mutationKey) => queryClient.isMutating({ mutationKey }) > 0);
      if (pending) throw new Error('Unsynced edit');
      return (await api.habits()).map((h) => ({ id: h.id, name: h.name, archived: !!h.archived_at }));
    },
    save: (habits, request) => saveDays(owner, habits, request),
  };
}

type Prepared = { kind: 'cleanup'; value: CleanupPreview } | { kind: 'undo'; value: UndoPreview };

/**
 * One clean-up or undo at a time: refresh → exact preview → ConfirmSheet → one atomic save. Taps while a step runs
 * are ignored, and any refusal drops the preview so the next attempt starts from fresh revisions.
 */
export function useDayCleanupFlow(owner: string, callbacks: {
  onRemoved?: (source: string, target?: string) => void;
  onApplied?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [failure, setFailure] = useState<CleanupFailure | null>(null);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  // The save resolves later: call the editor callbacks of the latest render, never a stale closure.
  const latest = useRef(callbacks);
  useEffect(() => {
    latest.current = callbacks;
  });

  const run = useCallback(async <T,>(step: () => Promise<T>) => {
    if (running.current) return undefined;
    running.current = true;
    setBusy(true);
    setFailure(null);
    try {
      return await step();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);

  const preview = useCallback((changes: Removal[]) => run(async () => {
    const outcome = await loadCleanupPreview(cleanupDeps(owner), changes);
    if (outcome.ok) setPrepared({ kind: 'cleanup', value: outcome.value });
    else setFailure(outcome.failure);
  }), [owner, run]);

  const previewUndo = useCallback(() => run(async () => {
    const outcome = await loadUndoPreview(cleanupDeps(owner));
    if (outcome.ok) setPrepared({ kind: 'undo', value: outcome.value });
    else setFailure(outcome.failure);
  }), [owner, run]);

  const confirm = useCallback((chosen: Prepared) => run(async () => {
    setPrepared(null);
    const outcome = await applyCleanup(cleanupDeps(owner), chosen.value);
    if (!outcome.ok) {
      haptic.light();
      setFailure(outcome.failure);
      return;
    }
    haptic.medium();
    if (chosen.kind === 'undo') {
      if (outcome.value) sayDone(copy.toast.undone);
    } else {
      const [first] = chosen.value.results;
      if (outcome.value) sayDone(first.targetName ? copy.toast.merged(first.name, first.targetName) : copy.toast.deleted(first.name));
      for (const { source, target } of chosen.value.changes) latest.current.onRemoved?.(source, target);
    }
    // Applied, but the list shows it only after the next sync.
    if (!outcome.value) showToast(copy.toast.pending, { why: 'background' });
    latest.current.onApplied?.();
  }), [owner, run]);

  const reset = useCallback(() => setFailure(null), []);
  const dismiss = useCallback(() => setPrepared(null), []);
  return { busy, failure, prepared, preview, previewUndo, confirm, dismiss, reset };
}

export type DayCleanupFlow = ReturnType<typeof useDayCleanupFlow>;

/** Mounted outside the management Sheet so the confirmation never nests inside it. */
export function DayKindCleanupConfirm({ flow }: { flow: DayCleanupFlow }) {
  const { prepared } = flow;
  const first = prepared?.kind === 'cleanup' ? prepared.value.results[0] : undefined;
  const title = !prepared ? ''
    : prepared.kind === 'undo' ? copy.undo.title
      : first?.targetName ? copy.confirm.mergeTitle(first.name, first.targetName) : copy.confirm.deleteTitle(first?.name ?? '');
  return (
    <ConfirmSheet
      visible={!!prepared}
      title={title}
      message={prepared?.kind === 'undo' ? copy.undo.message : copy.confirm.message}
      items={!prepared ? undefined : prepared.kind === 'undo' ? undoLines(prepared.value.results) : previewLines(prepared.value.results)}
      confirmLabel={prepared?.kind === 'undo' ? copy.undo.confirm : first?.targetName ? copy.confirm.mergeLabel : copy.confirm.deleteLabel}
      confirmKind={prepared?.kind === 'cleanup' && !first?.targetName ? 'danger' : 'primary'}
      icon={prepared?.kind === 'undo' ? 'rotate-ccw' : first?.targetName ? 'git-merge' : 'trash-2'}
      onConfirm={() => {
        if (prepared) void flow.confirm(prepared);
      }}
      onClose={flow.dismiss} />
  );
}

function Notice({ text, tone = 'muted' }: { text: string; tone?: 'muted' | 'danger' }) {
  return <Txt variant="small" tone={tone} accessibilityLiveRegion="polite">{text}</Txt>;
}

/** Why the destructive actions are off, or why the last attempt was refused. */
function FlowStatus({ block, flow }: { block: CleanupBlock | null; flow: DayCleanupFlow }) {
  if (flow.busy) return <Notice text={copy.checking} />;
  if (flow.failure) return <Notice tone="danger" text={copy.failures[flow.failure]} />;
  if (block) return <Notice text={copy.blocks[block]} />;
  return null;
}

/** One management row: label, usage counts and a duplicate hint. Tapping opens the clean-up panel. */
export function DayKindUsageRow({ type, onOpen }: { type: CleanupType; onOpen: () => void }) {
  const { colors } = useTheme();
  const usage = usageSummary(type);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={copy.rowLabel(type.label, usage)}
      onPress={() => {
        haptic.tap();
        onOpen();
      }}
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.65 : 1 }]}>
      <View style={styles.rowText}>
        <View style={styles.rowTitle}>
          <Txt variant="body" numberOfLines={1} style={styles.shrink}>{type.label}</Txt>
          {type.duplicates.length ? (
            <View style={[styles.badge, { backgroundColor: colors.accentSoft }]}>
              <Txt variant="caption" tone="accent" numberOfLines={1}>{copy.duplicateBadge}</Txt>
            </View>
          ) : null}
        </View>
        <Txt variant="caption" tone="muted" numberOfLines={2}>{usage}</Txt>
      </View>
      <Icon name="chevron-right" size={18} color={colors.textFaint} />
    </Pressable>
  );
}

/** Duplicate and orphan warnings above the list. Orphans get an explicit route to the affected habit. */
export function DayKindCleanupNotices({ view, onOpenHabit }: { view: CleanupView; onOpenHabit: (id: string) => void }) {
  const { colors } = useTheme();
  const linked = view.orphans.filter((h) => h.status !== 'missing');
  const missing = view.orphans.length - linked.length;
  if (!view.duplicateGroups.length && !view.orphans.length) return null;
  return (
    <View style={styles.notices}>
      {view.duplicateGroups.length ? (
        <View style={[styles.notice, { backgroundColor: colors.surfaceMuted }]}>
          <Icon name="copy" size={14} color={colors.textMuted} />
          <Txt variant="small" tone="muted" style={styles.shrink}>{copy.duplicatesNotice}</Txt>
        </View>
      ) : null}
      {view.orphans.length ? (
        <View style={[styles.notice, styles.noticeColumn, { backgroundColor: colors.surfaceMuted }]}>
          <Txt variant="smallStrong">{copy.orphanTitle}</Txt>
          <Txt variant="small" tone="muted">{copy.orphanMessage}</Txt>
          <Txt variant="caption" tone="muted">{copy.orphanIds(view.orphanIds.map(orphanLabel).join(', '))}</Txt>
          <View style={styles.chips}>
            {linked.map((habit) => (
              <Chip
                key={habit.id}
                label={habit.name ?? copy.unnamedHabit}
                icon="edit-2"
                accessibilityLabel={copy.orphanOpen(habit.name ?? copy.unnamedHabit)}
                onPress={() => onOpenHabit(habit.id)} />
            ))}
          </View>
          {missing ? <Txt variant="caption" tone="faint">{copy.orphanMissing(missing)}</Txt> : null}
        </View>
      ) : null}
    </View>
  );
}

/** The latest recovery frame, whoever made it (this sheet, 에일리 or MCP). Persistent: it is an account record. */
// A frame whose replay is refused for good (links changed, habit metadata removed) shows a disabled button with the
// reason instead of an action that always fails. Re-checked locally whenever the synced rows or the view change.
export function DayKindUndo({ owner, block, flow, view }: {
  owner: string; block: CleanupBlock | null; flow: DayCleanupFlow; view: CleanupView;
}) {
  const recovery = useRecovery(owner, dayKeys[2]);
  const summary = useMemo(() => lastFrameSummary(recovery?.payload), [recovery]);
  const refused = useMemo(
    () => (owner && summary ? undoRefusal(() => syncedRows(owner, dayKeys)) : null),
    // `view` and `flow.failure` stand in for the other two rows changing (a pull or a refused attempt).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [owner, summary, recovery, view, flow.failure],
  );
  if (!owner || !summary) return null;
  return (
    <View style={styles.undo}>
      <Button
        kind="secondary"
        icon="rotate-ccw"
        label={copy.undo.button}
        disabled={!!block || !!refused}
        loading={flow.busy}
        onPress={() => void flow.previewUndo()} />
      <Txt variant="caption" tone="muted" numberOfLines={2}>{copy.undo.summary(summary)}</Txt>
      {refused ? <Txt variant="caption" tone="muted">{copy.failures[refused]}</Txt> : null}
    </View>
  );
}

/** One type's usage in full, a target choice and the two previews (merge, delete). */
export function DayKindCleanupPanel({ type, view, block, flow, onBack }: {
  type: CleanupType; view: CleanupView; block: CleanupBlock | null; flow: DayCleanupFlow; onBack: () => void;
}) {
  const targets = useMemo(() => {
    const others = view.types.filter((t) => t.id !== type.id);
    return [...others.filter((t) => type.duplicates.includes(t.id)), ...others.filter((t) => !type.duplicates.includes(t.id))];
  }, [view.types, type.id, type.duplicates]);
  const [chosen, setChosen] = useState<string | null>(() => type.duplicates[0] ?? null);
  const target = targets.some((t) => t.id === chosen) ? chosen : null;
  const habitNames = type.active.map((h) => h.name ?? copy.unnamedHabit);
  const shownNames = habitNames.slice(0, 6);
  const weekdays = copy.detail.weekdays(type.explicitWeekdays, type.implicitWeekdays);
  const off = !!block || flow.busy;

  return (
    <View style={styles.panel}>
      <View style={styles.panelHead}>
        <IconButton name="chevron-left" label={copy.back} size={20} onPress={() => {
          flow.reset();
          onBack();
        }} />
        <Txt variant="bodyStrong" numberOfLines={1} style={styles.shrink} accessibilityRole="header">{type.label}</Txt>
      </View>

      {type.builtin ? null : <DayKindEditor id={type.id} />}

      <View style={styles.detail}>
        <Txt variant="eyebrow" tone="muted">{copy.detail.habitsTitle}</Txt>
        <Txt variant="small">{habitNames.length ? copy.detail.names(shownNames, habitNames.length) : copy.detail.noHabits}</Txt>
        {type.archived.length ? <Txt variant="small" tone="muted">{copy.detail.archived(type.archived.length)}</Txt> : null}
        {type.missing.length ? <Txt variant="small" tone="muted">{copy.detail.missing(type.missing.length)}</Txt> : null}
        {type.dates.length ? (
          <Txt variant="small" tone="muted">{copy.detail.dates(type.dates.slice(0, 5), type.dates.length)}</Txt>
        ) : null}
        {weekdays ? <Txt variant="small" tone="muted">{weekdays}</Txt> : null}
        {type.duplicates.length ? <Txt variant="small" tone="accent">{copy.duplicatesNotice}</Txt> : null}
      </View>

      <View style={styles.detail}>
        <Txt variant="eyebrow" tone="muted">{copy.targetTitle}</Txt>
        {targets.length ? (
          <View style={styles.chips}>
            {targets.map((t) => (
              <Chip
                key={t.id}
                label={t.label}
                selected={t.id === target}
                onPress={() => {
                  haptic.tap();
                  flow.reset();
                  setChosen(t.id === target ? null : t.id);
                }} />
            ))}
          </View>
        ) : <Txt variant="small" tone="muted">{copy.noTarget}</Txt>}
        <Txt variant="caption" tone="muted">{type.inUse ? copy.inUseHint : copy.targetHint}</Txt>
      </View>

      <FlowStatus block={block} flow={flow} />

      <Button
        kind="primary"
        icon="git-merge"
        label={copy.mergeAction}
        disabled={off || !target}
        onPress={() => {
          if (target) void flow.preview([{ source: type.id, target }]);
        }} />
      <Button
        kind="danger"
        icon="trash-2"
        label={copy.deleteAction}
        disabled={off || type.inUse}
        onPress={() => void flow.preview([{ source: type.id }])} />
    </View>
  );
}

/** Undo failures show in the list, where the undo button lives. */
export function DayKindFlowStatus({ block, flow }: { block: CleanupBlock | null; flow: DayCleanupFlow }) {
  if (!flow.busy && !flow.failure) return null;
  return <FlowStatus block={block} flow={flow} />;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm, minHeight: 48 },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  shrink: { flexShrink: 1 },
  badge: { paddingHorizontal: 6, paddingVertical: 1, borderRadius: radius.pill },
  notices: { gap: space.xs, marginBottom: space.sm },
  notice: { flexDirection: 'row', alignItems: 'center', gap: space.xs, padding: space.sm, borderRadius: radius.md },
  noticeColumn: { flexDirection: 'column', alignItems: 'stretch' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  undo: { gap: 4, marginTop: space.sm },
  panel: { gap: space.sm },
  panelHead: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  detail: { gap: 4 },
});
