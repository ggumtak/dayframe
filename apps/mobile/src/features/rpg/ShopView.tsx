// Quest HQ — Shop, Lucky Gacha, Habitica Custom Real-Life Rewards, Equipment Armory & Consumables!
import { memo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, type TextStyle, TextInput, View } from 'react-native';

import { Button, Card, Chip, Icon, Sheet, Txt } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { showToast } from '@/lib/toast';
import { radius, space, type, useTheme } from '@/theme';

import {
  CONSUMABLES,
  EQUIPMENT,
  type EquipmentSlot,
  type Rarity,
  RARITY_LABELS,
  SLOT_LABELS,
} from './catalog';
import { ChestSpriteView } from './PixelArt';
import {
  rpgAddCustomReward,
  rpgBuyConsumable,
  rpgBuyOrEquip,
  rpgClaimCustomReward,
  rpgRemoveCustomReward,
  rpgRollGacha,
  useRpgState,
} from './store';

const SLOTS: readonly EquipmentSlot[] = ['weapon', 'armor', 'head', 'shield', 'backdrop'];
const REWARD_EMOJIS = ['📺', '☕', '🎮', '🍰', '🎬', '🛍️', '🍕', '🎵', '😴', '🎁'] as const;
type ShopTab = 'gacha' | 'gear' | 'rewards';

export const ShopView = memo(function ShopView() {
  const { colors } = useTheme();
  const rpg = useRpgState();
  const [shopTab, setShopTab] = useState<ShopTab>('gear');
  const [slot, setSlot] = useState<EquipmentSlot>('weapon');
  const [addingReward, setAddingReward] = useState(false);
  const [rewTitle, setRewTitle] = useState('');
  const [rewCost, setRewCost] = useState('40');
  const [rewEmoji, setRewEmoji] = useState<string>('🎁');

  const rarityColor = (r: Rarity) => {
    if (r === 'legendary') return colors.rarityLegend;
    if (r === 'epic') return colors.rarityEpic;
    if (r === 'rare') return colors.rarityRare;
    return colors.rarityCommon;
  };

  const slotItems = EQUIPMENT.filter((e) => e.slot === slot);
  const pityLeft = Math.max(1, 5 - rpg.gachaPity);

  const handleAddReward = () => {
    const cost = Math.max(5, Number(rewCost.replace(/[^0-9]/g, '')) || 30);
    if (!rewTitle.trim()) return;
    rpgAddCustomReward(rewTitle.trim(), cost, rewEmoji);
    setRewTitle('');
    setRewCost('40');
    setAddingReward(false);
    showToast('나만의 현실 보상을 추가했습니다!');
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.subTabs}>
        <Chip label="⚔️ 장비" selected={shopTab === 'gear'} onPress={() => setShopTab('gear')} />
        <Chip label="🎲 뽑기·물약" selected={shopTab === 'gacha'} onPress={() => setShopTab('gacha')} />
        <Chip label="🎁 현실 보상" selected={shopTab === 'rewards'} onPress={() => setShopTab('rewards')} />
      </View>

      {shopTab === 'gear' ? (
        <Card style={styles.card}>
          <Txt variant="eyebrow" tone="muted" accessibilityRole="header">⚔️ 장비 상점</Txt>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
            {SLOTS.map((s) => (
              <Chip key={s} label={SLOT_LABELS[s]} selected={slot === s} onPress={() => setSlot(s)} />
            ))}
          </ScrollView>
          <View style={{ gap: space.xs }}>
            {slotItems.map((item) => {
              const owned = rpg.ownedEquipment.includes(item.id);
              const equipped = rpg.equipped[item.slot] === item.id;
              const rc = rarityColor(item.rarity);
              const statParts: string[] = [];
              if (item.stats.str) statParts.push(`STR+${item.stats.str}`);
              if (item.stats.int) statParts.push(`INT+${item.stats.int}`);
              if (item.stats.con) statParts.push(`CON+${item.stats.con}`);
              if (item.stats.per) statParts.push(`PER+${item.stats.per}`);
              return (
                <Pressable
                  key={item.id}
                  onPress={() => {
                    if (!rpgBuyOrEquip(item.id)) {
                      showToast(`골드가 부족합니다! (필요 ${item.priceGold}G)`);
                    } else {
                      showToast(owned ? `✨ ${item.name} 장착 완료!` : `🎉 ${item.name} 구매 및 장착 완료!`);
                    }
                  }}
                  style={({ pressed }) => [
                    styles.equipRow,
                    {
                      backgroundColor: equipped ? colors.accentSoft : colors.background,
                      borderColor: equipped ? colors.accent : rc,
                      opacity: pressed ? 0.84 : 1,
                    },
                  ]}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={styles.equipTitleRow}>
                      <Txt variant="caption" style={{ color: rc, fontWeight: '800' }}>{RARITY_LABELS[item.rarity]}</Txt>
                      <Txt variant="smallStrong" numberOfLines={1}>{item.name}</Txt>
                    </View>
                    {statParts.length > 0 ? (
                      <Txt variant="caption" style={{ color: rc, fontWeight: '700' }}>{statParts.join(' · ')}</Txt>
                    ) : (
                      <Txt variant="caption" tone="muted" numberOfLines={1}>{item.flavor}</Txt>
                    )}
                  </View>
                  <View
                    style={[
                      styles.buyPill,
                      {
                        backgroundColor: equipped
                          ? colors.accent
                          : owned
                            ? colors.surfaceMuted
                            : rpg.gold >= item.priceGold
                              ? colors.gold
                              : colors.surfaceMuted,
                      },
                    ]}>
                    <Txt
                      variant="caption"
                      style={{
                        color: equipped || (!owned && rpg.gold >= item.priceGold) ? colors.onAccent : colors.text,
                        fontWeight: '800',
                      }}
                      tabular>
                      {equipped ? '장착 중' : owned ? '장착' : `${item.priceGold}G`}
                    </Txt>
                  </View>
                </Pressable>
              );
            })}
          </View>
        </Card>
      ) : null}

      {shopTab === 'gacha' ? (
        <>
          <Card style={[styles.card, { borderColor: colors.gold }]}>
            <View style={styles.rowBetween}>
              <View>
                <Txt variant="eyebrow" style={{ color: colors.gold }} accessibilityRole="header">🎲 보물상자 뽑기</Txt>
                <Txt variant="caption" tone="muted">
                  영웅·전설 확정까지 {pityLeft}회
                </Txt>
              </View>
              <ChestSpriteView open={false} rarity="legendary" size={34} />
            </View>
            <View style={styles.gachaGrid}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="골드 럭키 상자 뽑기 40골드"
                onPress={() => {
                  if (!rpgRollGacha('gold')) showToast('골드가 부족합니다! (필요 40G)');
                }}
                style={({ pressed }) => [
                  styles.gachaBtn,
                  {
                    backgroundColor: colors.goldSoft,
                    borderColor: colors.gold,
                    opacity: rpg.gold < 40 ? 0.55 : pressed ? 0.8 : 1,
                  },
                ]}>
                <Txt variant="smallStrong" style={{ color: colors.gold }}>럭키 상자</Txt>
                <Txt variant="bodyStrong" style={{ color: colors.gold }} tabular>💰 40G</Txt>
                <Txt variant="caption" tone="muted">일반~전설</Txt>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="신화 별빛 상자 뽑기 보석 5개"
                onPress={() => {
                  if (!rpgRollGacha('gem')) showToast('보석이 부족합니다! (필요 5💎)');
                }}
                style={({ pressed }) => [
                  styles.gachaBtn,
                  {
                    backgroundColor: colors.gemSoft,
                    borderColor: colors.gem,
                    opacity: rpg.gems < 5 ? 0.55 : pressed ? 0.8 : 1,
                  },
                ]}>
                <Txt variant="smallStrong" style={{ color: colors.gem }}>별빛 상자</Txt>
                <Txt variant="bodyStrong" style={{ color: colors.gem }} tabular>💎 5개</Txt>
                <Txt variant="caption" tone="muted">희귀 이상 확정</Txt>
              </Pressable>
            </View>
          </Card>

          <Card style={styles.card}>
            <Txt variant="eyebrow" tone="muted" accessibilityRole="header">🧪 물약 · 아이템</Txt>
            <View style={{ gap: space.xs }}>
              {CONSUMABLES.map((item) => {
                const canBuy = rpg.gold >= item.priceGold;
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => {
                      const res = rpgBuyConsumable(item.id);
                      if (!res) showToast(`골드가 부족합니다! (필요 ${item.priceGold}G)`);
                      else showToast(res);
                    }}
                    style={({ pressed }) => [
                      styles.rewardRow,
                      { backgroundColor: colors.background, borderColor: colors.border, opacity: pressed ? 0.8 : 1 },
                    ]}>
                    <Text style={{ fontSize: 20 }}>{item.emoji}</Text>
                    <View style={{ flex: 1 }}>
                      <Txt variant="smallStrong">{item.name}</Txt>
                      <Txt variant="caption" tone="muted" numberOfLines={1}>{item.desc}</Txt>
                    </View>
                    <View style={[styles.buyPill, { backgroundColor: canBuy ? colors.gold : colors.surfaceMuted }]}>
                      <Txt variant="caption" style={{ color: canBuy ? colors.onAccent : colors.textMuted, fontWeight: '800' }} tabular>
                        {item.priceGold}G
                      </Txt>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </Card>
        </>
      ) : null}

      {shopTab === 'rewards' ? (
        <Card style={styles.card}>
          <View style={styles.rowBetween}>
            <Txt variant="eyebrow" tone="muted" accessibilityRole="header">🎁 나만의 현실 보상</Txt>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="현실 보상 추가"
              onPress={() => {
                haptic.tap();
                setAddingReward(true);
              }}
              style={[styles.addBtn, { backgroundColor: colors.accentSoft }]}>
              <Icon name="plus" size={13} color={colors.accentText} />
              <Txt variant="caption" tone="accent" style={{ fontWeight: '700' }}>추가</Txt>
            </Pressable>
          </View>
          <View style={{ gap: space.xs }}>
            {rpg.customRewards.map((r) => {
              const canBuy = rpg.gold >= r.costGold;
              return (
                <View
                  key={r.id}
                  style={[styles.rewardRow, { backgroundColor: colors.background, borderColor: colors.border }]}>
                  <Text style={{ fontSize: 20 }}>{r.emoji}</Text>
                  <View style={{ flex: 1 }}>
                    <Txt variant="smallStrong" numberOfLines={1}>{r.title}</Txt>
                    <Txt variant="caption" tone="faint" tabular>{r.claimedCount}회 사용</Txt>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${r.title} ${r.costGold}골드로 사용하기`}
                    onPress={() => {
                      if (!rpgClaimCustomReward(r.id)) showToast(`골드가 ${r.costGold - rpg.gold}G 더 필요해요!`);
                    }}
                    style={({ pressed }) => [
                      styles.buyPill,
                      {
                        backgroundColor: canBuy ? colors.gold : colors.surfaceMuted,
                        opacity: pressed ? 0.78 : 1,
                      },
                    ]}>
                    <Txt
                      variant="caption"
                      style={{ color: canBuy ? colors.onAccent : colors.textMuted, fontWeight: '800' }}
                      tabular>
                      💰 {r.costGold}G
                    </Txt>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${r.title} 삭제`}
                    hitSlop={8}
                    onPress={() => rpgRemoveCustomReward(r.id)}
                    style={{ padding: 4 }}>
                    <Icon name="x" size={14} color={colors.textFaint} />
                  </Pressable>
                </View>
              );
            })}
          </View>
        </Card>
      ) : null}

      <Sheet visible={addingReward} onClose={() => setAddingReward(false)} title="나만의 현실 보상 추가">
        <View style={{ gap: space.md }}>
          <TextInput
            value={rewTitle}
            onChangeText={setRewTitle}
            placeholder="예: 치킨 시켜먹기, 넷플릭스 1화, 낮잠 30분"
            placeholderTextColor={colors.textFaint}
            autoFocus
            style={[type.body as TextStyle, styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text, borderColor: colors.border }]}
          />
          <TextInput
            value={rewCost}
            onChangeText={(t) => setRewCost(t.replace(/[^0-9]/g, ''))}
            placeholder="골드 가격 (예: 50)"
            placeholderTextColor={colors.textFaint}
            keyboardType="number-pad"
            style={[type.body as TextStyle, styles.input, { backgroundColor: colors.surfaceMuted, color: colors.text, borderColor: colors.border }]}
          />
          <View style={styles.emojiRow}>
            {REWARD_EMOJIS.map((e) => (
              <Pressable
                key={e}
                onPress={() => setRewEmoji(e)}
                style={[
                  styles.emojiBtn,
                  {
                    backgroundColor: rewEmoji === e ? colors.accentSoft : colors.surfaceMuted,
                    borderColor: rewEmoji === e ? colors.accent : 'transparent',
                  },
                ]}>
                <Text style={{ fontSize: 18 }}>{e}</Text>
              </Pressable>
            ))}
          </View>
          <Button label="보상 등록" icon="plus" onPress={handleAddReward} disabled={!rewTitle.trim()} />
        </View>
      </Sheet>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: space.md },
  subTabs: { flexDirection: 'row', gap: space.xs },
  card: { gap: space.md, borderWidth: 1.25 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  gachaGrid: { flexDirection: 'row', gap: space.sm },
  gachaBtn: { flex: 1, alignItems: 'center', paddingVertical: space.md, borderRadius: radius.lg, borderWidth: 1.5, gap: 4 },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill },
  rewardRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.sm, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  buyPill: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.pill },
  equipRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.sm, borderRadius: radius.md, borderWidth: 1 },
  equipTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  input: { borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.md, paddingVertical: space.sm },
  emojiRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  emojiBtn: { width: 40, height: 40, borderRadius: radius.md, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
});
