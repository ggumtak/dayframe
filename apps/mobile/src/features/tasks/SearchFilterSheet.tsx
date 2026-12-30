import { useState } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { type Choice, ChoiceGrid } from '@/components/Choices';
import { Button, Segmented, Sheet } from '@/components/ui';
import { space } from '@/theme';

/** Search without typing: one kind of filter at a time, so eight choices at most stand side by side at rest. */
export const searchFilterCopy = {
  title: '필터로 찾기', inside: '지난 일 · 목록 · 태그 등', button: '필터', save: '필터 저장',
};

export type FilterGroup = 'ready' | 'lists' | 'tags' | 'saved';
const NAMES: Record<FilterGroup, string> = { ready: '조건', lists: '목록', tags: '태그', saved: '저장됨' };

export function SearchFilterSheet({ visible, groups, onClose, onExited, onSave }: {
  visible: boolean;
  groups: Record<FilterGroup, Choice[]>;
  onClose: () => void;
  onExited: () => void;
  /** Absent while there is nothing to save. */
  onSave?: () => void;
}) {
  const { height, width, fontScale } = useWindowDimensions();
  const [picked, setPicked] = useState<FilterGroup>('ready');
  const options = (Object.keys(NAMES) as FilterGroup[]).filter((key) => groups[key].length > 0).map((key) => ({ value: key, label: NAMES[key] }));
  const group = groups[picked].length > 0 ? picked : 'ready';
  return (
    <Sheet visible={visible} onClose={onClose} onExited={onExited} title={searchFilterCopy.title}>
      <View style={styles.body}>
        <Segmented value={group} options={options} onChange={setPicked} tall fitLabels={width / Math.max(1, fontScale) < 280} />
        <ScrollView style={{ maxHeight: height * 0.5, flexGrow: 0, flexShrink: 1 }} showsVerticalScrollIndicator={false}>
          <ChoiceGrid columns={2} look="entry" choices={groups[group]} />
        </ScrollView>
        {onSave ? <Button kind="secondary" icon="bookmark" label={searchFilterCopy.save} onPress={onSave} /> : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({ body: { gap: space.md, flexShrink: 1 } });
