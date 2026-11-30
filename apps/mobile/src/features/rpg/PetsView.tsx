// Quest HQ — Pets & Mounts: Finch-style Adventure, Habitica Egg+Potion Hatchery, 4-Stage Evolution Feeding, 48-Pet Codex!
import { memo, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Button, Card, Chip, Txt } from '@/components/ui';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

import {
  ADVENTURE_DESTINATIONS,
  DESTINATION_BY_ID,
  HATCHING_POTIONS,
  PET_FOODS,
  PET_SPECIES,
  PET_STAGE_NAMES,
  PET_STAGE_THRESHOLDS,
  petKey,
  type PetSpeciesId,
  petStageForGrowth,
  POTION_BY_ID,
  type PotionId,
  SPECIES_BY_ID,
} from './catalog';
import { petDisplayName } from './engine';
import { EggSpriteView, PetSpriteView } from './PixelArt';
import {
  rpgCompleteAdventure,
  rpgEquipMount,
  rpgEquipPet,
  rpgFeedPet,
  rpgHatchPet,
  rpgStartAdventure,
  useRpgState,
} from './store';

type PetsSubTab = 'active' | 'codex';

export const PetsView = memo(function PetsView() {
  const { colors } = useTheme();
  const rpg = useRpgState();
  const [petTab, setPetTab] = useState<PetsSubTab>('active');
  const [selectedDest, setSelectedDest] = useState(ADVENTURE_DESTINATIONS[0].id);
  const [selectedEgg, setSelectedEgg] = useState<PetSpeciesId | null>(null);
  const [selectedPotion, setSelectedPotion] = useState<PotionId | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!rpg.activeAdventure) return;
    const timer = setInterval(() => setNowMs(Date.now()), 20_000);
    return () => clearInterval(timer);
  }, [rpg.activeAdventure]);

  const activePet = rpg.activePetKey ? rpg.pets[rpg.activePetKey] : null;
  const activeSpec = activePet ? SPECIES_BY_ID.get(activePet.species) : null;
  const activeStage = activePet ? petStageForGrowth(activePet.growth) : 0;
  const nextThreshold = activeStage < 3 ? PET_STAGE_THRESHOLDS[activeStage + 1] : PET_STAGE_THRESHOLDS[3];
  const prevThreshold = PET_STAGE_THRESHOLDS[activeStage];
  const stageProgress = activeStage === 3
    ? 100
    : Math.min(100, Math.round(((activePet ? activePet.growth - prevThreshold : 0) / Math.max(1, nextThreshold - prevThreshold)) * 100));

  const ownedEggs = PET_SPECIES.filter((s) => (rpg.eggs[s.id] ?? 0) > 0);
  const ownedPotions = HATCHING_POTIONS.filter((p) => (rpg.potions[p.id] ?? 0) > 0);
  const chosenEgg = selectedEgg && (rpg.eggs[selectedEgg] ?? 0) > 0 ? selectedEgg : ownedEggs[0]?.id ?? null;
  const chosenPotion = selectedPotion && (rpg.potions[selectedPotion] ?? 0) > 0 ? selectedPotion : ownedPotions[0]?.id ?? null;
  const alreadyHatchedPair = !!(chosenEgg && chosenPotion && rpg.pets[petKey(chosenEgg, chosenPotion)]);
  const canHatchNow = ownedEggs.length > 0 && ownedPotions.length > 0;

  const adv = rpg.activeAdventure;
  const advDest = adv ? DESTINATION_BY_ID.get(adv.destinationId) : null;
  const advDone = !!adv && nowMs >= adv.endsAtMs;
  const advRemMins = adv ? Math.max(0, Math.ceil((adv.endsAtMs - nowMs) / 60_000)) : 0;

  const ownedPetsList = Object.entries(rpg.pets);
  const totalCodex = PET_SPECIES.length * HATCHING_POTIONS.length;

  return (
    <View style={styles.wrap}>
      <View style={styles.subTabs}>
        <Chip label="🐾 동행·탐험" selected={petTab === 'active'} onPress={() => setPetTab('active')} />
        <Chip
          label={`🥚 부화·도감 (${ownedPetsList.length})`}
          selected={petTab === 'codex'}
          tone={canHatchNow && petTab !== 'codex' ? 'set' : undefined}
          onPress={() => setPetTab('codex')} />
      </View>

      {petTab === 'active' ? (
        <>
          {/* Active Companion Feeding & 4-Stage Evolution */}
          {activePet && rpg.activePetKey ? (
            <Card style={styles.card}>
              <View style={styles.rowBetween}>
                <Txt variant="eyebrow" tone="muted" accessibilityRole="header">동행 펫</Txt>
                <Txt variant="caption" style={{ color: colors.xp, fontWeight: '700' }}>
                  {PET_STAGE_NAMES[activeStage]} ({activeStage + 1}/4단계)
                </Txt>
              </View>

              <View style={styles.petShowcase}>
                <View style={[styles.petPedestal, { backgroundColor: colors.accentSoft, borderColor: colors.accent }]}>
                  <PetSpriteView species={activePet.species} potion={activePet.potion} stage={activeStage} size={64} animated />
                </View>
                <View style={{ flex: 1, gap: 6 }}>
                  <Txt variant="heading">{petDisplayName(activePet)}</Txt>
                  <Txt variant="caption" tone="accent">{activeSpec?.trait ?? ''}</Txt>
                  <View style={[styles.track, { backgroundColor: colors.surfaceMuted }]}>
                    <View style={[styles.fill, { width: `${stageProgress}%`, backgroundColor: colors.xp }]} />
                  </View>
                  <Txt variant="caption" tone="muted" tabular>
                    {activeStage === 3
                      ? '🦄 최종 진화 완료 (탑승 가능)'
                      : `성장도 ${activePet.growth} / ${nextThreshold}`}
                  </Txt>
                </View>
              </View>

              {activeStage < 3 ? (
                <View style={{ gap: space.xs }}>
                  <Txt variant="caption" tone="muted">
                    먹이 주기 · 선호 {PET_FOODS.find((f) => f.id === activeSpec?.preferredFood)?.emoji ?? ''} ×2
                  </Txt>
                  <View style={styles.foodGrid}>
                    {PET_FOODS.map((food) => {
                      const count = rpg.foods[food.id] ?? 0;
                      const isFav = !!food.universalFavorite || activeSpec?.preferredFood === food.id;
                      return (
                        <Pressable
                          key={food.id}
                          accessibilityRole="button"
                          accessibilityLabel={`${food.name} 먹이기, 보유 ${count}개`}
                          disabled={count <= 0}
                          onPress={() => {
                            const res = rpgFeedPet(rpg.activePetKey!, food.id);
                            if (res) {
                              showToast(
                                res.favorite
                                  ? `${food.emoji} 선호 먹이 보너스 +${res.growthAdded} 성장!`
                                  : `${food.emoji} +${res.growthAdded} 성장`,
                              );
                            }
                          }}
                          style={({ pressed }) => [
                            styles.foodBtn,
                            {
                              backgroundColor: count > 0 ? (isFav ? colors.goldSoft : colors.surfaceMuted) : colors.background,
                              borderColor: isFav && count > 0 ? colors.gold : colors.border,
                              opacity: count <= 0 ? 0.45 : pressed ? 0.78 : 1,
                            },
                          ]}>
                          <Text style={{ fontSize: 18 }}>{food.emoji}</Text>
                          <Txt variant="caption" style={{ fontWeight: '700' }} numberOfLines={1}>{food.name}</Txt>
                          <Txt variant="caption" style={{ color: isFav ? colors.gold : colors.textMuted }} tabular>
                            ×{count}{isFav ? ' ♥' : ''}
                          </Txt>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}
            </Card>
          ) : null}

          {/* Daily Pet Adventure */}
          <Card style={[styles.card, { borderColor: advDone || rpg.adventureEnergy >= 100 ? colors.success : colors.border }]}>
            <View style={styles.rowBetween}>
              <Txt variant="eyebrow" style={{ color: colors.success }} accessibilityRole="header">
                🧭 펫 탐험
              </Txt>
              <Txt variant="caption" style={{ color: colors.success, fontWeight: '800' }} tabular>
                {adv ? (advDone ? '귀환 완료!' : `${advRemMins}분 남음`) : `⚡ ${rpg.adventureEnergy}/100`}
              </Txt>
            </View>

            {adv ? (
              <View style={{ gap: space.sm }}>
                <View style={[styles.advBox, { backgroundColor: colors.successSoft }]}>
                  <Text style={{ fontSize: 28 }}>{advDest?.emoji ?? '🧭'}</Text>
                  <View style={{ flex: 1 }}>
                    <Txt variant="bodyStrong">{advDest?.name ?? '모험'} {advDone ? '완료!' : '탐험 중'}</Txt>
                    <Txt variant="caption" tone="muted">
                      {advDone ? '보물을 가져왔어요!' : '할 일 완료 시 35분 단축'}
                    </Txt>
                  </View>
                </View>
                {advDone ? (
                  <Button label="🎁 보상 & 일지 열기" icon="gift" onPress={() => rpgCompleteAdventure()} />
                ) : null}
              </View>
            ) : (
              <View style={{ gap: space.sm }}>
                <View style={[styles.track, { backgroundColor: colors.surfaceMuted }]}>
                  <View style={[styles.fill, { width: `${rpg.adventureEnergy}%`, backgroundColor: colors.success }]} />
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
                  {ADVENTURE_DESTINATIONS.map((dest) => (
                    <Chip
                      key={dest.id}
                      label={`${dest.emoji} ${dest.name}`}
                      selected={selectedDest === dest.id}
                      onPress={() => setSelectedDest(dest.id)}
                    />
                  ))}
                </ScrollView>
                <Button
                  label={rpg.adventureEnergy >= 100 ? '탐험 출발하기' : `에너지 ${100 - rpg.adventureEnergy} 더 필요`}
                  disabled={rpg.adventureEnergy < 100}
                  onPress={() => {
                    if (rpgStartAdventure(selectedDest)) {
                      const d = DESTINATION_BY_ID.get(selectedDest);
                      showToast(`${d?.emoji ?? '🐾'} ${d?.name ?? '모험'}으로 출발했어요!`);
                    }
                  }}
                />
              </View>
            )}

            {rpg.adventureLogs.length > 0 ? (
              <View style={[styles.logBox, { backgroundColor: colors.surfaceMuted }]}>
                <Txt variant="caption" tone="muted" numberOfLines={2}>
                  {rpg.adventureLogs[0].emoji} {rpg.adventureLogs[0].discovery}
                </Txt>
              </View>
            ) : null}
          </Card>
        </>
      ) : (
        <>
          {/* Egg + Potion Hatchery */}
          <Card style={styles.card}>
            <Txt variant="eyebrow" tone="muted" accessibilityRole="header">🥚 펫 부화소</Txt>
            {!canHatchNow ? (
              <Txt variant="small" tone="muted">
                보유 알 {ownedEggs.reduce((s, e) => s + (rpg.eggs[e.id] ?? 0), 0)}개 · 포션 {ownedPotions.reduce((s, p) => s + (rpg.potions[p.id] ?? 0), 0)}개
              </Txt>
            ) : (
              <View style={{ gap: space.sm }}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
                  {ownedEggs.map((spec) => {
                    const selected = chosenEgg === spec.id;
                    return (
                      <Pressable
                        key={spec.id}
                        onPress={() => setSelectedEgg(spec.id)}
                        style={[
                          styles.hatchItem,
                          {
                            backgroundColor: selected ? colors.accentSoft : colors.surfaceMuted,
                            borderColor: selected ? colors.accent : colors.border,
                          },
                        ]}>
                        <EggSpriteView species={spec.id} size={28} />
                        <Txt variant="caption" style={{ fontWeight: '700' }}>{spec.name} ×{rpg.eggs[spec.id]}</Txt>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
                  {ownedPotions.map((pot) => {
                    const selected = chosenPotion === pot.id;
                    return (
                      <Chip
                        key={pot.id}
                        label={`⚗️ ${pot.name} ×${rpg.potions[pot.id]}`}
                        selected={selected}
                        onPress={() => setSelectedPotion(pot.id)}
                      />
                    );
                  })}
                </ScrollView>

                <Button
                  label={
                    alreadyHatchedPair
                      ? '이미 보유한 펫입니다'
                      : `✨ ${POTION_BY_ID.get(chosenPotion!)?.name ?? ''} ${SPECIES_BY_ID.get(chosenEgg!)?.name ?? ''} 부화`
                  }
                  disabled={!chosenEgg || !chosenPotion || alreadyHatchedPair}
                  onPress={() => {
                    if (chosenEgg && chosenPotion) rpgHatchPet(chosenEgg, chosenPotion);
                  }}
                />
              </View>
            )}
          </Card>

          {/* Pet & Mount Codex */}
          <View style={{ gap: space.sm }}>
            <View style={styles.rowBetween}>
              <Txt variant="eyebrow" tone="muted" accessibilityRole="header">내 펫 도감</Txt>
              <Txt variant="caption" tone="accent" tabular style={{ fontWeight: '700' }}>
                {ownedPetsList.length} / {totalCodex}
              </Txt>
            </View>
            <View style={styles.codexGrid}>
              {ownedPetsList.map(([id, pet]) => {
                const stage = petStageForGrowth(pet.growth);
                const isPetEquipped = rpg.activePetKey === id;
                const isMountEquipped = rpg.activeMountKey === id;
                const isMountReady = stage === 3;
                return (
                  <View
                    key={id}
                    style={[
                      styles.codexCard,
                      {
                        backgroundColor: isPetEquipped || isMountEquipped ? colors.accentSoft : colors.surface,
                        borderColor: isPetEquipped || isMountEquipped ? colors.accent : colors.border,
                      },
                    ]}>
                    <PetSpriteView species={pet.species} potion={pet.potion} stage={stage} size={46} />
                    <Txt variant="caption" style={{ fontWeight: '700', textAlign: 'center' }} numberOfLines={1}>
                      {petDisplayName(pet)}
                    </Txt>
                    <View style={styles.codexBtns}>
                      <Pressable
                        onPress={() => rpgEquipPet(isPetEquipped ? null : id)}
                        style={[styles.miniPill, { backgroundColor: isPetEquipped ? colors.accent : colors.surfaceMuted }]}>
                        <Txt variant="caption" style={{ color: isPetEquipped ? colors.onAccent : colors.text, fontWeight: '700' }}>
                          {isPetEquipped ? '동행 중' : '동행'}
                        </Txt>
                      </Pressable>
                      {isMountReady ? (
                        <Pressable
                          onPress={() => rpgEquipMount(isMountEquipped ? null : id)}
                          style={[styles.miniPill, { backgroundColor: isMountEquipped ? colors.gold : colors.goldSoft }]}>
                          <Txt variant="caption" style={{ color: isMountEquipped ? colors.onAccent : colors.gold, fontWeight: '700' }}>
                            {isMountEquipped ? '탑승 중' : '탑승'}
                          </Txt>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </View>
          </View>
        </>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: space.md },
  subTabs: { flexDirection: 'row', gap: space.xs },
  card: { gap: space.md, borderWidth: 1.25 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  advBox: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md },
  track: { height: 9, borderRadius: radius.pill, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: radius.pill },
  logBox: { padding: space.sm, borderRadius: radius.md },
  petShowcase: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  petPedestal: { width: 82, height: 82, borderRadius: radius.lg, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  foodGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  foodBtn: { width: '31.5%', alignItems: 'center', paddingVertical: space.sm, paddingHorizontal: 4, borderRadius: radius.md, borderWidth: 1, gap: 2 },
  hatchItem: { alignItems: 'center', padding: space.sm, borderRadius: radius.md, borderWidth: 1.25, gap: 4, minWidth: 74 },
  codexGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  codexCard: { width: '48%', alignItems: 'center', padding: space.md, borderRadius: radius.lg, borderWidth: 1, gap: 6 },
  codexBtns: { flexDirection: 'row', gap: 6 },
  miniPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill },
});
