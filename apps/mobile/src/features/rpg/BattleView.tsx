// Quest HQ — Hero HUD, Daily Pulse (Attendance/Chests/Pet Adventure), Boss Raid, Class Skills & 7-Day Attendance.
import { memo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Card, Chip, Icon, Sheet, Txt } from '@/components/ui';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

import {
  bossForIndex,
  CLASS_BY_ID,
  CLASSES,
  LOGIN_STREAK_REWARDS,
  POTION_BY_ID,
  SPECIES_BY_ID,
} from './catalog';
import { HeroHud } from './HeroHud';
import { BossSpriteView } from './PixelArt';
import { QuestPulseStrip } from './QuestPulseStrip';
import {
  rpgCastSkill,
  rpgClaimLoginReward,
  rpgSelectClass,
  useRpgState,
  useRpgStats,
} from './store';

export const BattleView = memo(function BattleView({
  onOpenPets,
}: {
  onOpenPets?: () => void;
}) {
  const { colors } = useTheme();
  const rpg = useRpgState();
  const stats = useRpgStats();
  const [classSheet, setClassSheet] = useState(false);
  const [hitPulse, setHitPulse] = useState(0);

  const cls = CLASS_BY_ID.get(rpg.classId) ?? CLASSES[0];
  const boss = bossForIndex(rpg.bossIndex);
  const bossPct = Math.max(0, Math.min(100, (rpg.bossHp / boss.maxHp) * 100));
  const todayIso = logicalToday(deviceTimeZone()).toString();
  const canClaimLogin = rpg.loginClaimedDate !== todayIso;
  const currentLoginDay = ((rpg.loginStreak - 1) % LOGIN_STREAK_REWARDS.length) + 1;
  const dropSpecies = SPECIES_BY_ID.get(boss.dropSpecies);
  const dropPotion = POTION_BY_ID.get(boss.dropPotion);

  return (
    <View style={styles.wrap}>
      {/* Unified Royal Purple Hero HUD (moved from Today so Today stays task-focused) */}
      <HeroHud onOpenClassSheet={() => setClassSheet(true)} />

      {/* Daily Quest Pulse: Faint revival, 1-tap attendance, Daily Treasure Chests, Pet Adventure status */}
      <QuestPulseStrip onOpenPets={onOpenPets} />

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
  wrap: { gap: space.md },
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
  loginRow: { flexDirection: 'row', gap: 4 },
  loginCell: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: radius.sm, borderWidth: 1, gap: 2 },
  classOption: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg, borderWidth: 1.25 },
});
