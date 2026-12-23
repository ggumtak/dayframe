import { type DiaryFile, utf8Blocks } from './handoff';

export async function saveDiaryFile(name: string, file: DiaryFile, assertCurrent: () => void): Promise<boolean> {
  const blob = new Blob([...utf8Blocks(file.text)], { type: 'text/plain;charset=utf-8' });
  assertCurrent();
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(blob);
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 30_000);
  return true;
}
