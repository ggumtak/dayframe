// A to-do note written on two devices: typed here while the other device's text arrives.
//   node scripts/preview/run.mjs --shots scripts/preview/note-shots.mjs --out <dir>
import { ids } from './fixtures.mjs';
import { releases, rpc } from './record-preview.mjs';

let db;
const server = () => db.tasks.find(task => task.id === ids.detailTask);
const equal = (got, want, what) => { if (got !== want) throw new Error(what + ': ' + JSON.stringify(got) + ' is not ' + JSON.stringify(want)); };
export default [{
  name: 'note-two-devices', path: '/task/' + ids.detailTask, initScript: rpc + releases,
  prepare: store => { db = store; server().notes = '우유\n빵'; },
  steps: [{ measure: async page => {
    const box = page.getByLabel('메모', { exact: true });
    equal(await box.inputValue(), '우유\n빵', 'at first');
    await box.click();
    await page.keyboard.press('Control+End');
    server().notes = '우유\n빵\n달걀';
    await page.keyboard.type(' 두 개', { delay: 60 });
    await page.waitForTimeout(2500);
    equal(server().notes, '우유\n빵 두 개\n달걀', 'the server');
    equal(await box.inputValue(), '우유\n빵 두 개', 'under the cursor');
    await page.keyboard.type('!', { delay: 60 });
    await page.getByLabel('제목', { exact: true }).click();
    await page.waitForTimeout(1500);
    equal(server().notes, '우유\n빵 두 개!\n달걀', 'the server after one more letter');
    equal(await box.inputValue(), '우유\n빵 두 개!\n달걀', 'after leaving the box');
    await box.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    await page.getByLabel('제목', { exact: true }).click();
    await page.waitForTimeout(1500);
    equal(server().notes, null, 'cleared');
    let sent = 0;
    page.on('request', request => { if (request.method() === 'PATCH') sent++; });
    await page.waitForTimeout(2500);
    equal(sent, 0, 'sent again');
    await box.click();
    await page.keyboard.type('마지막', { delay: 60 });
  } }, { measure: async page => {
    // Closed at once, before the pause that saves.
    await page.keyboard.type(' 글자', { delay: 10 });
    await page.locator('[aria-label="뒤로"], [aria-label="닫기"]').filter({ visible: true }).first().click();
    await page.waitForTimeout(1200);
    equal(server().notes, '마지막 글자', 'left at once');
  } }],
}];
