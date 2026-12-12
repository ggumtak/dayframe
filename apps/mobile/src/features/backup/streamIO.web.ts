import { type BackupFile, backupFileName } from './format.ts';
import { BLOCK_SIZE, decodeBackup, encodeBackup } from './streamFormat.ts';

export async function saveFile(backup: BackupFile, assertCurrent?: () => void): Promise<{ saved: true; name: string } | { saved: false }> {
  const name = backupFileName(new Date(), 2);
  // Browser-managed download. Pass chunks directly to the browser's Blob
  // storage instead of retaining every block in a JS array.
  const chunks = encodeBackup(backup);
  const stream = new ReadableStream({
    pull(controller) {
      const chunk = chunks.next();
      if (chunk.done) controller.close();
      else controller.enqueue(chunk.value);
    },
  });
  const blob = await new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson' } }).blob();
  assertCurrent?.();
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(blob);
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 30_000);
  return { saved: true, name };
}

export async function pickFile(): Promise<BackupFile | null> {
  const file = await new Promise<File | null>(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,.jsonl,.ndjson';
    input.oncancel = () => resolve(null);
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });
  if (!file) return null;
  let offset = 0;
  return decodeBackup(async () => {
    const bytes = await file.slice(offset, offset + BLOCK_SIZE).arrayBuffer();
    offset += bytes.byteLength;
    return new Uint8Array(bytes);
  });
}
