// Habitica-style Royal Purple Hero HUD card for Quest HQ.
// Displays the live pixel-art avatar (with gear/pet/mount), visual HP/XP/MP bars, active buffs, class change, and inn rest.
import { memo } from 'react';
import { Pressable, StyleSheet, Text, type TextStyle, View } from 'react-native';

import { Card } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { radius, space, type, useTheme } from '@/theme';

import { CLASS_BY_ID, masteryRankForStars } from './catalog';
import { HeroAvatarView } from './PixelArt';
import { rpgReviveAtTavern, rpgToggleInnRest, useRpgState, useRpgStats } from './store';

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
  onOpenClassSheet,
}: {
  onOpenClassSheet?: () => void;
}) {
  const { colors } = useTheme();
  const rpg = useRpgState();
  const stats = useRpgStats();
  const cls = CLASS_BY_ID.get(rpg.classId);
  const rank = masteryRankForStars(rpg.masteryStars);
  const activePet = rpg.activePetKey ? rpg.pets[rpg.activePetKey] : null;
  const activeMount = rpg.activeMountKey ? rpg.pets[rpg.activeMountKey] : null;

  return (
    <Card style={[styles.wrap, { backgroundColor: colors.rpgHeader, borderColor: colors.rpgHeaderBorder }]}>
      {/* Habitica Hero Avatar + HP/XP/MP bars */}
      <View style={styles.heroRow}>
        <View style={[styles.avatarFrame, { borderColor: colors.rpgHeaderBorder }]}>
          <HeroAvatarView
            classId={rpg.classId}
            equipped={rpg.equipped}
            activePet={activePet}
            activeMount={activeMount}
            size={78}
            fainted={rpg.fainted}
          />
          <View style={[styles.lvBadge, { backgroundColor: colors.rpgHeaderGold }]}>
            <Text style={[type.caption as TextStyle, styles.lvText, { color: colors.rpgHeader }]}>Lv.{rpg.level}</Text>
          </View>
        </View>

        <View style={styles.statsCol}>
          <View style={styles.titleRow}>
            <Text style={[type.bodyStrong as TextStyle, { color: colors.rpgHeaderText, flexShrink: 1 }]} numberOfLines={1}>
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
      </View>

      {/* Buffs, summary & hero actions */}
      <View style={styles.footerRow}>
        <View style={styles.actions}>
          {onOpenClassSheet ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="직업 변경"
              onPress={() => {
                haptic.tap();
                onOpenClassSheet();
              }}
              style={({ pressed }) => [
                styles.actionPill,
                { backgroundColor: colors.rpgHeaderAlt, opacity: pressed ? 0.78 : 1 },
              ]}>
              <Text style={[type.caption as TextStyle, { color: colors.rpgHeaderText, fontWeight: '700' }]}>⚔️ 전직</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={rpg.innResting ? '여관 휴식 해제' : '여관 휴식 시작'}
            onPress={() => {
              rpgToggleInnRest();
              showToast(rpg.innResting ? '여관에서 나와 모험을 재개합니다!' : '여관 휴식 중: 바쁜 날 HP와 연승이 보호됩니다.');
            }}
            style={({ pressed }) => [
              styles.actionPill,
              { backgroundColor: rpg.innResting ? colors.mp : colors.rpgHeaderAlt, opacity: pressed ? 0.78 : 1 },
            ]}>
            <Text style={[type.caption as TextStyle, { color: colors.rpgHeaderText, fontWeight: '700' }]}>
              {rpg.innResting ? '🛏️ 여관 휴식 중' : '🛏️ 여관 휴식'}
            </Text>
          </Pressable>
          {rpg.fainted ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="여관에서 회복"
              onPress={() => {
                rpgReviveAtTavern();
                showToast('체력이 완전히 회복되었습니다!');
              }}
              style={({ pressed }) => [
                styles.actionPill,
                { backgroundColor: colors.hp, opacity: pressed ? 0.8 : 1 },
              ]}>
              <Text style={[type.caption as TextStyle, { color: colors.rpgHeaderText, fontWeight: '800' }]}>
                💖 즉시 회복
              </Text>
            </Pressable>
          ) : null}
          {rpg.doubleXpCharges > 0 ? (
            <View style={[styles.actionPill, { backgroundColor: colors.rpgHeaderXp }]}>
              <Text style={[type.caption as TextStyle, { color: colors.rpgHeader, fontWeight: '800' }]}>
                XP×2 ({rpg.doubleXpCharges})
              </Text>
            </View>
          ) : null}
          {rpg.bossPowerCharges > 0 ? (
            <View style={[styles.actionPill, { backgroundColor: colors.combo }]}>
              <Text style={[type.caption as TextStyle, { color: colors.rpgHeaderText, fontWeight: '800' }]}>
                딜×1.5 ({rpg.bossPowerCharges})
              </Text>
            </View>
          ) : null}
        </View>
        <Text style={[type.caption as TextStyle, styles.tabular, { color: colors.rpgHeaderMuted }]}>
          보스 {rpg.bossesDefeated}승 · 최고 {rpg.maxCombo}콤보
        </Text>
      </View>
    </Card>
  );
});

const styles = StyleSheet.create({
  wrap: {
    padding: space.md,
    gap: space.md,
    borderWidth: 1.5,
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
    paddingHorizontal: 7,
    paddingVertical: 1,
    borderRadius: radius.pill,
  },
  lvText: {
    fontWeight: '800',
    fontSize: 10,
  },
  statsCol: {
    flex: 1,
    gap: 6,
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
    height: 8,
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
    flexWrap: 'wrap',
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  actionPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
});
