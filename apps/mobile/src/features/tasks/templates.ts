import type { IconName } from '@/components/ui';
import { createLocalStore } from '@/lib/localStore';

import * as rules from '../../../../../packages/shared/templates.ts';

export type ChecklistTemplate = rules.ChecklistTemplate<IconName>;
export const builtinTemplates = rules.builtinTemplates as ChecklistTemplate[];

const store = createLocalStore<ChecklistTemplate[]>({
  key: 'dayframe-checklist-templates',
  initial: [],
  parse: (raw) => rules.parseTemplates(JSON.parse(raw)) as ChecklistTemplate[],
  // A template saved before the stored ones were read joins them. It must never replace them.
  mergeOnHydrate: (stored, current) => [...current.filter((item) => !stored.some((old) => old.id === item.id)), ...stored],
  accountScoped: true,
});

export const getCustomTemplates = () => store.get();

export function saveCustomTemplate(template: rules.NewTemplate<IconName>): ChecklistTemplate {
  const created = rules.newTemplate(template);
  store.set((prev) => [created, ...prev]);
  return created;
}

export function deleteCustomTemplate(id: string): void {
  store.set((prev) => prev.some((item) => item.id === id) ? prev.filter((item) => item.id !== id) : prev);
}

export function restoreCustomTemplate(template: ChecklistTemplate, index = 0): void {
  store.set((prev) => prev.some((item) => item.id === template.id) ? prev
    : [...prev.slice(0, index), { ...template, builtin: false }, ...prev.slice(index)]);
}

export function useChecklistTemplates(): { custom: ChecklistTemplate[]; builtin: ChecklistTemplate[] } {
  return { custom: store.useValue(), builtin: builtinTemplates };
}
