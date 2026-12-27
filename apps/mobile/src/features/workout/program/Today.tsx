import { memo, useMemo, useState } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';

import { Card, Txt } from '@/components/ui';
import { CARD_INSET } from '@/theme';

import { Link, styles } from '../Controls';
import { FoldLine } from '../ExerciseWriting';
import { longText, noteLines } from '../notes';
import { copy } from './copy';

/** 오늘 컨디션: above the first card before a rest has started, and in 운동 마치기. */
export const Condition = memo(function Condition({ written, inset = 0, run }: { written: boolean; inset?: number; run: () => void }) {
  return <View style={[styles.line, { paddingHorizontal: inset }]}>
    <Txt variant="smallStrong" tone="muted" style={styles.fill}>{copy.readiness}</Txt>
    <Link text={written ? copy.change : copy.write} label={copy.readiness + ' ' + (written ? copy.change : copy.write)} run={run} />
  </View>;
});

/** The day's own words in a program. While resting only their name shows, until pressed in that rest. */
export const Guidance = memo(function Guidance({ text, rest }: { text: string; rest?: string }) {
  const { width, fontScale } = useWindowDimensions();
  const [opened, open] = useState<string>();
  const long = useMemo(() => longText(noteLines(text), width - 2 * CARD_INSET - 32, 13 * fontScale), [text, width, fontScale]);
  if (!rest || !long) return <Card style={{ paddingVertical: 10 }}><Txt variant="small">{text}</Txt></Card>;
  const shown = opened === rest;
  return <Pressable accessibilityRole="button" accessibilityLabel={copy.guidance + (shown ? ' 접기' : ' 펼치기')}
    accessibilityState={{ expanded: shown }} onPress={() => open(shown ? undefined : rest)} style={{ paddingHorizontal: 12 }}>
    <FoldLine name={copy.guidance} open={shown} />
    {shown && <Txt variant="small" style={{ paddingBottom: 10 }}>{text}</Txt>}
  </Pressable>;
});
