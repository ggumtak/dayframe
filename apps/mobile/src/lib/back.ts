import { BackHandler } from 'react-native';

import { noteOpen } from './inUse';

/**
 * Takes Android's Back while something is open or selected. Register it only for that long: the app counts as in the
 * middle of something until the result is called.
 */
export function onBack(listener: () => boolean): () => void {
  const back = BackHandler.addEventListener('hardwareBackPress', listener);
  const closed = noteOpen();
  return () => {
    back.remove();
    closed();
  };
}
