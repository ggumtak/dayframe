import { bells, copy, fadeAfter, soundNames } from './copy.ts';
import { type Meditation, meditationKey, readMeditation, type Sound } from '../../../../../packages/shared/meditation.ts';

export const meditationLabels = {
  meditation_duration_minutes: copy.time, meditation_interval_bell_minutes: copy.interval,
  meditation_fade_after_minutes: copy.fade,
  meditation_end_bell: copy.final, meditation_sound: copy.sound, meditation_sound_volume: copy.volume,
  meditation_bell_volume: copy.bellVolume, meditation_completion_target: copy.bind,
};
export type MeditationContext = {
  key: string; settings: Meditation; available: boolean; local: boolean; running?: 'playing' | 'paused' | 'preparing';
  target?: string; eligible: boolean; duration?: number; speaker?: boolean;
};
export type MeditationApproval = {
  kind: 'start_focus' | 'pause_focus' | 'resume_focus' | 'finish_focus' | 'update_setting';
  meditation: string; title: string; detail: string; minutes?: number; patch?: Partial<Meditation>;
};
type Named = { id: string; name: string; archived?: boolean };
type Directory = { tasks: Named[]; habits: Named[]; meditation?: MeditationContext; focus: { id?: string; rest: boolean } };
export function safeMeditation(m?: MeditationContext) {
  if (!m) return;
  const { settings, available, local, target, eligible, running, duration } = m;
  return { settings, available, local, target, eligible, running, duration };
}
const integer = (v: unknown): v is string => typeof v === 'string' && /^\d+$/.test(v);
function display(s: Meditation, directory: Directory) {
  const t = s.completionTarget;
  return t.kind === 'none' ? copy.unbind : (t.kind === 'task' ? directory.tasks : directory.habits).find(x => x.id === t.id)?.name ?? copy.again;
}
export function parseMeditation(kind: string, id: string, fields: ReadonlyMap<string, unknown>, w: Directory): MeditationApproval | null {
  const m = w.meditation;
  if (!m) return null;
  const meditation = m.key;
  const s = m.settings;
  if (kind === 'update_setting') {
    const key = fields.get('setting_key');
    const value = fields.get('setting_value');
    if (typeof key !== 'string' || typeof value !== 'string' || fields.size !== 2 || !Object.hasOwn(meditationLabels, key)
      || (id && key !== 'meditation_completion_target')) return null;
    let patch: Partial<Meditation>;
    let before: string | number | boolean;
    let after = value;
    switch (key) {
      case 'meditation_duration_minutes':
      case 'meditation_interval_bell_minutes': {
        if (!integer(value)) return null;
        const which = key === 'meditation_duration_minutes' ? 'durationMinutes' : 'intervalBellMinutes';
        before = s[which]; patch = { [which]: Number(value) };
        break;
      }
      case 'meditation_fade_after_minutes':
        if (!integer(value)) return null;
        before = s.fadeAfterMinutes ? fadeAfter(s.fadeAfterMinutes) : copy.fadeOff;
        patch = { fadeAfterMinutes: Number(value) };
        after = Number(value) ? fadeAfter(Number(value)) : copy.fadeOff;
        break;
      case 'meditation_end_bell':
        if (value !== 'true' && value !== 'false') return null;
        before = s.endBell; patch = { endBell: value === 'true' };
        break;
      case 'meditation_sound':
        before = soundNames[s.soundId]; patch = { soundId: value as Sound }; after = soundNames[value as Sound];
        break;
      case 'meditation_sound_volume':
      case 'meditation_bell_volume': {
        if (!/^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(value)) return null;
        const which = key === 'meditation_sound_volume' ? 'soundVolume' : 'bellVolume';
        before = s[which]; patch = { [which]: Number(value) };
        break;
      }
      case 'meditation_completion_target': {
        before = display(s,w);
        if (value === 'none' && !id) patch = { completionTarget: { kind: 'none' } };
        else if ((value === 'task' || value === 'habit') && id &&
          (value === 'task' ? w.tasks : w.habits).some(x => x.id === id && !x.archived)) {
          patch = { completionTarget: { kind: value, id } };
        } else return null;
        after = display({ ...s, ...patch }, w);
        break;
      }
      default: return null;
    }
    try { readMeditation(meditationKey, { ...s, ...patch, ...(patch.completionTarget && { bindingConflict: false }) }); }
    catch { return null; }
    return { kind, meditation, title: copy.title + ' · ' + meditationLabels[key as keyof typeof meditationLabels], patch,
      detail: before + ' → ' + after + ' · ' + (patch.completionTarget && id ? copy.effect : copy.next) };
  }
  if (!m.available || id || w.focus.id || w.focus.rest) return null;
  if (kind === 'start_focus') {
    const duration = fields.get('duration_minutes');
    if (m.running || fields.get('focus_mode') !== 'meditation' || fields.size !== (duration === undefined ? 1 : 2)
      || (duration !== undefined && (!integer(duration) || +duration < 1 || +duration > 180)) || !s.soundVolume) return null;
    const minutes = duration === undefined ? s.durationMinutes : Number(duration);
    return { kind, meditation, minutes, title: copy.start + ' · ' + minutes + '분',
      detail: [m.local ? copy.mine : soundNames[s.soundId], bells(s),
        m.eligible ? m.target + ' · ' + copy.effect : copy.only].join(' · ') };
  }
  if (!m.running || m.running === 'preparing' || fields.size || (kind !== 'pause_focus' && kind !== 'resume_focus' && kind !== 'finish_focus')
    || (kind !== 'finish_focus' && (m.running === 'paused') !== (kind === 'resume_focus'))) return null;
  return { kind, meditation, title: copy.title + ' · ' + (kind === 'finish_focus' ? copy.complete : kind === 'pause_focus' ? copy.pause : copy.resume),
    detail: kind === 'finish_focus' ? copy.only : m.speaker ? copy.route : copy.title };
}
