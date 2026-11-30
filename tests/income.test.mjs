// 收入：記到「收入」表、選科目時加到預算、刪除還原的屬性測試。全程只用假試算表。
process.env.TZ = 'Asia/Taipei';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGas, rng, RUNS } from './helpers/gas.mjs';
import { buildWorkbook2026, CATS } from './fixtures/workbook.mjs';

const TYPES = ['其他收入', '股息收入', '不休假獎金'];
function fresh(seed, opt) {
  const g = loadGas({ props: { TOKEN: 't' } });
  const wb = buildWorkbook2026(g, Object.assign({ seed }, opt || {}));
  return { g, wb, inc: g.book(2026).getSheetByName('收入') };
}
// 收入表的公式、值、備註全部一起比
const incSnap = inc => JSON.stringify([[...inc.cells].sort(), [...inc.notes].sort()]);
const sumF = f => f ? f.slice(1).split('+').reduce((a, x) => a + Number(x), 0) : 0;
const cellTotal = c => c.f ? sumF(c.f) : (Number(c.v) || 0);
const logs = g => g.call('readLog_', 2026).filter(l => l.type === '收入');

test('收入：任意記多筆（不同類別、月份、有無科目），每格都等於原本加上記的金額；照任意順序刪到只剩可刪的，最後全刪完收入表一格不差', () => {
  for (let i = 0; i < RUNS; i++) {
    const R = rng(12000 + i), { g, inc } = fresh(12000 + i);
    const s0 = incSnap(inc), rowOf = { 其他收入: 9, 股息收入: 8, 不休假獎金: 7 };
    const before = {}, added = {};
    const n = R.int(1, 5);
    for (let k = 0; k < n; k++) {
      const type = R.pick(TYPES), m = R.pick([1, 10, 11, 11, 12]), amt = R.amount(), key = rowOf[type] + ',' + (1 + m);
      if (!(key in before)) before[key] = cellTotal(inc.cell(rowOf[type], 1 + m));
      g.nextRequest();
      g.call('addIncome_', { date: '2026-' + String(m).padStart(2, '0') + '-0' + R.int(1, 9), type, amount: amt, note: R.pick(['', '代墊款', '補助']), cat: R.pick(['', '', ...CATS]) });
      added[key] = (added[key] || 0) + amt;
    }
    for (const key of Object.keys(added)) {
      const [r, c] = key.split(',').map(Number);
      assert.equal(cellTotal(inc.cell(r, c)), before[key] + added[key], key + '：公式合計＝原本＋記的金額');
      assert.match(inc.cell(r, c).f, /^=/, '寫成公式，保留使用者原本的寫法');
    }
    // 刪除：只有「這格最後一次修改」那筆能刪，其他會被擋下且不改任何東西
    let guard = 0;
    while (logs(g).length && guard++ < 50) {
      const l = R.pick(logs(g)), snapBefore = incSnap(inc), nBefore = logs(g).length;
      g.nextRequest();
      try { g.call('deleteLog_', 2026, l.row); }
      catch (e) {
        assert.match(e.message, /之後又改過/);
        assert.equal(incSnap(inc), snapBefore, '被擋下時收入表不能變'); assert.equal(logs(g).length, nBefore);
      }
    }
    assert.equal(logs(g).length, 0);
    assert.equal(incSnap(inc), s0, '全部刪除後，收入表（公式、值、備註）回到原狀');
  }
});

test('收入：選了科目時，不論試算表有沒有自動刪減預算，那個科目剛好多出收入金額、其他科目不變；沒選科目就不調整任何科目', () => {
  const stats = { cut: 0, plain: 0, nocat: 0 };
  for (let i = 0; i < RUNS; i++) {
    const R = rng(12600 + i);
    const budgets = [R.int(0, 80) * 100, R.int(60, 150) * 100, R.int(0, 30) * 100, R.int(10, 40) * 100, R.int(5, 30) * 100, R.int(20, 60) * 100];
    const plan = budgets.reduce((a, b) => a + b, 0);
    const cut = { base: plan + R.int(-15000, 3000), floors: { 食物: R.int(0, 90) * 100, 娛樂: R.int(0, 10) * 100, 其他: R.int(0, 40) * 100 } };
    const { g, wb } = fresh(12600 + i, { budgets, cut });
    const cat = R.pick(['', ...CATS]), amt = R.pick([1, R.int(1, 3000), R.int(1, 20000)]);
    const t0 = g.call('readTopRaw_', 2026, 11);
    const sheet0 = CATS.map((c, j) => Number(wb.month(11).val(8, 2 + j)));
    g.call('addIncome_', { date: '2026-11-18', type: '其他收入', amount: amt, note: '代墊款', cat });
    g.nextRequest();
    const t1 = g.call('readTopRaw_', 2026, 11);
    const sheet1 = CATS.map((c, j) => Number(wb.month(11).val(8, 2 + j)));
    if (cat) {
      CATS.forEach((c, j) => assert.equal(t1.cats[j].budget - t0.cats[j].budget, c === cat ? amt : 0, c + '（選 ' + cat + '，收入 ' + amt + '）'));
      assert.equal(t1.budget - t0.budget, amt, '總預算多出收入金額');
      const d = JSON.parse(logs(g).pop().data);
      assert.equal(d.absorbed + d.extra, amt);
      d.absorbed > 0 ? stats.cut++ : stats.plain++;
    } else {
      // 沒選科目：App 不加任何調整，各科目的變化就是試算表自己的變化
      CATS.forEach((c, j) => assert.equal(t1.cats[j].budget - t0.cats[j].budget, sheet1[j] - sheet0[j], c));
      stats.nocat++;
    }
    // 刪除後回到記之前
    g.call('deleteLog_', 2026, logs(g).pop().row); g.nextRequest();
    const t2 = g.call('readTopRaw_', 2026, 11);
    CATS.forEach((c, j) => assert.equal(t2.cats[j].budget, t0.cats[j].budget, '刪除後 ' + c + ' 回到原值'));
  }
  assert.ok(stats.cut >= 50 && stats.plain >= 50 && stats.nocat >= 50, '三種情況都要測到夠多次：' + JSON.stringify(stats));
});

test('收入：格子原本是公式、數字或空白都能接上；備註附加在原本的備註後面', () => {
  const { g, inc } = fresh(7);
  g.call('addIncome_', { date: '2026-11-20', type: '其他收入', amount: 500, note: '主日學代墊款' });
  assert.equal(inc.cell(9, 12).f, '=300+500');
  assert.equal(inc.getRange(9, 12).getNote(), '代墊款 300\n11/20 主日學代墊款 500');
  inc.set(8, 6, 1200);   // 股息 5 月原本是數字
  g.call('addIncome_', { date: '2026-05-03', type: '股息收入', amount: 32 });
  assert.equal(inc.cell(8, 6).f, '=1200+32');
  g.call('addIncome_', { date: '2026-03-03', type: '不休假獎金', amount: 16000 });
  assert.equal(inc.cell(7, 4).f, '=16000');
  assert.equal(inc.getRange(7, 4).getNote(), '3/3 不休假獎金 16000');
});

test('收入：0 元、不認得的類別、找不到那一列、沒有那年的試算表都會擋下，不改任何格子', () => {
  const { g, inc } = fresh(8);
  const s0 = incSnap(inc);
  assert.throws(() => g.call('addIncome_', { date: '2026-11-18', type: '其他收入', amount: 0 }), /請輸入收入金額/);
  assert.throws(() => g.call('addIncome_', { date: '2026-11-18', type: '樂透', amount: 100 }), /不認得的收入類別/);
  inc.set(9, 1, '雜項');   // 改掉標題：找不到「其他收入」那一列
  assert.throws(() => g.call('addIncome_', { date: '2026-11-18', type: '其他收入', amount: 100 }), /找不到「其他收入」那一列/);
  inc.set(9, 1, '其他收入（獎金、補助等）');
  assert.throws(() => g.call('addIncome_', { date: '2031-01-05', type: '其他收入', amount: 100 }), /沒有 2031 年的試算表/);
  assert.equal(incSnap(inc), s0);
  assert.equal(logs(g).length, 0);
});

test('收入：同一筆送兩次（逾時重送）只記一筆；不同編號照常記兩筆', () => {
  const { g, inc } = fresh(9), args = { date: '2026-11-18', type: '其他收入', amount: 250, note: '', rid: 'r-inc-1' };
  g.call('api', 't', 'addIncome', { ...args }); g.nextRequest(); g.call('api', 't', 'addIncome', { ...args }); g.nextRequest();
  assert.equal(logs(g).length, 1); assert.equal(inc.cell(9, 12).f, '=300+250');
  g.call('api', 't', 'addIncome', { ...args, rid: 'r-inc-2' }); g.nextRequest();
  assert.equal(logs(g).length, 2); assert.equal(inc.cell(9, 12).f, '=300+250+250');
  const list = g.call('api', 't', 'incomes', { y: 2026, m: 11 }).list;
  assert.equal(list.length, 2); assert.deepEqual(Array.from(g.call('api', 't', 'incomes', { y: 2026, m: 11 }).types), TYPES);
});
