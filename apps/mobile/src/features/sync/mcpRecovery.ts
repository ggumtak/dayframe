type Row = { revision: number; payload: unknown };
type Undo = { operation: 'undo_overdue' | 'undo_clear'; expected: number; label: string; habit?: string };

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function recoveryAction(kind: 'overdue' | 'cleared', row?: Row): Undo | undefined {
  if (!row || !Number.isSafeInteger(row.revision) || row.revision < 1) return;
  const data = row.payload;
  if (!object(data) || data.version !== 1) return;
  const expected = row.revision;
  if (kind === 'overdue') {
    if (!Array.isArray(data.tasks) || !data.tasks.length || data.tasks.length > 4000 ||
      !data.tasks.every(t => object(t) && typeof t.id === 'string' && typeof t.original === 'string'
        && typeof t.stamp === 'string')) return;
    return { operation: 'undo_overdue', expected, label: '할 일 ' + data.tasks.length + '개 원래 날짜로' };
  }
  if (typeof data.habit_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(data.habit_id) ||
      typeof data.name !== 'string' || !data.name.trim() || data.name.length > 240 ||
      typeof data.log_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data.log_date)) return;
  return { operation: 'undo_clear', expected, habit: data.habit_id,
    label: data.log_date + ' · ' + (data.name.length > 12 ? data.name.slice(0, 11) + '…' : data.name) + ' 기록 복원' };
}
