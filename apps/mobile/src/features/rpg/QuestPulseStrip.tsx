// High-dopamine micro-dashboard right under HeroHud on Today:
// 1-tap Daily Login Bonus, Active Boss HP bar, Daily Treasure Chests (1/3/5/8), and Finch-style Pet Adventure status!
import { router } from 'expo-router';
import { memo, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, type TextStyle, View } from 'react-native';

import { Icon, Txt } from '@/components/ui';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { radius, space, type, useTheme } from '@/theme';

import { bossForIndex, DAILY_CHESTS, DESTINATION_BY_ID, LOGIN_STREAK_REWARDS } from './catalog';
import { BossSpriteView, ChestSpriteView } from './PixelArt';
import {
  rpgClaimDailyChest,
  rpgClaimLoginReward,
  rpgCompleteAdventure,
  rpgReviveAtTavern,
  rpgStartAdventure,
  useRpgState,
} from './store';

export const QuestPulseStrip = memo(function QuestPulseStrip() {
  const { colors } = useTheme();
  const rpg = useRpgState();
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!rpg.activeAdventure) return;
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [rpg.activeAdventure]);

  const todayIso = logicalToday(deviceTimeZone()).toString();
  const canClaimLogin = rpg.loginClaimedDate !== todayIso;
  const loginReward = LOGIN_STREAK_REWARDS[(rpg.loginStreak - 1) % LOGIN_STREAK_REWARDS.length];

  const boss = bossForIndex(rpg.bossIndex);
  const bossPct = Math.max(0, Math.min(100, (rpg.bossHp / boss.maxHp) * 100));

  const adv = rpg.activeAdventure;
  const advDone = !!adv && nowMs >= adv.endsAtMs;
  const advReady = !adv && rpg.adventureEnergy >= 100;
  const advRemMins = adv ? Math.max(0, Math.ceil((adv.endsAtMs - nowMs) / 60_000)) : 0;
  const advDest = adv ? DESTINATION_BY_ID.get(adv.destinationId) : null;

  return (
    <View style={styles.wrap}>
      {/* Fair Revival Banner if HP reached 0 */}
      {rpg.fainted ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="여관에서 체력 회복하기"
          onPress={() => {
            rpgReviveAtTavern();
            showToast('여관에서 체력을 완전히 회복했습니다! (레벨·장비 유지)');
          }}
          style={({ pressed }) => [
            styles.banner,
            { backgroundColor: colors.hpSoft, borderColor: colors.hp, opacity: pressed ? 0.85 : 1 },
          ]}>
          <Txt variant="smallStrong" style={{ color: colors.hp, flex: 1 }}>
            💤 탈진 상태 — 여관에서 바로 회복 (레벨·장비 유지!)
          </Txt>
          <View style={[styles.ctaPill, { backgroundColor: colors.hp }]}>
            <Text style={[type.caption as TextStyle, { color: colors.rpgHeaderText, fontWeight: '700' }]}>회복</Text>
          </View>
        </Pressable>
      ) : null}

      {/* Daily Attendance Bonus 1-Tap Claim */}
      {canClaimLogin ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`출석 ${rpg.loginStreak}일차 보상 받기`}
          onPress={() => {
            if (rpgClaimLoginReward()) {
              showToast(`🎁 출석 ${rpg.loginStreak}일차 보상 획득! (+${loginReward.gold}G${loginReward.gems ? ` · +${loginReward.gems}💎` : ''})`);
            }
          }}
          style={({ pressed }) => [
            styles.banner,
            { backgroundColor: colors.goldSoft, borderColor: colors.gold, opacity: pressed ? 0.88 : 1 },
          ]}>
          <Txt variant="smallStrong" style={{ color: colors.gold, flex: 1 }}>
            🎁 {rpg.loginStreak}일 연속 출석 보상 도착! (+{loginReward.gold}G{loginReward.gems ? ` · +${loginReward.gems}💎` : ''})
          </Txt>
          <View style={[styles.ctaPill, { backgroundColor: colors.gold }]}>
            <Text style={[type.caption as TextStyle, { color: colors.onAccent, fontWeight: '800' }]}>수령</Text>
          </View>
        </Pressable>
      ) : null}

      {/* Boss Raid & Pet Adventure Dual Card */}
      <View style={styles.grid}>
        {/* Boss Raid Mini Card */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`현재 보스 ${boss.name}, 체력 ${rpg.bossHp} / ${boss.maxHp}`}
          onPress={() => {
            haptic.tap();
            router.navigate('/rpg');
          }}
          style={({ pressed }) => [
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border, opacity: pressed ? 0.88 : 1 },
          ]}>
          <View style={styles.cardTop}>
            <BossSpriteView bossIndex={rpg.bossIndex} size={34} />
            <View style={{ flex: 1 }}>
              <Txt variant="caption" style={{ color: colors.boss, fontWeight: '700' }}>BOSS #{boss.stage}</Txt>
              <Txt variant="smallStrong" numberOfLines={1}>{boss.name}</Txt>
            </View>
          </View>
          <View style={[styles.miniTrack, { backgroundColor: colors.bossSoft }]}>
            <View style={[styles.miniFill, { width: `${bossPct}%`, backgroundColor: colors.boss }]} />
          </View>
          <View style={styles.cardFoot}>
            <Txt variant="caption" tone="muted" tabular>{rpg.bossHp}/{boss.maxHp} HP</Txt>
            <Txt variant="caption" style={{ color: colors.gold, fontWeight: '700' }}>💎+{boss.rewardGems}</Txt>
          </View>
        </Pressable>

        {/* Pet Adventure Mini Card */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="펫 탐험 상태"
          onPress={() => {
            if (advDone) {
              rpgCompleteAdventure();
            } else if (advReady) {
              if (rpgStartAdventure('starlight_forest')) {
                showToast('🐾 펫이 별빛 숲 탐험을 떠났어요! 할 일을 완료하면 더 빨리 돌아와요.');
              }
            } else {
              haptic.tap();
              router.navigate({ pathname: '/rpg', params: { tab: 'pets' } });
            }
          }}
          style={({ pressed }) => [
            styles.card,
            {
              backgroundColor: advDone || advReady ? colors.successSoft : colors.surface,
              borderColor: advDone || advReady ? colors.success : colors.border,
              opacity: pressed ? 0.88 : 1,
            },
          ]}>
          <View style={styles.cardTop}>
            <Text style={styles.advEmoji}>{advDone ? '🎁' : adv ? (advDest?.emoji ?? '🧭') : '🐾'}</Text>
            <View style={{ flex: 1 }}>
              <Txt variant="caption" style={{ color: colors.success, fontWeight: '700' }}>
                {advDone ? '탐험 귀환!' : adv ? '펫 탐험 중' : '펫 모험 에너지'}
              </Txt>
              <Txt variant="smallStrong" numberOfLines={1}>
                {advDone ? '보물 열기!' : adv ? `${advDest?.name ?? '모험'}` : advReady ? '출발 준비 완료!' : `${rpg.adventureEnergy}/100 ⚡`}
              </Txt>
            </View>
          </View>
          <View style={[styles.miniTrack, { backgroundColor: colors.surfaceMuted }]}>
            <View
              style={[
                styles.miniFill,
                {
                  width: `${advDone ? 100 : adv ? Math.max(15, 100 - Math.min(95, (advRemMins / 180) * 100)) : rpg.adventureEnergy}%`,
                  backgroundColor: colors.success,
                },
              ]}
            />
          </View>
          <View style={styles.cardFoot}>
            <Txt variant="caption" tone="muted" tabular>
              {advDone ? '보상 수령 가능' : adv ? `약 ${advRemMins}분 남음` : advReady ? '바로 출발' : '완료 시 충전'}
            </Txt>
            <Icon name="chevron-right" size={12} color={colors.textFaint} />
          </View>
        </Pressable>
      </View>

      {/* Daily Milestone Treasure Chests (Short-cycle 1 / 3 / 5 / 8 rewards!) */}
      <View style={[styles.chestBar, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={styles.chestHead}>
          <Txt variant="caption" tone="muted" style={{ fontWeight: '700' }}>오늘의 보물상자</Txt>
          <Txt variant="caption" tone="accent" tabular style={{ fontWeight: '700' }}>
            오늘 {rpg.dailyActionsToday}회 완료
          </Txt>
        </View>
        <View style={styles.chestRow}>
          {DAILY_CHESTS.map((chest) => {
            const claimed = rpg.claimedChestsToday.includes(chest.id);
            const ready = rpg.dailyActionsToday >= chest.milestone && !claimed;
            return (
              <Pressable
                key={chest.id}
                accessibilityRole="button"
                accessibilityLabel={`${chest.name} (${chest.milestone}회 목표)`}
                disabled={!ready}
                onPress={() => {
                  rpgClaimDailyChest(chest.id);
                }}
                style={({ pressed }) => [
                  styles.chestCell,
                  {
                    backgroundColor: ready ? colors.goldSoft : claimed ? colors.surfaceMuted : colors.background,
                    borderColor: ready ? colors.gold : colors.border,
                    opacity: pressed ? 0.8 : claimed ? 0.65 : 1,
                  },
                ]}>
                <ChestSpriteView open={claimed} rarity={chest.rarity} size={28} />
                <Txt
                  variant="caption"
                  style={{
                    color: ready ? colors.gold : claimed ? colors.textFaint : colors.textMuted,
                    fontWeight: ready ? '800' : '600',
                  }}
                  tabular>
                  {claimed ? '완료' : ready ? '열기!' : `${chest.milestone}회`}
                </Txt>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    gap: space.sm,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  ctaPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  grid: {
    flexDirection: 'row',
    gap: space.sm,
  },
  card: {
    flex: 1,
    padding: space.sm,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  advEmoji: {
    fontSize: 22,
  },
  miniTrack: {
    height: 6,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  miniFill: {
    height: '100%',
    borderRadius: radius.pill,
  },
  cardFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  chestBar: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: space.xs,
  },
  chestHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  chestRow: {
    flexDirection: 'row',
    gap: space.xs,
  },
  chestCell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    borderRadius: radius.sm,
    borderWidth: 1,
    gap: 2,
  },
});
