import { IconButton, safeBack } from '@/components/ui';

import { back } from './copy';

/** On a tab that a search result opened: the results are right behind it, words and all. */
export const BackToRecords = () => <IconButton name="arrow-left" label={back} onPress={safeBack} />;
