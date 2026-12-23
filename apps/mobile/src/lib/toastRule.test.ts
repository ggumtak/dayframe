import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import { UNEXPLAINED_TOASTS } from './toastRule.ts';

/*
 * A toast is for what the screen does not already show (`ToastReason` in toast.ts). An error (`tone: 'error'`) and an
 * action (`actionLabel`) are allowed as they are; every other call must say `why`. The calls that were there before
 * the rule are counted per file in toastRule.ts and may only become fewer.
 */
const srcRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : [];
  });
}

/** Lines of the `showToast` calls that are neither an error nor an action and do not say why they are needed. */
export function unexplainedToasts(name: string, text: string): number[] {
  if (!text.includes('showToast(')) return [];
  const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'showToast') {
      const options = node.arguments[1];
      const explained = !!options && ts.isObjectLiteralExpression(options) && options.properties.some((property) => {
        const key = property.name && ts.isIdentifier(property.name) ? property.name.text : '';
        return key === 'actionLabel' || key === 'why'
          || (key === 'tone' && ts.isPropertyAssignment(property) && property.initializer.getText() === "'error'");
      });
      if (!explained) lines.push(file.getLineAndCharacterOfPosition(node.getStart()).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return lines;
}

test('a new toast says why the screen alone is not enough', () => {
  const offences: string[] = [];
  for (const path of sources(srcRoot)) {
    const name = relative(srcRoot, path).split('\\').join('/');
    const lines = unexplainedToasts(name, readFileSync(path, 'utf8'));
    const allowed = UNEXPLAINED_TOASTS[name] ?? 0;
    if (lines.length > allowed) offences.push(`${name}: ${lines.length} without a reason, ${allowed} allowed (lines ${lines.join(', ')})`);
  }
  assert.equal(offences.length, 0, "\nLeave the toast out if the screen shows the result. Otherwise add why: 'blocked' | "
    + "'background' | 'unseen' (see ToastReason in src/lib/toast.ts):\n" + offences.join('\n'));
});

test('the scanner accepts errors, actions and reasons, and catches the rest', () => {
  const source = [
    "showToast('저장했어요.');",
    "showToast('실패', { tone: 'error' });",
    "showToast('삭제', { actionLabel: '실행 취소', onAction });",
    "showToast('최대 3개', { why: 'blocked' });",
    "showToast('기본', { tone: 'default' });",
    'showToast(message, options);',
    "showToast('반만', ok ? undefined : { tone: 'error' });",
  ].join('\n');
  assert.deepEqual(unexplainedToasts('a.ts', source), [1, 5, 6, 7]);
});
