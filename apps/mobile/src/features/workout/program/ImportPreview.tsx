import { useMemo } from 'react';
import { FlatList, View } from 'react-native';

import { Button, Divider, Sheet, Txt } from '@/components/ui';
import { space } from '@/theme';
import { programLimits } from '../../../../../../packages/shared/workoutProgram';
import { Input, styles, useNewest } from '../Controls';
import { copy } from './copy';
import type { ProgramPreview } from './import/workbook';

export function ImportPreview({ preview, close, save, busy }: {
  preview: ProgramPreview; close: () => void; save: (name: string) => void; busy: boolean;
}) {
  const [name, change, now] = useNewest(preview.template.name);
  const counts = useMemo(() => {
    const { days } = preview.template;
    const blocks = new Set(days.map(d => d.block));
    const weeks = new Set(days.map(d => d.block + '/' + d.week));
    const exercises = days.reduce((n, d) => n + d.items.filter(item => item.type === 'exercise').length, 0);
    return copy.fileCounts(blocks.size, weeks.size, days.length, exercises);
  }, [preview]);
  return <Sheet visible title={copy.preview} onClose={close}>
    <FlatList data={preview.unread} keyboardShouldPersistTaps="handled" initialNumToRender={6}
      keyExtractor={item => [item.block, item.week, item.row].join('/')}
      ListHeaderComponent={<View style={{ gap: space.sm }}>
        <Input label={copy.name} value={name} change={text => change(text.slice(0, programLimits.name))} />
        <Txt variant="bodyStrong" tabular>{counts}</Txt>
        <Txt variant="small" tone="muted">{copy.measurements(preview.maxima.length, preview.readiness.length)}</Txt>
        {!!preview.skippedMeasurements && <Txt variant="small" tone="muted">{copy.ignoredHome(preview.skippedMeasurements)}</Txt>}
        <Divider />
        <Txt variant="small">{copy.grouping}</Txt>
        <Txt variant="small" tone="muted">{copy.ignored}</Txt>
        <Txt variant="heading">{copy.unread(preview.unknownRows)}</Txt>
        {!!preview.unknownRows && <Txt variant="small" tone="muted">{copy.unreadHint}</Txt>}
      </View>}
      renderItem={({ item }) => <View style={[styles.stack, { paddingTop: space.md }]}>
        <Txt variant="smallStrong" tone="accent">{copy.location(item.block, item.week, item.day, item.row)}</Txt>
        <Txt>{item.text}</Txt>
        <Divider />
      </View>} />
    <View style={{ gap: space.sm, marginTop: space.md, flexShrink: 0 }}>
      <Button style={{ paddingHorizontal: space.sm }} label={copy.importConfirm} disabled={busy || !name.trim()}
        onPress={() => { if (now.current.trim()) save(now.current.trim()); }} />
      <Button label={copy.cancel} kind="ghost" disabled={busy} onPress={close} />
    </View>
  </Sheet>;
}
