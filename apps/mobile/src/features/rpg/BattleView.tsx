// Quest HQ — Hero HUD, Live Animated Boss Battle Arena + Class Skills, Daily Chests, and Collapsible 7-Day Attendance.
import { memo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Card, Chip, FoldHeader, Icon, Sheet, Txt } from '@/components/ui';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

import { BattleScene } from './BattleScene';
import {
  bossForIndex,
  CLASS_BY_ID,
  CLASSES,
  LOGIN_STREAK_REWARDS,
  POTION_BY_ID,
  SPECIES_BY_ID,
} from './catalog';
import type { BattleLogEntry } from './engine';
import { HeroHud } from './HeroHud';
import { QuestPulseStrip } from './QuestPulseStrip';
import {
  rpgCastSkill,
  rpgClaimLoginReward,
  rpgSelectClass,
  useRpgState,
  useRpgStats,
} from './store';

export const BattleView = memo(function BattleView() {
  const { colors } = useTheme();
  const rpg = useRpgState();
  const stats = useRpgStats();
  const [classSheet, setClassSheet] = useState(false);
  const [attendanceOpen, setAttendanceOpen] = useState(false);
  const [liveTrigger, setLiveTrigger] = useState<{ key: number; entry: BattleLogEntry } | null>(null);

  const cls = CLASS_BY_ID.get(rpg.classId) ?? CLASSES[0];
  const boss = bossForIndex(rpg.bossIndex);
  const todayIso = logicalToday(deviceTimeZone()).toString();
  const canClaimLogin = rpg.loginClaimedDate !== todayIso;
  const currentLoginDay = ((rpg.loginStreak - 1) % LOGIN_STREAK_REWARDS.length) + 1;
  const dropSpecies = SPECIES_BY_ID.get(boss.dropSpecies);
  const dropPotion = POTION_BY_ID.get(boss.dropPotion);

  return (
    <View style={styles.wrap}>
      <HeroHud onOpenClassSheet={() => setClassSheet(true)} />

      {/* Active Boss Raid Arena + Live 2D Pixel Battle Scene */}
      <Card style={[styles.sectionCard, { borderColor: colors.boss }]}>
        <View style={styles.rowBetween}>
          <View style={{ flex: 1 }}>
            <Txt variant="caption" style={{ color: colors.boss, fontWeight: '800' }}>STAGE {boss.stage}</Txt>
            <Txt variant="heading">{boss.name}</Txt>
          </View>
          <View style={[styles.atkBadge, { backgroundColor: colors.bossSoft }]}>
            <Txt variant="caption" style={{ color: colors.boss, fontWeight: '800' }} tabular>
              ⚔️ {stats.bossDamageBase}
            </Txt>
            <Txt variant="caption" tone="muted" tabular>
              HP {rpg.bossHp}/{boss.maxHp}
            </Txt>
          </View>
        </View>

        <BattleScene liveTrigger={liveTrigger} />

        {/* Class Skills directly under the arena */}
        <View style={{ gap: space.xs }}>
          <View style={styles.rowBetween}>
            <Txt variant="caption" tone="muted" style={{ fontWeight: '700' }}>{cls.emoji} {cls.name} 스킬</Txt>
            <Txt variant="caption" style={{ color: colors.mp, fontWeight: '700' }} tabular>MP {rpg.mp}/{stats.maxMp}</Txt>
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
                      showToast(`마나가 부족합니다 (필요 ${skill.mpCost} MP).`);
                      return;
                    }
                    const entry = rpgCastSkill(skill.id);
                    if (entry) {
                      setLiveTrigger((prev) => ({ key: (prev?.key ?? 0) + 1, entry }));
                    }
                  }}
                  style={({ pressed }) => [
                    styles.skillCard,
                    {
                      backgroundColor: canCast ? colors.background : colors.surfaceMuted,
                      borderColor: canCast ? colors.mp : colors.border,
                      opacity: pressed ? 0.8 : canCast ? 1 : 0.6,
                    },
                  ]}>
                  <View style={styles.rowBetween}>
                    <Text style={{ fontSize: 18 }}>{skill.emoji}</Text>
                    <View style={[styles.mpPill, { backgroundColor: colors.mpSoft }]}>
                      <Txt variant="caption" style={{ color: colors.mp, fontWeight: '800' }} tabular>{skill.mpCost} MP</Txt>
                    </View>
                  </View>
                  <Txt variant="smallStrong" numberOfLines={1}>{skill.name}</Txt>
                  <Txt variant="caption" tone="muted" numberOfLines={2}>{skill.summary}</Txt>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={[styles.lootPreview, { backgroundColor: colors.surfaceMuted }]}>
          <Txt variant="caption" tone="muted" numberOfLines={1}>
            보상 · 💰{boss.rewardGold}G · 💎{boss.rewardGems} · 🥚{dropSpecies?.name ?? '알'} · ⚗️{dropPotion?.name ?? '포션'}
          </Txt>
        </View>

        {rpg.lastBossAttackReport ? (
          <View style={[styles.reportPill, { backgroundColor: rpg.lastBossAttackReport.shielded ? colors.successSoft : colors.hpSoft }]}>
            <Txt variant="caption" style={{ color: rpg.lastBossAttackReport.shielded ? colors.success : colors.hp, fontWeight: '700' }}>
              {rpg.lastBossAttackReport.shielded
                ? `🛡️ 보호막이 어제 보스 반격(${rpg.lastBossAttackReport.missed}건)을 막아냈어요`
                : `⚠️ 어제 미완료 ${rpg.lastBossAttackReport.missed}건 · HP -${rpg.lastBossAttackReport.damage}`}
            </Txt>
          </View>
        ) : null}
      </Card>

      {/* Daily Chests & Actionable Alerts */}
      <QuestPulseStrip />

      {/* Collapsible 7-Day Attendance Calendar */}
      <View style={[styles.foldWrap, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <FoldHeader
          title="7일 출석 보너스"
          detail={canClaimLogin ? '보상 도착' : `${rpg.loginStreak}일 연속`}
          detailTone={canClaimLogin ? 'accent' : 'muted'}
          open={attendanceOpen}
          onToggle={() => setAttendanceOpen((open) => !open)}
          label="7일 출석 보너스" />
        {attendanceOpen ? (
          <View style={styles.attendanceBody}>
            <View style={styles.rowBetween}>
              <Txt variant="smallStrong">현재 {rpg.loginStreak}일 연속 출석 🔥</Txt>
              {canClaimLogin ? (
                <Button
                  label="출석 보상 받기"
                  icon="gift"
                  onPress={() => {
                    if (rpgClaimLoginReward()) showToast(`🎁 ${rpg.loginStreak}일차 출석 보상을 받았어요!`);
                  }}
                  style={{ minHeight: 36, paddingHorizontal: space.md }}
                />
              ) : (
                <Chip label="오늘 완료 ✓" selected />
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
          </View>
        ) : null}
      </View>

      {/* Class Selection Sheet */}
      <Sheet visible={classSheet} onClose={() => setClassSheet(false)} title="영웅 직업 선택">
        <View style={{ gap: space.sm }}>
          {CLASSES.map((c) => {
            const selected = c.id === rpg.classId;
            return (
              <Pressable
                key={c.id}
                onPress={() => {
                  rpgSelectClass(c.id);
                  setClassSheet(false);
                  showToast(`${c.emoji} ${c.name}로 전직했습니다!`);
                }}
                style={({ pressed }) => [
                  styles.classOption,
                  {
                    backgroundColor: selected ? colors.accentSoft : colors.surface,
                    borderColor: selected ? colors.accent : colors.border,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}>
                <Text style={{ fontSize: 26 }}>{c.emoji}</Text>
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
  atkBadge: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.md, alignItems: 'flex-end', gap: 1 },
  lootPreview: { paddingHorizontal: space.sm, paddingVertical: 6, borderRadius: radius.sm },
  reportPill: { padding: space.sm, borderRadius: radius.md },
  skillGrid: { flexDirection: 'row', gap: space.sm },
  skillCard: { flex: 1, padding: space.sm, borderRadius: radius.md, borderWidth: 1.25, gap: 4 },
  mpPill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill },
  foldWrap: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  attendanceBody: { paddingHorizontal: space.md, paddingBottom: space.md, gap: space.sm },
  loginRow: { flexDirection: 'row', gap: 4 },
  loginCell: { flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: radius.sm, borderWidth: 1, gap: 2 },
  classOption: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg, borderWidth: 1.25 },
});
