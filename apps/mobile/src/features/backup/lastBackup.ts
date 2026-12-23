import AsyncStorage from '@react-native-async-storage/async-storage';

/** On this phone only: neither synced nor in the backup file itself. One per account. */
export const lastBackupKey = (owner: string) => 'dayframe-last-backup/' + encodeURIComponent(owner);

/** When a backup file was last saved on this phone, in epoch ms; null when none is remembered. */
export async function readLastBackup(owner: string): Promise<number | null> {
  const at = Number(await AsyncStorage.getItem(lastBackupKey(owner)).catch(() => null));
  return Number.isFinite(at) && at > 0 ? at : null;
}

export function saveLastBackup(owner: string, at: number): void {
  // Only a reminder. The file itself is safe, so a full disk is no failure of the backup.
  AsyncStorage.setItem(lastBackupKey(owner), String(at)).catch(() => {});
}
