// Pure RPG state & transitions for Dayframe Quest.
// Zero React Native imports — every formula and transition is deterministic when an `rng` function is passed.

import {
  ACHIEVEMENTS,
  ADVENTURE_DESTINATIONS,
  bossForIndex,
  CLASS_BY_ID,
  CONSUMABLES,
  type ConsumableId,
  type CustomReward,
  DAILY_CHESTS,
  DEFAULT_CUSTOM_REWARDS,
  DEFAULT_QUICK_HABITS,
  DESTINATION_BY_ID,
  EQUIPMENT,
  EQUIPMENT_BY_ID,
  type EquipmentSlot,
  FOOD_BY_ID,
  type FoodId,
  HATCHING_POTIONS,
  LOGIN_STREAK_REWARDS,
  MASTERY_RANKS,
  masteryRankForStars,
  PET_FOODS,
  PET_SPECIES,
  PET_STAGE_NAMES,
  PET_STAGE_THRESHOLDS,
  petKey,
  type PetSpeciesId,
  petStageForGrowth,
  POTION_BY_ID,
  type PotionId,
  type QuickHabit,
  type Rarity,
  type RpgClassId,
  SPECIES_BY_ID,
  type StatBonus,
  type StatKey,
} from './catalog.ts';

export type ActionSource = 'task' | 'habit' | 'focus' | 'diary' | 'mistake' | 'quick_habit';

export interface OwnedPet {
  species: PetSpeciesId;
  potion: PotionId;
  growth: number;
  hatchedAt: string;
}

export interface ActiveAdventure {
  destinationId: string;
  startedAtMs: number;
  endsAtMs: number;
  discovery: string;
}

export interface AdventureLogEntry {
  id: string;
  destinationId: string;
  destinationName: string;
  emoji: string;
  discovery: string;
  completedAt: string;
  gold: number;
  xp: number;
}

export interface DropItem {
  kind: 'egg' | 'potion' | 'food' | 'equipment' | 'shield';
  id: string;
  label: string;
  rarity: Rarity;
  count?: number;
}

/** Incremented when an update performs a one-time fresh Lv.1 character hard reset. */
export const RPG_RESET_EPOCH = 2;

export type BattleVfxStyle = 'slash' | 'magic' | 'shadow' | 'holy' | 'buff';

export interface BattleLogEntry {
  id: string;
  kind: 'attack' | 'skill_attack' | 'skill_buff' | 'boss_defeated';
  label: string;
  emoji: string;
  damage: number;
  heal?: number;
  isCrit: boolean;
  bossName: string;
  style: BattleVfxStyle;
  atMs: number;
}

export interface UndoRecord {
  token: string;
  /** Stable key linking this reward to a task or habit check-in step so any uncheck/reopen rolls it back. */
  entityKey?: string;
  source: ActionSource;
  xpDelta: number;
  goldDelta: number;
  mpDelta: number;
  hpHealed: number;
  bossDamage: number;
  bossIndexBefore: number;
  bossHpBefore: number;
  bossDefeatedCount: number;
  bossRewardXp: number;
  bossLootGold: number;
  bossLootGems: number;
  bossStarDelta: number;
  drops: DropItem[];
  energyDelta: number;
  adventureAcceleratedMinutes: number;
  dailyActionDelta: number;
  starDelta: number;
  wasCrit: boolean;
  doubleXpUsed: boolean;
  bossPowerUsed: boolean;
  comboBefore: number;
  levelBefore: number;
  xpBefore: number;
}

export interface RpgState {
  version: 1;
  resetEpoch: number;
  heroName: string;
  classId: RpgClassId;
  level: number;
  xp: number;
  hp: number;
  mp: number;
  gold: number;
  gems: number;
  statPoints: number;
  allocatedStats: StatBonus;
  fainted: boolean;
  innResting: boolean;
  streakShields: number;

  // Short-cycle combo & buffs
  combo: number;
  maxCombo: number;
  doubleXpCharges: number;
  bossPowerCharges: number;
  stealthWardActive: boolean;
  pityCounter: number;

  // Equipment
  ownedEquipment: string[];
  equipped: Record<EquipmentSlot, string>;

  // Pets & Hatchery
  eggs: Partial<Record<PetSpeciesId, number>>;
  potions: Partial<Record<PotionId, number>>;
  foods: Partial<Record<FoodId, number>>;
  pets: Record<string, OwnedPet>;
  activePetKey: string | null;
  activeMountKey: string | null;

  // Finch-style Pet Adventure
  adventureEnergy: number;
  activeAdventure: ActiveAdventure | null;
  adventureLogs: AdventureLogEntry[];

  // Boss Raid & Battle Arena
  bossIndex: number;
  bossHp: number;
  bossesDefeated: number;
  lastBossAttackReport: { date: string; missed: number; damage: number; shielded: boolean } | null;
  battleLog: BattleLogEntry[];
  unseenBattleHits: BattleLogEntry[];

  // Daily loops & long-term retention
  lastActiveDate: string;
  loginStreak: number;
  longestLoginStreak: number;
  loginClaimedDate: string | null;
  dailyActionsToday: number;
  claimedChestsToday: string[];
  diaryRewardDate: string | null;
  mistakeRewardDate: string | null;
  rewardedEntityKeysToday: string[];

  // Mastery & Achievements
  masteryStars: number;
  claimedMasteryTiers: number[];
  claimedAchievements: string[];

  // Lifetime counters
  totalActions: number;
  diaryRewards: number;
  focusRewards: number;
  gachaRolls: number;
  gachaPity: number;
  customRewardsClaimed: number;
  skillsCast: number;
  critsLanded: number;

  // User customizable Habitica lists
  customRewards: CustomReward[];
  quickHabits: QuickHabit[];

  // Persisted rollback log so unchecking tasks/habits always reclaims exact rewards
  undoLog: UndoRecord[];
}

export interface DerivedStats extends StatBonus {
  maxHp: number;
  maxMp: number;
  xpToNext: number;
  critChance: number;
  dropChance: number;
  bossDamageBase: number;
  xpMultiplier: number;
  goldMultiplier: number;
  damageMitigation: number;
}

export interface ActionRewardInput {
  source: ActionSource;
  title: string;
  todayIso: string;
  nowMs?: number;
  /** Optional key to prevent accidental double rewards for the same entity on the same day. */
  entityKey?: string;
  /** Priority 1 (highest) .. 4 (normal). */
  priority?: 1 | 2 | 3 | 4;
  overdue?: boolean;
  subtaskCount?: number;
  streak?: number;
  focusMinutes?: number;
  quickHabitId?: string;
}

export interface RewardOutcome {
  xpGained: number;
  goldGained: number;
  mpGained: number;
  hpHealed: number;
  bossDamage: number;
  energyGained: number;
  combo: number;
  isCrit: boolean;
  leveledUp: boolean;
  newLevel: number;
  bossDefeated: boolean;
  defeatedBossName?: string;
  bossLootGems?: number;
  bossLootGold?: number;
  drops: DropItem[];
  chestsUnlocked: number;
  adventureAcceleratedMinutes: number;
  adventureReady: boolean;
  undoToken: string;
  sourceLabel: string;
  title: string;
}

export interface BadHabitOutcome {
  damageTaken: number;
  shielded: boolean;
  fainted: boolean;
  habitTitle: string;
}

export interface SkillOutcome {
  ok: boolean;
  reason?: 'not_enough_mp' | 'unknown_skill';
  skillName: string;
  emoji: string;
  summary: string;
  bossDamage: number;
  bossDefeated: boolean;
  defeatedBossName?: string;
  xpGained: number;
  goldGained: number;
  hpHealed: number;
  leveledUp: boolean;
  newLevel: number;
  battleEntry?: BattleLogEntry;
}

export interface GachaOutcome {
  ok: boolean;
  reason?: 'not_enough_currency';
  rarity: Rarity;
  drop: DropItem;
  bonusGold: number;
  duplicateConverted: boolean;
}

export type Rng = () => number;
const defaultRng: Rng = () => Math.random();

/** Fast early levels (Lv1→2 is 45 XP = ~2 tasks!) with smooth long-term RPG curve. */
export function xpToNextLevel(level: number): number {
  const lv = Math.max(1, Math.floor(level));
  return Math.round(30 + lv * 15 + Math.pow(lv - 1, 1.45) * 10);
}

export function createInitialRpgState(todayIso = '2026-01-01'): RpgState {
  const firstBoss = bossForIndex(0);
  const starterPetKey = petKey('fox', 'sakura');
  const draft: RpgState = {
    version: 1,
    resetEpoch: RPG_RESET_EPOCH,
    heroName: '모험가',
    classId: 'warrior',
    level: 1,
    xp: 0,
    hp: 50,
    mp: 30,
    gold: 25,
    gems: 2,
    statPoints: 0,
    allocatedStats: { str: 0, int: 0, con: 0, per: 0 },
    fainted: false,
    innResting: false,
    streakShields: 1,
    combo: 0,
    maxCombo: 0,
    doubleXpCharges: 0,
    bossPowerCharges: 0,
    stealthWardActive: false,
    pityCounter: 0,
    ownedEquipment: ['w_wood_sword', 'a_tunic', 'h_none', 's_none', 'b_tavern'],
    equipped: {
      weapon: 'w_wood_sword',
      armor: 'a_tunic',
      head: 'h_none',
      shield: 's_none',
      backdrop: 'b_tavern',
    },
    eggs: { wolf: 1 },
    potions: { base: 1 },
    foods: { berry: 2, meat: 2 },
    pets: {
      [starterPetKey]: { species: 'fox', potion: 'sakura', growth: 12, hatchedAt: todayIso },
    },
    activePetKey: starterPetKey,
    activeMountKey: null,
    adventureEnergy: 20,
    activeAdventure: null,
    adventureLogs: [],
    bossIndex: 0,
    bossHp: firstBoss.maxHp,
    bossesDefeated: 0,
    lastBossAttackReport: null,
    battleLog: [],
    unseenBattleHits: [],
    lastActiveDate: todayIso,
    loginStreak: 1,
    longestLoginStreak: 1,
    loginClaimedDate: null,
    dailyActionsToday: 0,
    claimedChestsToday: [],
    diaryRewardDate: null,
    mistakeRewardDate: null,
    rewardedEntityKeysToday: [],
    masteryStars: 0,
    claimedMasteryTiers: [1],
    claimedAchievements: [],
    totalActions: 0,
    diaryRewards: 0,
    focusRewards: 0,
    gachaRolls: 0,
    gachaPity: 0,
    customRewardsClaimed: 0,
    skillsCast: 0,
    critsLanded: 0,
    customRewards: DEFAULT_CUSTOM_REWARDS.map((r) => ({ ...r })),
    quickHabits: DEFAULT_QUICK_HABITS.map((h) => ({ ...h })),
    undoLog: [],
  };
  const stats = computeStats(draft);
  return { ...draft, hp: stats.maxHp, mp: stats.maxMp };
}

export function computeStats(state: RpgState): DerivedStats {
  const cls = CLASS_BY_ID.get(state.classId) ?? CLASS_BY_ID.get('warrior')!;
  const stats: StatBonus = {
    str: 5 + cls.baseBonus.str + state.allocatedStats.str + Math.floor((state.level - 1) * 0.6),
    int: 5 + cls.baseBonus.int + state.allocatedStats.int + Math.floor((state.level - 1) * 0.6),
    con: 5 + cls.baseBonus.con + state.allocatedStats.con + Math.floor((state.level - 1) * 0.6),
    per: 5 + cls.baseBonus.per + state.allocatedStats.per + Math.floor((state.level - 1) * 0.6),
  };

  // Equipped gear bonuses
  for (const slot of ['weapon', 'armor', 'head', 'shield', 'backdrop'] as const) {
    const item = EQUIPMENT_BY_ID.get(state.equipped[slot]);
    if (!item) continue;
    stats.str += item.stats.str;
    stats.int += item.stats.int;
    stats.con += item.stats.con;
    stats.per += item.stats.per;
  }

  // Active companion pet aura (+1 to +4 depending on growth stage)
  if (state.activePetKey && state.pets[state.activePetKey]) {
    const pet = state.pets[state.activePetKey];
    const spec = SPECIES_BY_ID.get(pet.species);
    if (spec) {
      const stageBonus = 1 + petStageForGrowth(pet.growth);
      stats[spec.bonusStat] += stageBonus;
    }
  }
  // Active mount aura (+3 all-around or +4 primary stat)
  if (state.activeMountKey && state.pets[state.activeMountKey]) {
    const mount = state.pets[state.activeMountKey];
    const spec = SPECIES_BY_ID.get(mount.species);
    if (spec && petStageForGrowth(mount.growth) === 3) {
      stats[spec.bonusStat] += 4;
      stats.con += 2;
    }
  }

  const maxHp = 50 + (state.classId === 'healer' ? 15 : 0) + Math.floor(stats.con * 1.5);
  const maxMp = 30 + Math.floor(stats.int * 2.2);
  const critChance = Math.min(0.55, 0.1 + stats.per * 0.008 + (state.classId === 'rogue' ? 0.08 : 0));
  const dropChance = Math.min(0.75, 0.34 + stats.per * 0.007 + (state.classId === 'rogue' ? 0.1 : 0));
  const bossDamageBase = Math.round((12 + stats.str * 1.15) * (state.classId === 'warrior' ? 1.2 : 1));
  const xpMultiplier = (1 + stats.int * 0.015) * (state.classId === 'mage' ? 1.18 : 1);
  const goldMultiplier = (1 + stats.per * 0.015) * (state.classId === 'rogue' ? 1.22 : 1);
  const damageMitigation = Math.min(0.65, stats.con * 0.012 + (state.classId === 'warrior' ? 0.1 : 0));

  return {
    ...stats,
    maxHp,
    maxMp,
    xpToNext: xpToNextLevel(state.level),
    critChance,
    dropChance,
    bossDamageBase,
    xpMultiplier,
    goldMultiplier,
    damageMitigation,
  };
}

function addCount<K extends string>(map: Partial<Record<K, number>>, key: K, delta = 1): Partial<Record<K, number>> {
  return { ...map, [key]: Math.max(0, (map[key] ?? 0) + delta) };
}

function pickWeightedPotion(rng: Rng): PotionId {
  const total = HATCHING_POTIONS.reduce((sum, p) => sum + p.dropWeight, 0);
  let cursor = rng() * total;
  for (const potion of HATCHING_POTIONS) {
    cursor -= potion.dropWeight;
    if (cursor <= 0) return potion.id;
  }
  return 'base';
}

function pickRandomEgg(rng: Rng): PetSpeciesId {
  const roll = rng();
  const pool = roll < 0.55
    ? PET_SPECIES.filter((p) => p.rarity === 'common')
    : roll < 0.85
      ? PET_SPECIES.filter((p) => p.rarity === 'rare')
      : PET_SPECIES.filter((p) => p.rarity === 'epic' || p.rarity === 'legendary');
  return pool[Math.floor(rng() * pool.length) % pool.length].id;
}

function pickRandomFood(rng: Rng): FoodId {
  if (rng() < 0.12) return 'golden_apple';
  const basics = PET_FOODS.filter((f) => f.id !== 'golden_apple');
  return basics[Math.floor(rng() * basics.length) % basics.length].id;
}

function applyXpAndLevelUp(state: RpgState, gainedXp: number): { next: RpgState; leveledUp: boolean; levelsGained: number } {
  let level = state.level;
  let xp = state.xp + Math.max(0, gainedXp);
  let statPoints = state.statPoints;
  let gems = state.gems;
  let levelsGained = 0;

  while (xp >= xpToNextLevel(level)) {
    xp -= xpToNextLevel(level);
    level += 1;
    statPoints += 1;
    gems += 2;
    levelsGained += 1;
  }

  let next: RpgState = { ...state, level, xp, statPoints, gems };
  if (levelsGained > 0) {
    const stats = computeStats(next);
    next = { ...next, hp: stats.maxHp, mp: stats.maxMp, fainted: false };
  }
  return { next, leveledUp: levelsGained > 0, levelsGained };
}

function applyBossDamage(
  state: RpgState,
  damage: number,
  rng: Rng,
): {
  next: RpgState;
  bossDefeated: boolean;
  defeatedBossName?: string;
  bossLootGold?: number;
  bossLootGems?: number;
  bossDrops: DropItem[];
} {
  if (damage <= 0) return { next: state, bossDefeated: false, bossDrops: [] };
  const currentBoss = bossForIndex(state.bossIndex);
  const remaining = state.bossHp - damage;
  if (remaining > 0) {
    return { next: { ...state, bossHp: remaining }, bossDefeated: false, bossDrops: [] };
  }

  // Boss slain! Award huge loot & advance to next boss!
  const nextBossIndex = state.bossIndex + 1;
  const nextBoss = bossForIndex(nextBossIndex);
  const eggSpec = SPECIES_BY_ID.get(currentBoss.dropSpecies) ?? PET_SPECIES[0];
  const potionDef = POTION_BY_ID.get(currentBoss.dropPotion) ?? HATCHING_POTIONS[0];
  const bonusFood = pickRandomFood(rng);
  const foodDef = FOOD_BY_ID.get(bonusFood)!;

  let next: RpgState = {
    ...state,
    bossIndex: nextBossIndex,
    bossHp: nextBoss.maxHp,
    bossesDefeated: state.bossesDefeated + 1,
    gold: state.gold + currentBoss.rewardGold,
    gems: state.gems + currentBoss.rewardGems,
    masteryStars: state.masteryStars + 5,
    eggs: addCount(state.eggs, eggSpec.id, 1),
    potions: addCount(state.potions, potionDef.id, 1),
    foods: addCount(state.foods, bonusFood, 2),
  };

  const leveled = applyXpAndLevelUp(next, currentBoss.rewardXp);
  next = leveled.next;

  return {
    next,
    bossDefeated: true,
    defeatedBossName: currentBoss.name,
    bossLootGold: currentBoss.rewardGold,
    bossLootGems: currentBoss.rewardGems,
    bossDrops: [
      { kind: 'egg', id: eggSpec.id, label: eggSpec.eggName, rarity: eggSpec.rarity },
      { kind: 'potion', id: potionDef.id, label: `${potionDef.name} 포션`, rarity: potionDef.rarity },
      { kind: 'food', id: foodDef.id, label: `${foodDef.emoji} ${foodDef.name} ×2`, rarity: 'common', count: 2 },
    ],
  };
}

function sourceLabelOf(source: ActionSource): string {
  switch (source) {
    case 'task': return '퀘스트 완료';
    case 'habit': return '습관 체크인';
    case 'focus': return '집중 던전 클리어';
    case 'diary': return '현자의 생각일기';
    case 'mistake': return '성찰 실수노트';
    case 'quick_habit': return '즉시 습관 +';
  }
}

/**
 * Core reward trigger: called whenever the user completes a task, habit, focus session, diary, mistake note, or +quick habit.
 */
export function applyActionReward(
  state: RpgState,
  input: ActionRewardInput,
  rng: Rng = defaultRng,
): { state: RpgState; outcome: RewardOutcome } {
  const stats = computeStats(state);
  const faintedPenalty = state.fainted ? 0.5 : 1;

  // Base rewards tuned for crisp early gratification across every Dayframe feature.
  let baseXp = 16;
  let baseGold = 10;
  let baseMp = 4;
  let baseEnergy = 24;
  let baseBossMult = 1;

  if (input.source === 'task') {
    const priorityBonus = input.priority === 1 ? 1.55 : input.priority === 2 ? 1.3 : input.priority === 3 ? 1.12 : 1;
    const overdueBonus = input.overdue ? 1.4 : 1; // Habitica red-task slay bonus!
    const subtaskBonus = 1 + Math.min(0.6, (input.subtaskCount ?? 0) * 0.15);
    baseXp = Math.round(18 * priorityBonus * overdueBonus * subtaskBonus);
    baseGold = Math.round(11 * priorityBonus * overdueBonus * subtaskBonus);
    baseMp = 5;
    baseEnergy = 28;
    baseBossMult = priorityBonus * overdueBonus;
  } else if (input.source === 'habit') {
    const streakBonus = 1 + Math.min(1.0, (input.streak ?? 0) * 0.08);
    baseXp = Math.round(15 * streakBonus);
    baseGold = Math.round(10 * streakBonus);
    baseMp = 5;
    baseEnergy = 25;
    baseBossMult = streakBonus;
  } else if (input.source === 'focus') {
    const mins = Math.max(1, Math.min(180, input.focusMinutes ?? 25));
    const factor = Math.max(0.6, mins / 15);
    baseXp = Math.round(24 * factor);
    baseGold = Math.round(16 * factor);
    baseMp = Math.round(8 * Math.min(2.5, factor));
    baseEnergy = Math.min(60, Math.round(25 * factor));
    baseBossMult = 1.4 * Math.min(3, factor);
  } else if (input.source === 'diary') {
    baseXp = 34;
    baseGold = 22;
    baseMp = 14;
    baseEnergy = 32;
    baseBossMult = 1.25;
  } else if (input.source === 'mistake') {
    baseXp = 24;
    baseGold = 16;
    baseMp = 10;
    baseEnergy = 24;
    baseBossMult = 1.1;
  } else if (input.source === 'quick_habit') {
    baseXp = 10;
    baseGold = 7;
    baseMp = 3;
    baseEnergy = 16;
    baseBossMult = 0.75;
  }

  const nextCombo = Math.min(20, state.combo + 1);
  const comboMult = 1 + Math.min(1.0, (nextCombo - 1) * 0.1);
  const isCrit = rng() < stats.critChance;
  const critMult = isCrit ? 1.85 : 1;
  const doubleXpMult = state.doubleXpCharges > 0 ? 2 : 1;
  const bossPowerMult = state.bossPowerCharges > 0 ? 1.5 : 1;

  const xpGained = Math.max(4, Math.round(baseXp * stats.xpMultiplier * comboMult * critMult * doubleXpMult * faintedPenalty));
  const goldGained = Math.max(2, Math.round(baseGold * stats.goldMultiplier * comboMult * critMult * faintedPenalty));
  const mpGainRaw = Math.round(baseMp * (state.classId === 'mage' ? 1.3 : 1));
  const hpHealed = input.source === 'mistake' ? 10 : state.classId === 'healer' ? 3 : 0;
  const bossDamage = Math.max(4, Math.round(stats.bossDamageBase * baseBossMult * comboMult * critMult * bossPowerMult * faintedPenalty));
  const energyGained = Math.round(baseEnergy * (isCrit ? 1.3 : 1));

  // Variable-ratio Loot Drop with pity (guaranteed on every 2nd-3rd action so dopamine stays frequent!).
  let pity = state.pityCounter + 1;
  const forceDrop = state.totalActions === 1 || pity >= 3 || (input.source === 'focus' && (input.focusMinutes ?? 0) >= 15);
  const drops: DropItem[] = [];
  let eggs = state.eggs;
  let potions = state.potions;
  let foods = state.foods;

  if (forceDrop || rng() < stats.dropChance) {
    pity = 0;
    const roll = rng();
    if (roll < 0.56) {
      const fid = pickRandomFood(rng);
      const f = FOOD_BY_ID.get(fid)!;
      foods = addCount(foods, fid, 1);
      drops.push({ kind: 'food', id: fid, label: `${f.emoji} ${f.name}`, rarity: fid === 'golden_apple' ? 'epic' : 'common' });
    } else if (roll < 0.80) {
      const pid = pickWeightedPotion(rng);
      const p = POTION_BY_ID.get(pid)!;
      potions = addCount(potions, pid, 1);
      drops.push({ kind: 'potion', id: pid, label: `⚗️ ${p.name} 부화 포션`, rarity: p.rarity });
    } else {
      const sid = pickRandomEgg(rng);
      const s = SPECIES_BY_ID.get(sid)!;
      eggs = addCount(eggs, sid, 1);
      drops.push({ kind: 'egg', id: sid, label: `🥚 ${s.eggName}`, rarity: s.rarity });
    }
  }

  // Update quick habit counter/value if applicable
  const quickHabits = input.quickHabitId
    ? state.quickHabits.map((h) => (
      h.id === input.quickHabitId ? { ...h, upCount: h.upCount + 1, value: Math.min(20, h.value + 1) } : h
    ))
    : state.quickHabits;

  // Accelerate active Finch-style adventure by 35 minutes per completed action!
  let activeAdventure = state.activeAdventure;
  let adventureAcceleratedMinutes = 0;
  let adventureEnergy = state.adventureEnergy;
  if (activeAdventure) {
    adventureAcceleratedMinutes = 35;
    activeAdventure = {
      ...activeAdventure,
      endsAtMs: Math.max(input.nowMs ?? Date.now(), activeAdventure.endsAtMs - adventureAcceleratedMinutes * 60_000),
    };
  } else {
    adventureEnergy = Math.min(100, state.adventureEnergy + energyGained);
  }

  const nowMs = input.nowMs ?? Date.now();
  const nextDailyActions = state.dailyActionsToday + 1;
  const starGain = input.source === 'focus' || input.source === 'diary' ? 2 : 1;
  const undoToken = `u_${nowMs}_${Math.floor(rng() * 1e6)}`;
  const doubleXpUsed = state.doubleXpCharges > 0;
  const bossPowerUsed = state.bossPowerCharges > 0;
  const targetBoss = bossForIndex(state.bossIndex);

  let next: RpgState = {
    ...state,
    gold: state.gold + goldGained,
    mp: Math.min(stats.maxMp, state.mp + mpGainRaw),
    hp: Math.min(stats.maxHp, state.hp + hpHealed),
    combo: nextCombo,
    maxCombo: Math.max(state.maxCombo, nextCombo),
    doubleXpCharges: Math.max(0, state.doubleXpCharges - 1),
    bossPowerCharges: Math.max(0, state.bossPowerCharges - 1),
    pityCounter: pity,
    eggs,
    potions,
    foods,
    quickHabits,
    adventureEnergy,
    activeAdventure,
    dailyActionsToday: nextDailyActions,
    masteryStars: state.masteryStars + starGain,
    totalActions: state.totalActions + 1,
    diaryRewards: state.diaryRewards + (input.source === 'diary' || input.source === 'mistake' ? 1 : 0),
    focusRewards: state.focusRewards + (input.source === 'focus' ? 1 : 0),
    critsLanded: state.critsLanded + (isCrit ? 1 : 0),
    diaryRewardDate: input.source === 'diary' ? input.todayIso : state.diaryRewardDate,
    mistakeRewardDate: input.source === 'mistake' ? input.todayIso : state.mistakeRewardDate,
    rewardedEntityKeysToday: input.entityKey
      ? [...state.rewardedEntityKeysToday.slice(-160), input.entityKey]
      : state.rewardedEntityKeysToday,
  };

  const leveled = applyXpAndLevelUp(next, xpGained);
  next = leveled.next;

  const bossResult = applyBossDamage(next, bossDamage, rng);
  next = bossResult.next;
  const allDrops = [...drops, ...bossResult.bossDrops];

  const undoRecord: UndoRecord = {
    token: undoToken,
    entityKey: input.entityKey,
    source: input.source,
    xpDelta: xpGained,
    goldDelta: goldGained,
    mpDelta: mpGainRaw,
    hpHealed,
    bossDamage,
    bossIndexBefore: state.bossIndex,
    bossHpBefore: state.bossHp,
    bossDefeatedCount: bossResult.bossDefeated ? 1 : 0,
    bossRewardXp: bossResult.bossDefeated ? targetBoss.rewardXp : 0,
    bossLootGold: bossResult.bossLootGold ?? 0,
    bossLootGems: bossResult.bossLootGems ?? 0,
    bossStarDelta: bossResult.bossDefeated ? 5 : 0,
    drops: allDrops,
    energyDelta: activeAdventure ? 0 : adventureEnergy - state.adventureEnergy,
    adventureAcceleratedMinutes,
    dailyActionDelta: 1,
    starDelta: starGain,
    wasCrit: isCrit,
    doubleXpUsed,
    bossPowerUsed,
    comboBefore: state.combo,
    levelBefore: state.level,
    xpBefore: state.xp,
  };

  const attackStyle: BattleVfxStyle = state.classId === 'mage'
    ? 'magic'
    : state.classId === 'rogue'
      ? 'shadow'
      : state.classId === 'healer'
        ? 'holy'
        : 'slash';
  const attackEntry: BattleLogEntry = {
    id: undoToken,
    kind: 'attack',
    label: input.title,
    emoji: isCrit ? '💥' : (CLASS_BY_ID.get(state.classId)?.emoji ?? '⚔️'),
    damage: bossDamage,
    isCrit,
    bossName: targetBoss.name,
    style: attackStyle,
    atMs: nowMs,
  };
  const newBattleEntries: BattleLogEntry[] = [attackEntry];
  if (bossResult.bossDefeated) {
    newBattleEntries.push({
      id: `${undoToken}_ko`,
      kind: 'boss_defeated',
      label: `${targetBoss.name} 토벌!`,
      emoji: '🏆',
      damage: 0,
      isCrit: true,
      bossName: targetBoss.name,
      style: 'holy',
      atMs: nowMs + 1,
    });
  }

  next = {
    ...next,
    undoLog: [...state.undoLog.slice(-79), undoRecord],
    battleLog: [...state.battleLog, ...newBattleEntries].slice(-12),
    unseenBattleHits: [...state.unseenBattleHits, ...newBattleEntries].slice(-6),
  };

  const chestsUnlocked = DAILY_CHESTS.filter(
    (c) => nextDailyActions >= c.milestone && !next.claimedChestsToday.includes(c.id),
  ).length;

  return {
    state: next,
    outcome: {
      xpGained,
      goldGained,
      mpGained: mpGainRaw,
      hpHealed,
      bossDamage,
      energyGained: activeAdventure ? 0 : energyGained,
      combo: nextCombo,
      isCrit,
      leveledUp: leveled.leveledUp || next.level > state.level,
      newLevel: next.level,
      bossDefeated: bossResult.bossDefeated,
      defeatedBossName: bossResult.defeatedBossName,
      bossLootGems: bossResult.bossLootGems,
      bossLootGold: bossResult.bossLootGold,
      drops: allDrops,
      chestsUnlocked,
      adventureAcceleratedMinutes,
      adventureReady: !next.activeAdventure && next.adventureEnergy >= 100,
      undoToken,
      sourceLabel: sourceLabelOf(input.source),
      title: input.title,
    },
  };
}

function applyUndoRecordAt(state: RpgState, index: number): RpgState {
  if (index < 0 || index >= state.undoLog.length) return state;
  const record = state.undoLog[index];
  const nextUndo = state.undoLog.filter((_, i) => i !== index);

  const canRestoreSlainBoss = record.bossDefeatedCount > 0 && state.bossIndex === record.bossIndexBefore + record.bossDefeatedCount;
  const canRestoreDamagedBoss = record.bossDefeatedCount === 0 && state.bossIndex === record.bossIndexBefore;

  // Step XP and level back across level boundaries cleanly (supports both in-order and out-of-order undos).
  const xpToSubtract = Math.max(0, record.xpDelta) + (canRestoreSlainBoss ? Math.max(0, record.bossRewardXp) : 0);
  let nextLevel = state.level;
  let nextXp = state.xp - xpToSubtract;
  while (nextXp < 0 && nextLevel > 1) {
    nextLevel -= 1;
    nextXp += xpToNextLevel(nextLevel);
  }
  nextXp = Math.max(0, nextXp);

  const levelsDropped = Math.max(0, state.level - nextLevel);
  let nextStatPoints = state.statPoints - levelsDropped;
  const allocatedStats: StatBonus = { ...state.allocatedStats };
  if (nextStatPoints < 0) {
    let deficit = -nextStatPoints;
    nextStatPoints = 0;
    const keys: StatKey[] = ['str', 'int', 'con', 'per'];
    while (deficit > 0) {
      let bestKey: StatKey | null = null;
      let bestVal = 0;
      for (const k of keys) {
        if (allocatedStats[k] > bestVal) {
          bestVal = allocatedStats[k];
          bestKey = k;
        }
      }
      if (!bestKey) break;
      allocatedStats[bestKey] -= 1;
      deficit -= 1;
    }
  }

  // Revert item drops (eggs, potions, foods, shields) safely clamped at 0.
  let eggs = state.eggs;
  let potions = state.potions;
  let foods = state.foods;
  let streakShields = state.streakShields;
  for (const drop of record.drops) {
    const qty = Math.max(1, drop.count ?? 1);
    if (drop.kind === 'egg') eggs = addCount(eggs, drop.id as PetSpeciesId, -qty);
    else if (drop.kind === 'potion') potions = addCount(potions, drop.id as PotionId, -qty);
    else if (drop.kind === 'food') foods = addCount(foods, drop.id as FoodId, -qty);
    else if (drop.kind === 'shield') streakShields = Math.max(0, streakShields - qty);
  }

  // Restore boss HP / boss stage if applicable.
  let bossIndex = state.bossIndex;
  let bossHp = state.bossHp;
  let bossesDefeated = state.bossesDefeated;
  if (canRestoreSlainBoss) {
    bossIndex = record.bossIndexBefore;
    bossHp = record.bossHpBefore;
    bossesDefeated = Math.max(0, state.bossesDefeated - record.bossDefeatedCount);
  } else if (canRestoreDamagedBoss) {
    const cap = bossForIndex(state.bossIndex).maxHp;
    bossHp = Math.min(cap, state.bossHp + record.bossDamage);
  }

  // Revert active adventure time acceleration if still running.
  let activeAdventure = state.activeAdventure;
  if (activeAdventure && record.adventureAcceleratedMinutes > 0) {
    const dest = DESTINATION_BY_ID.get(activeAdventure.destinationId);
    const maxEnd = dest ? activeAdventure.startedAtMs + dest.durationMinutes * 60_000 : Number.MAX_SAFE_INTEGER;
    activeAdventure = {
      ...activeAdventure,
      endsAtMs: Math.min(maxEnd, activeAdventure.endsAtMs + record.adventureAcceleratedMinutes * 60_000),
    };
  }

  // Remove one matching entityKey so genuinely re-completing later earns fair rewards again.
  let rewardedEntityKeysToday = state.rewardedEntityKeysToday;
  if (record.entityKey) {
    const kIdx = rewardedEntityKeysToday.lastIndexOf(record.entityKey);
    if (kIdx >= 0) {
      rewardedEntityKeysToday = rewardedEntityKeysToday.filter((_, i) => i !== kIdx);
    }
  }

  const removeIds = new Set([record.token, `${record.token}_ko`]);
  const draft: RpgState = {
    ...state,
    level: nextLevel,
    xp: nextXp,
    statPoints: nextStatPoints,
    allocatedStats,
    gold: Math.max(0, state.gold - record.goldDelta - (canRestoreSlainBoss ? record.bossLootGold : 0)),
    gems: Math.max(0, state.gems - levelsDropped * 2 - (canRestoreSlainBoss ? record.bossLootGems : 0)),
    mp: Math.max(0, state.mp - record.mpDelta),
    streakShields,
    eggs,
    potions,
    foods,
    bossIndex,
    bossHp,
    bossesDefeated,
    adventureEnergy: Math.max(0, state.adventureEnergy - record.energyDelta),
    activeAdventure,
    dailyActionsToday: Math.max(0, state.dailyActionsToday - record.dailyActionDelta),
    masteryStars: Math.max(0, state.masteryStars - record.starDelta - (canRestoreSlainBoss ? record.bossStarDelta : 0)),
    totalActions: Math.max(0, state.totalActions - 1),
    critsLanded: Math.max(0, state.critsLanded - (record.wasCrit ? 1 : 0)),
    doubleXpCharges: state.doubleXpCharges + (record.doubleXpUsed ? 1 : 0),
    bossPowerCharges: state.bossPowerCharges + (record.bossPowerUsed ? 1 : 0),
    combo: index === state.undoLog.length - 1 ? record.comboBefore : Math.max(0, state.combo - 1),
    rewardedEntityKeysToday,
    battleLog: state.battleLog.filter((b) => !removeIds.has(b.id)),
    unseenBattleHits: state.unseenBattleHits.filter((b) => !removeIds.has(b.id)),
    undoLog: nextUndo,
  };

  const nextStats = computeStats(draft);
  return {
    ...draft,
    hp: state.fainted ? 0 : Math.min(nextStats.maxHp, Math.max(1, state.hp - record.hpHealed)),
    mp: Math.min(nextStats.maxMp, draft.mp),
  };
}

/** Cleanly reverts an action reward by its undo token (toast "실행 취소"). */
export function revertActionReward(state: RpgState, token: string): RpgState {
  const index = state.undoLog.findIndex((r) => r.token === token);
  if (index < 0) return state;
  return applyUndoRecordAt(state, index);
}

/** Reverts a task's RPG reward whenever it is reopened or unchecked from anywhere in the app. */
export function revertTaskRewards(state: RpgState, taskId: string, occurrenceDueAt?: string | null): RpgState {
  const exactWithOcc = occurrenceDueAt ? `task:${taskId}:${occurrenceDueAt}` : null;
  const exactSimple = `task:${taskId}`;
  const prefix = `task:${taskId}:`;

  for (let i = state.undoLog.length - 1; i >= 0; i--) {
    const key = state.undoLog[i].entityKey;
    if (!key) continue;
    if ((exactWithOcc && key === exactWithOcc) || key === exactSimple) {
      return applyUndoRecordAt(state, i);
    }
  }
  for (let i = state.undoLog.length - 1; i >= 0; i--) {
    const key = state.undoLog[i].entityKey;
    if (key && key.startsWith(prefix)) {
      return applyUndoRecordAt(state, i);
    }
  }
  return state;
}

/** Reverts every habit check-in step above `maxKeptStep` for `(habitId, dateIso)` when unchecked or decreased. */
export function revertHabitStepsAbove(
  state: RpgState,
  habitId: string,
  dateIso: string,
  maxKeptStep: number,
): RpgState {
  const prefix = `habit:${habitId}:${dateIso}:`;
  let next = state;
  for (let i = next.undoLog.length - 1; i >= 0; i--) {
    const key = next.undoLog[i].entityKey;
    if (!key || !key.startsWith(prefix)) continue;
    const step = Number(key.slice(prefix.length));
    if (Number.isFinite(step) && step > maxKeptStep) {
      next = applyUndoRecordAt(next, i);
    }
  }
  return next;
}

/** Marks queued boss battle hits as played once BattleScene begins animating them. */
export function consumeUnseenBattleHits(state: RpgState): RpgState {
  if (state.unseenBattleHits.length === 0) return state;
  return { ...state, unseenBattleHits: [] };
}

/** Hard resets the character back to a fresh Level 1 hero (keeps app tasks/habits/diary untouched). */
export function hardResetRpgState(todayIso: string): RpgState {
  return createInitialRpgState(todayIso);
}

/** Habitica bad habit (-) trigger: fair HP damage mitigated by CON & Armor; never wipes level or gear. */
export function applyBadHabit(state: RpgState, quickHabitId: string): { state: RpgState; outcome: BadHabitOutcome } {
  const target = state.quickHabits.find((h) => h.id === quickHabitId);
  const title = target?.title ?? '나쁜 습관';
  const quickHabits = state.quickHabits.map((h) => (
    h.id === quickHabitId ? { ...h, downCount: h.downCount + 1, value: Math.max(-10, h.value - 1) } : h
  ));

  if (state.innResting) {
    return {
      state: { ...state, quickHabits },
      outcome: { damageTaken: 0, shielded: true, fainted: state.fainted, habitTitle: title },
    };
  }

  const stats = computeStats(state);
  const rawDamage = 7;
  const damageTaken = Math.max(2, Math.round(rawDamage * (1 - stats.damageMitigation)));
  const nextHp = Math.max(0, state.hp - damageTaken);
  const fainted = nextHp === 0;

  return {
    state: {
      ...state,
      hp: nextHp,
      fainted,
      combo: 0,
      quickHabits,
    },
    outcome: { damageTaken, shielded: false, fainted, habitTitle: title },
  };
}

/**
 * Daily rollover (Cron): runs once when `todayIso > state.lastActiveDate`.
 * Awards login streak, resets daily chests/combo, and applies fair boss retaliation for missed dailies (capped!).
 */
export function runDailyReset(state: RpgState, todayIso: string, missedYesterdayCount = 0): RpgState {
  if (!todayIso || todayIso <= state.lastActiveDate) return state;

  const dayDiff = daysDiffIso(state.lastActiveDate, todayIso);
  const stats = computeStats(state);
  let streakShields = state.streakShields;
  let loginStreak = state.loginStreak;
  let shielded = false;

  if (dayDiff === 1) {
    loginStreak = state.loginStreak + 1;
  } else if (dayDiff > 1) {
    if (streakShields > 0 && !state.innResting) {
      streakShields -= 1;
      shielded = true;
      loginStreak = state.loginStreak + 1;
    } else if (!state.innResting) {
      loginStreak = 1;
    }
  }

  // Fair Boss retaliation for missed tasks/dailies (max 35% of maxHP so it motivates without rage-quitting!).
  let hp = state.hp;
  let fainted = state.fainted;
  let stealthWardActive = state.stealthWardActive;
  let bossReport: RpgState['lastBossAttackReport'] = null;

  if (missedYesterdayCount > 0 && !state.innResting) {
    if (stealthWardActive) {
      stealthWardActive = false;
      bossReport = { date: todayIso, missed: missedYesterdayCount, damage: 0, shielded: true };
    } else if (streakShields > 0 && missedYesterdayCount >= 3) {
      streakShields -= 1;
      bossReport = { date: todayIso, missed: missedYesterdayCount, damage: 0, shielded: true };
    } else {
      const boss = bossForIndex(state.bossIndex);
      const raw = missedYesterdayCount * boss.attackPower;
      const mitigated = Math.round(raw * (1 - stats.damageMitigation));
      const fairCap = Math.max(8, Math.round(stats.maxHp * 0.35));
      const damage = Math.min(fairCap, Math.max(2, mitigated));
      hp = Math.max(0, state.hp - damage);
      if (hp === 0) fainted = true;
      bossReport = { date: todayIso, missed: missedYesterdayCount, damage, shielded };
    }
  }

  // Regenerate MP nicely each morning
  const nextMp = Math.min(stats.maxMp, state.mp + Math.round(stats.maxMp * 0.4));

  return {
    ...state,
    hp,
    mp: nextMp,
    fainted,
    streakShields,
    stealthWardActive,
    combo: 0,
    lastActiveDate: todayIso,
    loginStreak,
    longestLoginStreak: Math.max(state.longestLoginStreak, loginStreak),
    dailyActionsToday: 0,
    claimedChestsToday: [],
    rewardedEntityKeysToday: [],
    lastBossAttackReport: bossReport,
  };
}

function daysDiffIso(a: string, b: string): number {
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return 1;
  return Math.max(0, Math.round((tb - ta) / 86_400_000));
}

export function claimLoginReward(state: RpgState, todayIso: string): { state: RpgState; reward: (typeof LOGIN_STREAK_REWARDS)[number] | null } {
  if (state.loginClaimedDate === todayIso) return { state, reward: null };
  const idx = ((state.loginStreak - 1) % LOGIN_STREAK_REWARDS.length + LOGIN_STREAK_REWARDS.length) % LOGIN_STREAK_REWARDS.length;
  const reward = LOGIN_STREAK_REWARDS[idx];
  let eggs = state.eggs;
  let potions = state.potions;
  let foods = state.foods;
  if (reward.egg) eggs = addCount(eggs, reward.egg, 1);
  if (reward.potion) potions = addCount(potions, reward.potion, 1);
  if (reward.food) foods = addCount(foods, reward.food, reward.foodCount ?? 1);
  return {
    state: {
      ...state,
      gold: state.gold + reward.gold,
      gems: state.gems + reward.gems,
      streakShields: state.streakShields + (reward.shields ?? 0),
      eggs,
      potions,
      foods,
      loginClaimedDate: todayIso,
      masteryStars: state.masteryStars + 1,
    },
    reward,
  };
}

export function claimDailyChest(
  state: RpgState,
  chestId: string,
  rng: Rng = defaultRng,
): { state: RpgState; drops: DropItem[]; gold: number; gems: number; xp: number } | null {
  const chest = DAILY_CHESTS.find((c) => c.id === chestId);
  if (!chest) return null;
  if (state.dailyActionsToday < chest.milestone || state.claimedChestsToday.includes(chest.id)) return null;

  let eggs = state.eggs;
  let potions = state.potions;
  let foods = state.foods;
  let shields = state.streakShields;
  const drops: DropItem[] = [];

  if (chest.guaranteedDrop === 'food') {
    const fid = pickRandomFood(rng);
    const f = FOOD_BY_ID.get(fid)!;
    foods = addCount(foods, fid, 2);
    drops.push({ kind: 'food', id: fid, label: `${f.emoji} ${f.name} ×2`, rarity: 'common', count: 2 });
  } else if (chest.guaranteedDrop === 'potion_or_egg') {
    if (rng() < 0.5) {
      const sid = pickRandomEgg(rng);
      const s = SPECIES_BY_ID.get(sid)!;
      eggs = addCount(eggs, sid, 1);
      drops.push({ kind: 'egg', id: sid, label: `🥚 ${s.eggName}`, rarity: s.rarity });
    } else {
      const pid = pickWeightedPotion(rng);
      const p = POTION_BY_ID.get(pid)!;
      potions = addCount(potions, pid, 1);
      drops.push({ kind: 'potion', id: pid, label: `⚗️ ${p.name} 부화 포션`, rarity: p.rarity });
    }
  } else if (chest.guaranteedDrop === 'rare_bundle') {
    const sid = pickRandomEgg(rng);
    const s = SPECIES_BY_ID.get(sid)!;
    eggs = addCount(eggs, sid, 1);
    foods = addCount(foods, 'golden_apple', 1);
    drops.push({ kind: 'egg', id: sid, label: `🥚 ${s.eggName}`, rarity: s.rarity });
    drops.push({ kind: 'food', id: 'golden_apple', label: '🍎 황금 사과', rarity: 'epic' });
  } else {
    const pid: PotionId = rng() < 0.5 ? 'galaxy' : 'golden';
    const p = POTION_BY_ID.get(pid)!;
    potions = addCount(potions, pid, 1);
    shields += 1;
    drops.push({ kind: 'potion', id: pid, label: `⚗️ ${p.name} 부화 포션`, rarity: p.rarity });
    drops.push({ kind: 'shield', id: 'streak_shield', label: '🛡️ 스트릭 보호막', rarity: 'epic' });
  }

  let next: RpgState = {
    ...state,
    gold: state.gold + chest.gold,
    gems: state.gems + chest.gems,
    streakShields: shields,
    eggs,
    potions,
    foods,
    claimedChestsToday: [...state.claimedChestsToday, chest.id],
    masteryStars: state.masteryStars + 2,
  };
  next = applyXpAndLevelUp(next, chest.xp).next;
  return { state: next, drops, gold: chest.gold, gems: chest.gems, xp: chest.xp };
}

/** Habitica Egg + Hatching Potion -> New Pixel Pet! */
export function hatchPet(
  state: RpgState,
  species: PetSpeciesId,
  potion: PotionId,
  todayIso: string,
): { state: RpgState; petId: string } | null {
  if ((state.eggs[species] ?? 0) < 1 || (state.potions[potion] ?? 0) < 1) return null;
  const id = petKey(species, potion);
  if (state.pets[id]) return null;
  const newPet: OwnedPet = { species, potion, growth: 0, hatchedAt: todayIso };
  return {
    state: {
      ...state,
      eggs: addCount(state.eggs, species, -1),
      potions: addCount(state.potions, potion, -1),
      pets: { ...state.pets, [id]: newPet },
      activePetKey: id,
      masteryStars: state.masteryStars + 3,
    },
    petId: id,
  };
}

/** Feed a pet; preferred food gives 2x growth! Reaching max growth evolves into a Legendary Mount! */
export function feedPet(
  state: RpgState,
  petId: string,
  foodId: FoodId,
): { state: RpgState; growthAdded: number; favorite: boolean; evolved: boolean; newStage: 0 | 1 | 2 | 3; becameMount: boolean } | null {
  const pet = state.pets[petId];
  const food = FOOD_BY_ID.get(foodId);
  if (!pet || !food) return null;
  if ((state.foods[foodId] ?? 0) < 1) return null;
  const prevStage = petStageForGrowth(pet.growth);
  if (prevStage >= 3) return null;

  const spec = SPECIES_BY_ID.get(pet.species);
  const favorite = !!food.universalFavorite || spec?.preferredFood === foodId;
  const growthAdded = favorite ? food.growthFavorite : food.growthBase;
  const nextGrowth = Math.min(PET_STAGE_THRESHOLDS[3], pet.growth + growthAdded);
  const newStage = petStageForGrowth(nextGrowth);
  const evolved = newStage > prevStage;
  const becameMount = newStage === 3 && prevStage < 3;

  const nextPet: OwnedPet = { ...pet, growth: nextGrowth };
  const next: RpgState = {
    ...state,
    foods: addCount(state.foods, foodId, -1),
    pets: { ...state.pets, [petId]: nextPet },
    activeMountKey: becameMount ? petId : state.activeMountKey,
    masteryStars: state.masteryStars + (becameMount ? 8 : evolved ? 3 : 0),
    gems: state.gems + (becameMount ? 4 : evolved ? 1 : 0),
  };

  return { state: next, growthAdded, favorite, evolved, newStage, becameMount };
}

export function equipPet(state: RpgState, petId: string | null): RpgState {
  if (petId !== null && !state.pets[petId]) return state;
  return { ...state, activePetKey: petId };
}

export function equipMount(state: RpgState, petId: string | null): RpgState {
  if (petId !== null) {
    const pet = state.pets[petId];
    if (!pet || petStageForGrowth(pet.growth) < 3) return state;
  }
  return { ...state, activeMountKey: petId };
}

/** Finch-style Pet Adventure: launch once energy hits 100! */
export function startAdventure(
  state: RpgState,
  destinationId: string,
  nowMs: number,
  rng: Rng = defaultRng,
): RpgState | null {
  if (state.activeAdventure || state.adventureEnergy < 100) return null;
  const dest = DESTINATION_BY_ID.get(destinationId) ?? ADVENTURE_DESTINATIONS[0];
  const discovery = dest.discoveries[Math.floor(rng() * dest.discoveries.length) % dest.discoveries.length];
  return {
    ...state,
    adventureEnergy: 0,
    activeAdventure: {
      destinationId: dest.id,
      startedAtMs: nowMs,
      endsAtMs: nowMs + dest.durationMinutes * 60_000,
      discovery,
    },
  };
}

export function completeAdventure(
  state: RpgState,
  nowMs: number,
  todayIso: string,
  rng: Rng = defaultRng,
): { state: RpgState; entry: AdventureLogEntry; drop: DropItem } | null {
  const adv = state.activeAdventure;
  if (!adv || nowMs < adv.endsAtMs) return null;
  const dest = DESTINATION_BY_ID.get(adv.destinationId) ?? ADVENTURE_DESTINATIONS[0];

  // Adventure always grants Gold, XP, active pet growth (+10), and a random loot item!
  const dropRoll = rng();
  let eggs = state.eggs;
  let potions = state.potions;
  let foods = state.foods;
  let drop: DropItem;

  if (dropRoll < 0.5) {
    const fid = pickRandomFood(rng);
    const f = FOOD_BY_ID.get(fid)!;
    foods = addCount(foods, fid, 2);
    drop = { kind: 'food', id: fid, label: `${f.emoji} ${f.name} ×2`, rarity: 'common', count: 2 };
  } else if (dropRoll < 0.8) {
    const pid = pickWeightedPotion(rng);
    const p = POTION_BY_ID.get(pid)!;
    potions = addCount(potions, pid, 1);
    drop = { kind: 'potion', id: pid, label: `⚗️ ${p.name} 부화 포션`, rarity: p.rarity };
  } else {
    const sid = pickRandomEgg(rng);
    const s = SPECIES_BY_ID.get(sid)!;
    eggs = addCount(eggs, sid, 1);
    drop = { kind: 'egg', id: sid, label: `🥚 ${s.eggName}`, rarity: s.rarity };
  }

  let pets = state.pets;
  if (state.activePetKey && pets[state.activePetKey]) {
    const cur = pets[state.activePetKey];
    pets = { ...pets, [state.activePetKey]: { ...cur, growth: Math.min(PET_STAGE_THRESHOLDS[3], cur.growth + 10) } };
  }

  const entry: AdventureLogEntry = {
    id: `adv_${nowMs}`,
    destinationId: dest.id,
    destinationName: dest.name,
    emoji: dest.emoji,
    discovery: adv.discovery,
    completedAt: todayIso,
    gold: dest.rewardGold,
    xp: dest.rewardXp,
  };

  let next: RpgState = {
    ...state,
    gold: state.gold + dest.rewardGold,
    gems: state.gems + 1,
    eggs,
    potions,
    foods,
    pets,
    activeAdventure: null,
    adventureLogs: [entry, ...state.adventureLogs.slice(0, 29)],
    masteryStars: state.masteryStars + 3,
  };
  next = applyXpAndLevelUp(next, dest.rewardXp).next;
  return { state: next, entry, drop };
}

export function buyEquipment(state: RpgState, itemId: string): RpgState | null {
  const item = EQUIPMENT_BY_ID.get(itemId);
  if (!item) return null;
  if (state.ownedEquipment.includes(itemId)) {
    return { ...state, equipped: { ...state.equipped, [item.slot]: itemId } };
  }
  if (state.gold < item.priceGold) return null;
  return {
    ...state,
    gold: state.gold - item.priceGold,
    ownedEquipment: [...state.ownedEquipment, itemId],
    equipped: { ...state.equipped, [item.slot]: itemId },
  };
}

export function equipItem(state: RpgState, itemId: string): RpgState {
  const item = EQUIPMENT_BY_ID.get(itemId);
  if (!item || !state.ownedEquipment.includes(itemId)) return state;
  return { ...state, equipped: { ...state.equipped, [item.slot]: itemId } };
}

export function buyConsumable(
  state: RpgState,
  consumableId: ConsumableId,
  rng: Rng = defaultRng,
): { state: RpgState; label: string } | null {
  const item = CONSUMABLES.find((c) => c.id === consumableId);
  if (!item || state.gold < item.priceGold) return null;
  const stats = computeStats(state);
  let next: RpgState = { ...state, gold: state.gold - item.priceGold };

  if (consumableId === 'hp_potion') {
    next = { ...next, hp: Math.min(stats.maxHp, state.hp + 30), fainted: false };
    return { state: next, label: 'HP +30 회복 완료!' };
  }
  if (consumableId === 'streak_shield') {
    next = { ...next, streakShields: state.streakShields + 1 };
    return { state: next, label: '🛡️ 스트릭 보호막 +1 획득!' };
  }
  if (consumableId === 'mystery_egg') {
    const sid = pickRandomEgg(rng);
    const s = SPECIES_BY_ID.get(sid)!;
    next = { ...next, eggs: addCount(state.eggs, sid, 1) };
    return { state: next, label: `🥚 ${s.eggName} 획득!` };
  }
  if (consumableId === 'mystery_potion') {
    const pid = pickWeightedPotion(rng);
    const p = POTION_BY_ID.get(pid)!;
    next = { ...next, potions: addCount(state.potions, pid, 1) };
    return { state: next, label: `⚗️ ${p.name} 부화 포션 획득!` };
  }
  next = { ...next, foods: addCount(state.foods, 'golden_apple', 1) };
  return { state: next, label: '🍎 황금 사과 획득!' };
}

/** Lucky Treasure Gacha: 40G (normal) or 5 Gems (mythic, guaranteed rare+ and high epic/legendary odds!) */
export function rollGacha(
  state: RpgState,
  tier: 'gold' | 'gem',
  rng: Rng = defaultRng,
): { state: RpgState; outcome: GachaOutcome } {
  const cost = tier === 'gold' ? 40 : 5;
  if (tier === 'gold' ? state.gold < cost : state.gems < cost) {
    return {
      state,
      outcome: {
        ok: false,
        reason: 'not_enough_currency',
        rarity: 'common',
        drop: { kind: 'food', id: 'berry', label: '', rarity: 'common' },
        bonusGold: 0,
        duplicateConverted: false,
      },
    };
  }

  let next: RpgState = {
    ...state,
    gold: tier === 'gold' ? state.gold - cost : state.gold,
    gems: tier === 'gem' ? state.gems - cost : state.gems,
    gachaRolls: state.gachaRolls + 1,
    gachaPity: state.gachaPity + 1,
  };

  // Determine rarity with soft pity (guaranteed Epic/Legendary every 5 rolls!)
  const pityHit = next.gachaPity >= 5;
  const r = rng();
  let rarity: Rarity;
  if (tier === 'gem') {
    rarity = pityHit || r < 0.25 ? 'legendary' : r < 0.65 ? 'epic' : 'rare';
  } else {
    rarity = pityHit ? (r < 0.35 ? 'legendary' : 'epic') : r < 0.08 ? 'legendary' : r < 0.28 ? 'epic' : r < 0.65 ? 'rare' : 'common';
  }
  if (rarity === 'epic' || rarity === 'legendary') next = { ...next, gachaPity: 0 };

  // Decide loot category: 50% equipment, 25% egg, 25% potion (or golden apple for common)
  const catRoll = rng();
  let drop: DropItem;
  let bonusGold = 0;
  let duplicateConverted = false;

  if (catRoll < 0.5) {
    const pool = EQUIPMENT.filter((e) => e.gachaPool && e.rarity === rarity);
    const fallback = EQUIPMENT.filter((e) => e.gachaPool);
    const chosen = (pool.length ? pool : fallback)[Math.floor(rng() * (pool.length || fallback.length)) % (pool.length || fallback.length)];
    if (next.ownedEquipment.includes(chosen.id)) {
      // Duplicate gear converts into generous Gold refund + Golden Apple!
      duplicateConverted = true;
      bonusGold = Math.max(25, Math.round(chosen.priceGold * 0.45));
      next = { ...next, gold: next.gold + bonusGold, foods: addCount(next.foods, 'golden_apple', 1) };
      drop = { kind: 'equipment', id: chosen.id, label: `${chosen.name} (중복 → +${bonusGold}G & 🍎)`, rarity: chosen.rarity };
    } else {
      next = { ...next, ownedEquipment: [...next.ownedEquipment, chosen.id] };
      drop = { kind: 'equipment', id: chosen.id, label: `✨ ${chosen.name}`, rarity: chosen.rarity };
    }
  } else if (catRoll < 0.78) {
    const pool = PET_SPECIES.filter((p) => p.rarity === rarity);
    const chosen = (pool.length ? pool : PET_SPECIES)[Math.floor(rng() * (pool.length || PET_SPECIES.length)) % (pool.length || PET_SPECIES.length)];
    next = { ...next, eggs: addCount(next.eggs, chosen.id, 1) };
    drop = { kind: 'egg', id: chosen.id, label: `🥚 ${chosen.eggName}`, rarity: chosen.rarity };
  } else {
    const pool = HATCHING_POTIONS.filter((p) => p.rarity === rarity);
    const chosen = (pool.length ? pool : HATCHING_POTIONS)[Math.floor(rng() * (pool.length || HATCHING_POTIONS.length)) % (pool.length || HATCHING_POTIONS.length)];
    next = { ...next, potions: addCount(next.potions, chosen.id, 1) };
    drop = { kind: 'potion', id: chosen.id, label: `⚗️ ${chosen.name} 부화 포션`, rarity: chosen.rarity };
  }

  return {
    state: next,
    outcome: { ok: true, rarity, drop, bonusGold, duplicateConverted },
  };
}

export function castSkill(state: RpgState, skillId: string, rng: Rng = defaultRng): { state: RpgState; outcome: SkillOutcome } {
  const cls = CLASS_BY_ID.get(state.classId);
  const skill = cls?.skills.find((s) => s.id === skillId);
  if (!skill) {
    return {
      state,
      outcome: {
        ok: false, reason: 'unknown_skill', skillName: '', emoji: '', summary: '',
        bossDamage: 0, bossDefeated: false, xpGained: 0, goldGained: 0, hpHealed: 0, leveledUp: false, newLevel: state.level,
      },
    };
  }
  if (state.mp < skill.mpCost) {
    return {
      state,
      outcome: {
        ok: false, reason: 'not_enough_mp', skillName: skill.name, emoji: skill.emoji, summary: '마나가 부족합니다.',
        bossDamage: 0, bossDefeated: false, xpGained: 0, goldGained: 0, hpHealed: 0, leveledUp: false, newLevel: state.level,
      },
    };
  }

  const stats = computeStats(state);
  let next: RpgState = { ...state, mp: state.mp - skill.mpCost, skillsCast: state.skillsCast + 1 };
  let bossDamage = 0;
  let xpGained = 0;
  let goldGained = 0;
  let hpHealed = 0;
  let summary = '';

  switch (skill.kind) {
    case 'boss_strike':
      bossDamage = Math.round(45 + stats.str * 1.8);
      summary = `보스에게 ${bossDamage} 필살 피해!`;
      break;
    case 'combo_boost':
      next = { ...next, combo: Math.min(20, next.combo + 2), maxCombo: Math.max(next.maxCombo, Math.min(20, next.combo + 2)), bossPowerCharges: next.bossPowerCharges + 3 };
      summary = '콤보 +2 & 다음 3회 보스 피해 1.5배!';
      break;
    case 'xp_burst':
      xpGained = Math.round(32 + stats.int * 1.1);
      bossDamage = Math.round(22 + stats.int * 0.8);
      summary = `+${xpGained} XP 폭발 & 보스 ${bossDamage} 화상 피해!`;
      break;
    case 'double_xp_buff':
      next = { ...next, doubleXpCharges: next.doubleXpCharges + 3 };
      summary = '다음 3회 완료 시 XP 2배 버프 발동!';
      break;
    case 'gold_steal':
      goldGained = Math.round(26 + stats.per * 1.2);
      bossDamage = Math.round(18 + stats.per * 0.7);
      next = { ...next, gold: next.gold + goldGained };
      summary = `보스에게서 +${goldGained}G 약탈 & ${bossDamage} 기습 피해!`;
      break;
    case 'stealth_ward':
      next = { ...next, stealthWardActive: true };
      summary = '그림자 은신 활성화! 다음 보스 반격 1회 무효화';
      break;
    case 'heal_hp':
      hpHealed = Math.min(stats.maxHp - next.hp, 25 + Math.round(stats.con * 0.5));
      next = { ...next, hp: Math.min(stats.maxHp, next.hp + 25 + Math.round(stats.con * 0.5)), fainted: false };
      summary = `HP +${Math.max(0, hpHealed)} 치유 & 탈진 회복!`;
      break;
    case 'shield_charge':
      next = { ...next, streakShields: next.streakShields + 1, adventureEnergy: Math.min(100, next.adventureEnergy + 25) };
      summary = '스트릭 보호막 +1 & 펫 탐험 에너지 +25!';
      break;
  }

  let leveledUp = false;
  if (xpGained > 0) {
    const lv = applyXpAndLevelUp(next, xpGained);
    next = lv.next;
    leveledUp = lv.leveledUp;
  }

  let bossDefeated = false;
  let defeatedBossName: string | undefined;
  const targetBoss = bossForIndex(state.bossIndex);
  if (bossDamage > 0) {
    const b = applyBossDamage(next, bossDamage, rng);
    next = b.next;
    bossDefeated = b.bossDefeated;
    defeatedBossName = b.defeatedBossName;
    if (next.level > state.level) leveledUp = true;
  }

  const nowMs = Date.now();
  const skillStyle: BattleVfxStyle = skill.kind === 'boss_strike'
    ? 'slash'
    : skill.kind === 'xp_burst'
      ? 'magic'
      : skill.kind === 'gold_steal'
        ? 'shadow'
        : skill.kind === 'heal_hp'
          ? 'holy'
          : 'buff';
  const battleEntry: BattleLogEntry = {
    id: `sk_${nowMs}_${Math.floor(rng() * 1e6)}`,
    kind: bossDamage > 0 ? 'skill_attack' : 'skill_buff',
    label: skill.name,
    emoji: skill.emoji,
    damage: bossDamage,
    heal: hpHealed > 0 ? hpHealed : undefined,
    isCrit: bossDamage >= 40,
    bossName: targetBoss.name,
    style: skillStyle,
    atMs: nowMs,
  };
  const addedLogs: BattleLogEntry[] = [battleEntry];
  if (bossDefeated) {
    addedLogs.push({
      id: `${battleEntry.id}_ko`,
      kind: 'boss_defeated',
      label: `${targetBoss.name} 토벌!`,
      emoji: '🏆',
      damage: 0,
      isCrit: true,
      bossName: targetBoss.name,
      style: 'holy',
      atMs: nowMs + 1,
    });
  }
  next = {
    ...next,
    battleLog: [...next.battleLog, ...addedLogs].slice(-12),
  };

  return {
    state: next,
    outcome: {
      ok: true,
      skillName: skill.name,
      emoji: skill.emoji,
      summary,
      bossDamage,
      bossDefeated,
      defeatedBossName,
      xpGained,
      goldGained,
      hpHealed,
      leveledUp,
      newLevel: next.level,
      battleEntry,
    },
  };
}

export function selectClass(state: RpgState, classId: RpgClassId): RpgState {
  if (!CLASS_BY_ID.has(classId)) return state;
  const next: RpgState = { ...state, classId };
  const stats = computeStats(next);
  return {
    ...next,
    hp: Math.min(stats.maxHp, next.hp),
    mp: Math.min(stats.maxMp, next.mp),
  };
}

export function allocateStat(state: RpgState, key: StatKey): RpgState {
  if (state.statPoints <= 0) return state;
  const next: RpgState = {
    ...state,
    statPoints: state.statPoints - 1,
    allocatedStats: { ...state.allocatedStats, [key]: state.allocatedStats[key] + 1 },
  };
  const stats = computeStats(next);
  return {
    ...next,
    hp: key === 'con' ? Math.min(stats.maxHp, next.hp + 2) : next.hp,
    mp: key === 'int' ? Math.min(stats.maxMp, next.mp + 2) : next.mp,
  };
}

/** Fair tavern revival: restores full HP, clears fainted status, NEVER drops levels or gear! */
export function reviveAtTavern(state: RpgState): RpgState {
  const stats = computeStats(state);
  const tip = Math.min(state.gold, 15);
  return {
    ...state,
    hp: stats.maxHp,
    fainted: false,
    gold: state.gold - tip,
  };
}

export function toggleInnRest(state: RpgState): RpgState {
  return { ...state, innResting: !state.innResting };
}

export function claimCustomReward(state: RpgState, rewardId: string): { state: RpgState; reward: CustomReward } | null {
  const reward = state.customRewards.find((r) => r.id === rewardId);
  if (!reward || state.gold < reward.costGold) return null;
  const updated = { ...reward, claimedCount: reward.claimedCount + 1 };
  return {
    state: {
      ...state,
      gold: state.gold - reward.costGold,
      customRewardsClaimed: state.customRewardsClaimed + 1,
      customRewards: state.customRewards.map((r) => (r.id === rewardId ? updated : r)),
    },
    reward: updated,
  };
}

export function addCustomReward(state: RpgState, title: string, costGold: number, emoji = '🎁'): RpgState {
  const trimmed = title.trim();
  if (!trimmed) return state;
  const item: CustomReward = {
    id: `rew_${Date.now()}_${Math.floor(Math.random() * 9999)}`,
    title: trimmed,
    costGold: Math.max(5, Math.min(9999, Math.round(costGold))),
    emoji: emoji.trim() || '🎁',
    claimedCount: 0,
  };
  return { ...state, customRewards: [item, ...state.customRewards] };
}

export function removeCustomReward(state: RpgState, rewardId: string): RpgState {
  return { ...state, customRewards: state.customRewards.filter((r) => r.id !== rewardId) };
}

export function addQuickHabit(state: RpgState, input: { title: string; emoji?: string; positive: boolean; negative: boolean }): RpgState {
  const trimmed = input.title.trim();
  if (!trimmed || (!input.positive && !input.negative)) return state;
  const item: QuickHabit = {
    id: `qh_${Date.now()}_${Math.floor(Math.random() * 9999)}`,
    title: trimmed,
    emoji: input.emoji?.trim() || '⚡',
    positive: input.positive,
    negative: input.negative,
    upCount: 0,
    downCount: 0,
    value: 0,
  };
  return { ...state, quickHabits: [...state.quickHabits, item] };
}

export function removeQuickHabit(state: RpgState, habitId: string): RpgState {
  return { ...state, quickHabits: state.quickHabits.filter((h) => h.id !== habitId) };
}

export function achievementProgress(state: RpgState, metric: (typeof ACHIEVEMENTS)[number]['metric']): number {
  switch (metric) {
    case 'totalActions': return state.totalActions;
    case 'maxCombo': return state.maxCombo;
    case 'level': return state.level;
    case 'bossesDefeated': return state.bossesDefeated;
    case 'petsOwned': return Object.keys(state.pets).length;
    case 'mountsOwned': return Object.values(state.pets).filter((p) => petStageForGrowth(p.growth) === 3).length;
    case 'adventuresDone': return state.adventureLogs.length;
    case 'loginStreak': return state.longestLoginStreak;
    case 'diaryRewards': return state.diaryRewards;
    case 'focusRewards': return state.focusRewards;
    case 'gachaRolls': return state.gachaRolls;
    case 'customRewardsClaimed': return state.customRewardsClaimed;
    case 'skillsCast': return state.skillsCast;
    case 'critsLanded': return state.critsLanded;
  }
}

export function claimAchievement(state: RpgState, achId: string): { state: RpgState; gold: number; gems: number; title: string } | null {
  const ach = ACHIEVEMENTS.find((a) => a.id === achId);
  if (!ach || state.claimedAchievements.includes(achId)) return null;
  if (achievementProgress(state, ach.metric) < ach.target) return null;
  return {
    state: {
      ...state,
      gold: state.gold + ach.rewardGold,
      gems: state.gems + ach.rewardGems,
      masteryStars: state.masteryStars + 4,
      claimedAchievements: [...state.claimedAchievements, achId],
    },
    gold: ach.rewardGold,
    gems: ach.rewardGems,
    title: ach.title,
  };
}

export function claimMasteryTier(state: RpgState, tier: number): { state: RpgState; gold: number; gems: number; name: string } | null {
  const rank = MASTERY_RANKS.find((r) => r.tier === tier);
  if (!rank || state.claimedMasteryTiers.includes(tier) || state.masteryStars < rank.minStars) return null;
  return {
    state: {
      ...state,
      gold: state.gold + rank.rewardGold,
      gems: state.gems + rank.rewardGems,
      claimedMasteryTiers: [...state.claimedMasteryTiers, tier],
    },
    gold: rank.rewardGold,
    gems: rank.rewardGems,
    name: rank.name,
  };
}

export function claimableNotificationsCount(state: RpgState, todayIso: string, nowMs: number): number {
  let count = 0;
  if (state.loginClaimedDate !== todayIso) count += 1;
  count += DAILY_CHESTS.filter((c) => state.dailyActionsToday >= c.milestone && !state.claimedChestsToday.includes(c.id)).length;
  if (!state.activeAdventure && state.adventureEnergy >= 100) count += 1;
  if (state.activeAdventure && nowMs >= state.activeAdventure.endsAtMs) count += 1;
  count += ACHIEVEMENTS.filter(
    (a) => !state.claimedAchievements.includes(a.id) && achievementProgress(state, a.metric) >= a.target,
  ).length;
  const rank = masteryRankForStars(state.masteryStars);
  for (const r of MASTERY_RANKS) {
    if (r.tier <= rank.tier && !state.claimedMasteryTiers.includes(r.tier)) count += 1;
  }
  return count;
}

export function petDisplayName(pet: OwnedPet): string {
  const spec = SPECIES_BY_ID.get(pet.species);
  const pot = POTION_BY_ID.get(pet.potion);
  const stage = PET_STAGE_NAMES[petStageForGrowth(pet.growth)];
  const prefix = pot && pot.id !== 'base' ? `${pot.name} ` : '';
  return `${prefix}${spec?.name ?? pet.species} (${stage})`;
}

/** Parses persisted JSON safely, upgrading missing fields with sane defaults. */
export function parseRpgState(raw: string): RpgState {
  const parsed = JSON.parse(raw) as Partial<RpgState> | null;
  const base = createInitialRpgState();
  if (!parsed || typeof parsed !== 'object') return base;
  // One-time hard reset to Level 1 when upgrading from a pre-epoch save (e.g. v2.0.0 -> v2.0.1).
  if (parsed.resetEpoch !== RPG_RESET_EPOCH) return base;

  const num = (v: unknown, fb: number, min = 0) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, v) : fb);
  const str = (v: unknown, fb: string) => (typeof v === 'string' && v.length > 0 ? v : fb);
  const bool = (v: unknown, fb: boolean) => (typeof v === 'boolean' ? v : fb);

  const classId: RpgClassId = typeof parsed.classId === 'string' && CLASS_BY_ID.has(parsed.classId as RpgClassId)
    ? (parsed.classId as RpgClassId)
    : base.classId;

  const ownedEquipment = Array.isArray(parsed.ownedEquipment)
    ? [...new Set([...base.ownedEquipment, ...parsed.ownedEquipment.filter((id): id is string => typeof id === 'string' && EQUIPMENT_BY_ID.has(id))])]
    : base.ownedEquipment;

  const rawEquipped = parsed.equipped && typeof parsed.equipped === 'object' ? parsed.equipped : base.equipped;
  const pickEquip = (slot: EquipmentSlot): string => {
    const id = (rawEquipped as Record<string, unknown>)[slot];
    return typeof id === 'string' && ownedEquipment.includes(id) && EQUIPMENT_BY_ID.get(id)?.slot === slot
      ? id
      : base.equipped[slot];
  };

  const pets: Record<string, OwnedPet> = {};
  if (parsed.pets && typeof parsed.pets === 'object') {
    for (const [k, v] of Object.entries(parsed.pets)) {
      if (!v || typeof v !== 'object') continue;
      const p = v as Partial<OwnedPet>;
      if (typeof p.species === 'string' && SPECIES_BY_ID.has(p.species as PetSpeciesId)
        && typeof p.potion === 'string' && POTION_BY_ID.has(p.potion as PotionId)) {
        pets[k] = {
          species: p.species as PetSpeciesId,
          potion: p.potion as PotionId,
          growth: num(p.growth, 0),
          hatchedAt: str(p.hatchedAt, base.lastActiveDate),
        };
      }
    }
  } else {
    Object.assign(pets, base.pets);
  }

  const rawAlloc = parsed.allocatedStats && typeof parsed.allocatedStats === 'object' ? parsed.allocatedStats : base.allocatedStats;
  const allocatedStats: StatBonus = {
    str: num((rawAlloc as Partial<StatBonus>).str, 0),
    int: num((rawAlloc as Partial<StatBonus>).int, 0),
    con: num((rawAlloc as Partial<StatBonus>).con, 0),
    per: num((rawAlloc as Partial<StatBonus>).per, 0),
  };

  const bossIndex = Math.floor(num(parsed.bossIndex, 0));
  const currentBoss = bossForIndex(bossIndex);

  const parseBattleEntries = (items: unknown, limit: number): BattleLogEntry[] => {
    if (!Array.isArray(items)) return [];
    const out: BattleLogEntry[] = [];
    for (const rawItem of items.slice(-limit)) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const b = rawItem as Partial<BattleLogEntry>;
      if (typeof b.id !== 'string' || typeof b.label !== 'string') continue;
      out.push({
        id: b.id,
        kind: b.kind === 'skill_attack' || b.kind === 'skill_buff' || b.kind === 'boss_defeated' ? b.kind : 'attack',
        label: b.label,
        emoji: typeof b.emoji === 'string' ? b.emoji : '⚔️',
        damage: Math.floor(num(b.damage, 0)),
        heal: typeof b.heal === 'number' && Number.isFinite(b.heal) ? Math.max(0, Math.floor(b.heal)) : undefined,
        isCrit: bool(b.isCrit, false),
        bossName: typeof b.bossName === 'string' ? b.bossName : currentBoss.name,
        style: b.style === 'magic' || b.style === 'shadow' || b.style === 'holy' || b.style === 'buff' ? b.style : 'slash',
        atMs: num(b.atMs, 0),
      });
    }
    return out;
  };

  const parseUndoLog = (items: unknown): UndoRecord[] => {
    if (!Array.isArray(items)) return [];
    const out: UndoRecord[] = [];
    for (const rawItem of items.slice(-80)) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const r = rawItem as Partial<UndoRecord>;
      if (typeof r.token !== 'string' || !r.token) continue;
      out.push({
        token: r.token,
        entityKey: typeof r.entityKey === 'string' ? r.entityKey : undefined,
        source: r.source ?? 'task',
        xpDelta: Math.floor(num(r.xpDelta, 0)),
        goldDelta: Math.floor(num(r.goldDelta, 0)),
        mpDelta: Math.floor(num(r.mpDelta, 0)),
        hpHealed: Math.floor(num(r.hpHealed, 0)),
        bossDamage: Math.floor(num(r.bossDamage, 0)),
        bossIndexBefore: Math.floor(num(r.bossIndexBefore, 0)),
        bossHpBefore: Math.max(1, Math.floor(num(r.bossHpBefore, 1, 1))),
        bossDefeatedCount: Math.floor(num(r.bossDefeatedCount, 0)),
        bossRewardXp: Math.floor(num(r.bossRewardXp, 0)),
        bossLootGold: Math.floor(num(r.bossLootGold, 0)),
        bossLootGems: Math.floor(num(r.bossLootGems, 0)),
        bossStarDelta: Math.floor(num(r.bossStarDelta, 0)),
        drops: Array.isArray(r.drops) ? r.drops.filter((d): d is DropItem => !!d && typeof d === 'object' && typeof d.id === 'string') : [],
        energyDelta: Math.floor(num(r.energyDelta, 0)),
        adventureAcceleratedMinutes: Math.floor(num(r.adventureAcceleratedMinutes, 0)),
        dailyActionDelta: Math.floor(num(r.dailyActionDelta, 0)),
        starDelta: Math.floor(num(r.starDelta, 0)),
        wasCrit: bool(r.wasCrit, false),
        doubleXpUsed: bool(r.doubleXpUsed, false),
        bossPowerUsed: bool(r.bossPowerUsed, false),
        comboBefore: Math.floor(num(r.comboBefore, 0)),
        levelBefore: Math.max(1, Math.floor(num(r.levelBefore, 1, 1))),
        xpBefore: Math.floor(num(r.xpBefore, 0)),
      });
    }
    return out;
  };

  return {
    ...base,
    resetEpoch: RPG_RESET_EPOCH,
    heroName: str(parsed.heroName, base.heroName),
    classId,
    level: Math.max(1, Math.floor(num(parsed.level, 1, 1))),
    xp: num(parsed.xp, 0),
    hp: num(parsed.hp, base.hp),
    mp: num(parsed.mp, base.mp),
    gold: num(parsed.gold, base.gold),
    gems: num(parsed.gems, base.gems),
    statPoints: Math.floor(num(parsed.statPoints, 0)),
    allocatedStats,
    fainted: bool(parsed.fainted, false),
    innResting: bool(parsed.innResting, false),
    streakShields: Math.floor(num(parsed.streakShields, base.streakShields)),
    combo: Math.floor(num(parsed.combo, 0)),
    maxCombo: Math.floor(num(parsed.maxCombo, 0)),
    doubleXpCharges: Math.floor(num(parsed.doubleXpCharges, 0)),
    bossPowerCharges: Math.floor(num(parsed.bossPowerCharges, 0)),
    stealthWardActive: bool(parsed.stealthWardActive, false),
    pityCounter: Math.floor(num(parsed.pityCounter, 0)),
    ownedEquipment,
    equipped: {
      weapon: pickEquip('weapon'),
      armor: pickEquip('armor'),
      head: pickEquip('head'),
      shield: pickEquip('shield'),
      backdrop: pickEquip('backdrop'),
    },
    eggs: parsed.eggs && typeof parsed.eggs === 'object' ? (parsed.eggs as RpgState['eggs']) : base.eggs,
    potions: parsed.potions && typeof parsed.potions === 'object' ? (parsed.potions as RpgState['potions']) : base.potions,
    foods: parsed.foods && typeof parsed.foods === 'object' ? (parsed.foods as RpgState['foods']) : base.foods,
    pets,
    activePetKey: typeof parsed.activePetKey === 'string' && pets[parsed.activePetKey]
      ? parsed.activePetKey
      : Object.keys(pets)[0] ?? null,
    activeMountKey: typeof parsed.activeMountKey === 'string' && pets[parsed.activeMountKey]
      && petStageForGrowth(pets[parsed.activeMountKey].growth) === 3
      ? parsed.activeMountKey
      : null,
    adventureEnergy: Math.min(100, Math.floor(num(parsed.adventureEnergy, base.adventureEnergy))),
    activeAdventure: parsed.activeAdventure && typeof parsed.activeAdventure === 'object'
      && typeof parsed.activeAdventure.destinationId === 'string'
      && typeof parsed.activeAdventure.endsAtMs === 'number'
      ? parsed.activeAdventure
      : null,
    adventureLogs: Array.isArray(parsed.adventureLogs) ? parsed.adventureLogs.slice(0, 30) : [],
    bossIndex,
    bossHp: Math.min(currentBoss.maxHp, Math.max(1, Math.floor(num(parsed.bossHp, currentBoss.maxHp, 1)))),
    bossesDefeated: Math.floor(num(parsed.bossesDefeated, 0)),
    lastBossAttackReport: parsed.lastBossAttackReport && typeof parsed.lastBossAttackReport === 'object'
      ? parsed.lastBossAttackReport
      : null,
    battleLog: parseBattleEntries(parsed.battleLog, 12),
    unseenBattleHits: parseBattleEntries(parsed.unseenBattleHits, 6),
    lastActiveDate: str(parsed.lastActiveDate, base.lastActiveDate),
    loginStreak: Math.max(1, Math.floor(num(parsed.loginStreak, 1, 1))),
    longestLoginStreak: Math.max(1, Math.floor(num(parsed.longestLoginStreak, 1, 1))),
    loginClaimedDate: typeof parsed.loginClaimedDate === 'string' ? parsed.loginClaimedDate : null,
    dailyActionsToday: Math.floor(num(parsed.dailyActionsToday, 0)),
    claimedChestsToday: Array.isArray(parsed.claimedChestsToday)
      ? parsed.claimedChestsToday.filter((id): id is string => typeof id === 'string')
      : [],
    diaryRewardDate: typeof parsed.diaryRewardDate === 'string' ? parsed.diaryRewardDate : null,
    mistakeRewardDate: typeof parsed.mistakeRewardDate === 'string' ? parsed.mistakeRewardDate : null,
    rewardedEntityKeysToday: Array.isArray(parsed.rewardedEntityKeysToday)
      ? parsed.rewardedEntityKeysToday.filter((id): id is string => typeof id === 'string').slice(-160)
      : [],
    masteryStars: Math.floor(num(parsed.masteryStars, 0)),
    claimedMasteryTiers: Array.isArray(parsed.claimedMasteryTiers)
      ? parsed.claimedMasteryTiers.filter((t): t is number => typeof t === 'number')
      : [1],
    claimedAchievements: Array.isArray(parsed.claimedAchievements)
      ? parsed.claimedAchievements.filter((id): id is string => typeof id === 'string')
      : [],
    totalActions: Math.floor(num(parsed.totalActions, 0)),
    diaryRewards: Math.floor(num(parsed.diaryRewards, 0)),
    focusRewards: Math.floor(num(parsed.focusRewards, 0)),
    gachaRolls: Math.floor(num(parsed.gachaRolls, 0)),
    gachaPity: Math.floor(num(parsed.gachaPity, 0)),
    customRewardsClaimed: Math.floor(num(parsed.customRewardsClaimed, 0)),
    skillsCast: Math.floor(num(parsed.skillsCast, 0)),
    critsLanded: Math.floor(num(parsed.critsLanded, 0)),
    customRewards: Array.isArray(parsed.customRewards) ? parsed.customRewards : base.customRewards,
    quickHabits: Array.isArray(parsed.quickHabits) ? parsed.quickHabits : base.quickHabits,
    undoLog: parseUndoLog(parsed.undoLog),
  };
}

/** Keeps whichever state has more progress when hydrating after an early cold-start action. */
export function mergeRpgStates(stored: RpgState, current: RpgState): RpgState {
  if (current.totalActions > stored.totalActions) return current;
  return stored;
}
