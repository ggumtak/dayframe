import { useMemo } from 'react';
import { FlatList, Pressable, View } from 'react-native';

import { Button, Divider, Icon, Sheet, Txt } from '@/components/ui';
import { space, useTheme } from '@/theme';

import { Link, styles } from './Controls';
import { type Draft } from './model';
import { finishIssues, type Issue } from './review';

type ReviewProps = {
  draft: Draft; counts: { done: number; count: number }; busy: boolean; stale: boolean; large: boolean;
  warmups?: ReadonlySet<string>;
  width: number; height: number;
  jump(issue: Issue): void; save(update?: boolean, end?: number): void; discard(): void;
};

export function FinishSheet({ visible, close, exited, ...props }: ReviewProps & {
  visible: boolean; close(): void; exited(): void;
}) {
  return <Sheet visible={visible} title={props.height < 420 ? undefined : '운동 마치기'} onClose={close} onExited={exited}>
    <Review {...props} />
  </Sheet>;
}

// Sheet mounts its contents only while open. Checking a set, typing and
// ticking the clock never build this list.
function Review({ draft, counts, busy, stale, large, width, height, jump, save, discard, warmups }: ReviewProps) {
  const { colors } = useTheme();
  const short = height < 540 || (height < 640 && stale && !!draft.source);
  const wide = short && width >= 560;
  const issues = useMemo(() => finishIssues(draft.blocks, warmups), [draft.blocks, warmups]);
  const valid = !!draft.name.trim() && (counts.count > 0 || draft.blocks.some(g => g.some(ex => ex.sets.some(s => s.done))));
  const options = <View style={{ gap: 4, marginTop: space.sm }}>
    {draft.source && valid && <Button label="루틴에도 반영" kind="ghost" disabled={busy} onPress={() => save(true)} />}
    {stale && counts.done > 0 && <Button label="마지막 세트로 마침" kind="ghost" disabled={busy}
      onPress={() => save(false, draft.lastAction)} />}
    <Link text="운동 버리기" danger run={discard} />
  </View>;
  return <>
    <FlatList data={issues} keyExtractor={issue => issue.exerciseId} initialNumToRender={6} windowSize={3}
      style={{ flexShrink: 1, flexGrow: 0 }} ItemSeparatorComponent={Divider}
      ListHeaderComponent={<Txt variant="smallStrong" tabular tone="muted" style={{ marginBottom: space.sm }}>
        {height < 420 ? '운동 마치기 · ' : ''}{counts.done}/{counts.count}세트 완료
      </Txt>}
      ListFooterComponent={short ? options : undefined}
      renderItem={({ item }) => {
        const detail = [item.missing && '완료 후 횟수 누락 ' + item.missing + '개',
          item.unfinished && '미완료 ' + item.unfinished + '개'].filter(Boolean).join(large ? '\n' : ' · ');
        return <Pressable accessibilityRole="button" accessibilityLabel={item.name + ', ' + detail}
          accessibilityHint={item.first.index + 1 + '세트로 이동'} disabled={busy}
          onPress={() => jump(item)} style={[styles.line, { paddingVertical: 6 }]}>
          <View style={[styles.fill, !large && !(item.missing && item.unfinished) && styles.row, { gap: large ? 0 : space.sm }]}>
            <Txt variant="bodyStrong" style={!large && { flexGrow: 1, flexShrink: 1 }} numberOfLines={height < 420 ? 1 : 2}>{item.name}</Txt>
            <Txt tone="muted" variant="small" tabular style={{ flexShrink: 0 }}>{detail}</Txt>
          </View>
          <Icon name="chevron-right" size={18} color={colors.textMuted} />
        </Pressable>;
      }} />
    <View style={{ marginTop: space.md, gap: space.sm, flexDirection: wide ? 'row' : 'column' }}>
      {!!issues.length && <Button label="돌아가서 채우기" kind="secondary" disabled={busy}
        style={wide && [styles.fill, { paddingHorizontal: 4 }]} onPress={() => jump(issues[0])} />}
      <Button label={issues.length ? '이대로 저장' : '기록만 저장'} style={wide && [styles.fill, { paddingHorizontal: 4 }]}
        disabled={!valid || busy} onPress={() => save()} />
    </View>
    {!short && options}
  </>;
}
