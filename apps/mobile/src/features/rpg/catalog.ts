// Pure RPG data catalogs for Dayframe Quest (Habitica RPG + Pet Evolution/Adventure + Boss Raid + Gacha).
// Free of React Native imports so node:test can test every formula and catalog invariant directly.

export type RpgClassId = 'warrior' | 'mage' | 'rogue' | 'healer';
export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';
export type EquipmentSlot = 'weapon' | 'armor' | 'head' | 'shield' | 'backdrop';
export type PetSpeciesId = 'wolf' | 'dragon' | 'fox' | 'cat' | 'panda' | 'owl' | 'unicorn' | 'slime';
export type PotionId = 'base' | 'golden' | 'sakura' | 'galaxy' | 'emerald' | 'ember';
export type FoodId = 'meat' | 'berry' | 'fish' | 'bamboo' | 'star' | 'golden_apple';
export type StatKey = 'str' | 'int' | 'con' | 'per';

export interface StatBonus {
  str: number;
  int: number;
  con: number;
  per: number;
}

export interface ClassSkill {
  id: string;
  name: string;
  emoji: string;
  mpCost: number;
  summary: string;
  kind: 'boss_strike' | 'combo_boost' | 'xp_burst' | 'double_xp_buff' | 'gold_steal' | 'stealth_ward' | 'heal_hp' | 'shield_charge';
}

export interface RpgClassDef {
  id: RpgClassId;
  name: string;
  title: string;
  emoji: string;
  summary: string;
  passive: string;
  baseBonus: StatBonus;
  skills: readonly [ClassSkill, ClassSkill];
}

export interface EquipmentDef {
  id: string;
  slot: EquipmentSlot;
  name: string;
  rarity: Rarity;
  priceGold: number;
  stats: StatBonus;
  flavor: string;
  gachaPool?: boolean;
}

export interface PetSpeciesDef {
  id: PetSpeciesId;
  name: string;
  eggName: string;
  preferredFood: FoodId;
  trait: string;
  rarity: Rarity;
  bonusStat: StatKey;
}

export interface HatchingPotionDef {
  id: PotionId;
  name: string;
  rarity: Rarity;
  priceGold: number;
  dropWeight: number;
}

export interface FoodDef {
  id: FoodId;
  name: string;
  emoji: string;
  growthBase: number;
  growthFavorite: number;
  universalFavorite?: boolean;
  priceGold: number;
}

export interface BossDef {
  id: string;
  stage: number;
  name: string;
  subtitle: string;
  maxHp: number;
  attackPower: number;
  rewardGold: number;
  rewardGems: number;
  rewardXp: number;
  dropSpecies: PetSpeciesId;
  dropPotion: PotionId;
}

export interface AdventureDestinationDef {
  id: string;
  name: string;
  emoji: string;
  durationMinutes: number;
  rewardGold: number;
  rewardXp: number;
  discoveries: readonly string[];
}

export interface DailyChestDef {
  id: string;
  milestone: number;
  name: string;
  rarity: Rarity;
  gold: number;
  gems: number;
  xp: number;
  guaranteedDrop: 'food' | 'potion_or_egg' | 'rare_bundle' | 'legend_bundle';
}

export interface LoginStreakRewardDef {
  day: number;
  label: string;
  gold: number;
  gems: number;
  food?: FoodId;
  foodCount?: number;
  egg?: PetSpeciesId;
  potion?: PotionId;
  shields?: number;
}

export interface MasteryRankDef {
  tier: number;
  name: string;
  minStars: number;
  rewardGems: number;
  rewardGold: number;
  badge: string;
}

export interface AchievementDef {
  id: string;
  title: string;
  desc: string;
  target: number;
  metric:
    | 'totalActions'
    | 'maxCombo'
    | 'level'
    | 'bossesDefeated'
    | 'petsOwned'
    | 'mountsOwned'
    | 'adventuresDone'
    | 'loginStreak'
    | 'diaryRewards'
    | 'focusRewards'
    | 'gachaRolls'
    | 'customRewardsClaimed'
    | 'skillsCast'
    | 'critsLanded';
  rewardGold: number;
  rewardGems: number;
}

export interface CustomReward {
  id: string;
  title: string;
  costGold: number;
  emoji: string;
  claimedCount: number;
}

export interface QuickHabit {
  id: string;
  title: string;
  emoji: string;
  positive: boolean;
  negative: boolean;
  upCount: number;
  downCount: number;
  /** Habitica-style task value (-10..+20): shifts color from red to blue as you master it. */
  value: number;
}

export const RARITY_LABELS: Record<Rarity, string> = {
  common: '일반',
  rare: '희귀',
  epic: '영웅',
  legendary: '전설',
};

export const SLOT_LABELS: Record<EquipmentSlot, string> = {
  weapon: '무기',
  armor: '갑옷',
  head: '투구',
  shield: '방패',
  backdrop: '배경',
};

export const PET_STAGE_NAMES = ['아기', '성장', '성체', '전설 탈것'] as const;
export const PET_STAGE_THRESHOLDS = [0, 35, 90, 160] as const;

export const CLASSES: readonly RpgClassDef[] = [
  {
    id: 'warrior',
    name: '전사',
    title: '불굴의 검객',
    emoji: '⚔️',
    summary: '강력한 보스 타격과 치명타에 특화된 돌격형 영웅',
    passive: '보스 공격력 +20%, 체력 피해 10% 경감',
    baseBonus: { str: 5, int: 1, con: 4, per: 2 },
    skills: [
      { id: 'warrior_smash', name: '필살 강타', emoji: '💥', mpCost: 15, summary: '보스에게 즉각 강력한 일격 (+45~75 피해)', kind: 'boss_strike' },
      { id: 'warrior_roar', name: '용기의 함성', emoji: '🔥', mpCost: 12, summary: '즉시 콤보 +2 & 다음 3회 보스 피해 1.5배', kind: 'combo_boost' },
    ],
  },
  {
    id: 'mage',
    name: '마법사',
    title: '별빛 현자',
    emoji: '🔮',
    summary: '폭발적인 경험치 성장과 마나 순환의 대가',
    passive: '모든 경험치 +18%, 마나 회복량 +30%',
    baseBonus: { str: 1, int: 6, con: 2, per: 3 },
    skills: [
      { id: 'mage_flare', name: '화염 폭발', emoji: '☄️', mpCost: 18, summary: '즉시 보너스 XP +35 획득 + 보스 화상 피해', kind: 'xp_burst' },
      { id: 'mage_wisdom', name: '지혜의 샘', emoji: '✨', mpCost: 15, summary: '다음 3회 완료 시 XP 2배 버프 부여', kind: 'double_xp_buff' },
    ],
  },
  {
    id: 'rogue',
    name: '도적',
    title: '황금 사냥꾼',
    emoji: '🗡️',
    summary: '골드 파밍·크리티컬·아이템 드랍률 최강자',
    passive: '골드 획득 +22%, 아이템 드랍·치명타 확률 대폭 증가',
    baseBonus: { str: 3, int: 2, con: 1, per: 6 },
    skills: [
      { id: 'rogue_ambush', name: '황금 기습', emoji: '💰', mpCost: 14, summary: '즉시 골드 +28G 약탈 + 보스 기습 타격', kind: 'gold_steal' },
      { id: 'rogue_stealth', name: '그림자 은신', emoji: '🌙', mpCost: 16, summary: '오늘 보스 반격 피해 1회 완전 회피', kind: 'stealth_ward' },
    ],
  },
  {
    id: 'healer',
    name: '치유사',
    title: '성빛 수호자',
    emoji: '💚',
    summary: 'HP 회복과 스트릭 보호막으로 장기 유지력 최강',
    passive: '최대 HP +15, 완료할 때마다 HP 자동 소량 회복',
    baseBonus: { str: 1, int: 4, con: 5, per: 2 },
    skills: [
      { id: 'healer_light', name: '치유의 빛', emoji: '💖', mpCost: 14, summary: '즉시 HP +25 회복 및 탈진 해제', kind: 'heal_hp' },
      { id: 'healer_aegis', name: '성스러운 방벽', emoji: '🛡️', mpCost: 22, summary: '스트릭 보호막 +1 충전 + 펫 에너지 +25', kind: 'shield_charge' },
    ],
  },
];

export const EQUIPMENT: readonly EquipmentDef[] = [
  // Weapons
  { id: 'w_wood_sword', slot: 'weapon', name: '수습생 목검', rarity: 'common', priceGold: 0, stats: { str: 1, int: 0, con: 0, per: 0 }, flavor: '모험의 첫 걸음을 함께하는 검' },
  { id: 'w_iron_blade', slot: 'weapon', name: '강철 장검', rarity: 'common', priceGold: 45, stats: { str: 4, int: 0, con: 1, per: 1 }, flavor: '단단하게 벼려낸 믿음직한 칼날', gachaPool: true },
  { id: 'w_amethyst_staff', slot: 'weapon', name: '자수정 마법봉', rarity: 'rare', priceGold: 90, stats: { str: 2, int: 7, con: 1, per: 3 }, flavor: '집중할수록 보랏빛 마력이 깃든다', gachaPool: true },
  { id: 'w_twin_daggers', slot: 'weapon', name: '황금 쌍단검', rarity: 'rare', priceGold: 110, stats: { str: 5, int: 1, con: 0, per: 7 }, flavor: '치명타와 보물 냄새를 귀신같이 찾는다', gachaPool: true },
  { id: 'w_sun_greatsword', slot: 'weapon', name: '태양빛 대검', rarity: 'epic', priceGold: 220, stats: { str: 11, int: 3, con: 3, per: 4 }, flavor: '미루기의 어둠을 단숨에 베어낸다', gachaPool: true },
  { id: 'w_chronos_blade', slot: 'weapon', name: '시간지배자의 성검', rarity: 'legendary', priceGold: 480, stats: { str: 16, int: 10, con: 6, per: 10 }, flavor: '하루의 모든 순간을 황금으로 바꾸는 전설의 검', gachaPool: true },

  // Armor
  { id: 'a_tunic', slot: 'armor', name: '모험가 튜닉', rarity: 'common', priceGold: 0, stats: { str: 0, int: 0, con: 1, per: 0 }, flavor: '가볍고 활동하기 편한 기본 옷' },
  { id: 'a_leather', slot: 'armor', name: '순찰자 가죽갑옷', rarity: 'common', priceGold: 50, stats: { str: 1, int: 1, con: 4, per: 2 }, flavor: '가볍지만 튼튼한 방어력', gachaPool: true },
  { id: 'a_royal_robe', slot: 'armor', name: '아케인 로브', rarity: 'rare', priceGold: 105, stats: { str: 0, int: 7, con: 4, per: 3 }, flavor: '습관의 마력이 수놓아진 보랏빛 로브', gachaPool: true },
  { id: 'a_knight_plate', slot: 'armor', name: '성기사 판금갑옷', rarity: 'epic', priceGold: 210, stats: { str: 5, int: 2, con: 11, per: 2 }, flavor: '보스의 반격도 끄떡없는 강철 갑주', gachaPool: true },
  { id: 'a_astral_cloak', slot: 'armor', name: '은하수 성좌 외투', rarity: 'legendary', priceGold: 450, stats: { str: 8, int: 12, con: 12, per: 10 }, flavor: '밤하늘의 별빛이 영웅을 감싼다', gachaPool: true },

  // Headgear
  { id: 'h_none', slot: 'head', name: '기본 헤어', rarity: 'common', priceGold: 0, stats: { str: 0, int: 0, con: 0, per: 0 }, flavor: '자연 그대로의 모습' },
  { id: 'h_bandana', slot: 'head', name: '결의의 머리띠', rarity: 'common', priceGold: 35, stats: { str: 2, int: 1, con: 1, per: 2 }, flavor: '오늘 목표를 향한 집중력 업', gachaPool: true },
  { id: 'h_wizard_hat', slot: 'head', name: '별빛 마법사 모자', rarity: 'rare', priceGold: 95, stats: { str: 0, int: 6, con: 2, per: 4 }, flavor: '일기와 계획을 쓸 때 영감이 솟는다', gachaPool: true },
  { id: 'h_valkyrie_helm', slot: 'head', name: '황금 날개 투구', rarity: 'epic', priceGold: 195, stats: { str: 7, int: 4, con: 6, per: 4 }, flavor: '승리의 기운을 불러오는 영웅의 투구', gachaPool: true },
  { id: 'h_star_crown', slot: 'head', name: '새벽의 전설 왕관', rarity: 'legendary', priceGold: 420, stats: { str: 9, int: 11, con: 9, per: 12 }, flavor: '꾸준함을 정복한 자에게만 허락된 왕관', gachaPool: true },

  // Shields / Offhand
  { id: 's_none', slot: 'shield', name: '없음', rarity: 'common', priceGold: 0, stats: { str: 0, int: 0, con: 0, per: 0 }, flavor: '양손을 가볍게' },
  { id: 's_buckler', slot: 'shield', name: '떡갈나무 원방패', rarity: 'common', priceGold: 40, stats: { str: 0, int: 0, con: 4, per: 1 }, flavor: '작지만 단단한 방어 방패', gachaPool: true },
  { id: 's_grimoire', slot: 'shield', name: '현자의 마도서', rarity: 'rare', priceGold: 100, stats: { str: 1, int: 8, con: 2, per: 3 }, flavor: '기록된 일정이 마법의 힘이 된다', gachaPool: true },
  { id: 's_aegis', slot: 'shield', name: '황금 이지스 방패', rarity: 'epic', priceGold: 205, stats: { str: 3, int: 3, con: 12, per: 3 }, flavor: '연속 기록을 지켜내는 수호의 방패', gachaPool: true },
  { id: 's_dragon_orb', slot: 'shield', name: '드래곤의 보주', rarity: 'legendary', priceGold: 440, stats: { str: 10, int: 10, con: 8, per: 14 }, flavor: '치명타와 희귀 드랍을 끌어당긴다', gachaPool: true },

  // Backdrops
  { id: 'b_tavern', slot: 'backdrop', name: '아케인 길드홀', rarity: 'common', priceGold: 0, stats: { str: 0, int: 0, con: 0, per: 0 }, flavor: '보랏빛 촛불이 켜진 모험가 길드' },
  { id: 'b_forest', slot: 'backdrop', name: '반딧불 요정숲', rarity: 'rare', priceGold: 80, stats: { str: 1, int: 3, con: 3, per: 3 }, flavor: '신비로운 빛이 맴도는 평온한 숲', gachaPool: true },
  { id: 'b_castle', slot: 'backdrop', name: '구름 위 황금성', rarity: 'epic', priceGold: 180, stats: { str: 4, int: 5, con: 4, per: 5 }, flavor: '구름 너머 찬란하게 빛나는 성채', gachaPool: true },
  { id: 'b_cosmos', slot: 'backdrop', name: '은하 성운 신전', rarity: 'legendary', priceGold: 360, stats: { str: 7, int: 8, con: 7, per: 8 }, flavor: '우주의 별빛이 영원히 축복하는 무대', gachaPool: true },
];

export const PET_SPECIES: readonly PetSpeciesDef[] = [
  { id: 'wolf', name: '늑대', eggName: '늑대 알', preferredFood: 'meat', trait: '보스 공격력 +2', rarity: 'common', bonusStat: 'str' },
  { id: 'cat', name: '고양이', eggName: '고양이 알', preferredFood: 'fish', trait: '행운·드랍 +2', rarity: 'common', bonusStat: 'per' },
  { id: 'fox', name: '여우', eggName: '여우 알', preferredFood: 'berry', trait: '지능·경험치 +2', rarity: 'common', bonusStat: 'int' },
  { id: 'slime', name: '슬라임', eggName: '슬라임 알', preferredFood: 'berry', trait: '방어·HP +2', rarity: 'common', bonusStat: 'con' },
  { id: 'panda', name: '판다', eggName: '판다 알', preferredFood: 'bamboo', trait: '방어·회복 +3', rarity: 'rare', bonusStat: 'con' },
  { id: 'owl', name: '올빼미', eggName: '올빼미 알', preferredFood: 'fish', trait: '지능·집중 +3', rarity: 'rare', bonusStat: 'int' },
  { id: 'dragon', name: '드래곤', eggName: '드래곤 알', preferredFood: 'meat', trait: '보스 폭딜 +4', rarity: 'epic', bonusStat: 'str' },
  { id: 'unicorn', name: '유니콘', eggName: '유니콘 알', preferredFood: 'star', trait: '행운·치명타 +4', rarity: 'legendary', bonusStat: 'per' },
];

export const HATCHING_POTIONS: readonly HatchingPotionDef[] = [
  { id: 'base', name: '기본', rarity: 'common', priceGold: 35, dropWeight: 32 },
  { id: 'emerald', name: '에메랄드', rarity: 'common', priceGold: 45, dropWeight: 22 },
  { id: 'sakura', name: '벚꽃', rarity: 'rare', priceGold: 60, dropWeight: 18 },
  { id: 'ember', name: '불꽃', rarity: 'rare', priceGold: 65, dropWeight: 14 },
  { id: 'galaxy', name: '은하수', rarity: 'epic', priceGold: 95, dropWeight: 9 },
  { id: 'golden', name: '황금', rarity: 'legendary', priceGold: 130, dropWeight: 5 },
];

export const PET_FOODS: readonly FoodDef[] = [
  { id: 'meat', name: '육즙 스테이크', emoji: '🍖', growthBase: 14, growthFavorite: 28, priceGold: 15 },
  { id: 'berry', name: '달콤 딸기', emoji: '🍓', growthBase: 14, growthFavorite: 28, priceGold: 15 },
  { id: 'fish', name: '싱싱 생선', emoji: '🐟', growthBase: 14, growthFavorite: 28, priceGold: 15 },
  { id: 'bamboo', name: '대나무 꿀빵', emoji: '🎍', growthBase: 15, growthFavorite: 30, priceGold: 18 },
  { id: 'star', name: '별빛 사탕', emoji: '🍬', growthBase: 18, growthFavorite: 34, priceGold: 22 },
  { id: 'golden_apple', name: '황금 사과', emoji: '🍎', growthBase: 40, growthFavorite: 40, universalFavorite: true, priceGold: 35 },
];

export const BOSSES: readonly BossDef[] = [
  {
    id: 'slime_king', stage: 1, name: '미루기 슬라임 킹', subtitle: '“내일 하면 되지 뭐~”의 화신',
    maxHp: 120, attackPower: 4, rewardGold: 80, rewardGems: 4, rewardXp: 65, dropSpecies: 'slime', dropPotion: 'golden',
  },
  {
    id: 'shorts_goblin', stage: 2, name: '쇼츠 중독 고블린', subtitle: '딱 5분만 보려다 2시간을 훔치는 도둑',
    maxHp: 210, attackPower: 5, rewardGold: 110, rewardGems: 5, rewardXp: 95, dropSpecies: 'fox', dropPotion: 'sakura',
  },
  {
    id: 'bed_turtle', stage: 3, name: '침대 늪지대 거북', subtitle: '이불 밖은 위험하다고 속삭이는 거북',
    maxHp: 320, attackPower: 6, rewardGold: 145, rewardGems: 6, rewardXp: 130, dropSpecies: 'cat', dropPotion: 'emerald',
  },
  {
    id: 'distraction_hydra', stage: 4, name: '산만함 트윈 히드라', subtitle: '탭 40개를 동시에 열게 만드는 괴물',
    maxHp: 460, attackPower: 7, rewardGold: 190, rewardGems: 8, rewardXp: 175, dropSpecies: 'owl', dropPotion: 'galaxy',
  },
  {
    id: 'midnight_dragon', stage: 5, name: '야식 화염 드래곤', subtitle: '밤 11시마다 배달앱을 유혹하는 화룡',
    maxHp: 620, attackPower: 8, rewardGold: 240, rewardGems: 10, rewardXp: 230, dropSpecies: 'dragon', dropPotion: 'ember',
  },
  {
    id: 'burnout_golem', stage: 6, name: '번아웃 흑요석 골렘', subtitle: '의욕을 무겁게 짓누르는 거대 석상',
    maxHp: 800, attackPower: 9, rewardGold: 300, rewardGems: 12, rewardXp: 290, dropSpecies: 'panda', dropPotion: 'golden',
  },
  {
    id: 'excuse_lich', stage: 7, name: '핑계 마법사 리치', subtitle: '완벽한 타이밍을 기다리다 하루를 날린다',
    maxHp: 1020, attackPower: 10, rewardGold: 370, rewardGems: 15, rewardXp: 360, dropSpecies: 'wolf', dropPotion: 'galaxy',
  },
  {
    id: 'perfection_queen', stage: 8, name: '완벽주의 얼음 여왕', subtitle: '시작조차 얼어붙게 만드는 냉기의 지배자',
    maxHp: 1280, attackPower: 11, rewardGold: 450, rewardGems: 18, rewardXp: 440, dropSpecies: 'unicorn', dropPotion: 'sakura',
  },
  {
    id: 'sloth_lord', stage: 9, name: '공허의 나태 군주', subtitle: '시간을 안개 속으로 삼키는 어둠의 기사',
    maxHp: 1600, attackPower: 12, rewardGold: 550, rewardGems: 22, rewardXp: 540, dropSpecies: 'dragon', dropPotion: 'galaxy',
  },
  {
    id: 'chronos_demon', stage: 10, name: '시간의 마왕 크로노스', subtitle: '하루를 지배하려는 최종 군주',
    maxHp: 2000, attackPower: 14, rewardGold: 700, rewardGems: 30, rewardXp: 700, dropSpecies: 'unicorn', dropPotion: 'golden',
  },
];

export const ADVENTURE_DESTINATIONS: readonly AdventureDestinationDef[] = [
  {
    id: 'starlight_forest', name: '별빛 숲', emoji: '🌲', durationMinutes: 180, rewardGold: 32, rewardXp: 28,
    discoveries: [
      '반짝이는 이끼 사이에서 황금 도토리를 발견했어요!',
      '부엉이 우체부에게서 행운의 깃털을 선물받았어요!',
      '별빛 샘물을 마시고 기운이 두 배로 솟았어요!',
    ],
  },
  {
    id: 'cloud_garden', name: '구름 정원', emoji: '☁️', durationMinutes: 240, rewardGold: 42, rewardXp: 36,
    discoveries: [
      '솜사탕 구름 위에서 낮잠 자다 무지개 조각을 주웠어요!',
      '하늘 고래와 인사하고 별빛 사탕을 나눠 먹었어요!',
      '바람개비 언덕에서 기분 좋은 아침 공기를 담아왔어요!',
    ],
  },
  {
    id: 'crystal_cave', name: '수정 동굴', emoji: '💎', durationMinutes: 300, rewardGold: 55, rewardXp: 45,
    discoveries: [
      '보랏빛 자수정 광맥에서 반짝이는 원석을 찾아냈어요!',
      '동굴 메아리랑 노래하다 숨겨진 보물 주머니를 발견했어요!',
      '수정 거울 앞에서 멋진 포즈를 연습하고 돌아왔어요!',
    ],
  },
  {
    id: 'ancient_library', name: '시간의 도서관', emoji: '📚', durationMinutes: 360, rewardGold: 68, rewardXp: 60,
    discoveries: [
      '잊혀진 현자의 일기장에서 몰입의 비법을 읽어냈어요!',
      '하늘을 나는 마법 책과 술래잡기하며 지혜를 얻었어요!',
      '황금 책갈피 사이에 숨겨진 오래된 보물을 찾았어요!',
    ],
  },
];

export const DAILY_CHESTS: readonly DailyChestDef[] = [
  { id: 'chest_1', milestone: 1, name: '나무 보물상자', rarity: 'common', gold: 18, gems: 0, xp: 15, guaranteedDrop: 'food' },
  { id: 'chest_3', milestone: 3, name: '은빛 보물상자', rarity: 'rare', gold: 38, gems: 1, xp: 30, guaranteedDrop: 'potion_or_egg' },
  { id: 'chest_5', milestone: 5, name: '황금 보물상자', rarity: 'epic', gold: 65, gems: 3, xp: 55, guaranteedDrop: 'rare_bundle' },
  { id: 'chest_8', milestone: 8, name: '전설 보물상자', rarity: 'legendary', gold: 110, gems: 5, xp: 90, guaranteedDrop: 'legend_bundle' },
];

export const LOGIN_STREAK_REWARDS: readonly LoginStreakRewardDef[] = [
  { day: 1, label: '출석 1일', gold: 20, gems: 0, food: 'berry', foodCount: 2 },
  { day: 2, label: '출석 2일', gold: 30, gems: 1, food: 'meat', foodCount: 2 },
  { day: 3, label: '출석 3일', gold: 40, gems: 1, potion: 'base' },
  { day: 4, label: '출석 4일', gold: 50, gems: 2, food: 'star', foodCount: 2 },
  { day: 5, label: '출석 5일', gold: 65, gems: 2, egg: 'fox' },
  { day: 6, label: '출석 6일', gold: 80, gems: 3, shields: 1 },
  { day: 7, label: '출석 7일!', gold: 120, gems: 6, potion: 'golden', food: 'golden_apple', foodCount: 2 },
];

export const MASTERY_RANKS: readonly MasteryRankDef[] = [
  { tier: 1, name: '수습 모험가', minStars: 0, rewardGems: 0, rewardGold: 0, badge: '🌱' },
  { tier: 2, name: '브론즈 기사', minStars: 10, rewardGems: 3, rewardGold: 60, badge: '🥉' },
  { tier: 3, name: '실버 탐색가', minStars: 30, rewardGems: 5, rewardGold: 100, badge: '🥈' },
  { tier: 4, name: '골드 영웅', minStars: 70, rewardGems: 8, rewardGold: 160, badge: '🥇' },
  { tier: 5, name: '플래티넘 현자', minStars: 140, rewardGems: 12, rewardGold: 240, badge: '💠' },
  { tier: 6, name: '다이아 수호자', minStars: 260, rewardGems: 18, rewardGold: 350, badge: '💎' },
  { tier: 7, name: '마스터 정복자', minStars: 450, rewardGems: 25, rewardGold: 500, badge: '👑' },
  { tier: 8, name: '레전드 시간지배자', minStars: 750, rewardGems: 40, rewardGold: 800, badge: '🌌' },
];

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  { id: 'ach_first', title: '첫 번째 승전보', desc: '일정·습관·집중 중 1회 완료', target: 1, metric: 'totalActions', rewardGold: 25, rewardGems: 1 },
  { id: 'ach_10', title: '탄력 붙은 하루', desc: '누적 10회 행동 완료', target: 10, metric: 'totalActions', rewardGold: 55, rewardGems: 2 },
  { id: 'ach_50', title: '습관의 달인', desc: '누적 50회 행동 완료', target: 50, metric: 'totalActions', rewardGold: 150, rewardGems: 5 },
  { id: 'ach_combo5', title: '폭주하는 콤보', desc: '하루 5콤보 달성', target: 5, metric: 'maxCombo', rewardGold: 50, rewardGems: 2 },
  { id: 'ach_lv5', title: '성장하는 영웅', desc: '레벨 5 달성', target: 5, metric: 'level', rewardGold: 80, rewardGems: 3 },
  { id: 'ach_lv10', title: '전설의 서막', desc: '레벨 10 달성', target: 10, metric: 'level', rewardGold: 180, rewardGems: 6 },
  { id: 'ach_boss1', title: '첫 보스 토벌', desc: '보스 몬스터 1마리 처치', target: 1, metric: 'bossesDefeated', rewardGold: 90, rewardGems: 4 },
  { id: 'ach_pet1', title: '알에서 태어난 친구', desc: '첫 번째 펫 부화', target: 1, metric: 'petsOwned', rewardGold: 45, rewardGems: 2 },
  { id: 'ach_mount1', title: '전설 탈것 각성', desc: '펫을 최종 단계(탈것)까지 진화', target: 1, metric: 'mountsOwned', rewardGold: 140, rewardGems: 6 },
  { id: 'ach_adv1', title: '작은 탐험가', desc: '펫 탐험 1회 완료', target: 1, metric: 'adventuresDone', rewardGold: 50, rewardGems: 2 },
  { id: 'ach_login7', title: '일주일의 기적', desc: '7일 연속 출석 달성', target: 7, metric: 'loginStreak', rewardGold: 160, rewardGems: 6 },
  { id: 'ach_diary3', title: '현자의 기록', desc: '생각일기·실수노트 보상 3회 획득', target: 3, metric: 'diaryRewards', rewardGold: 75, rewardGems: 3 },
  { id: 'ach_focus3', title: '몰입의 던전', desc: '집중 타이머 보상 3회 획득', target: 3, metric: 'focusRewards', rewardGold: 85, rewardGems: 3 },
  { id: 'ach_gacha3', title: '보물상자 헌터', desc: '럭키 뽑기 3회 도전', target: 3, metric: 'gachaRolls', rewardGold: 60, rewardGems: 3 },
];

export const DEFAULT_CUSTOM_REWARDS: readonly CustomReward[] = [
  { id: 'rew_youtube', title: '유튜브·릴스 20분 자유 휴식', costGold: 25, emoji: '📺', claimedCount: 0 },
  { id: 'rew_cafe', title: '좋아하는 카페 음료·간식', costGold: 60, emoji: '☕', claimedCount: 0 },
  { id: 'rew_game', title: '게임·드라마 1시간 즐기기', costGold: 100, emoji: '🎮', claimedCount: 0 },
];

export const DEFAULT_QUICK_HABITS: readonly QuickHabit[] = [
  { id: 'qh_water', title: '물 한 잔 마시기', emoji: '💧', positive: true, negative: false, upCount: 0, downCount: 0, value: 0 },
  { id: 'qh_stretch', title: '1분 스트레칭', emoji: '🧘', positive: true, negative: false, upCount: 0, downCount: 0, value: 0 },
  { id: 'qh_read', title: '책 5페이지 읽기', emoji: '📖', positive: true, negative: false, upCount: 0, downCount: 0, value: 0 },
  { id: 'qh_scroll', title: '무의식 폰 스크롤', emoji: '📱', positive: false, negative: true, upCount: 0, downCount: 0, value: 0 },
  { id: 'qh_snack', title: '야식·과식', emoji: '🍔', positive: false, negative: true, upCount: 0, downCount: 0, value: 0 },
];

export const CONSUMABLES = [
  { id: 'hp_potion', name: '붉은 체력 물약', emoji: '🧪', desc: 'HP +30 즉시 회복 (탈진 해제)', priceGold: 25 },
  { id: 'streak_shield', name: '스트릭 보호막', emoji: '🛡️', desc: '하루 놓쳐도 연승·HP 보호', priceGold: 60 },
  { id: 'mystery_egg', name: '신비한 랜덤 알', emoji: '🥚', desc: '8종 펫 중 1개 알 획득', priceGold: 55 },
  { id: 'mystery_potion', name: '랜덤 부화 포션', emoji: '⚗️', desc: '6종 색상 포션 중 1개 획득', priceGold: 45 },
  { id: 'golden_apple_pack', name: '황금 사과', emoji: '🍎', desc: '모든 펫 선호 먹이 (+40 성장!)', priceGold: 35 },
] as const;

export type ConsumableId = (typeof CONSUMABLES)[number]['id'];

export const CLASS_BY_ID = new Map(CLASSES.map((c) => [c.id, c]));
export const EQUIPMENT_BY_ID = new Map(EQUIPMENT.map((e) => [e.id, e]));
export const SPECIES_BY_ID = new Map(PET_SPECIES.map((p) => [p.id, p]));
export const POTION_BY_ID = new Map(HATCHING_POTIONS.map((p) => [p.id, p]));
export const FOOD_BY_ID = new Map(PET_FOODS.map((f) => [f.id, f]));
export const DESTINATION_BY_ID = new Map(ADVENTURE_DESTINATIONS.map((d) => [d.id, d]));

export function bossForIndex(bossIndex: number): BossDef {
  const safe = Math.max(0, Math.floor(bossIndex));
  const base = BOSSES[safe % BOSSES.length];
  const loop = Math.floor(safe / BOSSES.length);
  if (loop === 0) return base;
  const scale = 1 + loop * 0.75;
  return {
    ...base,
    id: `${base.id}_mythic_${loop}`,
    stage: safe + 1,
    name: `신화 +${loop} ${base.name}`,
    maxHp: Math.round(base.maxHp * scale),
    attackPower: Math.round(base.attackPower * (1 + loop * 0.25)),
    rewardGold: Math.round(base.rewardGold * (1 + loop * 0.5)),
    rewardGems: Math.round(base.rewardGems * (1 + loop * 0.4)),
    rewardXp: Math.round(base.rewardXp * (1 + loop * 0.5)),
  };
}

export function petKey(species: PetSpeciesId, potion: PotionId): string {
  return `${species}:${potion}`;
}

export function petStageForGrowth(growth: number): 0 | 1 | 2 | 3 {
  if (growth >= PET_STAGE_THRESHOLDS[3]) return 3;
  if (growth >= PET_STAGE_THRESHOLDS[2]) return 2;
  if (growth >= PET_STAGE_THRESHOLDS[1]) return 1;
  return 0;
}

export function masteryRankForStars(stars: number): MasteryRankDef {
  let rank = MASTERY_RANKS[0];
  for (const item of MASTERY_RANKS) {
    if (stars >= item.minStars) rank = item;
  }
  return rank;
}
