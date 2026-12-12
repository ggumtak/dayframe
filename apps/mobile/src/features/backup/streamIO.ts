import { Directory, File, FileMode, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { type BackupFile, backupFileName } from './format.ts';
import { BLOCK_SIZE, decodeBackup, encodeBackup } from './streamFormat.ts';

// A SAF content:// URI cannot be opened in read/write mode. Always use the
// exact URI returned by the system, with a single access mode per handle.
export async function readBackupFile(file: File): Promise<BackupFile> {
  const handle = file.open(FileMode.ReadOnly);
  try {
    return await decodeBackup(() => handle.readBytes(BLOCK_SIZE));
  } finally {
    handle.close();
  }
}

/** Only for a new, empty document. A failed write lacks a valid end record. */
export async function writeBackupFile(file: File, backup: BackupFile, assertCurrent?: () => void): Promise<void> {
  const handle = file.open(FileMode.WriteOnly);
  try {
    for (const bytes of encodeBackup(backup)) {
      assertCurrent?.();
      await handle.writeBytes(bytes);
    }
  } finally {
    handle.close();
  }
}

export async function saveFile(backup: BackupFile, assertCurrent?: () => void): Promise<{ saved: true; name: string } | { saved: false }> {
  const name = backupFileName(new Date(), 2);
  let file: File;
  if (Platform.OS === 'android') {
    let folder: Directory;
    try {
      folder = await Directory.pickDirectoryAsync();
    } catch (error) {
      if (error instanceof Error && /cancel/i.test(error.message)) return { saved: false };
      throw error;
    }
    // The folder picker can outlive the account that opened it.
    assertCurrent?.();
    file = folder.createFile(name, 'application/x-ndjson');
  } else {
    file = new File(Paths.document, name);
    file.create();
  }
  // Do not delete SAF children by a tree URI on error. A retry creates a new
  // document, and a partial document can never pass the reader's footer check.
  await writeBackupFile(file, backup, assertCurrent);
  return { saved: true, name };
}

export async function pickFile(): Promise<BackupFile | null> {
  // Some USB providers advertise .jsonl as generic binary or text. Validate
  // the contents instead of trusting the extension or provider MIME type.
  const picked = await File.pickFileAsync({});
  return picked.canceled ? null : readBackupFile(picked.result);
}
