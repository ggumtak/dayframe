// Account-scoped persistent store and action hooks for Dayframe Quest RPG.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useMemo } from 'react';

import { deviceTimeZone, logicalToday } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { createLocalStore } from '@/lib/localStore';
import type { Habit, Task } from '@/lib/shared';

import { type ConsumableId, type FoodId, PET_STAGE_NAMES, type PetSpeciesId, type PotionId, type RpgClassId, type StatKey } from './catalog';
import {
  addCustomReward,
  addQuickHabit,
  allocateStat,
  applyActionReward,
  applyBadHabit,
  type BattleLogEntry,
  buyConsumable,
  buyEquipment,
  castSkill,
  claimAchievement,
  claimCustomReward,
  claimDailyChest,
  claimLoginReward,
  claimMasteryTier,
  completeAdventure,
  computeStats,
  consumeUnseenBattleHits,
  createInitialRpgState,
  equipItem,
  equipMount,
  equipPet,
  feedPet,
  hardResetRpgState,
  hatchPet,
  mergeRpgStates,
  parseRpgState,
  petDisplayName,
  removeCustomReward,
  removeQuickHabit,
  revertActionReward,
  revertHabitStepsAbove,
  revertTaskRewards,
  reviveAtTavern,
  rollGacha,
  type RpgState,
  runDailyReset,
  selectClass,
  startAdventure,
  toggleInnRest,
} from './engine';
import { emitRpgEvent } from './events';

const LEGACY_RPG_STORAGE_KEY_V1 = 'dayframe-rpg-state-v1';
/** Bumped to v2 for the v2.0.1 one-time Lv.1 character hard reset after fixing uncheck/undo rollback. */
export const RPG_STORAGE_KEY = 'dayframe-rpg-state-v2';

function todayDateIso(): string {
  try {
    return logicalToday(deviceTimeZone()).toString();
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

const rpgStore = createLocalStore<RpgState>({
  key: RPG_STORAGE_KEY,
  initial: createInitialRpgState(todayDateIso()),
  parse: parseRpgState,
  mergeOnHydrate: mergeRpgStates,
  accountScoped: true,
});

export function preloadRpgStore(): void {
  AsyncStorage.removeItem(LEGACY_RPG_STORAGE_KEY_V1).catch(() => {});
  rpgStore.get();
}

export function getRpgState(): RpgState {
  return rpgStore.get();
}

export function useRpgState(): RpgState {
  return rpgStore.useValue();
}

export function useRpgStats() {
  const state = useRpgState();
  return useMemo(() => computeStats(state), [state]);
}

function triggerRewardHaptic(isCrit: boolean, leveledUp: boolean, bossDefeated: boolean): void {
  if (leveledUp || bossDefeated) {
    haptic.success();
    setTimeout(() => haptic.medium(), 110);
  } else if (isCrit) {
    haptic.success();
    setTimeout(() => haptic.light(), 75);
  } else {
    haptic.success();
  }
}

export function syncRpgDailyRollover(todayIso: string, missedCount = 0): void {
  const current = rpgStore.get();
  if (!todayIso || todayIso <= current.lastActiveDate) return;
  rpgStore.set((prev) => runDailyReset(prev, todayIso, missedCount));
}

function taskEntityKey(taskId: string, recurrenceRule?: string | null, occurrenceDueAt?: string | null, todayIso?: string): string {
  if (recurrenceRule) return `task:${taskId}:${occurrenceDueAt ?? todayIso ?? 'once'}`;
  return `task:${taskId}`;
}

function habitEntityKey(habitId: string, dateIso: string, step: number): string {
  return `habit:${habitId}:${dateIso}:${Math.max(1, Math.floor(step))}`;
}

/** Called when any Dayframe Task is completed; returns undoToken for "실행 취소". */
export function rewardTaskCompletion(
  task: Pick<Task, 'id' | 'title' | 'priority'> & Partial<Pick<Task, 'due_at' | 'recurrence_rule'>>,
  options: { overdue?: boolean; subtaskCount?: number; todayIso?: string } = {},
): string | null {
  const todayIso = options.todayIso ?? todayDateIso();
  const entityKey = taskEntityKey(task.id, task.recurrence_rule, task.due_at, todayIso);
  let undoToken: string | null = null;
  rpgStore.set((prev) => {
    const rolled = runDailyReset(prev, todayIso, 0);
    if (
      rolled.rewardedEntityKeysToday.includes(entityKey)
      || rolled.undoLog.some((u) => u.entityKey === entityKey)
    ) {
      return rolled;
    }
    const { state, outcome } = applyActionReward(rolled, {
      source: 'task',
      title: task.title,
      todayIso,
      nowMs: Date.now(),
      entityKey,
      priority: task.priority,
      overdue: options.overdue,
      subtaskCount: options.subtaskCount,
    });
    undoToken = outcome.undoToken;
    triggerRewardHaptic(outcome.isCrit, outcome.leveledUp, outcome.bossDefeated);
    emitRpgEvent({ kind: 'reward', outcome });
    return state;
  });
  return undoToken;
}

/** Called when any Dayframe Habit check-in increases progress; returns undoToken for "실행 취소". */
export function rewardHabitCheckIn(
  habit: Pick<Habit, 'id' | 'name'>,
  options: { streak?: number; todayIso?: string; step?: number } = {},
): string | null {
  const todayIso = options.todayIso ?? todayDateIso();
  const entityKey = habitEntityKey(habit.id, todayIso, options.step ?? 1);
  let undoToken: string | null = null;
  rpgStore.set((prev) => {
    const rolled = runDailyReset(prev, todayIso, 0);
    if (
      rolled.rewardedEntityKeysToday.includes(entityKey)
      || rolled.undoLog.some((u) => u.entityKey === entityKey)
    ) {
      return rolled;
    }
    const { state, outcome } = applyActionReward(rolled, {
      source: 'habit',
      title: habit.name,
      todayIso,
      nowMs: Date.now(),
      entityKey,
      streak: options.streak ?? 0,
    });
    undoToken = outcome.undoToken;
    triggerRewardHaptic(outcome.isCrit, outcome.leveledUp, outcome.bossDefeated);
    emitRpgEvent({ kind: 'reward', outcome });
    return state;
  });
  return undoToken;
}

/** Reverts a task's RPG XP/gold/drops/boss damage whenever it is reopened or unchecked anywhere in the app. */
export function revertTaskCompletion(taskId: string, occurrenceDueAt?: string | null): boolean {
  let reverted = false;
  rpgStore.set((prev) => {
    const next = revertTaskRewards(prev, taskId, occurrenceDueAt);
    if (next !== prev) reverted = true;
    return next;
  });
  return reverted;
}

/** Reverts habit check-in rewards for any completed step above `newCompletedCount` when unchecked or decreased. */
export function revertHabitCheckIn(habitId: string, dateIso: string, newCompletedCount: number): boolean {
  let reverted = false;
  rpgStore.set((prev) => {
    const next = revertHabitStepsAbove(prev, habitId, dateIso, Math.max(0, Math.floor(newCompletedCount)));
    if (next !== prev) reverted = true;
    return next;
  });
  return reverted;
}

/** Called when a Focus timer/pomodoro session completes (>= 1 min). */
export function rewardFocusSession(minutes: number, title = '집중 세션'): void {
  const todayIso = todayDateIso();
  rpgStore.set((prev) => {
    const rolled = runDailyReset(prev, todayIso, 0);
    const { state, outcome } = applyActionReward(rolled, {
      source: 'focus',
      title,
      todayIso,
      nowMs: Date.now(),
      focusMinutes: Math.max(1, Math.round(minutes)),
    });
    triggerRewardHaptic(outcome.isCrit, outcome.leveledUp, outcome.bossDefeated);
    emitRpgEvent({ kind: 'reward', outcome });
    return state;
  });
}

/** Called once per day when the user writes meaningful content in 생각일기. */
export function rewardDiaryWrite(dateIso: string): void {
  const todayIso = todayDateIso();
  if (dateIso !== todayIso) return;
  rpgStore.set((prev) => {
    const rolled = runDailyReset(prev, todayIso, 0);
    if (rolled.diaryRewardDate === todayIso) return rolled;
    const { state, outcome } = applyActionReward(rolled, {
      source: 'diary',
      title: '오늘의 생각일기',
      todayIso,
      nowMs: Date.now(),
    });
    triggerRewardHaptic(outcome.isCrit, outcome.leveledUp, outcome.bossDefeated);
    emitRpgEvent({ kind: 'reward', outcome });
    return state;
  });
}

/** Called once per day when the user records or reviews a 카네기 실수노트 entry. */
export function rewardMistakeReflect(dateIso?: string): void {
  const todayIso = dateIso ?? todayDateIso();
  rpgStore.set((prev) => {
    const rolled = runDailyReset(prev, todayIso, 0);
    if (rolled.mistakeRewardDate === todayIso) return rolled;
    const { state, outcome } = applyActionReward(rolled, {
      source: 'mistake',
      title: '카네기 실수노트 성찰',
      todayIso,
      nowMs: Date.now(),
    });
    triggerRewardHaptic(outcome.isCrit, outcome.leveledUp, outcome.bossDefeated);
    emitRpgEvent({ kind: 'reward', outcome });
    return state;
  });
}

export function undoRpgReward(token: string | null | undefined): void {
  if (!token) return;
  rpgStore.set((prev) => revertActionReward(prev, token));
}

export function triggerQuickHabitPlus(quickHabitId: string): void {
  const todayIso = todayDateIso();
  rpgStore.set((prev) => {
    const rolled = runDailyReset(prev, todayIso, 0);
    const habit = rolled.quickHabits.find((h) => h.id === quickHabitId);
    const { state, outcome } = applyActionReward(rolled, {
      source: 'quick_habit',
      title: habit?.title ?? '즉시 습관',
      todayIso,
      nowMs: Date.now(),
      quickHabitId,
    });
    triggerRewardHaptic(outcome.isCrit, outcome.leveledUp, outcome.bossDefeated);
    emitRpgEvent({ kind: 'reward', outcome });
    return state;
  });
}

export function triggerQuickHabitMinus(quickHabitId: string): void {
  rpgStore.set((prev) => {
    const { state, outcome } = applyBadHabit(prev, quickHabitId);
    haptic.warning();
    emitRpgEvent({ kind: 'bad_habit', outcome });
    return state;
  });
}

export function rpgClaimLoginReward(): boolean {
  const todayIso = todayDateIso();
  let claimed = false;
  rpgStore.set((prev) => {
    const { state, reward } = claimLoginReward(prev, todayIso);
    if (reward) {
      claimed = true;
      haptic.success();
    }
    return state;
  });
  return claimed;
}

export function rpgClaimDailyChest(chestId: string): boolean {
  let ok = false;
  rpgStore.set((prev) => {
    const res = claimDailyChest(prev, chestId);
    if (!res) return prev;
    ok = true;
    haptic.success();
    emitRpgEvent({
      kind: 'chest',
      title: '보물상자 개봉!',
      gold: res.gold,
      gems: res.gems,
      xp: res.xp,
      drops: res.drops,
    });
    return res.state;
  });
  return ok;
}

export function rpgCastSkill(skillId: string): BattleLogEntry | null {
  let entry: BattleLogEntry | null = null;
  rpgStore.set((prev) => {
    const { state, outcome } = castSkill(prev, skillId);
    if (!outcome.ok) {
      haptic.warning();
      return prev;
    }
    entry = outcome.battleEntry ?? null;
    haptic.success();
    emitRpgEvent({ kind: 'skill', outcome });
    return state;
  });
  return entry;
}

export function rpgConsumeBattleHits(): void {
  rpgStore.set(consumeUnseenBattleHits);
}

export function rpgHardResetCharacter(): void {
  haptic.medium();
  AsyncStorage.removeItem(LEGACY_RPG_STORAGE_KEY_V1).catch(() => {});
  rpgStore.set(() => hardResetRpgState(todayDateIso()));
}

export function rpgSelectClass(classId: RpgClassId): void {
  haptic.tap();
  rpgStore.set((prev) => selectClass(prev, classId));
}

export function rpgAllocateStat(key: StatKey): void {
  haptic.tap();
  rpgStore.set((prev) => allocateStat(prev, key));
}

export function rpgReviveAtTavern(): void {
  haptic.success();
  rpgStore.set(reviveAtTavern);
}

export function rpgToggleInnRest(): void {
  haptic.tap();
  rpgStore.set(toggleInnRest);
}

export function rpgHatchPet(species: PetSpeciesId, potion: PotionId): boolean {
  const todayIso = todayDateIso();
  let ok = false;
  rpgStore.set((prev) => {
    const res = hatchPet(prev, species, potion, todayIso);
    if (!res) return prev;
    ok = true;
    haptic.success();
    const pet = res.state.pets[res.petId];
    emitRpgEvent({
      kind: 'pet_evolve',
      petName: petDisplayName(pet),
      stageName: '새 펫 부화!',
      becameMount: false,
    });
    return res.state;
  });
  return ok;
}

export function rpgFeedPet(petId: string, foodId: FoodId): { growthAdded: number; favorite: boolean; evolved: boolean } | null {
  let summary: { growthAdded: number; favorite: boolean; evolved: boolean } | null = null;
  rpgStore.set((prev) => {
    const res = feedPet(prev, petId, foodId);
    if (!res) return prev;
    summary = { growthAdded: res.growthAdded, favorite: res.favorite, evolved: res.evolved };
    if (res.evolved) {
      haptic.success();
      emitRpgEvent({
        kind: 'pet_evolve',
        petName: petDisplayName(res.state.pets[petId]),
        stageName: PET_STAGE_NAMES[res.newStage],
        becameMount: res.becameMount,
      });
    } else {
      haptic.light();
    }
    return res.state;
  });
  return summary;
}

export function rpgEquipPet(petId: string | null): void {
  haptic.tap();
  rpgStore.set((prev) => equipPet(prev, petId));
}

export function rpgEquipMount(petId: string | null): void {
  haptic.tap();
  rpgStore.set((prev) => equipMount(prev, petId));
}

export function rpgStartAdventure(destinationId: string): boolean {
  let ok = false;
  rpgStore.set((prev) => {
    const next = startAdventure(prev, destinationId, Date.now());
    if (!next) return prev;
    ok = true;
    haptic.success();
    return next;
  });
  return ok;
}

export function rpgCompleteAdventure(): boolean {
  const todayIso = todayDateIso();
  let ok = false;
  rpgStore.set((prev) => {
    const res = completeAdventure(prev, Date.now(), todayIso);
    if (!res) return prev;
    ok = true;
    haptic.success();
    emitRpgEvent({
      kind: 'adventure_done',
      destinationName: res.entry.destinationName,
      emoji: res.entry.emoji,
      discovery: res.entry.discovery,
      gold: res.entry.gold,
      xp: res.entry.xp,
      drop: res.drop,
    });
    return res.state;
  });
  return ok;
}

export function rpgBuyOrEquip(itemId: string): boolean {
  let ok = false;
  rpgStore.set((prev) => {
    const next = prev.ownedEquipment.includes(itemId) ? equipItem(prev, itemId) : buyEquipment(prev, itemId);
    if (!next) {
      haptic.warning();
      return prev;
    }
    ok = true;
    haptic.success();
    return next;
  });
  return ok;
}

export function rpgBuyConsumable(id: ConsumableId): string | null {
  let label: string | null = null;
  rpgStore.set((prev) => {
    const res = buyConsumable(prev, id);
    if (!res) {
      haptic.warning();
      return prev;
    }
    label = res.label;
    haptic.success();
    return res.state;
  });
  return label;
}

export function rpgRollGacha(tier: 'gold' | 'gem'): boolean {
  let ok = false;
  rpgStore.set((prev) => {
    const { state, outcome } = rollGacha(prev, tier);
    if (!outcome.ok) {
      haptic.warning();
      return prev;
    }
    ok = true;
    haptic.success();
    emitRpgEvent({ kind: 'gacha', outcome });
    return state;
  });
  return ok;
}

export function rpgClaimCustomReward(rewardId: string): boolean {
  let ok = false;
  rpgStore.set((prev) => {
    const res = claimCustomReward(prev, rewardId);
    if (!res) {
      haptic.warning();
      return prev;
    }
    ok = true;
    haptic.success();
    emitRpgEvent({
      kind: 'custom_reward',
      title: res.reward.title,
      emoji: res.reward.emoji,
      costGold: res.reward.costGold,
    });
    return res.state;
  });
  return ok;
}

export function rpgAddCustomReward(title: string, costGold: number, emoji: string): void {
  haptic.tap();
  rpgStore.set((prev) => addCustomReward(prev, title, costGold, emoji));
}

export function rpgRemoveCustomReward(rewardId: string): void {
  haptic.tap();
  rpgStore.set((prev) => removeCustomReward(prev, rewardId));
}

export function rpgAddQuickHabit(input: { title: string; emoji?: string; positive: boolean; negative: boolean }): void {
  haptic.tap();
  rpgStore.set((prev) => addQuickHabit(prev, input));
}

export function rpgRemoveQuickHabit(habitId: string): void {
  haptic.tap();
  rpgStore.set((prev) => removeQuickHabit(prev, habitId));
}

export function rpgClaimAchievement(achId: string): { gold: number; gems: number; title: string } | null {
  let out: { gold: number; gems: number; title: string } | null = null;
  rpgStore.set((prev) => {
    const res = claimAchievement(prev, achId);
    if (!res) return prev;
    out = { gold: res.gold, gems: res.gems, title: res.title };
    haptic.success();
    return res.state;
  });
  return out;
}

export function rpgClaimMasteryTier(tier: number): { gold: number; gems: number; name: string } | null {
  let out: { gold: number; gems: number; name: string } | null = null;
  rpgStore.set((prev) => {
    const res = claimMasteryTier(prev, tier);
    if (!res) return prev;
    out = { gold: res.gold, gems: res.gems, name: res.name };
    haptic.success();
    return res.state;
  });
  return out;
}

export function rpgSetHeroName(name: string): void {
  const trimmed = name.trim();
  if (!trimmed) return;
  rpgStore.set((prev) => ({ ...prev, heroName: trimmed.slice(0, 16) }));
}
