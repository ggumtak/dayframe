import { createLocalStore } from '@/lib/localStore';

export { default as guard } from '../../../modules/focus-app-guard';

export const apps = {
  'com.instagram.android': '인스타그램',
  'com.instagram.lite': '인스타그램 Lite',
  'com.google.android.youtube': '유튜브',
  'com.zhiliaoapp.musically': '틱톡',
  'com.ss.android.ugc.trill': '틱톡 (아시아판)',
  'com.twitter.android': 'X',
  'com.instagram.barcelona': '스레드',
} as const;

export const scopes = {
  pomodoro: '뽀모도로', morning: '아침 루틴', afternoon: '오후 루틴', evening: '저녁 루틴', anytime: '언제든 루틴',
} as const;

type Choices = { apps: string[]; scopes: string[] };
const defaults: Choices = { apps: ['com.instagram.android'], scopes: Object.keys(scopes) };

export const guardSettings = createLocalStore<Choices>({
  key: 'dayframe-focus-guard-v1', accountScoped: true, initial: defaults,
  parse: raw => {
    const value = JSON.parse(raw) as Partial<Choices>;
    return {
      apps: Array.isArray(value.apps) ? Object.keys(apps).filter(key => value.apps?.includes(key)) : defaults.apps,
      scopes: Array.isArray(value.scopes) ? Object.keys(scopes).filter(key => value.scopes?.includes(key)) : defaults.scopes,
    };
  },
});
