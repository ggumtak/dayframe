import type { Habit, HabitCadence, HabitLog } from '../../lib/shared.ts';
import { stepDate, stepId } from '../../../../../packages/shared/habitSteps.ts';

export type Migration = {
  v: 1; habit: Habit; to: string; op: string; date: string; cadence: HabitCadence; target: number;
  stage: 'create' | 'replay' | 'rollback' | 'link' | 'cleanup';
};

export function readMigration(raw: string, owner: string, id: string) {
  const row: Migration = JSON.parse(raw);
  if (row.v !== 1 || row.habit?.user_id !== owner || row.habit.id !== id || !stepId(id) || !stepId(row.to)
    || row.to === id || !stepId(row.op) || !stepDate(row.date) || !['daily', 'weekly'].includes(row.cadence)
    || !Number.isInteger(row.target) || row.target < 1 || row.target > (row.cadence === 'daily' ? 100 : 7)
    || !['create', 'replay', 'rollback', 'link', 'cleanup'].includes(row.stage)) throw new Error('Invalid migration');
  return row;
}

type Services = {
  save: (row: Migration) => Promise<void>;
  clear: () => Promise<void>;
  guard: () => void;
  habits: () => Promise<Habit[]>;
  create: () => Promise<Habit>;
  archive: () => Promise<Habit>;
  logs: (id: string) => Promise<HabitLog[]>;
  replay: (log: HabitLog) => Promise<HabitLog>;
  remove: (id: string) => Promise<unknown>;
  link: () => Promise<void>;
  remap: () => Promise<void>;
};

// Persist the next stage before every irreversible transition. A failed link may
// already be on another device, so rollback is confined to the replay stage.
export async function migrate(row: Migration, io: Services) {
  const { habit, to } = row;
  const save = async (stage: Migration['stage']) => {
    io.guard();
    await io.save({ ...row, stage });
    row.stage = stage;
    io.guard();
  };
  const all = await io.habits();
  io.guard();
  const source = all.find(h => h.id === habit.id);
  let target = all.find(h => h.id === to);
  if (target && (target.cadence !== row.cadence || target.target_count !== row.target || target.user_id !== habit.user_id)) {
    throw new Error('Migration identity changed');
  }
  const rollback = async () => {
    io.guard();
    if (!source) throw new Error('Missing source');
    if (target) await io.remove(to);
    io.guard();
    await io.clear();
  };
  if (row.stage === 'rollback') {
    await rollback();
    throw new Error('Replay rolled back');
  }
  if (row.stage === 'create' || row.stage === 'replay') {
    if (!source) throw new Error('Missing source');
    const history = await io.logs(habit.id);
    io.guard();
    const prior = target ? await io.logs(to) : [];
    io.guard();
    if (!target) {
      if (row.stage !== 'create') throw new Error('Missing replacement');
      target = await io.create();
    }
    await save('replay');
    const done = new Set(prior.map(log => log.log_date));
    const queue = [...new Map(history.map(log => [log.log_date, log])).values()].filter(log => !done.has(log.log_date));
    try {
      let error: unknown;
      const worker = async () => {
        while (queue.length && !error) {
          try { io.guard(); await io.replay(queue.pop()!); }
          catch (e) { error = e || new Error('Replay failed'); }
        }
      };
      await Promise.all(Array.from({ length: Math.min(5, queue.length) }, worker));
      if (error) throw error;
      io.guard();
      if (habit.archived_at && !target.archived_at) target = await io.archive();
    } catch (error) {
      await save('rollback');
      await rollback();
      throw error;
    }
    await save('link');
  }
  if (!target) throw new Error('Missing replacement');
  await io.link();
  io.guard();
  const logs = await io.logs(to);
  io.guard();
  if (row.stage === 'link') {
    await io.remap();
    await save('cleanup');
  }
  if (source) await io.remove(source.id);
  io.guard();
  await io.clear();
  return { target, logs };
}
