// Quest HQ — Battle, Boss Raid, Class Skills, Daily Chests & 7-Day Login Attendance.
import { memo, useState } from 'react';
import { Pressable, StyleSheet, Text, type TextStyle, View } from 'react-native';

import { Button, Card, Chip, Icon, Sheet, Txt } from '@/components/ui';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { radius, space, type, useTheme } from '@/theme';

import {
  bossForIndex,
  CLASS_BY_ID,
  CLASSES,
  DAILY_CHESTS,
  LOGIN_STREAK_REWARDS,
  masteryRankForStars,
  POTION_BY_ID,
  SPECIES_BY_ID,
} from './catalog';
import { BossSpriteView, ChestSpriteView, HeroAvatarView } from './PixelArt';
import {
  rpgCastSkill,
  rpgClaimDailyChest,
  rpgClaimLoginReward,
  rpgReviveAtTavern,
  rpgSelectClass,
  rpgToggleInnRest,
  useRpgState,
  useRpgStats,
} from './store';

export const BattleView = memo(function BattleView() {
  const { colors } = useTheme();
  const rpg = useRpgState();
  const stats = useRpgStats();
  const [classSheet, setClassSheet] = useState(false);
  const [hitPulse, setHitPulse] = useState(0);

  const cls = CLASS_BY_ID.get(rpg.classId) ?? CLASSES[0];
  const boss = bossForIndex(rpg.bossIndex);
  const bossPct = Math.max(0, Math.min(100, (rpg.bossHp / boss.maxHp) * 100));
  const rank = masteryRankForStars(rpg.masteryStars);
  const activePet = rpg.activePetKey ? rpg.pets[rpg.activePetKey] : null;
  const activeMount = rpg.activeMountKey ? rpg.pets[rpg.activeMountKey] : null;
  const todayIso = logicalToday(deviceTimeZone()).toString();
  const canClaimLogin = rpg.loginClaimedDate !== todayIso;
  const currentLoginDay = ((rpg.loginStreak - 1) % LOGIN_STREAK_REWARDS.length) + 1;
  const dropSpecies = SPECIES_BY_ID.get(boss.dropSpecies);
  const dropPotion = POTION_BY_ID.get(boss.dropPotion);

  return (
    <View style={styles.wrap}>
      {/* Hero Stage Card */}
      <Card style={[styles.heroCard, { backgroundColor: colors.rpgHeader, borderColor: colors.rpgHeaderBorder }]}>
        <View style={styles.heroTop}>
          <HeroAvatarView
            classId={rpg.classId}
            equipped={rpg.equipped}
            activePet={activePet}
            activeMount={activeMount}
            size={92}
            fainted={rpg.fainted}
          />
          <View style={{ flex: 1, gap: 6 }}>
            <View style={styles.heroHeaderRow}>
              <Text style={[type.heading as TextStyle, { color: colors.rpgHeaderText }]}>
                Lv.{rpg.level} {cls.emoji} {cls.name}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="직업 변경"
                onPress={() => {
                  haptic.tap();
                  setClassSheet(true);
                }}
                style={[styles.smallBtn, { backgroundColor: colors.rpgHeaderAlt }]}>
                <Text style={[type.caption as TextStyle, { color: colors.rpgHeaderText, fontWeight: '700' }]}>전직</Text>
              </Pressable>
            </View>
            <Text style={[type.meta as TextStyle, { color: colors.rpgHeaderMuted }]}>
              {rank.badge} {rank.name} · 보스 {rpg.bossesDefeated}회 토벌 · 최고 {rpg.maxCombo}콤보
            </Text>
            <View style={styles.statPills}>
              <Text style={[type.caption as TextStyle, styles.statTag, { backgroundColor: colors.rpgHeaderAlt, color: colors.rpgHeaderHp }]}>
                ❤️ {rpg.hp}/{stats.maxHp}
              </Text>
              <Text style={[type.caption as TextStyle, styles.statTag, { backgroundColor: colors.rpgHeaderAlt, color: colors.rpgHeaderXp }]}>
                ⭐ {rpg.xp}/{stats.xpToNext}
              </Text>
              <Text style={[type.caption as TextStyle, styles.statTag, { backgroundColor: colors.rpgHeaderAlt, color: colors.rpgHeaderMp }]}>
                ⚡ {rpg.mp}/{stats.maxMp}
              </Text>
            </View>
            <View style={styles.heroActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={rpg.innResting ? '여관 휴식 해제' : '여관 휴식 시작'}
                onPress={() => {
                  rpgToggleInnRest();
                  showToast(rpg.innResting ? '여관에서 나와 모험을 재개합니다!' : '여관 휴식 중: 바쁜 날 HP와 연승이 보호됩니다.');
                }}
                style={[styles.smallBtn, { backgroundColor: rpg.innResting ? colors.mp : colors.rpgHeaderAlt }]}>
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
                  style={[styles.smallBtn, { backgroundColor: colors.hp }]}>
                  <Text style={[type.caption as TextStyle, { color: colors.rpgHeaderText, fontWeight: '800' }]}>
                    💖 즉시 회복
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>
      </Card>

      {/* Active Boss Raid Arena */}
      <Card style={[styles.sectionCard, { borderColor: colors.boss }]}>
        <View style={styles.rowBetween}>
          <View>
            <Txt variant="caption" style={{ color: colors.boss, fontWeight: '800' }}>BOSS RAID · STAGE {boss.stage}</Txt>
            <Txt variant="heading">{boss.name}</Txt>
            <Txt variant="meta" tone="muted">{boss.subtitle}</Txt>
          </View>
          <View style={[styles.bossSpriteBox, { backgroundColor: colors.bossSoft }]}>
            <BossSpriteView bossIndex={rpg.bossIndex} size={74} hitPulse={hitPulse} />
          </View>
        </View>

        <View style={{ gap: 6 }}>
          <View style={styles.rowBetween}>
            <Txt variant="smallStrong" style={{ color: colors.boss }} tabular>
              보스 HP {rpg.bossHp} / {boss.maxHp}
            </Txt>
            <Txt variant="caption" tone="muted" tabular>
              예상 기본 공격력 {stats.bossDamageBase}
            </Txt>
          </View>
          <View style={[styles.bossBarTrack, { backgroundColor: colors.bossSoft }]}>
            <View style={[styles.bossBarFill, { width: `${bossPct}%`, backgroundColor: colors.boss }]} />
          </View>
        </View>

        <View style={[styles.lootPreview, { backgroundColor: colors.surfaceMuted }]}>
          <Txt variant="caption" tone="muted" style={{ fontWeight: '700' }}>처치 보상</Txt>
          <Txt variant="smallStrong" style={{ color: colors.gold }}>
            💰 {boss.rewardGold}G · 💎 {boss.rewardGems} · 🥚 {dropSpecies?.eggName ?? '알'} · ⚗️ {dropPotion?.name ?? '포션'}
          </Txt>
        </View>

        {rpg.lastBossAttackReport ? (
          <View style={[styles.reportPill, { backgroundColor: rpg.lastBossAttackReport.shielded ? colors.successSoft : colors.hpSoft }]}>
            <Txt variant="caption" style={{ color: rpg.lastBossAttackReport.shielded ? colors.success : colors.hp, fontWeight: '700' }}>
              {rpg.lastBossAttackReport.shielded
                ? `🛡️ 보호막/은신이 어제 보스 반격(${rpg.lastBossAttackReport.missed}건)을 완벽히 막아냈어요!`
                : `⚠️ 어제 미완료 ${rpg.lastBossAttackReport.missed}건으로 보스 반격 HP -${rpg.lastBossAttackReport.damage} (공정 상한 보호 적용)`}
            </Txt>
          </View>
        ) : null}
      </Card>

      {/* Class Skills (MP Spenders!) */}
      <View style={{ gap: space.sm }}>
        <View style={styles.rowBetween}>
          <Txt variant="eyebrow" tone="muted" accessibilityRole="header">{cls.emoji} {cls.name} 액티브 스킬</Txt>
          <Txt variant="caption" style={{ color: colors.mp, fontWeight: '700' }} tabular>보유 MP {rpg.mp}/{stats.maxMp}</Txt>
        </View>
        <View style={styles.skillGrid}>
          {cls.skills.map((skill) => {
            const canCast = rpg.mp >= skill.mpCost;
            return (
              <Pressable
                key={skill.id}
                accessibilityRole="button"
                accessibilityLabel={`${skill.name}, 마나 ${skill.mpCost}`}
                onPress={() => {
                  if (!canCast) {
                    haptic.warning();
                    showToast(`마나가 부족합니다 (필요 ${skill.mpCost} MP). 할 일을 완료하면 마나가 차요!`);
                    return;
                  }
                  if (rpgCastSkill(skill.id)) {
                    setHitPulse((p) => p + 1);
                  }
                }}
                style={({ pressed }) => [
                  styles.skillCard,
                  {
                    backgroundColor: canCast ? colors.surface : colors.surfaceMuted,
                    borderColor: canCast ? colors.mp : colors.border,
                    opacity: pressed ? 0.8 : canCast ? 1 : 0.6,
                  },
                ]}>
                <View style={styles.rowBetween}>
                  <Text style={{ fontSize: 22 }}>{skill.emoji}</Text>
                  <View style={[styles.mpPill, { backgroundColor: colors.mpSoft }]}>
                    <Txt variant="caption" style={{ color: colors.mp, fontWeight: '800' }} tabular>{skill.mpCost} MP</Txt>
                  </View>
                </View>
                <Txt variant="smallStrong">{skill.name}</Txt>
                <Txt variant="caption" tone="muted" numberOfLines={2}>{skill.summary}</Txt>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Daily Treasure Chests */}
      <View style={{ gap: space.sm }}>
        <View style={styles.rowBetween}>
          <Txt variant="eyebrow" tone="muted" accessibilityRole="header">오늘의 보물상자</Txt>
          <Txt variant="caption" tone="accent" tabular style={{ fontWeight: '700' }}>완료 {rpg.dailyActionsToday}회</Txt>
        </View>
        <View style={styles.chestGrid}>
          {DAILY_CHESTS.map((chest) => {
            const claimed = rpg.claimedChestsToday.includes(chest.id);
            const ready = rpg.dailyActionsToday >= chest.milestone && !claimed;
            return (
              <Pressable
                key={chest.id}
                accessibilityRole="button"
                accessibilityLabel={`${chest.name} ${chest.milestone}회 목표`}
                disabled={!ready}
                onPress={() => rpgClaimDailyChest(chest.id)}
                style={({ pressed }) => [
                  styles.chestCard,
                  {
                    backgroundColor: ready ? colors.goldSoft : colors.surface,
                    borderColor: ready ? colors.gold : colors.border,
                    opacity: pressed ? 0.8 : claimed ? 0.6 : 1,
                  },
                ]}>
                <ChestSpriteView open={claimed} rarity={chest.rarity} size={36} />
                <Txt variant="caption" style={{ fontWeight: '700', color: ready ? colors.gold : colors.text }} tabular>
                  {chest.milestone}회
                </Txt>
                <Txt variant="caption" tone="muted" tabular>
                  {claimed ? '수령됨' : ready ? '열기!' : `+${chest.gold}G`}
                </Txt>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* 7-Day Attendance Calendar */}
      <Card style={{ gap: space.sm }}>
        <View style={styles.rowBetween}>
          <View>
            <Txt variant="eyebrow" tone="muted" accessibilityRole="header">7일 연속 출석 보너스</Txt>
            <Txt variant="smallStrong">현재 {rpg.loginStreak}일 연속 출석 중 🔥</Txt>
          </View>
          {canClaimLogin ? (
            <Button
              label="출석 보상 받기"
              icon="gift"
              onPress={() => {
                if (rpgClaimLoginReward()) showToast(`🎁 ${rpg.loginStreak}일차 출석 보상을 받았어요!`);
              }}
              style={{ minHeight: 38, paddingHorizontal: space.md }}
            />
          ) : (
            <Chip label="오늘 출석 완료 ✓" selected />
          )}
        </View>
        <View style={styles.loginRow}>
          {LOGIN_STREAK_REWARDS.map((item) => {
            const past = item.day < currentLoginDay || (item.day === currentLoginDay && !canClaimLogin);
            const isToday = item.day === currentLoginDay;
            return (
              <View
                key={item.day}
                style={[
                  styles.loginCell,
                  {
                    backgroundColor: past ? colors.successSoft : isToday ? colors.goldSoft : colors.surfaceMuted,
                    borderColor: isToday ? colors.gold : past ? colors.success : colors.border,
                  },
                ]}>
                <Txt variant="caption" style={{ fontWeight: '800', color: past ? colors.success : isToday ? colors.gold : colors.textMuted }}>
                  D{item.day}
                </Txt>
                <Txt variant="caption" tone="muted" tabular>
                  {past ? '✓' : item.gems > 0 ? `💎${item.gems}` : `${item.gold}G`}
                </Txt>
              </View>
            );
          })}
        </View>
      </Card>

      {/* Class Selection Sheet */}
      <Sheet visible={classSheet} onClose={() => setClassSheet(false)} title="영웅 직업 선택 (언제든 무료 전직)">
        <View style={{ gap: space.sm }}>
          {CLASSES.map((c) => {
            const selected = c.id === rpg.classId;
            return (
              <Pressable
                key={c.id}
                onPress={() => {
                  rpgSelectClass(c.id);
                  setClassSheet(false);
                  showToast(`${c.emoji} ${c.name}(${c.title})로 전직했습니다!`);
                }}
                style={({ pressed }) => [
                  styles.classOption,
                  {
                    backgroundColor: selected ? colors.accentSoft : colors.surface,
                    borderColor: selected ? colors.accent : colors.border,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}>
                <Text style={{ fontSize: 28 }}>{c.emoji}</Text>
                <View style={{ flex: 1, gap: 2 }}>
                  <View style={styles.rowBetween}>
                    <Txt variant="bodyStrong">{c.name} · {c.title}</Txt>
                    {selected ? <Icon name="check-circle" size={18} color={colors.accentText} /> : null}
                  </View>
                  <Txt variant="caption" tone="muted">{c.summary}</Txt>
                  <Txt variant="caption" tone="accent">{c.passive}</Txt>
                </View>
              </Pressable>
            );
          })}
        </View>
      </Sheet>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: space.lg },
  heroCard: { borderWidth: 1.5, padding: space.md },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  heroHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.xs },
  smallBtn: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill },
  statPills: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  statTag: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill, fontWeight: '700', overflow: 'hidden' },
  heroActions: { flexDirection: 'row', gap: space.xs, marginTop: 2 },
  sectionCard: { gap: space.md, borderWidth: 1.5 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  bossSpriteBox: { padding: space.sm, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center' },
  bossBarTrack: { height: 12, borderRadius: radius.pill, overflow: 'hidden' },
  bossBarFill: { height: '100%', borderRadius: radius.pill },
  lootPreview: { padding: space.sm, borderRadius: radius.md, gap: 2 },
  reportPill: { padding: space.sm, borderRadius: radius.md },
  skillGrid: { flexDirection: 'row', gap: space.sm },
  skillCard: { flex: 1, padding: space.md, borderRadius: radius.lg, borderWidth: 1.25, gap: 6 },
  mpPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill },
  chestGrid: { flexDirection: 'row', gap: space.xs },
  chestCard: { flex: 1, alignItems: 'center', paddingVertical: space.sm, borderRadius: radius.md, borderWidth: 1, gap: 3 },
  loginRow: { flexDirection: 'row', gap: 4 },
  loginCell: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: radius.sm, borderWidth: 1, gap: 2 },
  classOption: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg, borderWidth: 1.25 },
});
