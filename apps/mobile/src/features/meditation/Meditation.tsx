import { Temporal } from '@js-temporal/polyfill';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Linking, Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';

import { useMenuStack } from '@/components/MenuParts';
import { Button, Chip, Divider, Icon, IconButton, Row, Sheet, Txt } from '@/components/ui';
import { useSession } from '@/data/session';
import { useProjects } from '@/data/tasks';
import { useScreenFocused } from '@/features/keyboard';
import type { FocusMode } from '@/features/focus/model';
import { ToggleRow } from '@/features/settings/SettingsKit';
import { accessMeditation, meditationSnapshot, onRecordChange } from '@/features/sync/storage';
import { useUpdate } from '@/features/update/useUpdate';
import { formatDate } from '@/lib/dates';
import { dueDate } from '@/lib/dayMath';
import { haptic } from '@/lib/haptics';
import { whileBusy } from '@/lib/inUse';
import type { Habit, Task } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { useUnsaved } from '@/lib/useUnsaved';
import { space, useTheme } from '@/theme';

import { bells, bellTimes, copy as c, credits, fadeAfter, importError, minuteChoices, soundLine, soundNames, targetReason } from './copy';
import { changeSettings, meditationPrefix, type Meditation, settings, sounds } from './state';
import type { Receipt } from './settlement';
import { prepare, resolveTarget, startMeditation } from './targets';
import { audio, command, invoke, type Live, report, type Snapshot, useMeditation } from './transport';

type Choice = FocusMode | 'meditation';
const labels = { pomodoro: '뽀모도로', timer: '타이머', stopwatch: '스톱워치', meditation: c.title };
const row = { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 } as const;
const stack = { alignSelf: 'stretch', gap: 9 } as const;
const numbers = {
  durationMinutes: { items: [5,10,15,20,30], min: 1, max: 180, hint: c.inputDuration },
  fadeAfterMinutes: { items: [2,4,6,10,0], min: 1, max: 180, hint: c.inputFade },
  intervalBellMinutes: { items: [0,1,3,5,10], min: 0, max: 60, hint: c.inputInterval },
};
/** Where Back, 닫기 and a made choice lead from a page of the one sheet: to the page that opened it, or out ('' or none). */
const parents: Record<string, string> = {
  [c.sound]: c.sounds, [c.fade]: c.sounds, [c.bell]: c.sounds, [c.credit]: c.sound, [c.track]: c.sound, [c.rename]: c.sound, [c.remove]: c.sound,
};
/** Three lengths under the clock. Another one that is set takes the place of the nearest. */
function threeLengths(minutes: number) {
  const usual = [5, 10, 20];
  if (usual.includes(minutes)) return usual;
  const near = usual.reduce((a, b) => Math.abs(b - minutes) < Math.abs(a - minutes) ? b : a);
  return usual.map(n => n === near ? minutes : n);
}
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
    onPress={() => void Linking.openURL(url).catch(() => showToast('링크를 열지 못했어요.', { tone: 'error' }))}>{children}</Txt>;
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
  // As large as the clock of 뽀모도로, so nothing jumps between the two.
  const size = Math.min(width - 76, height < 700 ? 160 : 248);
  return <View style={{ alignSelf: 'center', minHeight: size, justifyContent: 'center', alignItems: 'center' }}>
    {labelWidth <= size * .86 && <Svg width={size} height={size} style={{ position: 'absolute' }} viewBox="0 0 220 220">
      <Circle cx="110" cy="110" r="106.5" fill={colors.surface} stroke={colors.border} strokeWidth="6" />
      {live && <Circle cx="110" cy="110" r="106.5" fill="none" stroke={colors.accent} strokeWidth="6" strokeLinecap="round"
        strokeDasharray={[670, 670]} strokeDashoffset={670 * (1 - remaining / total)} rotation="-90" origin="110,110" />}
    </Svg>}
    <View onLayout={e => measure(e.nativeEvent.layout.width)}>
    <Txt tabular variant="display" style={{ fontSize: Math.min(size < 200 ? 38 : 54, size / (text.length * .76)), lineHeight: size < 200 ? 46 : 64, letterSpacing: -1, textAlign: 'center' }}>{text}</Txt>
    </View>
    <Txt variant="smallStrong" tone="accent">{live ? live.phase === 'paused' ? c.pause : c.playing : c.time}</Txt>
  </View>;
}

function Level({ label, value, set, min = 0 }: { label: string; value: number; set(n: number): void; min?: number }) {
  return <View style={row}>
    <Txt style={{ flexGrow: 1 }}>{label}</Txt>
    <View style={{ ...row, flexWrap: 'nowrap' }}>
    <Action label="−" disabled={value <= min} onPress={() => set(Math.max(min, Math.round(value * 10 - 1) / 10))} />
    <Txt tabular style={{ minWidth: 44, textAlign: 'center' }}>{Math.round(value * 100)}%</Txt>
    <Action label="＋" disabled={value >= 1} onPress={() => set(Math.min(1, Math.round(value * 10 + 1) / 10))} />
    </View>
  </View>;
}

/** A line of the page, as 무엇에 집중할까요? is in the other modes: what it is, what it stands at, and the sheet to change it. */
function Line({ title, value, open, last, live }: { title: string; value: string; open(): void; last?: boolean; live?: boolean }) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={title + ', ' + value} onPress={() => { haptic.tap(); open(); }}
    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 56, paddingVertical: space.sm, opacity: pressed ? .7 : 1,
      borderColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: last ? StyleSheet.hairlineWidth : 0 })}>
    <Txt>{title}</Txt>
    <Txt variant="small" tone="muted" accessibilityLiveRegion={live ? 'polite' : 'none'} style={{ flex: 1, textAlign: 'right' }}>{value}</Txt>
    <Icon name="chevron-right" size={16} color={colors.textMuted} />
  </Pressable>;
}

/** Everything beside the one filled button: an outline, equally wide while the words are short enough. */
function Side({ label, disabled, onPress }: { label: string; disabled?: boolean; onPress(): void }) {
  const { colors } = useTheme();
  return <Button kind="secondary" label={label} disabled={disabled} onPress={onPress}
    style={{ flexGrow: 1, minWidth: 96, maxWidth: '100%', paddingHorizontal: space.xs, backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.control }} />;
}

/** The day it is for, only when that is not today; or why it will not be completed. */
function dayOrReason(detail: string | undefined, today: string) {
  if (!detail || !/^\d{4}-\d\d-\d\d$/.test(detail)) return detail;
  return detail === today ? undefined : formatDate(Temporal.PlainDate.from(detail), Temporal.PlainDate.from(today));
}

const go = (color: string) => <Icon name="chevron-right" size={16} color={color} />;

/** One sound to choose: its name chooses it, the button at the right lets one hear it first. */
function Tune({ name, on, pick, play, more }: { name: string; on: boolean; pick(): void; play?(): void; more?(): void }) {
  const { colors } = useTheme();
  return <View style={{ flexDirection: 'row', alignItems: 'center' }}>
    <View style={{ flex: 1, minWidth: 0 }}><Goal label={name} on={on} pick={pick} /></View>
    {play ? <IconButton name="volume-2" label={name + ' ' + c.listen} color={colors.textMuted} onPress={play} style={big} /> : null}
    {more ? <IconButton name="more-horizontal" label={name + ' 더 보기'} color={colors.textMuted} onPress={more} style={big} /> : null}
  </View>;
}
const big = { width: 48, height: 48 };

/** One line of a list with a single choice. The mark keeps its room, so the names stay under each other. */
function Goal({ label, detail, on, pick }: { label: string; detail?: string; on: boolean; pick(): void }) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole="radio" aria-checked={on} accessibilityLabel={detail ? label + ', ' + detail : label} onPress={pick}
    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 52, backgroundColor: pressed ? colors.surfaceMuted : undefined })}>
    <View style={{ width: 20 }}>{on ? <Icon name="check" size={20} color={colors.accentText} /> : null}</View>
    <View style={{ flex: 1, minWidth: 0, paddingVertical: space.sm }}>
      <Txt>{label}</Txt>
      {detail ? <Txt variant="small" tone="muted">{detail}</Txt> : null}
    </View>
  </Pressable>;
}

export function MeditationPanel({ tasks, habits, date }: { tasks: Task[]; habits: Habit[]; date: string }) {
  const { colors } = useTheme();
  const owner = useSession().account?.id ?? '';
  const { data: projects } = useProjects();
  const update = useUpdate();
  const stacked = useMenuStack();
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
  const page = useRef(sheet);
  useLayoutEffect(() => { page.current = sheet; }, [sheet]);
  const [fade, remember] = useState(0); // What playing to the end replaced.
  // The sheet hides while another tab is in front and comes back with its text.
  useUnsaved(!!sheet);
  const [track, choose] = useState('');
  const [busy, wait] = useState(false);
  const [decision, decide] = useState<Awaited<ReturnType<typeof prepare>>>();
  const [review, check] = useState<Receipt>();
  const local = native?.local;
  const tracks = native?.tracks ?? {};
  const name = local ? tracks[local] ?? c.missing : soundNames[s.soundId];
  const close = () => { open(''); input(''); void audio.stopPreview(); };
  // A choice may be saved after its page was left by hand: that must not bring the page before it back, nor take what is typed on another.
  const leave = (from = sheet) => {
    if (page.current !== from) return;
    open(parents[from] ?? '');
    input('');
    void audio.stopPreview();
  };
  useEffect(() => () => { void audio.stopPreview(); }, [focused, live?.id]);
  useEffect(() => {
    let valid = true;
    if (native?.pending) void audio.pending(owner).then(list => {
      if (valid) check(list.find(x => x.step === 'review'));
    }).catch(() => {});
    return () => { valid = false; };
  }, [native?.pending, native?.sequence, owner]);
  const save = (patch: Partial<Meditation>, exit = false) => report(accessMeditation(owner, b => changeSettings(b, patch)).then(() => { if (exit) leave(); }));
  const localOp = (op: 'delete' | 'select' | 'rename', id: string) => report(invoke(owner, op, { id, name: text }).then(() => leave()));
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
      leave(c.sound);
    } catch (error) {
      const text = importError((error as { code?: string }).code);
      if (text) showToast(text, { tone: 'error' });
    } finally { wait(false); }
  };
  const day = (t: (typeof tasks)[number]) => {
    const due = dueDate(t);
    return due && formatDate(due, Temporal.PlainDate.from(date));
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
    if (key === 'fadeAfterMinutes' && !n) remember(s.fadeAfterMinutes || fade);
    save({ [key]: n }, exit);
  };
  const presets = (key: keyof typeof numbers) => {
    const value = key === 'intervalBellMinutes' ? interval : s[key];
    return <View style={row}>
      {minuteChoices(numbers[key].items, value || (key === 'fadeAfterMinutes' ? fade : 0)).map(n => <Action key={n} grow selected={n === value}
        label={n ? n + '분' : key === 'fadeAfterMinutes' ? c.fadeOff : c.off} onPress={() => setMinutes(key, n, true)} />)}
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
      {live.spec.name && <Txt style={{ textAlign: 'center' }}>{live.spec.name} · {live.spec.date}</Txt>}
      {!native.notifications && <Txt>{c.notice}</Txt>}
      <Line last title={c.sounds} live value={live.silent ? c.silent : soundLine(name, interval, s, live.total / 60000, live.bell)} open={() => open(c.sounds)} />
      <Button label={live.phase === 'paused' ? c.resume : c.pause} icon={live.phase === 'paused' ? 'play' : 'pause'}
        onPress={() => live.reason === 'route' ? open(c.resume)
          : report(command(live, live.phase === 'paused' ? 'resume' : 'pause').then(result => {
            if (result.live?.reason === 'route') open(c.resume);
          }))} />
      <View style={{ ...row, gap: space.sm }}>
        <Side label={c.cancel} onPress={() => open(c.cancel)} />
        <Side label={c.extend} disabled={live.remaining <= 6500 || live.total > 10500000} onPress={() => report(command(live, 'extend'))} />
        <Side label={c.complete} onPress={() => report(invoke(owner, 'snapshot').then(updated => {
          if (updated.live?.id !== live.id) return;
          // With nothing linked there is only one way to finish, so there is nothing to ask.
          if (updated.live.active >= 60000 && !updated.live.spec.target) return command(live, 'stop', { outcome: 'save' });
          open(c.complete);
        }))} />
      </View>
    </> : <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: space.sm }}>
        {threeLengths(s.durationMinutes).map(n => <Chip key={n} label={n + '분'} selected={n === s.durationMinutes}
          style={{ minHeight: 48, minWidth: 64, justifyContent: 'center' }} onPress={() => { haptic.tap(); setMinutes('durationMinutes', n); }} />)}
      </View>
      <View>
        <Line title={c.target} value={target.name ? [target.name, s.completionTarget.kind === 'habit' ? '(습관)' : '(할 일)', dayOrReason(target.detail, date)].filter(Boolean).join(' ') : target.detail ?? c.none} open={() => open(c.bind)} />
        <Line last title={c.sounds} value={soundLine(name, s.intervalBellMinutes, s)} open={() => open(c.sounds)} />
      </View>
      {!s.soundVolume && <Txt>{c.bedRequired}</Txt>}
      {!audio.available && <Txt>{process.env.EXPO_OS === 'web' ? c.web : c.unsupported}</Txt>}
      {!audio.available && process.env.EXPO_OS === 'android' && <Action label="업데이트 확인" onPress={update.check} />}
      {native && !native.notifications && <Txt>{c.notice}</Txt>}
      <Button label={c.start} icon="play" disabled={!native || !book || busy || !s.soundVolume || !!(local && !tracks[local])} onPress={() => report(start())} />
    </>}
    <Sheet visible={focused && !!sheet} title={sheet === c.cancel ? c.cancelTitle : sheet} onClose={close}
      onBack={() => leave()}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 12, paddingBottom: 24 }}>
        {sheet === c.sounds && (live ? <>
          {!live.silent && volume('soundVolume')}{volume('bellVolume')}
          <Row label={c.interval} detail={interval ? interval + '분마다' : c.off} detailBelow={stacked} trailing={go(colors.textMuted)} onPress={() => open(c.bell)} />
        </> : <View>
          <Row label={c.sound} detail={name} detailBelow={stacked} trailing={go(colors.textMuted)} onPress={() => open(c.sound)} />
          <Row label={c.fade} detail={fadeAfter(s.fadeAfterMinutes)} detailBelow={stacked} trailing={go(colors.textMuted)} onPress={() => open(c.fade)} />
          <Row label={c.bell} detail={bells(s)} detailBelow={stacked} trailing={go(colors.textMuted)} onPress={() => open(c.bell)} />
        </View>)}
        {minutes && field && <>
          {minutes === 'intervalBellMinutes' && !live && <Txt variant="small" tone="muted">{c.interval}</Txt>}
          {presets(minutes)}
          <View style={stacked ? { gap: space.sm } : { flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <TextInput accessibilityLabel={c.direct} placeholder={c.direct + ' · ' + field.hint} keyboardType="number-pad"
              style={{ ...(stacked ? null : { flex: 1, minWidth: 0 }), color: colors.text, minHeight: 48, borderBottomWidth: 1, borderColor: colors.border, fontSize: 16 }}
              placeholderTextColor={colors.textMuted} value={text} onChangeText={input} />
            <Action label={c.saved} disabled={!/^\d+$/.test(text) || custom < field.min || custom > field.max} onPress={() => setMinutes(minutes, custom, true)} />
          </View>
          {minutes === 'fadeAfterMinutes' && !!s.fadeAfterMinutes && <Txt variant="small" tone="muted">{s.fadeAfterMinutes >= s.durationMinutes ? c.fadeLate
            : s.bellVolume && (s.endBell || times) ? c.fadeNote : c.fadeOnly}</Txt>}
          {minutes === 'intervalBellMinutes' && (times || interval >= (live ? live.total / 60000 : s.durationMinutes))
            && <Txt variant="small" tone="muted">{times ?? c.intervalNote}</Txt>}
          {minutes === 'intervalBellMinutes' && !live && <>
            <Divider />
            <ToggleRow label={c.final} description={c.endNote} value={s.endBell} onValueChange={endBell => save({ endBell })} />
            {volume('bellVolume')}
            <Action label={c.bellPreview} disabled={!native || !s.bellVolume} onPress={() => preview('bell')} />
          </>}
        </>}
        {sheet === c.sound && <>
          <View accessibilityRole="radiogroup" accessibilityLabel={c.sound}>
            {sounds.map(id => <Tune key={id} name={soundNames[id]} on={!local && s.soundId === id} play={native && s.soundVolume ? () => preview(id) : undefined}
              pick={() => {
                report(accessMeditation(owner, b => changeSettings(b, { soundId: id })).then(async () => {
                  if (local) await invoke(owner, 'select', { id: '' });
                  leave();
                }));
              }} />)}
            {Object.entries(tracks).map(([id, title]) => <Tune key={id} name={title} on={local === id} play={() => preview(id)}
              pick={() => localOp('select', id)} more={() => { choose(id); open(c.track); }} />)}
          </View>
          {volume('soundVolume')}
          <Divider />
          <View>
            {native?.importing === undefined ? <Row icon="music" label={c.import} trailing={go(colors.textMuted)} onPress={!native || busy ? undefined : () => void pick()} />
              : <View style={row}>
                <Txt tabular style={{ flexGrow: 1 }}>{c.hold} {native.importing}%</Txt>
                <Action label={c.cancel} onPress={() => report(invoke(owner, 'cancelImport'))} />
              </View>}
            <Row icon="info" label={c.credit} trailing={go(colors.textMuted)} onPress={() => open(c.credit)} />
          </View>
          <Txt variant="small" tone="muted">{c.privacy} {c.limits} {c.dnd}</Txt>
        </>}
        {sheet === c.credit && <>
          <Txt variant="small" tone="muted">{c.creditNote}</Txt>
          {credits.map(item => <Txt key={item.sound} variant="small" tone="muted">
            {soundNames[item.sound]}: <Link url={item.url}>{item.by}</Link>
            {'terms' in item && <> · <Link url={item.terms}>{item.licence}</Link></>}
          </Txt>)}
        </>}
        {sheet === c.track && <View>
          <Txt tone="muted">{tracks[track]}</Txt>
          <Row icon="edit-2" label={c.rename} onPress={() => { input(tracks[track] ?? ''); open(c.rename); }} />
          <Row icon="trash-2" tone="danger" label={c.remove} onPress={() => open(c.remove)} />
        </View>}
        {sheet === c.rename && <>
          <TextInput value={text} maxLength={80} accessibilityLabel={c.rename} onChangeText={input} style={{ minHeight: 48, color: colors.text, fontSize: 18 }} />
          <Action disabled={!text.trim()} label={c.saved} onPress={() => localOp('rename', track)} />
        </>}
        {sheet === c.remove && <><Txt>{tracks[track]}</Txt><Button kind="danger" icon="trash-2" label={c.remove} onPress={() => localOp('delete', track)} /></>}
        {sheet === c.bind && <>
          <Txt variant="small" tone="muted">{c.effect} {c.once}</Txt>
          <View accessibilityRole="radiogroup" accessibilityLabel={c.bind}>
            <Goal label={c.unbind} on={s.completionTarget.kind === 'none'} pick={() => bind({ kind: 'none' })} />
            <Txt variant="small" tone="muted" style={{ marginTop: space.md }}>오늘·반복 할 일</Txt>
            {tasks.filter(t => !t.completed_at && (!t.due_at || t.recurrence_rule || String(dueDate(t)) <= date)).map(t =>
              <Goal key={t.id} on={s.completionTarget.kind === 'task' && s.completionTarget.id === t.id} label={t.title}
                detail={[projects?.find(p => p.id === t.project_id)?.name, day(t)].filter(Boolean).join(' · ')}
                pick={() => bind({ kind: 'task', id: t.id })} />)}
            <Txt variant="small" tone="muted" style={{ marginTop: space.md }}>습관</Txt>
            {habits.filter(h => !h.archived_at).map(h => <Goal key={h.id} label={h.name} on={s.completionTarget.kind === 'habit' && s.completionTarget.id === h.id}
              pick={() => bind({ kind: 'habit', id: h.id })} />)}
          </View>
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
        {/* Settings are saved as they are changed, so their sheets only close, back to the page they came from. */}
        <Action onPress={() => leave()} label={sheet === c.cancel || sheet === c.complete ? c.keep
          : sheet === c.rename || sheet === c.remove || sheet === c.target || sheet === c.resume ? c.cancel : parents[sheet] ? c.back : c.close} />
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
