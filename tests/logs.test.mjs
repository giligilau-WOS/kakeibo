// 紀錄頁「其他紀錄」：getMonthLogs_ 只讀、只列這個月指定類型；可刪的類型刪除後試算表回到原狀。全程只用假試算表。
process.env.TZ = 'Asia/Taipei';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGas, rng, RUNS } from './helpers/gas.mjs';
import { buildWorkbook2026, CATS } from './fixtures/workbook.mjs';

const N = Math.max(60, Math.floor(RUNS / 5));
const bookSnap = book => JSON.stringify([...book.sheets].filter(([n]) => n !== 'App紀錄').map(([n, sh]) => [n, [...sh.cells].sort(), [...sh.notes].sort()]));
const SHOWN = ['收入', '繳費', '調撥', '調用', '調用歸還', '生活備用', '備用金動用', '備用金補回'];

function doRandom(g, R) {
  const kind = R.pick(['income', 'transfer', 'prepaid', 'borrow']), m = R.pick([10, 11, 11]);
  if (kind === 'income') g.call('addIncome_', { date: '2026-' + m + '-0' + R.int(1, 9), type: R.pick(['其他收入', '股息收入']), amount: R.int(1, 5000), cat: R.pick(['', ...CATS]) });
  else if (kind === 'transfer') { const from = R.pick(CATS); let to = R.pick(CATS); if (to === from) to = CATS[(CATS.indexOf(from) + 1) % CATS.length]; g.call('transferBudget_', { y: 2026, m, from, to, amount: R.int(1, 2000) }); }
  else if (kind === 'prepaid') g.call('recordPrepaid_', { key: R.pick(['台銀:11', '台銀:13']), amount: R.int(1, 9000), date: '2026-' + m + '-1' + R.int(0, 8) });
  else { const it = g.call('getEnvelopes_', 2026, 11).accounts[0].items.find(x => x.safe > 0); if (it) g.call('borrowEnvelope_', { key: it.key, amount: 1, cat: R.pick(CATS) }); }
  g.nextRequest();
}

test('其他紀錄：只列這個月、指定類型；讀取不改任何格子；調用類不能刪，其他類型都能刪', () => {
  for (let i = 0; i < N; i++) {
    const R = rng(15000 + i), g = loadGas({ props: { TOKEN: 't' } });
    buildWorkbook2026(g, { seed: 15000 + i });
    for (let k = 0, n = R.int(1, 6); k < n; k++) doRandom(g, R);
    const all = g.call('readLog_', 2026), snap = bookSnap(g.book(2026));
    for (const m of [10, 11]) {
      const list = Array.from(g.call('getMonthLogs_', 2026, m).list);
      const expect = all.filter(l => l.m === m && SHOWN.includes(l.type)).map(l => l.row);
      assert.deepEqual(list.map(x => x.row), expect, m + ' 月列出的紀錄要剛好是這個月的指定類型');
      list.forEach(x => assert.equal(x.canDelete, x.type !== '調用' && x.type !== '調用歸還', x.type));
    }
    assert.equal(bookSnap(g.book(2026)), snap, '讀取不能改任何格子');
  }
});

test('其他紀錄：照清單把能刪的全部刪掉（從新到舊），試算表回到記之前', () => {
  for (let i = 0; i < N; i++) {
    const R = rng(15500 + i), g = loadGas({ props: { TOKEN: 't' } });
    buildWorkbook2026(g, { seed: 15500 + i });
    g.call('readTopRaw_', 2026, 11); g.nextRequest();   // 假試算表的摘要列在第一次被讀時才算出來，先讀一次再取快照
    const s0 = bookSnap(g.book(2026));
    for (let k = 0, n = R.int(1, 6); k < n; k++) {
      const kind = R.pick(['income', 'transfer', 'prepaid']), m = 11;
      if (kind === 'income') g.call('addIncome_', { date: '2026-11-0' + R.int(1, 9), type: '其他收入', amount: R.int(1, 5000), cat: R.pick(['', ...CATS]) });
      else if (kind === 'transfer') g.call('transferBudget_', { y: 2026, m, from: '食物', to: '娛樂', amount: R.int(1, 2000) });
      else g.call('recordPrepaid_', { key: '台銀:11', amount: R.int(1, 9000), date: '2026-11-1' + R.int(0, 8) });
      g.nextRequest();
    }
    let list = Array.from(g.call('getMonthLogs_', 2026, 11).list);
    // 從最新的開始刪（同一格的收入只能先刪較新的）
    list.slice().reverse().forEach(x => { assert.ok(x.canDelete); g.call('deleteLog_', 2026, x.row); g.nextRequest(); });
    assert.equal(g.call('getMonthLogs_', 2026, 11).list.length, 0);
    assert.equal(bookSnap(g.book(2026)), s0, '全部刪除後試算表回到原狀');
  }
});
