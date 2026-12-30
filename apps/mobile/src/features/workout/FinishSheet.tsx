import { type ReactElement, useMemo, useRef } from 'react';
import { FlatList, Pressable, View } from 'react-native';

import { Button, Divider, Icon, Sheet, Txt } from '@/components/ui';
import { space, useTheme } from '@/theme';

import type { ExerciseGroups } from '../../../../../packages/shared/workoutProgram';
import { type Unweighted, unweighted } from './bodyweight';
import { Link, styles } from './Controls';
import { type Draft } from './model';
import { finishIssues, type Issue } from './review';

type ReviewProps = {
  draft: Draft; counts: { done: number; count: number }; busy: boolean; stale: boolean; large: boolean;
  warmups?: ReadonlySet<string>; meta: ExerciseGroups[];
  /** Sets the user said were done without weight. */
  confirmed: ReadonlySet<string>; confirm(rows: Unweighted[]): void;
  /** Stands above the buttons. */
  extra?: ReactElement;
  width: number; height: number;
  jump(issue: Issue): void; save(update?: boolean, last?: boolean): void; discard(): void;
};

/** Far enough from the moment before to be a press of its own. */
function apart(before: number) {
  const since = Date.now() - before;
  return since < 0 || since >= 400;
}

export function FinishSheet({ visible, close, exited, ...props }: ReviewProps & {
  visible: boolean; close(): void; exited(): void;
}) {
  return <Sheet visible={visible} title={props.height < 420 ? undefined : '운동 마치기'} onClose={close} onExited={exited}>
    <Review {...props} />
  </Sheet>;
}

// Sheet mounts its contents only while open. Checking a set, typing and
// ticking the clock never build this list.
function Review({ draft, counts, busy, stale, large, width, height, jump, save, discard, warmups, meta, confirmed, confirm, extra }: ReviewProps) {
  const { colors } = useTheme();
  const short = height < 540 || (height < 640 && stale && !!draft.source);
  const wide = short && width >= 560;
  const issues = useMemo(() => finishIssues(draft.blocks, warmups), [draft.blocks, warmups]);
  const doubted = useMemo(() => unweighted(draft.blocks, meta, confirmed), [draft.blocks, meta, confirmed]);
  // The answer takes the question away, and the rest of the list moves: a second press of the same tap could land on
  // what came into its place. The buttons under the list stay where they are, so every press on them counts.
  const answered = useRef(0);
  const inList = (run: () => void) => () => { if (apart(answered.current)) run(); };
  const placed = short ? inList : (run: () => void) => run;
  const valid = !!draft.name.trim() && (counts.count > 0 || draft.blocks.some(g => g.some(ex => ex.sets.some(s => s.done))));
  const options = <View style={{ gap: 4, marginTop: space.sm }}>
    {draft.source && valid && <Button label="루틴에도 반영" kind="ghost" disabled={busy} onPress={placed(() => save(true))} />}
    {stale && counts.done > 0 && <Button label="마지막 세트 시간에 마치기" kind="ghost" disabled={busy}
      onPress={placed(() => save(false, true))} />}
    <Link text="기록 없이 끝내기" danger run={placed(discard)} />
  </View>;
  const row = (item: Issue, detail: string) => <Pressable accessibilityRole="button" accessibilityLabel={item.name + ', ' + detail}
    accessibilityHint={item.first.index + 1 + '세트로 이동'} disabled={busy}
    onPress={inList(() => jump(item))} style={[styles.line, { paddingVertical: 6 }]}>
    <View style={[styles.fill, !large && !(item.missing && item.unfinished) && styles.row, { gap: large ? 0 : space.sm }]}>
      <Txt variant="bodyStrong" style={!large && { flexGrow: 1, flexShrink: 1 }} numberOfLines={height < 420 ? 1 : 2}>{item.name}</Txt>
      <Txt tone="muted" variant="small" tabular style={{ flexShrink: 0 }}>{detail}</Txt>
    </View>
    <Icon name="chevron-right" size={18} color={colors.textMuted} />
  </Pressable>;
  return <>
    <FlatList data={issues} keyExtractor={issue => issue.exerciseId} initialNumToRender={6} windowSize={3}
      style={{ flexShrink: 1, flexGrow: 0 }} ItemSeparatorComponent={Divider}
      ListHeaderComponent={<>
        <Txt variant="smallStrong" tabular tone="muted" style={{ marginBottom: space.sm }}>
          {height < 420 ? '운동 마치기 · ' : ''}{counts.done}/{counts.count}세트 완료
        </Txt>
        {!!doubted.length && <View style={{ marginBottom: space.sm }}>
          <Txt variant="bodyStrong" accessibilityRole="header">무게를 비워 둔 세트는 맨몸인가요?</Txt>
          {doubted.map(item => <View key={item.exerciseId}>{row(item, item.missing + '세트')}</View>)}
          <View style={[styles.wrap, { gap: space.sm, marginTop: space.xs, marginBottom: space.sm }]}>
            <Button label="다 맨몸 맞아요" kind="secondary" disabled={busy} style={{ flexGrow: 1, paddingHorizontal: space.sm }}
              onPress={() => { answered.current = Date.now(); confirm(doubted); }} />
            <Button label="무게 적을게요" kind="secondary" disabled={busy} style={{ flexGrow: 1, paddingHorizontal: space.sm }}
              onPress={inList(() => jump(doubted[0]))} />
          </View>
          {!!issues.length && <Divider />}
        </View>}
      </>}
      ListFooterComponent={<>{extra}{short && options}</>}
      renderItem={({ item }) => {
        const detail = [item.missing && '횟수 빠진 완료 세트 ' + item.missing + '개',
          item.unfinished && '미완료 ' + item.unfinished + '개'].filter(Boolean).join(large ? '\n' : ' · ');
        return row(item, detail);
      }} />
    <View style={{ marginTop: space.md, gap: space.sm, flexDirection: wide ? 'row' : 'column' }}>
      {!!issues.length && <Button label="돌아가서 채우기" kind="secondary" disabled={busy}
        style={wide && [styles.fill, { paddingHorizontal: 4 }]} onPress={() => jump(issues[0])} />}
      <Button label={issues.length || doubted.length ? '이대로 저장' : '기록만 저장'} style={wide && [styles.fill, { paddingHorizontal: 4 }]}
        disabled={!valid || busy} onPress={() => save()} />
    </View>
    {!short && options}
  </>;
}
