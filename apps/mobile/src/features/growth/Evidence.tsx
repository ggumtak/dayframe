import { useState } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';

import { Card, Chip, Divider, Row, Txt } from '@/components/ui';
import { space, useTheme } from '@/theme';

import { Action, styles } from './controls';
import { comparison, dayLabel, duration, entryLabel, type Journal, measurement } from './journal';
import type { Entry } from './model';

type Open = (entry: Entry) => void;

function Moment({ label, entry, compare, open }: { label: string; entry: Entry; compare: boolean; open: Open }) {
  const { colors } = useTheme();
  return (
    <Pressable accessibilityRole="button" onPress={() => open(entry)}
      style={({ pressed }) => [styles.section, { minHeight: 48 }, pressed && { backgroundColor: colors.surfaceMuted }]}>
      <View style={styles.wrap}>
        <Txt variant="smallStrong" tone="accent">{label}</Txt>
        <Txt variant="meta" tone="muted">{dayLabel(entry.day, true)}</Txt>
      </View>
      {compare ? <Txt variant="heading" tabular>{measurement(entry)}</Txt> : null}
      {entry.did || (!compare && !entry.value) ? <Txt>{entryLabel(entry)}</Txt> : null}
      {entry.seconds || (!compare && entry.value) ? <Txt variant="small" tone="muted" tabular>
        {[!compare && measurement(entry), entry.seconds && duration(entry.seconds)].filter(Boolean).join(' · ')}
      </Txt> : null}
    </Pressable>
  );
}

export function Evidence({ custom, reset, rows, open, history, choose }: {
  custom: boolean; reset: () => void; rows: Entry[]; open: Open; history: () => void; choose: (side: 0 | 1) => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const [left, right] = rows;
  const compare = !!right && !!left.unit && left.unit === right.unit;
  const wide = width >= 360 && fontScale <= 1.2;
  return (
    <Card style={{ paddingTop: 6, paddingBottom: 6 }}>
      <View style={styles.actionRow}>
        <Txt variant="section">{custom ? '고른 기록' : '처음과 지금'}</Txt>
        {custom ? <Action label="처음과 지금" onPress={reset} /> : <Action label="기록 모아보기" onPress={history} />}
      </View>
      <Divider />
      <View style={wide ? { flexDirection: 'row', gap: space.lg } : undefined}>
        {rows.map((entry, i) => (
          <View key={entry.id} style={wide ? styles.flex : undefined}>
            {i && !wide ? <Divider /> : null}
            <Moment label={i === 0 ? (custom ? '앞선 기록' : '처음') : (custom ? '뒤의 기록' : '지금')} entry={entry} compare={compare} open={open} />
          </View>
        ))}
      </View>
      <View style={styles.actionRow}>
        <Action label={custom ? '앞 기록 바꾸기' : '앞 기록 고르기'} onPress={() => choose(0)} />
        <Action label={custom ? '뒤 기록 바꾸기' : '뒤 기록 고르기'} onPress={() => choose(1)} />
      </View>
    </Card>
  );
}

export function selectedPair(rows: Entry[], unit: string | undefined, choice?: [string, string]) {
  if (choice) {
    const first = rows.find(v => v.id === choice[0]);
    const last = rows.find(v => v.id === choice[1]);
    if (first && last && first !== last) return [first, last];
  }
  return comparison(rows, unit) ?? rows.slice(0, 1);
}

export function History({ rows, log, open, selecting }: {
  rows: Entry[]; log: Journal; open: Open; selecting?: boolean;
}) {
  const [limit, set] = useState(24);
  const [month, choose] = useState('');
  const [picking, expand] = useState(false);
  const months = new Set(rows.map(v => v.day.slice(0, 7)));
  const filter = months.has(month) ? month : '';
  const shown = filter ? rows.filter(v => v.day.startsWith(filter)) : rows;
  function go(value: string) {
    choose(value);
    set(24);
    expand(false);
  }
  const monthLabel = (value: string) => value.slice(0, 4) + '년 ' + Number(value.slice(5, 7)) + '월';
  return (
    <>
      {months.size > 1 && rows.length > 24 ? <>
        <View style={styles.actionRow}>
          <Action label={filter ? monthLabel(filter) : '월 고르기'} onPress={() => expand(!picking)} open={picking} />
          {filter ? <Action label="전체 기록" onPress={() => go('')} /> : null}
        </View>
        {picking ? <View style={[styles.wrap, { paddingBottom: space.sm }]}>
          {[...months].map(m => <Chip key={m} selected={filter === m} label={monthLabel(m)} onPress={() => go(m)} />)}
        </View> : null}
        <Divider />
      </> : null}
      {shown.slice(0, limit).map((entry, i) => {
        const other = log.companion.get(entry.id);
        const first = entry.day.slice(0, 7) !== shown[i - 1]?.day.slice(0, 7);
        return (
          <View key={entry.id}>
            {first && !filter ? <Txt variant="section" tone="muted" style={{ marginVertical: space.sm }}>
              {monthLabel(entry.day)}</Txt> : i ? <Divider /> : null}
            <Row label={entry.did || (entry.focusId ? '집중' : entry.habitId ? '습관 기록' : '연습')}
              detail={[dayLabel(entry.day), entry.seconds && duration(entry.seconds), measurement(entry)]
                .filter(Boolean).join(' · ') + (entry.next ? '\n다음 · ' + entry.next : '')}
              detailBelow onPress={() => open(entry)} />
            {other && !selecting ? <Row icon="repeat" label={entryLabel(other)} onPress={() => open(other)} /> : null}
          </View>
        );
      })}
      {limit < shown.length ? <Action label="이전 기록" onPress={() => set(limit + 24)} /> : null}
      {!rows.length ? <Txt variant="small" tone="muted">아직 기록이 없어요.</Txt> : null}
    </>
  );
}
