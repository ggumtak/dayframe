// Dedicated Quest HQ tab: Habitica RPG Battle + Pets/Evolution/Adventures + Shop/Gacha/Rewards + Mastery/Stats/Achievements.
import { useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { ScrollView, type ScrollViewInstance, StyleSheet, Text, type TextStyle, View } from 'react-native';

import { Screen, Segmented } from '@/components/ui';
import { useScreenContext, useScreenFocused } from '@/features/keyboard';
import { FAB_CLEARANCE } from '@/features/quick-add/QuickAdd';
import { BattleView } from '@/features/rpg/BattleView';
import { GrowthView } from '@/features/rpg/GrowthView';
import { PetsView } from '@/features/rpg/PetsView';
import { ShopView } from '@/features/rpg/ShopView';
import { useRpgState } from '@/features/rpg/store';
import { useTabScrollTop } from '@/lib/tabScroll';
import { radius, space, type, useTheme } from '@/theme';

type RpgSection = 'battle' | 'pets' | 'shop' | 'growth';
const isSection = (v: unknown): v is RpgSection => v === 'battle' || v === 'pets' || v === 'shop' || v === 'growth';

const OPTIONS: { value: RpgSection; label: string }[] = [
  { value: 'battle', label: '전투' },
  { value: 'pets', label: '펫·탐험' },
  { value: 'shop', label: '상점·뽑기' },
  { value: 'growth', label: '성장·업적' },
];

export default function RpgTab() {
  const { colors } = useTheme();
  const isFocused = useScreenFocused();
  useScreenContext('rpg', isFocused);
  const rpg = useRpgState();
  const params = useLocalSearchParams<{ tab?: string }>();
  const [section, setSection] = useState<RpgSection>(isSection(params.tab) ? params.tab : 'battle');
  const [seenTabParam, setSeenTabParam] = useState(params.tab ?? '');
  if ((params.tab ?? '') !== seenTabParam) {
    setSeenTabParam(params.tab ?? '');
    if (isSection(params.tab)) setSection(params.tab);
  }
  const scrollRef = useRef<ScrollViewInstance>(null);
  useTabScrollTop('rpg', scrollRef);

  return (
    <Screen>
      {/* Habitica Royal Purple Top Header */}
      <View style={[styles.header, { backgroundColor: colors.rpgHeader, borderBottomColor: colors.rpgHeaderBorder }]}>
        <Text style={[type.heading as TextStyle, { color: colors.rpgHeaderText }]}>⚔️ 퀘스트 본부</Text>
        <View style={styles.currencies}>
          <View style={[styles.pill, { backgroundColor: colors.rpgHeaderAlt }]}>
            <Text style={[type.metaStrong as TextStyle, styles.tabular, { color: colors.rpgHeaderGold }]}>💰 {rpg.gold}G</Text>
          </View>
          <View style={[styles.pill, { backgroundColor: colors.rpgHeaderAlt }]}>
            <Text style={[type.metaStrong as TextStyle, styles.tabular, { color: colors.rpgHeaderGem }]}>💎 {rpg.gems}</Text>
          </View>
          <View style={[styles.pill, { backgroundColor: colors.rpgHeaderAlt }]}>
            <Text style={[type.metaStrong as TextStyle, styles.tabular, { color: colors.rpgHeaderText }]}>🛡️ {rpg.streakShields}</Text>
          </View>
        </View>
      </View>

      <View style={styles.segWrap}>
        <Segmented<RpgSection> value={section} onChange={setSection} options={OPTIONS} />
      </View>

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={{ padding: space.lg, paddingTop: space.sm, paddingBottom: FAB_CLEARANCE + space.xl }}>
        {section === 'battle' ? <BattleView onOpenPets={() => setSection('pets')} /> : null}
        {section === 'pets' ? <PetsView /> : null}
        {section === 'shop' ? <ShopView /> : null}
        {section === 'growth' ? <GrowthView /> : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  currencies: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
  segWrap: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.xs,
  },
});
