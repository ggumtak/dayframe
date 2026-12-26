import type { StyleProp, ViewStyle } from 'react-native';

import { SectionCard } from '@/components/ui';
import { SectionLine } from '@/features/today/SectionLine';

import { kindCopy } from './taskKindCopy';
import { TaskRows, type TaskRowsProps } from './TaskList';

export function CheckOnlyCard({ style, ...props }: TaskRowsProps & { style?: StyleProp<ViewStyle> }) {
  if (!props.tasks.length) return null;
  return (
    <SectionCard style={style} header={<SectionLine title={kindCopy.card} count={props.tasks.length} />}>
      <TaskRows {...props} hideStart variant="today" />
    </SectionCard>
  );
}
