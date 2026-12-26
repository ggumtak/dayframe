import { memo, useEffect, useState, useSyncExternalStore } from 'react';

import { useSession } from '@/data/session';
import { QuietLine } from '@/features/today/QuietLine';

import { title, todayTitle } from './feedbackCopy';
import { feedbackStore } from './feedbackStore';
import { ScheduleFeedbackCard } from './ScheduleFeedbackCard';

type Props = {
  date: string;
  past?: boolean;
  today: string;
  /** The day is over or nearly: worth a line before anything is written. */
  due: boolean;
  /** Asked for by name in the ⋯ menu: opens at once. */
  asked: boolean;
  /** Takes the request back once it is open, so coming back to the list never takes the keyboard again. */
  onAsked: () => void;
  onEditingDay: (day?: string) => void;
};

/** 할 일's line for the day's feedback. It unfolds the same field, in place, with the cursor in it. */
export const FeedbackLine = memo(function FeedbackLine(props: Props) {
  const owner = useSession().account?.id;
  return owner ? <Line key={owner + '/' + props.date} {...props} /> : null;
});

function Line({ date, past, today, due, asked, onAsked, onEditingDay }: Props) {
  const [opened, setOpened] = useState(asked);
  if (asked && !opened) setOpened(true);
  useEffect(() => { if (asked) onAsked(); }, [asked, onAsked]);
  const read = () => feedbackStore.get()[date];
  const entry = useSyncExternalStore(feedbackStore.subscribe, read, read);
  if (opened) return <ScheduleFeedbackCard date={date} past={past} inset today={today} onEditingDay={onEditingDay} autoFocus />;
  const written = entry?.content.trim() ?? '';
  if (!due && !written && !entry?.otherTexts?.length) return null;
  const name = past ? title : todayTitle;
  return <QuietLine title={name} detail={written.replace(/\s+/g, ' ')} label={name} onPress={() => setOpened(true)} />;
}
