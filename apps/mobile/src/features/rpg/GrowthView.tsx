// Quest HQ — Long-Term Retention: Mastery Rank Ladder, Stat Point Allocation (STR/INT/CON/PER), and Achievements Hall!
import { memo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button, Card, Chip, Icon, Row, Sheet, Txt } from '@/components/ui';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

import { ACHIEVEMENTS, MASTERY_RANKS, masteryRankForStars, type StatKey } from './catalog';
import { achievementProgress } from './engine';
import {
  rpgAllocateStat,
  rpgClaimAchievement,
  rpgClaimMasteryTier,
  rpgHardResetCharacter,
  useRpgState,
  useRpgStats,
} from './store';

const STAT_META: readonly { key: StatKey; name: string; emoji: string; effect: string }[] = [
  { key: 'str', name: '힘 (STR)', emoji: '⚔️', effect: '보스 공격력' },
  { key: 'int', name: '지능 (INT)', emoji: '🔮', effect: '경험치 · 최대 MP' },
  { key: 'con', name: '체력 (CON)', emoji: '🛡️', effect: '최대 HP · 피해 경감' },
  { key: 'per', name: '행운 (PER)', emoji: '🍀', effect: '골드 · 치명타 · 드랍' },
];

type GrowthSubTab = 'stats' | 'achievements';

export const GrowthView = memo(function GrowthView() {
  const { colors } = useTheme();
  const rpg = useRpgState();
  const stats = useRpgStats();
  const [growthTab, setGrowthTab] = useState<GrowthSubTab>('stats');
  const [confirmReset, setConfirmReset] = useState(false);
  const currentRank = masteryRankForStars(rpg.masteryStars);
  const nextRank = MASTERY_RANKS.find((r) => r.tier === currentRank.tier + 1) ?? null;
  const rankPct = nextRank
    ? Math.min(100, Math.round(((rpg.masteryStars - currentRank.minStars) / Math.max(1, nextRank.minStars - currentRank.minStars)) * 100))
    : 100;
  const claimableAchCount = ACHIEVEMENTS.filter(
    (ach) => !rpg.claimedAchievements.includes(ach.id) && achievementProgress(rpg, ach.metric) >= ach.target,
  ).length;

  return (
    <View style={styles.wrap}>
      <View style={styles.subTabs}>
        <Chip label="💪 스탯·랭크" selected={growthTab === 'stats'} onPress={() => setGrowthTab('stats')} />
        <Chip
          label={claimableAchCount > 0 ? `🏅 업적 (${claimableAchCount})` : `🏅 업적 (${rpg.claimedAchievements.length}/${ACHIEVEMENTS.length})`}
          selected={growthTab === 'achievements'}
          tone={claimableAchCount > 0 && growthTab !== 'achievements' ? 'set' : undefined}
          onPress={() => setGrowthTab('achievements')} />
      </View>

      {growthTab === 'stats' ? (
        <>
          {/* RPG Stat Allocation */}
          <Card style={styles.card}>
            <View style={styles.rowBetween}>
              <Txt variant="eyebrow" tone="muted" accessibilityRole="header">💪 영웅 스탯</Txt>
              <View style={[styles.ptPill, { backgroundColor: rpg.statPoints > 0 ? colors.goldSoft : colors.surfaceMuted }]}>
                <Txt variant="caption" style={{ color: rpg.statPoints > 0 ? colors.gold : colors.textMuted, fontWeight: '800' }} tabular>
                  포인트 {rpg.statPoints}
                </Txt>
              </View>
            </View>

            <View style={{ gap: space.xs }}>
              {STAT_META.map((s) => (
                <View key={s.key} style={[styles.statRow, { backgroundColor: colors.background, borderColor: colors.border }]}>
                  <View style={{ flex: 1 }}>
                    <Txt variant="smallStrong">{s.emoji} {s.name}</Txt>
                    <Txt variant="caption" tone="muted">{s.effect}</Txt>
                  </View>
                  <Txt variant="heading" tone="accent" tabular>{stats[s.key]}</Txt>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${s.name} 올리기`}
                    disabled={rpg.statPoints <= 0}
                    onPress={() => rpgAllocateStat(s.key)}
                    style={({ pressed }) => [
                      styles.plusBtn,
                      {
                        backgroundColor: rpg.statPoints > 0 ? colors.accent : colors.surfaceMuted,
                        opacity: rpg.statPoints <= 0 ? 0.4 : pressed ? 0.78 : 1,
                      },
                    ]}>
                    <Icon name="plus" size={16} color={rpg.statPoints > 0 ? colors.onAccent : colors.textFaint} />
                  </Pressable>
                </View>
              ))}
            </View>

            <View style={[styles.summaryGrid, { backgroundColor: colors.surfaceMuted }]}>
              <Txt variant="caption" tone="muted" tabular>⚔️ 딜 {stats.bossDamageBase}</Txt>
              <Txt variant="caption" tone="muted" tabular>💥 치명 {Math.round(stats.critChance * 100)}%</Txt>
              <Txt variant="caption" tone="muted" tabular>✨ XP ×{stats.xpMultiplier.toFixed(2)}</Txt>
              <Txt variant="caption" tone="muted" tabular>💰 골드 ×{stats.goldMultiplier.toFixed(2)}</Txt>
            </View>
          </Card>

          {/* Mastery Tier Ladder */}
          <Card style={[styles.card, { borderColor: colors.accent }]}>
            <View style={styles.rowBetween}>
              <View>
                <Txt variant="eyebrow" tone="accent" accessibilityRole="header">👑 시즌 마스터리</Txt>
                <Txt variant="heading">{currentRank.badge} {currentRank.name}</Txt>
              </View>
              <Txt variant="bodyStrong" style={{ color: colors.xp }} tabular>⭐ {rpg.masteryStars}</Txt>
            </View>
            <View style={[styles.track, { backgroundColor: colors.surfaceMuted }]}>
              <View style={[styles.fill, { width: `${rankPct}%`, backgroundColor: colors.accent }]} />
            </View>
            <Txt variant="caption" tone="muted" tabular>
              {nextRank ? `다음 '${nextRank.badge} ${nextRank.name}'까지 별 ${Math.max(0, nextRank.minStars - rpg.masteryStars)}개` : '최고 등급 달성!'}
            </Txt>

            <View style={styles.tierRow}>
              {MASTERY_RANKS.filter((r) => r.tier > 1).map((r) => {
                const reached = rpg.masteryStars >= r.minStars;
                const claimed = rpg.claimedMasteryTiers.includes(r.tier);
                const claimable = reached && !claimed;
                return (
                  <Pressable
                    key={r.tier}
                    disabled={!claimable}
                    onPress={() => {
                      const res = rpgClaimMasteryTier(r.tier);
                      if (res) showToast(`👑 ${res.name} 승급 보상! +${res.gold}G · +${res.gems}💎`);
                    }}
                    style={({ pressed }) => [
                      styles.tierChip,
                      {
                        backgroundColor: claimable ? colors.goldSoft : claimed ? colors.successSoft : colors.surfaceMuted,
                        borderColor: claimable ? colors.gold : claimed ? colors.success : colors.border,
                        opacity: pressed ? 0.8 : reached ? 1 : 0.55,
                      },
                    ]}>
                    <Txt variant="caption" style={{ fontWeight: '700' }}>{r.badge} {r.name}</Txt>
                    <Txt variant="caption" style={{ color: claimable ? colors.gold : claimed ? colors.success : colors.textFaint }} tabular>
                      {claimed ? '완료 ✓' : claimable ? `+${r.rewardGems}💎` : `⭐${r.minStars}`}
                    </Txt>
                  </Pressable>
                );
              })}
            </View>
          </Card>

          <Card style={styles.resetRowCard}>
            <Row
              icon="rotate-ccw"
              label="캐릭터 1레벨 초기화"
              detail="할 일·일기 유지"
              trailing={<Icon name="chevron-right" size={16} color={colors.textFaint} />}
              onPress={() => setConfirmReset(true)} />
          </Card>
        </>
      ) : (
        /* Achievements Hall */
        <View style={{ gap: space.xs }}>
          {ACHIEVEMENTS.map((ach) => {
            const cur = achievementProgress(rpg, ach.metric);
            const done = cur >= ach.target;
            const claimed = rpg.claimedAchievements.includes(ach.id);
            const pct = Math.min(100, Math.round((cur / ach.target) * 100));
            return (
              <View
                key={ach.id}
                style={[
                  styles.achRow,
                  {
                    backgroundColor: done && !claimed ? colors.goldSoft : colors.surface,
                    borderColor: done && !claimed ? colors.gold : colors.border,
                    opacity: claimed ? 0.65 : 1,
                  },
                ]}>
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={styles.rowBetween}>
                    <Txt variant="smallStrong">{ach.title}</Txt>
                    <Txt variant="caption" tone="muted" tabular>{Math.min(cur, ach.target)}/{ach.target}</Txt>
                  </View>
                  <Txt variant="caption" tone="muted">{ach.desc}</Txt>
                  <View style={[styles.miniTrack, { backgroundColor: colors.surfaceMuted }]}>
                    <View style={[styles.fill, { width: `${pct}%`, backgroundColor: claimed ? colors.success : colors.accent }]} />
                  </View>
                </View>
                {done && !claimed ? (
                  <Pressable
                    onPress={() => {
                      const res = rpgClaimAchievement(ach.id);
                      if (res) showToast(`🏅 업적 '${res.title}' 달성! +${res.gold}G · +${res.gems}💎`);
                    }}
                    style={[styles.claimBtn, { backgroundColor: colors.gold }]}>
                    <Txt variant="caption" style={{ color: colors.onAccent, fontWeight: '800' }}>수령</Txt>
                  </Pressable>
                ) : (
                  <Txt variant="caption" style={{ color: claimed ? colors.success : colors.gold, fontWeight: '700' }} tabular>
                    {claimed ? '완료 ✓' : `💎${ach.rewardGems}`}
                  </Txt>
                )}
              </View>
            );
          })}
        </View>
      )}

      <Sheet visible={confirmReset} onClose={() => setConfirmReset(false)} title="캐릭터를 1레벨로 초기화할까요?">
        <View style={{ gap: space.md }}>
          <Txt variant="body" tone="muted">
            레벨, 경험치, 골드, 보석, 장비, 펫, 보스 진행도가 모두 Lv.1 초기 상태로 돌아갑니다.
            기존 할 일·습관·달력·일기 기록은 유지됩니다.
          </Txt>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button
              label="취소"
              kind="secondary"
              onPress={() => setConfirmReset(false)}
              style={{ flex: 1 }}
            />
            <Button
              label="1레벨로 초기화"
              kind="danger"
              icon="rotate-ccw"
              onPress={() => {
                rpgHardResetCharacter();
                setConfirmReset(false);
                showToast('캐릭터가 Lv.1 초기 상태로 리셋되었습니다!');
              }}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      </Sheet>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: space.md },
  subTabs: { flexDirection: 'row', gap: space.xs },
  card: { gap: space.md, borderWidth: 1.25 },
  resetRowCard: { paddingVertical: 2, paddingHorizontal: space.md },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  track: { height: 9, borderRadius: radius.pill, overflow: 'hidden' },
  miniTrack: { height: 6, borderRadius: radius.pill, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: radius.pill },
  tierRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  tierChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.md, borderWidth: 1, gap: 2 },
  ptPill: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: radius.pill },
  statRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.sm, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  plusBtn: { width: 32, height: 32, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  summaryGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: space.xs, padding: space.sm, borderRadius: radius.md },
  achRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg, borderWidth: 1 },
  claimBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.pill },
});
