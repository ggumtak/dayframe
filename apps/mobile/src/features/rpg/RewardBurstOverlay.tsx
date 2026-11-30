// Global non-blocking RPG dopamine burst banner + celebratory milestone modals (Level Up, Boss Slain, Pet Evolution, Gacha, Adventure).
import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, type TextStyle, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp, ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, Txt } from '@/components/ui';
import { elevation, radius, space, type, useMotion, useTheme } from '@/theme';

import { RARITY_LABELS, type Rarity } from './catalog';
import { ChestSpriteView } from './PixelArt';
import { type RpgBurstEvent, subscribeRpgEvents } from './events';

interface BannerItem {
  id: number;
  headline: string;
  subline: string;
  accentKind: 'xp' | 'crit' | 'danger' | 'skill' | 'success';
  drops: string[];
}

interface CelebrationModalData {
  id: number;
  badge: string;
  title: string;
  subtitle: string;
  rewards: string[];
  rarity?: Rarity;
  showChest?: boolean;
}

export function RewardBurstOverlay() {
  const { colors } = useTheme();
  const { reduced } = useMotion();
  const insets = useSafeAreaInsets();
  const [banner, setBanner] = useState<BannerItem | null>(null);
  const [modal, setModal] = useState<CelebrationModalData | null>(null);

  useEffect(() => {
    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    const showBanner = (item: BannerItem) => {
      setBanner(item);
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(() => setBanner(null), 2600);
    };

    const unsub = subscribeRpgEvents((event: RpgBurstEvent) => {
      if (event.kind === 'reward') {
        const o = event.outcome;
        const parts = [`+${o.xpGained} XP`, `+${o.goldGained}G`, `⚔️ -${o.bossDamage}`];
        if (o.combo >= 2) parts.push(`🔥 ${o.combo}콤보`);
        if (o.adventureAcceleratedMinutes > 0) parts.push(`🐾 -${o.adventureAcceleratedMinutes}분`);
        showBanner({
          id: event.id,
          headline: o.isCrit ? `💥 CRITICAL! ${o.sourceLabel}` : `✨ ${o.sourceLabel}`,
          subline: parts.join('  '),
          accentKind: o.isCrit ? 'crit' : 'xp',
          drops: o.drops.map((d) => d.label),
        });

        if (o.bossDefeated) {
          setModal({
            id: event.id,
            badge: '🏆 BOSS SLAIN!',
            title: `${o.defeatedBossName ?? '보스'} 처치 완료!`,
            subtitle: '강력한 보스를 쓰러뜨리고 다음 스테이지를 해금했어요!',
            rewards: [
              `💰 +${o.bossLootGold ?? 0} 골드`,
              `💎 +${o.bossLootGems ?? 0} 보석`,
              ...o.drops.map((d) => d.label),
            ],
            rarity: 'legendary',
            showChest: true,
          });
        } else if (o.leveledUp) {
          setModal({
            id: event.id,
            badge: '⭐ LEVEL UP!',
            title: `레벨 ${o.newLevel} 달성!`,
            subtitle: 'HP와 MP가 완전히 회복되고 스탯 포인트가 지급되었어요!',
            rewards: ['💪 스탯 포인트 +1', '💎 보석 +2', '❤️ HP·MP 완전 회복'],
            rarity: 'epic',
          });
        }
      } else if (event.kind === 'bad_habit') {
        const o = event.outcome;
        showBanner({
          id: event.id,
          headline: o.shielded ? '🛡️ 여관 휴식으로 피해 방어!' : o.fainted ? '💤 탈진했습니다! 여관에서 무료 회복 가능' : `⚠️ ${o.habitTitle}`,
          subline: o.shielded ? '체력이 안전하게 보호되었습니다' : `HP -${o.damageTaken} · 콤보 초기화`,
          accentKind: 'danger',
          drops: [],
        });
      } else if (event.kind === 'skill') {
        const o = event.outcome;
        showBanner({
          id: event.id,
          headline: `${o.emoji} ${o.skillName} 발동!`,
          subline: o.summary,
          accentKind: 'skill',
          drops: [],
        });
        if (o.bossDefeated) {
          setModal({
            id: event.id,
            badge: '🏆 스킬로 보스 처치!',
            title: `${o.defeatedBossName ?? '보스'} 격파!`,
            subtitle: '완벽한 필살기로 보스 레이드를 클리어했어요!',
            rewards: ['다음 보스 스테이지 해금!', '보스 처치 전리품 획득'],
            rarity: 'legendary',
            showChest: true,
          });
        } else if (o.leveledUp) {
          setModal({
            id: event.id,
            badge: '⭐ LEVEL UP!',
            title: `레벨 ${o.newLevel} 달성!`,
            subtitle: '마법의 힘으로 레벨이 올랐어요!',
            rewards: ['💪 스탯 포인트 +1', '💎 보석 +2', '❤️ HP·MP 완전 회복'],
            rarity: 'epic',
          });
        }
      } else if (event.kind === 'chest') {
        setModal({
          id: event.id,
          badge: '🎁 보물상자 개봉!',
          title: event.title,
          subtitle: '오늘의 꾸준함이 반짝이는 보물이 되었어요!',
          rewards: [
            `💰 +${event.gold}G`,
            ...(event.gems > 0 ? [`💎 +${event.gems} 보석`] : []),
            `✨ +${event.xp} XP`,
            ...event.drops.map((d) => d.label),
          ],
          rarity: event.gems >= 3 ? 'epic' : 'rare',
          showChest: true,
        });
      } else if (event.kind === 'gacha') {
        const o = event.outcome;
        setModal({
          id: event.id,
          badge: `🎲 ${RARITY_LABELS[o.rarity]} 등급 당첨!`,
          title: o.drop.label,
          subtitle: o.duplicateConverted ? '이미 보유한 장비라 골드와 황금 사과로 변환되었어요!' : '럭키 보물상자에서 멋진 전리품을 얻었어요!',
          rewards: [o.drop.label, ...(o.bonusGold > 0 ? [`💰 +${o.bonusGold}G`] : [])],
          rarity: o.rarity,
          showChest: true,
        });
      } else if (event.kind === 'pet_evolve') {
        setModal({
          id: event.id,
          badge: event.becameMount ? '🦄 전설 탈것 각성!' : '🐾 펫 성장 축하!',
          title: event.petName,
          subtitle: event.becameMount
            ? '최종 진화를 달성해 아바타가 탈 수 있는 전설 탈것이 되었어요!'
            : `새로운 단계(${event.stageName})로 성장했어요!`,
          rewards: event.becameMount ? ['💎 보석 +4', '⭐ 마스터리 별 +8', '탈것 자동 장착 완료!'] : ['💎 보석 +1', '동행 스탯 보너스 상승!'],
          rarity: event.becameMount ? 'legendary' : 'rare',
        });
      } else if (event.kind === 'adventure_done') {
        setModal({
          id: event.id,
          badge: `${event.emoji} ${event.destinationName} 탐험 귀환!`,
          title: '펫이 선물을 들고 돌아왔어요!',
          subtitle: `“${event.discovery}”`,
          rewards: [`💰 +${event.gold}G`, `✨ +${event.xp} XP`, '💎 +1 보석', event.drop.label, '🐾 펫 성장도 +10'],
          rarity: 'rare',
        });
      } else if (event.kind === 'custom_reward') {
        showBanner({
          id: event.id,
          headline: `${event.emoji} 나만의 보상 사용!`,
          subline: `${event.title} (-${event.costGold}G) · 죄책감 없이 즐기세요!`,
          accentKind: 'success',
          drops: [],
        });
      }
    });

    return () => {
      unsub();
      if (hideTimer) clearTimeout(hideTimer);
    };
  }, []);

  const accentColor = banner
    ? {
        xp: colors.xp,
        crit: colors.combo,
        danger: colors.hp,
        skill: colors.mp,
        success: colors.success,
      }[banner.accentKind]
    : colors.accent;

  const modalColor = modal?.rarity === 'legendary'
    ? colors.rarityLegend
    : modal?.rarity === 'epic'
      ? colors.rarityEpic
      : modal?.rarity === 'rare'
        ? colors.rarityRare
        : colors.accent;

  return (
    <>
      {banner ? (
        <View pointerEvents="box-none" style={[styles.bannerWrap, { top: insets.top + 8 }]}>
          <Animated.View
            key={banner.id}
            entering={reduced ? undefined : FadeInUp.duration(180)}
            exiting={reduced ? undefined : FadeOutUp.duration(180)}
            style={[
              styles.banner,
              { backgroundColor: colors.surfaceElevated, borderColor: accentColor },
              elevation(colors, 2),
            ]}>
            <View style={[styles.bannerBar, { backgroundColor: accentColor }]} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[type.smallStrong as TextStyle, { color: accentColor }]}>{banner.headline}</Text>
              <Text style={[type.metaStrong as TextStyle, styles.tabular, { color: colors.text }]}>{banner.subline}</Text>
              {banner.drops.length > 0 ? (
                <Text style={[type.caption as TextStyle, { color: colors.gem, fontWeight: '700' }]}>
                  전리품: {banner.drops.join(' · ')}
                </Text>
              ) : null}
            </View>
          </Animated.View>
        </View>
      ) : null}

      <Modal visible={!!modal} transparent animationType="fade" onRequestClose={() => setModal(null)}>
        <Pressable style={[styles.backdrop, { backgroundColor: colors.overlay }]} onPress={() => setModal(null)}>
          {modal ? (
            <Pressable onPress={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: 360 }}>
              <Animated.View
                entering={reduced ? undefined : ZoomIn.duration(220)}
                style={[
                  styles.modalCard,
                  { backgroundColor: colors.surfaceElevated, borderColor: modalColor },
                  elevation(colors, 2),
                ]}>
                <View style={[styles.modalBadge, { backgroundColor: modalColor }]}>
                  <Text style={[type.caption as TextStyle, { color: colors.onAccent, fontWeight: '800' }]}>{modal.badge}</Text>
                </View>
                {modal.showChest ? <ChestSpriteView open rarity={modal.rarity ?? 'rare'} size={64} /> : null}
                <Txt variant="heading" style={{ textAlign: 'center' }}>{modal.title}</Txt>
                <Txt variant="small" tone="muted" style={{ textAlign: 'center' }}>{modal.subtitle}</Txt>
                <View style={[styles.rewardList, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  {modal.rewards.map((line, i) => (
                    <Txt key={i} variant="smallStrong" style={{ color: modalColor, textAlign: 'center' }}>
                      {line}
                    </Txt>
                  ))}
                </View>
                <Button label="계속 모험하기" icon="check" onPress={() => setModal(null)} style={{ width: '100%' }} />
              </Animated.View>
            </Pressable>
          ) : null}
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  bannerWrap: {
    position: 'absolute',
    left: space.lg,
    right: space.lg,
    alignItems: 'center',
    zIndex: 90,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.lg,
    borderWidth: 1.5,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    gap: space.sm,
    width: '100%',
    maxWidth: 460,
    overflow: 'hidden',
  },
  bannerBar: {
    width: 4,
    alignSelf: 'stretch',
    borderRadius: radius.pill,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
  backdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.xl,
  },
  modalCard: {
    borderRadius: radius.xl,
    borderWidth: 2,
    padding: space.xl,
    alignItems: 'center',
    gap: space.md,
  },
  modalBadge: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  rewardList: {
    width: '100%',
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 6,
  },
});
