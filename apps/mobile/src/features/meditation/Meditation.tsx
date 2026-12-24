import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Linking, Pressable, ScrollView, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';

import { Button, Card, Divider, Icon, Sheet, Txt } from '@/components/ui';
import { useSession } from '@/data/session';
import { useProjects } from '@/data/tasks';
import { useScreenFocused } from '@/features/keyboard';
import type { FocusMode } from '@/features/focus/model';
import { accessMeditation, meditationSnapshot, onRecordChange } from '@/features/sync/storage';
import { useUpdate } from '@/features/update/useUpdate';
import { dueDate } from '@/lib/dayMath';
import { haptic } from '@/lib/haptics';
import { whileBusy } from '@/lib/inUse';
import type { Habit, Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { useUnsaved } from '@/lib/useUnsaved';
import { useTheme } from '@/theme';

import { bells, bellTimes, copy as c, credits, fadeAfter, importError, soundNames, targetReason } from './copy';
import { changeSettings, defaults, meditationPrefix, type Meditation, settings, sounds } from './state';
import type { Receipt } from './settlement';
import { prepare, resolveTarget, startMeditation } from './targets';
import { audio, command, invoke, type Live, report, type Snapshot, useMeditation } from './transport';

type Choice = FocusMode | 'meditation';
const labels = { pomodoro: '뽀모도로', timer: '타이머', stopwatch: '스톱워치', meditation: c.title };
const row = { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 } as const;
const stack = { alignSelf: 'stretch', gap: 9 } as const;
const numbers = {
  durationMinutes: { items: [5,10,15,20,30], min: 1, max: 180, hint: c.inputDuration },
  fadeAfterMinutes: { items: [2,4,6,10], min: 1, max: 180, hint: c.inputFade },
  intervalBellMinutes: { items: [0,1,3,5,10], min: 0, max: 60, hint: c.inputInterval },
};
const key = (owner: string) => 'local/meditation-tab/' + owner;

export function useMeditationTab() {
  const owner = useSession().account?.id ?? '';
  const [selected, set] = useState('');
  const state = useMeditation();
  useEffect(() => {
    let valid = true;
    if (owner) void AsyncStorage.getItem(key(owner)).then(value => { if (valid && value === '1') set(owner); }).catch(() => {});
    return () => { valid = false; };
  }, [owner]);
  return {
    live: state?.owner === owner ? state.live : undefined,
    selected: !!owner && selected === owner,
    select: (yes: boolean) => {
      set(yes ? owner : '');
      void AsyncStorage.setItem(key(owner), yes ? '1' : '0').catch(() => {});
    },
  };
}

function Action({ label, onPress, selected = false, primary = false, disabled = false, grow = false }: {
  label: string; onPress(): void; selected?: boolean; primary?: boolean; disabled?: boolean; grow?: boolean;
}) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityState={{ selected, disabled }} disabled={disabled}
    onPress={() => { haptic.tap(); onPress(); }} style={({ pressed }) => ({
      minHeight: 48, paddingVertical: 9, paddingHorizontal: grow ? 5 : 11, minWidth: 48, justifyContent: 'center', alignItems: 'center',
      // Cards and sheets share the button's own surface, so only the outline shows that it can be pressed.
      borderWidth: 1, borderColor: primary || selected ? 'transparent' : colors.border,
      borderRadius: 16, flexGrow: grow ? 1 : 0, maxWidth: '100%', opacity: disabled ? .45 : pressed ? .7 : 1,
      backgroundColor: primary ? colors.accent : selected ? colors.accentSoft : colors.surface,
    })}>
    <Txt variant="bodyStrong" style={{ textAlign: 'center', color: primary ? colors.onAccent : selected ? colors.accentText : colors.text }}>{label}</Txt>
  </Pressable>;
}

function Link({ url, children }: { url: string; children: string }) {
  return <Txt variant="caption" tone="muted" accessibilityRole="link" style={{ textDecorationLine: 'underline' }}
    onPress={() => void Linking.openURL(url).catch(() => showToast('링크를 열지 못했습니다.', { tone: 'error' }))}>{children}</Txt>;
}

export function ModePicker({ value, pick, onBreak }: { value: Choice; pick(mode: Choice): void; onBreak: boolean }) {
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const [ask, setAsk] = useState(false);
  const { colors } = useTheme();
  const compact = width < 310 * fontScale;
  return <View style={{ ...row, gap: 0, alignSelf: 'stretch', backgroundColor: colors.surface, borderRadius: 16, padding: 3 }}
    onLayout={event => setWidth(event.nativeEvent.layout.width)}>
    {(Object.keys(labels) as Choice[]).map(m => <Pressable key={m} accessibilityRole="tab" accessibilityState={{ selected: value === m }}
      onPress={() => { haptic.tap(); if (onBreak && m === 'meditation') setAsk(true); else pick(m); }}
      style={{ width: compact ? '50%' : '25%', minHeight: 48, paddingVertical: 9, justifyContent: 'center',
        borderRadius: 13, backgroundColor: value === m ? colors.accentSoft : undefined }}>
      <Txt variant="smallStrong" tone={value === m ? 'accent' : 'muted'} style={{ textAlign: 'center' }}>{labels[m]}</Txt>
    </Pressable>)}
    <Sheet visible={ask} title={c.title} onClose={() => setAsk(false)}>
      <Txt>{c.break}</Txt><Action label={c.check} onPress={() => { setAsk(false); pick('meditation'); }} />
    </Sheet>
  </View>;
}

function Clock({ state, minutes, small = false }: { state?: ReturnType<typeof useMeditation>; minutes: number; small?: boolean }) {
  const { colors } = useTheme();
  const { width, height } = useWindowDimensions();
  const [labelWidth, measure] = useState(0);
  const [time, tick] = useState(() => performance.now());
  const focused = useScreenFocused();
  const [visible, setVisible] = useState(AppState.currentState === 'active');
  const live = state?.live;
  const total = live?.total ?? minutes * 60000;
  const remaining = live?.phase === 'playing' && state ? Math.max(0, live.remaining - Math.max(0, time - state.readAt)) : live?.remaining ?? total;
  const sec = Math.ceil(remaining / 1000);
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => setVisible(s === 'active'));
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!visible || !(small || focused) || live?.phase !== 'playing') return;
    const timer = setInterval(() => tick(performance.now()), 1000);
    return () => clearInterval(timer);
  }, [live, visible, focused, small]);
  useEffect(() => {
    if (sec === 6 && live && live.remaining > 6500 && state?.owner) void invoke(state.owner, 'snapshot').catch(() => {});
  }, [sec, state?.owner, live]);
  const text = String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');
  if (small) return <Txt variant="smallStrong" tabular>{text} · {c.title}</Txt>;
  const size = Math.min(width - 76, height < 500 ? 158 : live ? 224 : 181);
  return <View style={{ alignSelf: 'center', minHeight: size, justifyContent: 'center', alignItems: 'center' }}>
    {labelWidth <= size * .86 && <Svg width={size} height={size} style={{ position: 'absolute' }} viewBox="0 0 220 220">
      <Circle cx="110" cy="110" r="104" fill={colors.surface} stroke={colors.border} strokeWidth="5" />
      <Circle cx="110" cy="110" r="104" fill="none" stroke={colors.accent} strokeWidth="5" strokeLinecap="round"
        strokeDasharray={[654, 654]} strokeDashoffset={654 * (1 - remaining / total)} rotation="-90" origin="110,110" />
    </Svg>}
    <View onLayout={e => measure(e.nativeEvent.layout.width)}>
    <Txt tabular variant="bodyStrong" style={{ fontSize: Math.min(46, size / (text.length * .76)), lineHeight: size * .33, textAlign: 'center' }}>{text}</Txt>
    </View>
    <Txt variant="smallStrong" tone="accent">{live ? live.phase === 'paused' ? c.pause : c.playing : c.time}</Txt>
  </View>;
}

function Level({ label, value, set, min = 0 }: { label: string; value: number; set(n: number): void; min?: number }) {
  return <View style={row}>
    <Txt variant="smallStrong" style={{ flexGrow: 1 }}>{label}</Txt>
    <Action label="−" disabled={value <= min} onPress={() => set(Math.max(min, Math.round(value * 10 - 1) / 10))} />
    <Txt tabular>{Math.round(value * 100)}%</Txt>
    <Action label="＋" disabled={value >= 1} onPress={() => set(Math.min(1, Math.round(value * 10 + 1) / 10))} />
  </View>;
}

function Info({ title, value, open }: { title: string; value: string; open(): void }) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" onPress={open} style={{ ...row, flexWrap: 'nowrap', minHeight: 48, paddingVertical: 8 }}>
    <View style={{ ...row, flex: 1 }}>
    <Txt variant="bodyStrong" style={{ flexGrow: 1 }}>{title}</Txt>
    <Txt tone="muted" style={{ flexShrink: 1 }}>{value}</Txt></View><Icon name="chevron-right" size={17} color={colors.textMuted} />
  </Pressable>;
}

export function MeditationPanel({ tasks, habits, date }: { tasks: Task[]; habits: Habit[]; date: string }) {
  const { colors } = useTheme();
  const owner = useSession().account?.id ?? '';
  const { data: projects } = useProjects();
  const update = useUpdate();
  const state = useMeditation();
  const native = state?.owner === owner ? state : undefined;
  const live = native?.live;
  const focused = useScreenFocused();
  const subscribe = useCallback((fn: () => void) => onRecordChange(meditationPrefix(owner), fn), [owner]);
  const book = useSyncExternalStore(subscribe, () => meditationSnapshot(owner));
  const s = live?.spec.settings ?? settings(book);
  const { target } = resolveTarget(s, date);
  const [sheet, open] = useState('');
  const [text, input] = useState('');
  // The sheet hides while another tab is in front and comes back with its text.
  useUnsaved(!!sheet);
  const [track, choose] = useState('');
  const [busy, wait] = useState(false);
  const [fade, remember] = useState(defaults.fadeAfterMinutes); // What playing to the end replaced.
  const [decision, decide] = useState<Awaited<ReturnType<typeof prepare>>>();
  const [review, check] = useState<Receipt>();
  const local = native?.local;
  const tracks = native?.tracks ?? {};
  const name = local ? tracks[local] ?? c.missing : soundNames[s.soundId];
  const close = useCallback(() => { open(''); input(''); void audio.stopPreview(); }, []);
  useEffect(() => () => { void audio.stopPreview(); }, [focused, live?.id]);
  useEffect(() => {
    let valid = true;
    if (native?.pending) void audio.pending(owner).then(list => {
      if (valid) check(list.find(x => x.step === 'review'));
    }).catch(() => {});
    return () => { valid = false; };
  }, [native?.pending, native?.sequence, owner]);
  const save = (patch: Partial<Meditation>, exit = false) => report(accessMeditation(owner, b => changeSettings(b, patch)).then(() => { if (exit) close(); }));
  const localOp = (op: 'delete' | 'select' | 'rename', id: string) => report(invoke(owner, op, { id, name: text }).then(close));
  const preview = (source: string) => report(invoke(owner, 'preview', { source, spec: { settings: s } }));
  const start = async () => {
    wait(true);
    try {
      const next = await prepare(owner);
      if (next.spec.settings.completionTarget.kind !== 'none' && (!next.target.proof || next.target.overdue || next.target.repeat)) {
        decide(next); open(c.target); return;
      }
      await startMeditation(owner, next.fingerprint, !!next.target.proof);
    } finally { wait(false); }
  };
  const pick = async () => {
    wait(true);
    try {
      const picked = await whileBusy(async () => audio.pick());
      if (!picked) return;
      const { trimmed } = await invoke(owner, 'import', picked);
      if (trimmed) showToast(c.trimmed, { why: 'unseen' });
      close();
    } catch (error) {
      const text = importError((error as { code?: string }).code);
      if (text) showToast(text, { tone: 'error' });
    } finally { wait(false); }
  };
  const bind = (completionTarget: Meditation['completionTarget']) => save({ completionTarget }, true);
  const volume = (key: 'soundVolume' | 'bellVolume') => <Level label={key === 'soundVolume' ? c.volume : c.bellVolume}
    min={live && key === 'soundVolume' ? .1 : 0}
    value={live ? key === 'soundVolume' ? live.bed : live.bell : s[key]}
    set={value => live ? report(command(live, 'levels', { bed: live.bed, bell: live.bell, [key === 'soundVolume' ? 'bed' : 'bell']: value }))
      : save({ [key]: value })} />;
  const interval = live?.interval ?? s.intervalBellMinutes;
  const minutes = sheet === c.time ? 'durationMinutes' : sheet === c.bell ? 'intervalBellMinutes' : sheet === c.fade ? 'fadeAfterMinutes' : undefined;
  const field = minutes && numbers[minutes];
  const custom = Number(text);
  const setMinutes = (key: keyof typeof numbers, n: number, exit = false) => {
    // Counted from the start of the session, so the next bell is simply the next multiple.
    if (live && key === 'intervalBellMinutes') report(command(live, 'levels', { bed: live.bed, bell: live.bell, interval: n }));
    save({ [key]: n }, exit);
  };
  const presets = (key: keyof typeof numbers, direct?: string) => {
    const { items } = numbers[key];
    const value = key === 'intervalBellMinutes' ? interval : s[key];
    const other = !items.includes(value);
    return <View style={row}>
      {items.map(n => <Action key={n} grow selected={n === value} label={n ? n + '분' : c.off} onPress={() => setMinutes(key, n, !!sheet)} />)}
      {direct && <Action grow selected={other && !!value} label={other && value ? value + '분' : c.direct} onPress={() => open(direct)} />}
    </View>;
  };
  const times = bellTimes((live ? live.bell : s.bellVolume) ? interval : 0, live ? live.total / 60000 : s.durationMinutes);
  const stop = (outcome: 'cancel' | 'save' | 'complete') => { if (live) report(command(live, 'stop', { outcome }).then(close)); };
  return <View style={stack}>
    {native?.interrupted && <Action label={(native.rescued ? c.rescued[native.rescued] : c.interrupted) + ' · ' + c.check} onPress={() => report(invoke(owner, 'clearNotice'))} />}
    {native?.pending ? review?.owner === owner ? <Action label={c.review} onPress={() => open(c.review)} /> : <Txt tone="muted">{c.pending} · {c.offline}</Txt> : null}
    <Pressable disabled={!!live} onPress={() => open(c.time)} accessibilityRole={live ? 'timer' : 'button'}>
      <Clock state={native} minutes={s.durationMinutes} />
    </Pressable>
    {live ? <>
      <Txt variant="bodyStrong" accessibilityLiveRegion="polite" style={{ textAlign: 'center' }}>{live.silent ? c.silent : name}</Txt>
      {live.spec.name && <Txt>{live.spec.name} · {live.spec.date}</Txt>}
      {!native.notifications && <Txt>{c.notice}</Txt>}
      <View style={row}>
        <Action label={c.extend} disabled={live.remaining <= 6500 || live.total > 10500000} onPress={() => report(command(live, 'extend'))} />
        <Action primary grow label={live.phase === 'paused' ? c.resume : c.pause} onPress={() => live.reason === 'route' ? open(c.resume)
          : report(command(live, live.phase === 'paused' ? 'resume' : 'pause').then(result => {
            if (result.live?.reason === 'route') open(c.resume);
          }))} />
      </View>
      {!live.silent && volume('soundVolume')}{volume('bellVolume')}
      <Card><Info title={c.interval} value={times ?? c.off} open={() => open(c.bell)} /></Card>
      <View style={row}>
        <Action grow label={c.cancel} onPress={() => open(c.cancel)} /><Action grow label={c.complete} onPress={() => report(invoke(owner, 'snapshot').then(updated => {
          if (updated.live?.id !== live.id) return;
          // With nothing linked there is only one way to finish, so there is nothing to ask.
          if (updated.live.active >= 60000 && !updated.live.spec.target) return command(live, 'stop', { outcome: 'save' });
          open(c.complete);
        }))} />
      </View>
    </> : <>
      {presets('durationMinutes', c.time)}
      {!s.soundVolume && <Txt>{c.bedRequired}</Txt>}
      {!audio.available && <Txt>{process.env.EXPO_OS === 'web' ? c.web : c.unsupported}</Txt>}
      {!audio.available && process.env.EXPO_OS === 'android' && <Action label="업데이트 확인" onPress={update.check} />}
      {native && !native.notifications && <Txt>{c.notice}</Txt>}
      <Action label={c.start} primary disabled={!native || !book || busy || !s.soundVolume || !!(local && !tracks[local])} onPress={() => report(start())} />
      <Card>
        <Info title={c.sound} value={name} open={() => open(c.sound)} />
        <View style={{ ...row, paddingBottom: 9 }}>
          <Action grow selected={!!s.fadeAfterMinutes} label={fadeAfter(s.fadeAfterMinutes || fade)} onPress={() => {
            if (s.fadeAfterMinutes) open(c.fade); else save({ fadeAfterMinutes: fade });
          }} />
          <Action grow selected={!s.fadeAfterMinutes} label={c.fadeOff} onPress={() => { remember(s.fadeAfterMinutes || fade); save({ fadeAfterMinutes: 0 }); }} />
          {s.fadeAfterMinutes >= s.durationMinutes && <Txt variant="small" tone="muted">{c.fadeLate}</Txt>}
        </View><Divider />
        <Info title={c.bell} value={bells(s)} open={() => open(c.bell)} />
        <View style={{ gap: 6, paddingBottom: 9 }}>
          {presets('intervalBellMinutes', c.bell)}
          {times && <Txt variant="small" tone="muted">{times}</Txt>}
          {s.intervalBellMinutes >= s.durationMinutes && <Txt variant="small" tone="muted">{c.intervalNote}</Txt>}
        </View><Divider />
        <Info title={c.target} value={target.name ? [target.name, s.completionTarget.kind === 'habit' ? '(습관)' : '(할 일)', target.detail].filter(Boolean).join(' ') : target.detail ?? c.none} open={() => open(c.bind)} />
      </Card>
    </>}
    <Sheet visible={focused && !!sheet} title={sheet === c.cancel ? c.cancelTitle : sheet} onClose={close}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 12, paddingBottom: 24 }}>
        {minutes && field && <>
          {minutes === 'intervalBellMinutes' && <Txt>{c.interval}</Txt>}{minutes === 'fadeAfterMinutes' && <Txt>{s.bellVolume && (s.endBell || times) ? c.fadeNote : c.fadeOnly}</Txt>}
          {presets(minutes)}
          <TextInput accessibilityLabel={c.direct} placeholder={field.hint} keyboardType="number-pad"
            style={{ color: colors.text, minHeight: 48, borderBottomWidth: 1, borderColor: colors.border, fontSize: 18 }}
            placeholderTextColor={colors.textMuted} value={text} onChangeText={input} />
          <Action label={c.saved} disabled={!/^\d+$/.test(text) || custom < field.min || custom > field.max} onPress={() => setMinutes(minutes, custom, true)} />
          {minutes === 'intervalBellMinutes' && !live && <>
            <Action selected={s.endBell} label={(s.endBell ? '✓ ' : '') + c.final} onPress={() => save({ endBell: !s.endBell })} />
            <Txt tone="muted">{c.endNote}</Txt>{volume('bellVolume')}
            <Action label={c.bellPreview} disabled={!native || !s.bellVolume} onPress={() => preview('bell')} />
          </>}
        </>}
        {sheet === c.sound && <>
          {sounds.map(id => <View key={id} style={row}>
            <Action grow selected={!local && s.soundId === id} label={soundNames[id]} onPress={() => {
              report(accessMeditation(owner, b => changeSettings(b, { soundId: id })).then(async () => {
                if (local) await invoke(owner, 'select', { id: '' });
                close();
              }));
            }} />
            <Action disabled={!native || !s.soundVolume} label={c.listen} onPress={() => preview(id)} />
          </View>)}
          {volume('soundVolume')}<Txt tone="muted">{c.mine}</Txt>
          {Object.entries(tracks).map(([id, title]) => <View key={id} style={row}>
            <Action grow selected={local === id} label={title} onPress={() => localOp('select', id)} />
            <Action label={c.listen} onPress={() => preview(id)} />
            <Action label={c.rename} onPress={() => { choose(id); input(title); open(c.rename); }} />
            <Action label={c.remove} onPress={() => { choose(id); open(c.remove); }} />
          </View>)}
          {native?.importing === undefined ? <Action label={c.import} disabled={!native || busy} onPress={() => void pick()} />
            : <View style={row}>
              <Txt tabular style={{ flexGrow: 1 }}>{c.hold} {native.importing}%</Txt>
              <Action label={c.cancel} onPress={() => report(invoke(owner, 'cancelImport'))} />
            </View>}
          <Txt>{c.privacy}</Txt><Txt tone="muted">{c.limits}</Txt><Txt tone="muted">{c.dnd}</Txt>
          <View style={{ gap: 4 }}>
            <Txt variant="caption" tone="muted">{c.credit}</Txt>
            <Txt variant="caption" tone="muted">{c.creditNote}</Txt>
            {credits.map(item => <Txt key={item.sound} variant="caption" tone="muted">
              {soundNames[item.sound]}: <Link url={item.url}>{item.by}</Link>
              {'terms' in item && <> · <Link url={item.terms}>{item.licence}</Link></>}
            </Txt>)}
          </View>
        </>}
        {sheet === c.rename && <>
          <TextInput value={text} maxLength={80} accessibilityLabel={c.rename} onChangeText={input} style={{ minHeight: 48, color: colors.text, fontSize: 18 }} />
          <Action disabled={!text.trim()} label={c.saved} onPress={() => localOp('rename', track)} />
        </>}
        {sheet === c.remove && <><Txt>{tracks[track]}</Txt><Action label={c.remove} onPress={() => localOp('delete', track)} /></>}
        {sheet === c.bind && <>
          <Txt>{c.effect}</Txt><Txt tone="muted">{c.once}</Txt>
          <Action label={c.unbind} onPress={() => bind({ kind: 'none' })} />
          <Txt variant="bodyStrong">오늘·반복 할 일</Txt>
          {tasks.filter(t => !t.completed_at && (!t.due_at || t.recurrence_rule || String(dueDate(t)) <= date)).map(t =>
            <Action key={t.id} selected={s.completionTarget.kind === 'task' && s.completionTarget.id === t.id}
              label={[t.title, projects?.find(p => p.id === t.project_id)?.name, dueDate(t)?.toString()].filter(Boolean).join(' · ')}
              onPress={() => bind({ kind: 'task', id: t.id })} />)}
          <Txt variant="bodyStrong">습관</Txt>
          {habits.filter(h => !h.archived_at).map(h => <Action key={h.id} label={h.name} selected={s.completionTarget.kind === 'habit' && s.completionTarget.id === h.id} onPress={() => bind({ kind: 'habit', id: h.id })} />)}
        </>}
        {sheet === c.target && decision && <>
          <Txt>{targetReason(decision.target)}</Txt>
          <Action label={c.only} onPress={() => report(startMeditation(owner, decision.fingerprint, false).then(close))} />
          {(decision.target.overdue || decision.target.repeat) && <Action label={c.both} onPress={() => report(startMeditation(owner, decision.fingerprint, true).then(close))} />}
        </>}
        {sheet === c.resume && live && <><Txt>{c.route}</Txt><Action label={c.resume} onPress={() => report(command(live, 'resume', { confirmed: true }).then(close))} /></>}
        {sheet === c.cancel && <><Txt>{c.discard}</Txt><Button kind="danger" icon="trash-2" label={c.discardAct} onPress={() => stop('cancel')} /></>}
        {sheet === c.complete && live && (live.active < 60000 ? <><Txt>{c.short}</Txt><Action label={c.endShort} onPress={() => stop('save')} /></> : <>
          <Action label={c.only} onPress={() => stop('save')} />
          {live.spec.target && <Action label={c.both + ' · ' + live.spec.name} onPress={() => stop('complete')} />}
        </>)}
        {sheet === c.review && review?.owner === owner && <>
          <Txt>{review.spec.date} · {Math.floor(review.active / 60000)}분 {c.title}</Txt>
          {review.spec.name && <Txt>{review.spec.name}</Txt>}
          <Action label={c.check} onPress={() => report(invoke(owner, 'ack', { id: review.id }).then(close))} />
        </>}
        {/* Settings are saved as they are changed, so their sheets only close. */}
        <Action onPress={close} label={sheet === c.cancel || sheet === c.complete ? c.keep
          : sheet === c.rename || sheet === c.remove || sheet === c.target || sheet === c.resume ? c.cancel : c.close} />
      </ScrollView>
    </Sheet>
  </View>;
}

export function MeditationPill({ state, dismiss }: { state: Snapshot & { readAt: number; live?: Live }; dismiss(): void }) {
  const { colors } = useTheme();
  const { top } = useSafeAreaInsets();
  const live = state.live!;
  return <View style={{ paddingTop: top + 6, paddingBottom: 6, paddingHorizontal: 12, alignItems: 'flex-start',
    backgroundColor: colors.background, zIndex: 1000 }}>
    <View style={{ ...row, maxWidth: '100%', borderRadius: 24, elevation: 3, backgroundColor: colors.surface,
      paddingHorizontal: 12, borderWidth: 1, borderColor: colors.border }}>
    <Pressable accessibilityRole="button" onPress={() => router.navigate('/focus')} style={{ minHeight: 48, justifyContent: 'center' }}>
      <Clock state={state} minutes={0} small />
    </Pressable>
    <Action label={live.phase === 'paused' ? c.resume : c.pause} onPress={() => live.reason === 'route' ? router.navigate('/focus')
      : report(command(live, live.phase === 'paused' ? 'resume' : 'pause').then(result => {
        if (result.live?.reason === 'route') router.navigate('/focus');
      }))} />
    <Action label="×" onPress={dismiss} />
    </View>
  </View>;
}
