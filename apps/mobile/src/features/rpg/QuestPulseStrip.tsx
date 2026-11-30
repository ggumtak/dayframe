// Compact daily quest pulse inside Quest HQ:
// 1-tap Faint Revival, 1-tap Daily Login Bonus, Daily Milestone Treasure Chests (1/3/5/8), and Adventure-Ready alert.
import { memo, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, type TextStyle, View } from 'react-native';

import { Txt } from '@/components/ui';
import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { showToast } from '@/lib/toast';
import { radius, space, type, useTheme } from '@/theme';

import { DAILY_CHESTS, LOGIN_STREAK_REWARDS } from './catalog';
import { ChestSpriteView } from './PixelArt';
import {
  rpgClaimDailyChest,
  rpgClaimLoginReward,
  rpgCompleteAdventure,
  rpgReviveAtTavern,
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
  const advDone = !!rpg.activeAdventure && nowMs >= rpg.activeAdventure.endsAtMs;

  return (
    <View style={styles.wrap}>
      {rpg.fainted ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="여관에서 체력 회복하기"
          onPress={() => {
            rpgReviveAtTavern();
            showToast('여관에서 체력을 회복했습니다! (레벨·장비 유지)');
          }}
          style={({ pressed }) => [
            styles.banner,
            { backgroundColor: colors.hpSoft, borderColor: colors.hp, opacity: pressed ? 0.85 : 1 },
          ]}>
          <Txt variant="smallStrong" style={{ color: colors.hp, flex: 1 }}>
            💤 탈진 상태 — 여관에서 바로 회복
          </Txt>
          <View style={[styles.ctaPill, { backgroundColor: colors.hp }]}>
            <Text style={[type.caption as TextStyle, { color: colors.rpgHeaderText, fontWeight: '700' }]}>회복</Text>
          </View>
        </Pressable>
      ) : null}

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
            🎁 {rpg.loginStreak}일차 출석 보상 (+{loginReward.gold}G{loginReward.gems ? ` · +${loginReward.gems}💎` : ''})
          </Txt>
          <View style={[styles.ctaPill, { backgroundColor: colors.gold }]}>
            <Text style={[type.caption as TextStyle, { color: colors.onAccent, fontWeight: '800' }]}>수령</Text>
          </View>
        </Pressable>
      ) : null}

      {advDone ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="펫 탐험 보상 받기"
          onPress={() => rpgCompleteAdventure()}
          style={({ pressed }) => [
            styles.banner,
            { backgroundColor: colors.successSoft, borderColor: colors.success, opacity: pressed ? 0.88 : 1 },
          ]}>
          <Txt variant="smallStrong" style={{ color: colors.success, flex: 1 }}>
            🎁 펫 탐험 완료 — 보물 열기
          </Txt>
          <View style={[styles.ctaPill, { backgroundColor: colors.success }]}>
            <Text style={[type.caption as TextStyle, { color: colors.onAccent, fontWeight: '800' }]}>수령</Text>
          </View>
        </Pressable>
      ) : null}

      {/* Daily Milestone Treasure Chests (1 / 3 / 5 / 8) */}
      <View style={[styles.chestBar, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={styles.chestHead}>
          <Txt variant="caption" tone="muted" style={{ fontWeight: '700' }}>오늘의 보물상자</Txt>
          <Txt variant="caption" tone="accent" tabular style={{ fontWeight: '700' }}>
            {rpg.dailyActionsToday}회 완료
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
});
