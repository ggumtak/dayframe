import assert from 'node:assert/strict';
import { test } from 'node:test';

import { bossForIndex, PET_STAGE_THRESHOLDS, petKey, petStageForGrowth } from './catalog.ts';
import {
  addCustomReward,
  addQuickHabit,
  allocateStat,
  applyActionReward,
  applyBadHabit,
  buyConsumable,
  buyEquipment,
  castSkill,
  claimAchievement,
  claimCustomReward,
  claimDailyChest,
  claimLoginReward,
  completeAdventure,
  computeStats,
  createInitialRpgState,
  feedPet,
  hatchPet,
  parseRpgState,
  revertActionReward,
  reviveAtTavern,
  rollGacha,
  runDailyReset,
  selectClass,
  startAdventure,
  toggleInnRest,
  xpToNextLevel,
} from './engine.ts';

const fixedRng = (seq: number[]) => {
  let i = 0;
  return () => seq[i++ % seq.length];
};

test('initial state starts ready to play with starter companion, egg+potion, and quick level 1->2 curve', () => {
  const s = createInitialRpgState('2026-11-30');
  assert.equal(s.level, 1);
  assert.ok(xpToNextLevel(1) <= 50, 'early level-up should happen within ~2 tasks');
  assert.ok(s.activePetKey && s.pets[s.activePetKey], 'starter companion pet present');
  assert.equal(s.eggs.wolf, 1);
  assert.equal(s.potions.base, 1);
  assert.equal(s.streakShields, 1);
  assert.ok(s.customRewards.length >= 3);
  assert.ok(s.quickHabits.length >= 4);
});

test('completing tasks grants XP, gold, combo, boss damage, energy, and triggers fast early level-up', () => {
  let s = createInitialRpgState('2026-11-30');
  const rng = fixedRng([0.9, 0.2, 0.1, 0.05]); // high roll = no crit on 1st, low roll = crit on 2nd
  const first = applyActionReward(s, { source: 'task', title: '아침 운동', todayIso: '2026-11-30', priority: 1 }, rng);
  s = first.state;
  assert.equal(s.combo, 1);
  assert.ok(first.outcome.xpGained >= 20);
  assert.ok(first.outcome.goldGained >= 12);
  assert.ok(first.outcome.bossDamage > 0);
  assert.ok(s.bossHp < bossForIndex(0).maxHp);

  // Second task should guarantee drop & level up!
  const second = applyActionReward(s, { source: 'task', title: '보고서 마감', todayIso: '2026-11-30', priority: 1, overdue: true }, fixedRng([0.01, 0.1, 0.2]));
  assert.equal(second.outcome.isCrit, true);
  assert.equal(second.outcome.leveledUp, true);
  assert.ok(second.state.level >= 2);
  assert.ok(second.state.statPoints >= 1);
  assert.ok(second.outcome.drops.length >= 1, 'guaranteed early drop on 2nd action');
});

test('undo cleanly reverts task completion rewards, boss HP, and combo', () => {
  const initial = createInitialRpgState('2026-11-30');
  const { state: after, outcome } = applyActionReward(
    initial,
    { source: 'task', title: '테스트', todayIso: '2026-11-30', priority: 4 },
    fixedRng([0.99, 0.99]),
  );
  const reverted = revertActionReward(after, outcome.undoToken);
  assert.equal(reverted.gold, initial.gold);
  assert.equal(reverted.xp, initial.xp);
  assert.equal(reverted.level, initial.level);
  assert.equal(reverted.bossHp, initial.bossHp);
  assert.equal(reverted.combo, initial.combo);
  assert.equal(reverted.dailyActionsToday, initial.dailyActionsToday);
});

test('slaying a boss awards gems, gold, egg+potion loot, and advances to the next boss stage', () => {
  let s = createInitialRpgState('2026-11-30');
  s = { ...s, bossHp: 5 };
  const res = applyActionReward(s, { source: 'focus', title: '25분 집중', todayIso: '2026-11-30', focusMinutes: 25 }, fixedRng([0.5, 0.5]));
  assert.equal(res.outcome.bossDefeated, true);
  assert.equal(res.state.bossIndex, 1);
  assert.equal(res.state.bossesDefeated, 1);
  assert.equal(res.state.bossHp, bossForIndex(1).maxHp);
  assert.ok(res.state.gems > s.gems);
  assert.ok((res.state.eggs.slime ?? 0) >= 1);
  assert.ok((res.state.potions.golden ?? 0) >= 1);
});

test('bad habits and missed daily rollovers apply fair capped HP damage and tavern revival preserves level and gear', () => {
  let s = createInitialRpgState('2026-11-29');
  s = { ...s, level: 4, hp: 5, streakShields: 0 };
  const bad = applyBadHabit(s, 'qh_scroll');
  assert.ok(bad.outcome.damageTaken >= 2);
  assert.equal(bad.state.hp, 0);
  assert.equal(bad.state.fainted, true);
  assert.equal(bad.state.level, 4, 'fainting never wipes hero level');
  assert.deepEqual(bad.state.ownedEquipment, s.ownedEquipment, 'fainting never wipes equipment');

  const revived = reviveAtTavern(bad.state);
  assert.equal(revived.fainted, false);
  assert.equal(revived.hp, computeStats(revived).maxHp);

  // Daily rollover caps boss retaliation at <= 35% of maxHp
  const fresh = { ...createInitialRpgState('2026-11-29'), streakShields: 0 };
  const stats = computeStats(fresh);
  const rolled = runDailyReset(fresh, '2026-11-30', 20);
  assert.ok(rolled.lastBossAttackReport);
  assert.ok(rolled.lastBossAttackReport.damage <= Math.round(stats.maxHp * 0.35) + 1);
  assert.equal(rolled.loginStreak, 2);

  // Inn rest protects completely from bad habits and daily rollover damage
  const resting = toggleInnRest(fresh);
  const restRoll = runDailyReset(resting, '2026-11-30', 10);
  assert.equal(restRoll.hp, resting.hp);
});

test('Habitica pet hatchery, preferred food 2x evolution into mount, and Finch adventure loop', () => {
  let s = createInitialRpgState('2026-11-30');
  const hatched = hatchPet(s, 'wolf', 'base', '2026-11-30');
  assert.ok(hatched);
  s = hatched.state;
  const wolfId = petKey('wolf', 'base');
  assert.equal(s.activePetKey, wolfId);
  assert.equal(s.eggs.wolf, 0);

  // Feed preferred food (meat for wolf) -> 28 growth vs non-preferred (berry) -> 14 growth
  s = { ...s, foods: { meat: 10, berry: 2 } };
  const prefFeed = feedPet(s, wolfId, 'meat');
  assert.ok(prefFeed && prefFeed.favorite && prefFeed.growthAdded === 28);
  const nonPrefFeed = feedPet(prefFeed.state, wolfId, 'berry');
  assert.ok(nonPrefFeed && !nonPrefFeed.favorite && nonPrefFeed.growthAdded === 14);
  assert.equal(nonPrefFeed.evolved, true, '28 + 14 = 42 crosses baby->teen threshold 35');

  // Feed to legendary mount!
  s = nonPrefFeed.state;
  for (let i = 0; i < 6; i++) {
    const res = feedPet(s, wolfId, 'meat');
    if (res) s = res.state;
  }
  assert.equal(petStageForGrowth(s.pets[wolfId].growth), 3);
  assert.equal(s.pets[wolfId].growth, PET_STAGE_THRESHOLDS[3]);
  assert.equal(s.activeMountKey, wolfId, 'evolving into mount auto-equips mount');

  // Finch-style adventure launch, task acceleration, and completion
  s = { ...s, adventureEnergy: 100 };
  const started = startAdventure(s, 'starlight_forest', 1_000_000, fixedRng([0.2]));
  assert.ok(started && started.activeAdventure);
  const origEnd = started.activeAdventure.endsAtMs;
  const accel = applyActionReward(started, { source: 'task', title: '속도 업', todayIso: '2026-11-30', nowMs: 1_001_000 }, fixedRng([0.5]));
  assert.ok((accel.state.activeAdventure?.endsAtMs ?? origEnd) < origEnd);

  const done = completeAdventure(accel.state, origEnd + 1000, '2026-11-30', fixedRng([0.3, 0.3]));
  assert.ok(done && done.state.activeAdventure === null);
  assert.equal(done.state.adventureLogs.length, 1);
  assert.ok(done.state.gold > accel.state.gold);
});

test('shop equipment, consumables, gacha pity, custom rewards, skills, chests, login streak, achievements, and JSON round-trip', () => {
  let s = createInitialRpgState('2026-11-30');
  s = { ...s, gold: 500, gems: 20, mp: 40, statPoints: 2 };

  // Buy & equip weapon increases STR
  const beforeStr = computeStats(s).str;
  const bought = buyEquipment(s, 'w_iron_blade');
  assert.ok(bought);
  s = bought;
  assert.ok(computeStats(s).str > beforeStr);

  // Allocate stat point
  s = allocateStat(s, 'per');
  assert.equal(s.allocatedStats.per, 1);
  assert.equal(s.statPoints, 1);

  // Class switch & skill cast
  s = selectClass(s, 'mage');
  const skillRes = castSkill(s, 'mage_flare', fixedRng([0.5]));
  assert.equal(skillRes.outcome.ok, true);
  assert.ok(skillRes.outcome.xpGained > 0);
  s = skillRes.state;

  // Consumable purchase
  const cons = buyConsumable(s, 'streak_shield', fixedRng([0.5]));
  assert.ok(cons && cons.state.streakShields === s.streakShields + 1);
  s = cons.state;

  // Custom reward add & claim
  s = addCustomReward(s, '치킨 먹기', 50, '🍗');
  const custom = claimCustomReward(s, s.customRewards[0].id);
  assert.ok(custom && custom.reward.claimedCount === 1);
  s = custom.state;

  // Quick habit add
  s = addQuickHabit(s, { title: '명상 3분', emoji: '🧘', positive: true, negative: false });
  assert.ok(s.quickHabits.some((h) => h.title === '명상 3분'));

  // Gacha roll & pity guarantee on 5th roll
  s = { ...s, gachaPity: 4 };
  const gacha = rollGacha(s, 'gold', fixedRng([0.9, 0.2, 0.1]));
  assert.equal(gacha.outcome.ok, true);
  assert.ok(gacha.outcome.rarity === 'epic' || gacha.outcome.rarity === 'legendary');
  s = gacha.state;

  // Daily login & chest & achievement
  const login = claimLoginReward(s, '2026-11-30');
  assert.ok(login.reward);
  s = { ...login.state, dailyActionsToday: 5, totalActions: 5 };
  const chest = claimDailyChest(s, 'chest_3', fixedRng([0.2, 0.2]));
  assert.ok(chest && chest.gold > 0);
  s = chest.state;
  const ach = claimAchievement(s, 'ach_first');
  assert.ok(ach && ach.gold > 0);
  s = ach.state;

  // JSON parse round-trip preserves core progress cleanly
  const parsed = parseRpgState(JSON.stringify(s));
  assert.equal(parsed.level, s.level);
  assert.equal(parsed.gold, s.gold);
  assert.equal(parsed.classId, 'mage');
  assert.equal(parsed.equipped.weapon, 'w_iron_blade');
  assert.equal(parsed.claimedAchievements.includes('ach_first'), true);
});
