import { StyleSheet } from 'react-native';

import { Button, Card, Txt } from '@/components/ui';
import { showToast } from '@/lib/toast';
import { space } from '@/theme';

import * as copy from './copy';
import { insights, resolutionLines } from './store';
import { dropDrafts, useDrafts } from './writingDrafts';
import { goneFrom, lostTexts } from './writingDraftsModel';

/** Unsaved writing that no box can take back, to be read and copied. */
export function LostDrafts() {
  return lostTexts(useDrafts(), goneFrom(insights.useValue()), resolutionLines.useValue()).map(([key, text]) => (
    <Card key={key} style={styles.card}>
      <Txt variant="small" tone="muted">{copy.lost}</Txt>
      <Txt selectable>{text}</Txt>
      <Button label={copy.dropLost} kind="ghost" style={styles.drop} onPress={() => {
        showToast(copy.lostDropped, { actionLabel: '실행 취소', onAction: dropDrafts([key]) });
      }} />
    </Card>
  ));
}

const styles = StyleSheet.create({ card: { gap: space.sm }, drop: { alignSelf: 'flex-end', minHeight: 40 } });
