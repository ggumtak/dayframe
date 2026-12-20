import { SectionCard } from '@/components/ui';

import { kindCopy } from './taskKindCopy';
import { TaskRows, type TaskRowsProps } from './TaskList';

export function CheckOnlyCard(props: TaskRowsProps) {
  if (!props.tasks.length) return null;
  return (
    <SectionCard title={kindCopy.card} count={props.tasks.length}>
      <TaskRows {...props} hideStart variant="today" />
    </SectionCard>
  );
}
