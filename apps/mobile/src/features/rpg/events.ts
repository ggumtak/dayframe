// Lightweight pub-sub bus for live RPG dopamine bursts and celebration modals across any tab.
import type { BadHabitOutcome, DropItem, GachaOutcome, RewardOutcome, SkillOutcome } from './engine';

export type RpgBurstPayload =
  | { kind: 'reward'; outcome: RewardOutcome }
  | { kind: 'bad_habit'; outcome: BadHabitOutcome }
  | { kind: 'skill'; outcome: SkillOutcome }
  | { kind: 'chest'; title: string; gold: number; gems: number; xp: number; drops: DropItem[] }
  | { kind: 'gacha'; outcome: GachaOutcome }
  | { kind: 'pet_evolve'; petName: string; stageName: string; becameMount: boolean }
  | { kind: 'adventure_done'; destinationName: string; emoji: string; discovery: string; gold: number; xp: number; drop: DropItem }
  | { kind: 'custom_reward'; title: string; emoji: string; costGold: number };

export type RpgBurstEvent = RpgBurstPayload & { id: number };

let nextId = 1;
const listeners = new Set<(event: RpgBurstEvent) => void>();

export function emitRpgEvent(payload: RpgBurstPayload): void {
  const event: RpgBurstEvent = { ...payload, id: nextId++ };
  listeners.forEach((fn) => fn(event));
}

export function subscribeRpgEvents(listener: (event: RpgBurstEvent) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
