import { BackHandler } from 'react-native';

import { noteLayer, noteOpen } from './inUse';

/**
 * Takes Android's Back while something is open or selected. Register it only for that long: the app counts as in the
 * middle of something until the result is called. `covers`: it lies over the whole screen without being a sheet.
 */
export function onBack(listener: () => boolean, covers = false): () => void {
  const back = BackHandler.addEventListener('hardwareBackPress', listener);
  const closed = noteOpen(), off = covers ? noteLayer() : undefined;
  return () => {
    back.remove();
    closed();
    off?.();
  };
}
