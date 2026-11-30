// High-dopamine daily quest pulse inside Quest HQ:
// 1-tap Faint Revival, 1-tap Daily Login Bonus, Daily Milestone Treasure Chests (1/3/5/8), and Pet Adventure status.
import { router } from 'expo-router';
import { memo, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, type TextStyle, View } from 'react-native';

import { Icon, Txt } from '@/components/ui';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { radius, space, type, useTheme } from '@/theme';

import { DAILY_CHESTS, DESTINATION_BY_ID, LOGIN_STREAK_REWARDS } from './catalog';
import { ChestSpriteView } from './PixelArt';
import {
  rpgClaimDailyChest,
  rpgClaimLoginReward,
  rpgCompleteAdventure,
  rpgReviveAtTavern,
  rpgStartAdventure,
  useRpgState,
} from './store';

export const QuestPulseStrip = memo(function QuestPulseStrip({
  onOpenPets,
}: {
  onOpenPets?: () => void;
}) {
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

      {/* Daily Milestone Treasure Chests (Short-cycle 1 / 3 / 5 / 8 rewards) */}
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
                <ChestSpriteView open={claimed} rarity={chest.rarity} size={30} />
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

      {/* Pet Adventure Quick Card */}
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
            if (onOpenPets) onOpenPets();
            else router.navigate({ pathname: '/rpg', params: { tab: 'pets' } });
          }
        }}
        style={({ pressed }) => [
          styles.advCard,
          {
            backgroundColor: advDone || advReady ? colors.successSoft : colors.surface,
            borderColor: advDone || advReady ? colors.success : colors.border,
            opacity: pressed ? 0.88 : 1,
          },
        ]}>
        <Text style={styles.advEmoji}>{advDone ? '🎁' : adv ? (advDest?.emoji ?? '🧭') : '🐾'}</Text>
        <View style={{ flex: 1, gap: 5 }}>
          <View style={styles.advHead}>
            <Txt variant="smallStrong" numberOfLines={1}>
              {advDone ? '펫 탐험 귀환! 보물 열기' : adv ? `${advDest?.name ?? '모험'} 탐험 중` : advReady ? '펫 탐험 출발 준비 완료!' : `펫 모험 에너지 ${rpg.adventureEnergy}/100 ⚡`}
            </Txt>
            <Txt variant="caption" style={{ color: advDone || advReady ? colors.success : colors.textMuted, fontWeight: '700' }} tabular>
              {advDone ? '보상 수령' : adv ? `약 ${advRemMins}분` : advReady ? '바로 출발' : '할 일 완료 시 충전'}
            </Txt>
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
        </View>
        <Icon name="chevron-right" size={16} color={colors.textFaint} />
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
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
  advCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  advEmoji: {
    fontSize: 24,
  },
  advHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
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
});
