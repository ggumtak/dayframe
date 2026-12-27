import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

test('workout rest has its own Android channel, queue, identifier and cancellation', async () => {
  const fake = `
    export const AndroidImportance = { HIGH:4 }, AndroidNotificationVisibility = { PUBLIC:1 };
    export const SchedulableTriggerInputTypes = { DATE:'date' };
    export const getPermissionsAsync = async () => ({granted:true});
    export const setNotificationChannelAsync = async () => {};
    export const scheduled = new Map();
    export const scheduleNotificationAsync = async r => scheduled.set(r.identifier, r);
    export const getAllScheduledNotificationsAsync = async () => [...scheduled.values()];
    export const cancelScheduledNotificationAsync = async id => scheduled.delete(id);
  `;
  const hooks = registerHooks({ resolve(specifier, context, next) {
    const source = specifier === 'expo-notifications' ? fake
      : specifier === 'react-native' ? "export const Platform = { OS:'android' };" : '';
    if (!source) return next(specifier, context);
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) };
  } });
  try {
    const { scheduleAlert, cancelAlert, setQuietAlerts } = await import('./alerts.ts');
    const { scheduled } = await import('data:text/javascript,' + encodeURIComponent(fake));
    const at = Date.now() + 60000;
    setQuietAlerts(true);
    const schedule = (key: 'workout' | 'focus' | 'rest', plus = 0) => scheduleAlert(key, at + plus, key, '');
    await Promise.all([schedule('focus'), schedule('rest'), schedule('workout'), schedule('workout', 15000)]);
    assert.equal(scheduled.size, 3);
    const id = 'dayframe-workout-' + (at + 15000), workout = scheduled.get(id);
    assert.equal(workout.trigger.date, at + 15000);
    assert.equal(workout.trigger.channelId, 'workout-rest');
    assert.equal(workout.content.sound, true);
    assert.equal(scheduled.get('dayframe-rest').content.sound, false);
    await cancelAlert('rest');
    assert.equal(scheduled.get(id), workout);
    await Promise.all([schedule('workout'), cancelAlert('workout')]);
    assert.deepEqual([...scheduled.keys()], ['dayframe-focus']);
  } finally { hooks.deregister(); }
});
