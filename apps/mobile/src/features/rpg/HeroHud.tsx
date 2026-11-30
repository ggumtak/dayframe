// Habitica-style Royal Purple Hero HUD banner for Today screen.
// Preserves Dayframe's date, progress, AI assistant button, and overflow menu right inside the RPG header.
import { router } from 'expo-router';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, type TextStyle, View } from 'react-native';

import { AiIcon } from '@/components/AiIcon';
import { Icon } from '@/components/ui';
import { type Temporal, weekdayName } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { radius, space, type, useTheme } from '@/theme';

import { CLASS_BY_ID, masteryRankForStars } from './catalog';
import { HeroAvatarView } from './PixelArt';
import { useRpgState, useRpgStats } from './store';

function StatBar({
  label,
  value,
  max,
  fillColor,
  trackColor,
  textColor,
}: {
  label: string;
  value: number;
  max: number;
  fillColor: string;
  trackColor: string;
  textColor: string;
}) {
  const pct = Math.max(0, Math.min(100, max > 0 ? (value / max) * 100 : 0));
  return (
    <View style={styles.barRow}>
      <Text style={[type.caption as TextStyle, styles.barLabel, { color: textColor }]}>{label}</Text>
      <View style={[styles.barTrack, { backgroundColor: trackColor }]}>
        <View style={[styles.barFill, { width: `${pct}%`, backgroundColor: fillColor }]} />
      </View>
      <Text style={[type.caption as TextStyle, styles.barNum, { color: textColor }]}>
        {value}/{max}
      </Text>
    </View>
  );
}

export const HeroHud = memo(function HeroHud({
  date,
  progress,
  onMore,
  onAi,
  moreActive,
}: {
  date: Temporal.PlainDate;
  progress: number | null;
  onMore: () => void;
  onAi: () => void;
  moreActive?: boolean;
}) {
  const { colors } = useTheme();
  const rpg = useRpgState();
  const stats = useRpgStats();
  const cls = CLASS_BY_ID.get(rpg.classId);
  const rank = masteryRankForStars(rpg.masteryStars);
  const activePet = rpg.activePetKey ? rpg.pets[rpg.activePetKey] : null;
  const activeMount = rpg.activeMountKey ? rpg.pets[rpg.activeMountKey] : null;

  const openQuestHub = () => {
    haptic.tap();
    router.navigate('/rpg');
  };

  return (
    <View style={[styles.wrap, { backgroundColor: colors.rpgHeader, borderBottomColor: colors.rpgHeaderBorder }]}>
      {/* Top date + preserved Dayframe controls (More & AI Assistant) */}
      <View style={styles.topRow}>
        <View style={styles.dateRow}>
          <Text style={[type.heading as TextStyle, { color: colors.rpgHeaderText }]} numberOfLines={1}>
            {date.month}월 {date.day}일 {weekdayName(date)}요일
          </Text>
          {progress !== null ? (
            <View style={[styles.pill, { backgroundColor: colors.rpgHeaderAlt }]}>
              <Text style={[type.caption as TextStyle, { color: colors.rpgHeaderText }]}>
                오늘 {Math.round(progress * 100)}%
              </Text>
            </View>
          ) : null}
        </View>
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="더 보기"
            hitSlop={8}
            onPress={onMore}
            style={({ pressed }) => [
              styles.headerBtn,
              { backgroundColor: moreActive ? colors.rpgHeaderBorder : colors.rpgHeaderAlt, opacity: pressed ? 0.75 : 1 },
            ]}>
            <Icon name="more-horizontal" size={18} color={colors.rpgHeaderText} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="에일리"
            hitSlop={8}
            onPress={() => {
              haptic.tap();
              onAi();
            }}
            style={({ pressed }) => [
              styles.headerBtn,
              { backgroundColor: colors.rpgHeaderAlt, opacity: pressed ? 0.75 : 1 },
            ]}>
            <AiIcon size={18} color={colors.rpgHeaderText} />
          </Pressable>
        </View>
      </View>

      {/* Habitica Hero Avatar + HP/XP/MP bars */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`영웅 상태, 레벨 ${rpg.level}, 퀘스트 본부 열기`}
        onPress={openQuestHub}
        style={({ pressed }) => [styles.heroRow, { opacity: pressed ? 0.92 : 1 }]}>
        <View style={[styles.avatarFrame, { borderColor: colors.rpgHeaderBorder }]}>
          <HeroAvatarView
            classId={rpg.classId}
            equipped={rpg.equipped}
            activePet={activePet}
            activeMount={activeMount}
            size={66}
            fainted={rpg.fainted}
          />
          <View style={[styles.lvBadge, { backgroundColor: colors.rpgHeaderGold }]}>
            <Text style={[type.caption as TextStyle, styles.lvText, { color: colors.rpgHeader }]}>Lv.{rpg.level}</Text>
          </View>
        </View>

        <View style={styles.statsCol}>
          <View style={styles.titleRow}>
            <Text style={[type.smallStrong as TextStyle, { color: colors.rpgHeaderText }]} numberOfLines={1}>
              {cls?.emoji ?? '⚔️'} {cls?.name ?? '전사'} · {rank.badge} {rank.name}
            </Text>
            {rpg.combo > 0 ? (
              <View style={[styles.comboBadge, { backgroundColor: colors.combo }]}>
                <Text style={[type.caption as TextStyle, styles.comboText, { color: colors.onAccent }]}>
                  🔥 {rpg.combo}콤보
                </Text>
              </View>
            ) : null}
            {rpg.fainted ? (
              <View style={[styles.comboBadge, { backgroundColor: colors.hp }]}>
                <Text style={[type.caption as TextStyle, styles.comboText, { color: colors.rpgHeaderText }]}>
                  탈진
                </Text>
              </View>
            ) : rpg.innResting ? (
              <View style={[styles.comboBadge, { backgroundColor: colors.mp }]}>
                <Text style={[type.caption as TextStyle, styles.comboText, { color: colors.rpgHeaderText }]}>
                  여관
                </Text>
              </View>
            ) : null}
          </View>

          <StatBar
            label="HP"
            value={rpg.hp}
            max={stats.maxHp}
            fillColor={colors.rpgHeaderHp}
            trackColor={colors.rpgHeaderAlt}
            textColor={colors.rpgHeaderMuted}
          />
          <StatBar
            label="XP"
            value={rpg.xp}
            max={stats.xpToNext}
            fillColor={colors.rpgHeaderXp}
            trackColor={colors.rpgHeaderAlt}
            textColor={colors.rpgHeaderMuted}
          />
          <StatBar
            label="MP"
            value={rpg.mp}
            max={stats.maxMp}
            fillColor={colors.rpgHeaderMp}
            trackColor={colors.rpgHeaderAlt}
            textColor={colors.rpgHeaderMuted}
          />
        </View>
      </Pressable>

      {/* Currency & Buff strip */}
      <View style={styles.footerRow}>
        <Pressable onPress={openQuestHub} style={styles.currencies}>
          <View style={[styles.currencyPill, { backgroundColor: colors.rpgHeaderAlt }]}>
            <Text style={[type.metaStrong as TextStyle, styles.tabular, { color: colors.rpgHeaderGold }]}>💰 {rpg.gold}G</Text>
          </View>
          <View style={[styles.currencyPill, { backgroundColor: colors.rpgHeaderAlt }]}>
            <Text style={[type.metaStrong as TextStyle, styles.tabular, { color: colors.rpgHeaderGem }]}>💎 {rpg.gems}</Text>
          </View>
          <View style={[styles.currencyPill, { backgroundColor: colors.rpgHeaderAlt }]}>
            <Text style={[type.metaStrong as TextStyle, styles.tabular, { color: colors.rpgHeaderText }]}>🛡️ {rpg.streakShields}</Text>
          </View>
          {rpg.doubleXpCharges > 0 ? (
            <View style={[styles.currencyPill, { backgroundColor: colors.rpgHeaderXp }]}>
              <Text style={[type.caption as TextStyle, { color: colors.rpgHeader, fontWeight: '800' }]}>XP×2 ({rpg.doubleXpCharges})</Text>
            </View>
          ) : null}
          {rpg.bossPowerCharges > 0 ? (
            <View style={[styles.currencyPill, { backgroundColor: colors.combo }]}>
              <Text style={[type.caption as TextStyle, { color: colors.rpgHeaderText, fontWeight: '800' }]}>딜×1.5 ({rpg.bossPowerCharges})</Text>
            </View>
          ) : null}
        </Pressable>
        <Pressable onPress={openQuestHub} hitSlop={6} style={styles.hubLink}>
          <Text style={[type.caption as TextStyle, { color: colors.rpgHeaderMuted, fontWeight: '700' }]}>퀘스트 본부</Text>
          <Icon name="chevron-right" size={13} color={colors.rpgHeaderMuted} />
        </Pressable>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.md,
    gap: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  dateRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  pill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  headerBtn: {
    width: 34,
    height: 34,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  avatarFrame: {
    borderWidth: 2,
    borderRadius: radius.lg,
    padding: 2,
    position: 'relative',
  },
  lvBadge: {
    position: 'absolute',
    bottom: -6,
    alignSelf: 'center',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radius.pill,
  },
  lvText: {
    fontWeight: '800',
    fontSize: 10,
  },
  statsCol: {
    flex: 1,
    gap: 5,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    flexWrap: 'wrap',
  },
  comboBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radius.pill,
  },
  comboText: {
    fontWeight: '800',
    fontSize: 10,
  },
  barRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  barLabel: {
    width: 22,
    fontWeight: '700',
  },
  barTrack: {
    flex: 1,
    height: 7,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: radius.pill,
  },
  barNum: {
    width: 48,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    marginTop: 2,
  },
  currencies: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
    flex: 1,
  },
  currencyPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
  hubLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
});
