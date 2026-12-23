import { useMemo } from 'react';
import { Platform, useWindowDimensions, View } from 'react-native';

import { SectionCard } from '@/components/ui';
import { useTabBarConfig } from '@/features/settings/tabBarStore';
import { space } from '@/theme';

import { appGuide, screensForSearch } from './appGuide';
import { GuideRow, openGuide } from './ScreenFinder';

/** Screens named like the search, for whoever types "설정" or "다크" into the task search. */
export function useSearchScreens(query: string, found: boolean) {
  const config = useTabBarConfig();
  const { width, fontScale } = useWindowDimensions();
  const guide = useMemo(() => appGuide(config, Platform.OS === 'android', width, fontScale), [config, width, fontScale]);
  return useMemo(() => screensForSearch(guide, query, found), [guide, query, found]);
}

export function SearchScreens({ screens, onOpen }: { screens: ReturnType<typeof useSearchScreens>; onOpen: () => void }) {
  if (!screens.length) return null;
  return (
    <SectionCard title="화면 바로가기">
      <View style={{ paddingHorizontal: space.lg }}>
        {screens.map((item, index) => (
          <GuideRow key={item.id} item={item} brief last={index === screens.length - 1} onPress={() => {
            onOpen();
            openGuide(item);
          }} />
        ))}
      </View>
    </SectionCard>
  );
}
