import { Directory, File, FileMode } from 'expo-file-system';
import { Platform } from 'react-native';

import { whileBusy } from '@/lib/inUse';

import { type DiaryFile, type SaveTarget, saveVerified } from './handoff';

const MIME = 'text/plain';

// A SAF content:// document takes one access mode per handle: write, close, then read it back.
function targetOf(file: File, mode: FileMode): SaveTarget {
  return {
    async write(blocks) {
      const handle = file.open(mode);
      try {
        for (const block of blocks) await handle.writeBytes(block);
      } finally {
        handle.close();
      }
    },
    read: () => file.bytes(),
  };
}

async function chooseFolder(name: string, assertCurrent: () => void): Promise<SaveTarget | null> {
  try {
    const folder = await Directory.pickDirectoryAsync();
    // The folder picker can outlive the account that opened it.
    assertCurrent();
    return targetOf(folder.createFile(name, MIME), FileMode.WriteOnly);
  } catch (error) {
    if (error instanceof Error && /cancel/i.test(error.message)) return null;
    throw error;
  }
}

async function choose(name: string, assertCurrent: () => void): Promise<SaveTarget | null> {
  if (Platform.OS !== 'android') return chooseFolder(name, assertCurrent);
  const launcher = await import('expo-intent-launcher');
  let result;
  try {
    result = await launcher.startActivityAsync('android.intent.action.CREATE_DOCUMENT', {
      type: MIME, category: 'android.intent.category.OPENABLE', extra: { 'android.intent.extra.TITLE': name },
    });
  } catch {
    // No app on this phone answers the save screen: pick a folder, as the backup does.
    return chooseFolder(name, assertCurrent);
  }
  if (result.resultCode !== launcher.ResultCode.Success || !result.data) return null;
  // She may have picked a file that already exists, so its old contents go first.
  return targetOf(new File(result.data), FileMode.Truncate);
}

/** False when she closed the save screen. The app keeps no copy, and never deletes the document after an error. */
export function saveDiaryFile(name: string, file: DiaryFile, assertCurrent: () => void): Promise<boolean> {
  return whileBusy(() => saveVerified(() => choose(name, assertCurrent), file, assertCurrent));
}
