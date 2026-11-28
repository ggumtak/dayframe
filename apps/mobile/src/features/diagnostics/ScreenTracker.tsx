import { usePathname } from 'expo-router';
import { useEffect } from 'react';

import { setCurrentScreen } from './errorLog';

/** Tells the error log which route is open. Renders nothing and re-renders only itself on navigation. */
export function ScreenTracker() {
  const pathname = usePathname();
  useEffect(() => {
    setCurrentScreen(pathname);
  }, [pathname]);
  return null;
}
