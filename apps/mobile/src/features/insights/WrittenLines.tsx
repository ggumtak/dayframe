import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Txt } from '@/components/ui';
import { formatDiaryDay } from '@/features/diary/model';
import { deviceTimeZone, Temporal } from '@/lib/dates';
import { space } from '@/theme';

import { linesOf } from '../../../../../packages/shared/resolutionLines';

import { allLines } from './copy';
import { LineRow } from './LineRow';
import { resolutionLines } from './store';

const FIRST = 7;

/** Every evening written for one 다짐, the latest first. */
export function WrittenLines({ id, onOpen }: { id: string; onOpen: () => void }) {
  const [all, setAll] = useState(false);
  const lines = linesOf(resolutionLines.useValue(), id).reverse();
  if (!lines.length) return null;
  const today = Temporal.Now.plainDateISO(deviceTimeZone());
  return (
    <View>
      <Txt variant="smallStrong" tone="muted">{allLines}</Txt>
      <View style={styles.rows}>
        {(all ? lines : lines.slice(0, FIRST)).map(({ day, line }) => (
          <LineRow key={line.id} when={formatDiaryDay(Temporal.PlainDate.from(day), today)} day={day} line={line} onOpen={onOpen} />
        ))}
      </View>
      {!all && lines.length > FIRST ? <Button label="더 보기" kind="ghost" onPress={() => setAll(true)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({ rows: { marginHorizontal: -space.lg } });
