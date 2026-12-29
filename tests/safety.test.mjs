// 資料安全（第 1 批）：跨月改日期不遺失、自動加值不寫一半、刪除／修改前核對、重送不重複。全程只用假試算表。
process.env.TZ = 'Asia/Taipei';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGas, rng, RUNS } from './helpers/gas.mjs';
import { buildWorkbook2026, CATS } from './fixtures/workbook.mjs';

const N = Math.max(60, Math.floor(RUNS / 5));
const pad = n => String(n).padStart(2, '0');
function fresh(seed) {
  const g = loadGas({ props: { TOKEN: 't' } });
  const wb = buildWorkbook2026(g, { seed });
  return { g, wb };
}
const snap = (sh, fromRow = 1) => JSON.stringify([...sh.cells].filter(([k]) => +k.split(',')[0] >= fromRow).sort());
const bookSnap = book => JSON.stringify([...book.sheets].map(([n, sh]) => [n, [...sh.cells].sort(), [...sh.notes].sort()]));
const rows = (g, y, m) => Array.from(g.call('readLedgerRaw_', y, m).rows || g.call('readLedgerRaw_', y, m));
// 把流水帳填到只剩 free 個空列（測「快滿了」）
function fillLedger(sh, free) {
  const empty = [];
  for (let r = 16; r <= 515; r++) if (sh.val(r, 11) === '' && sh.val(r, 14) === '') empty.push(r);
  empty.slice(0, Math.max(0, empty.length - free)).forEach(r => sh.set(r, 11, '2026-11-01').set(r, 12, '其他').set(r, 13, '填充').set(r, 14, 1).set(r, 16, '現金'));
}

test('跨月改日期：目標月份沒有表或已經滿了 → 擋下且原紀錄一格不動；成功 → 新月份多一筆、原列清空', () => {
  let moved = 0, blocked = 0;
  for (let i = 0; i < N; i++) {
    const R = rng(31000 + i), { g, wb } = fresh(31000 + i);
    const add = g.call('addEntry_', { date: '2026-11-' + pad(R.int(1, 28)), cat: R.pick(CATS), item: '原本' + i, amount: R.int(1, 3000), pay: R.pick(['現金', '信用卡']) });
    g.nextRequest();
    const src = wb.month(11), was = { date: add.date, item: '原本' + i, amount: src.val(add.row, 14) };
    const kind = R.pick(['nosheet', 'full', 'ok']);
    const dest = kind === 'nosheet' ? '2026-08-15' : '2026-12-' + pad(R.int(1, 28));
    if (kind === 'full') fillLedger(wb.month(12), 0);
    const before = bookSnap(g.book(2026));
    const args = { y: 2026, m: 11, row: add.row, date: dest, cat: '食物', item: '改過' + i, amount: 77, pay: '現金', note: '', was };
    if (kind === 'ok') {
      const res = g.call('updateEntry_', args); g.nextRequest();
      assert.equal(src.val(add.row, 14), '', '原列要清空');
      assert.equal(wb.month(12).val(res.row, 13), '改過' + i, '新月份要有這筆');
      moved++;
    } else {
      assert.throws(() => g.call('updateEntry_', args));
      assert.equal(bookSnap(g.book(2026)), before, kind + '：擋下時試算表一格都不能變（原紀錄還在）');
      blocked++;
    }
  }
  assert.ok(moved >= 10 && blocked >= 20, JSON.stringify({ moved, blocked }));
});

test('一卡通自動加值：空列不夠放主筆＋加值時整組都不寫；夠的話主筆與每筆加值都寫入且回報的列正確', () => {
  let ok = 0, refused = 0;
  for (let i = 0; i < N; i++) {
    const R = rng(32000 + i), { g, wb } = fresh(32000 + i), sh = wb.month(11);
    g.call('setEcard_', { balance: 0 }); g.nextRequest();
    const amt = R.int(1, 2400), topups = Math.ceil(amt / 500), free = R.pick([topups, topups + 1, topups + 2, 1]);
    fillLedger(sh, free);
    const before = snap(sh, 16);
    const args = { date: '2026-11-' + pad(R.int(1, 18)), cat: R.pick(CATS), item: '捷運', amount: amt, pay: '一卡通' };
    if (free < 1 + topups) {
      assert.throws(() => g.call('addEntry_', args), /不夠|已滿/);
      assert.equal(snap(sh, 16), before, '不能只寫一半');
      refused++;
    } else {
      const res = g.call('addEntry_', args);
      assert.equal(res.written.length, 1 + topups);
      res.written.slice(1).forEach(w => { assert.equal(sh.val(w.row, 14), 500); assert.match(String(sh.val(w.row, 12)), /一卡通儲值/); });
      assert.equal(sh.val(res.written[0].row, 14), amt);
      ok++;
    }
  }
  assert.ok(ok >= 10 && refused >= 10, JSON.stringify({ ok, refused }));
});

test('記帳重送（同一個 rid）只記一組，含自動加值', () => {
  for (let i = 0; i < 40; i++) {
    const R = rng(33000 + i), { g, wb } = fresh(33000 + i), sh = wb.month(11);
    g.call('setEcard_', { balance: R.int(0, 300) }); g.nextRequest();
    const args = { date: '2026-11-10', cat: '食物', item: '早餐', amount: R.int(301, 1800), pay: '一卡通', rid: 'r' + i };
    const a = g.call('api', 't', 'add', { ...args }); g.nextRequest();
    const mid = snap(sh, 16);
    const b = g.call('api', 't', 'add', { ...args }); g.nextRequest();
    assert.ok(b.duplicate, '第二次要被認出是重送');
    assert.equal(snap(sh, 16), mid, '重送不能多記');
    assert.ok(a.written.length >= 2);
  }
});

test('刪除其他紀錄：帶類型與金額時，重送或過期畫面不會刪到下一筆', () => {
  for (let i = 0; i < N; i++) {
    const R = rng(34000 + i), { g } = fresh(34000 + i);
    const a1 = R.int(1, 2000), a2 = R.int(1, 2000);
    g.call('transferBudget_', { y: 2026, m: 11, from: '食物', to: '娛樂', amount: a1 }); g.nextRequest();
    g.call('transferBudget_', { y: 2026, m: 11, from: '其他', to: '娛樂', amount: a2 }); g.nextRequest();
    const logs = () => g.call('readLog_', 2026).filter(l => l.type === '調撥');
    const first = logs()[0];
    const args = { y: 2026, row: first.row, type: '調撥', amount: a1 };
    g.call('api', 't', 'deleteLog', { ...args }); g.nextRequest();   // 沒帶 rid：模擬換一顆按鈕重按
    assert.equal(logs().length, 1);
    const before = bookSnap(g.book(2026));
    if (a1 !== a2) {
      assert.throws(() => g.call('api', 't', 'deleteLog', { ...args }), /已經變動/);
      assert.equal(bookSnap(g.book(2026)), before, '擋下時第二筆調撥與預算都不能動');
      assert.equal(logs().length, 1);
    }
    assert.throws(() => g.call('api', 't', 'deleteLog', { ...args, type: '收入', amount: a2 }), /已經變動/, '類型不符也要擋');
    assert.equal(logs().length, 1);
  }
});

test('流水帳刪除／修改：那一列已被別的紀錄取代時擋下，不刪錯、不改錯；核對相符才動', () => {
  for (let i = 0; i < N; i++) {
    const R = rng(35000 + i), { g, wb } = fresh(35000 + i), sh = wb.month(11);
    const a = g.call('addEntry_', { date: '2026-11-05', cat: '食物', item: '舊的' + i, amount: R.int(1, 999), pay: '現金' }); g.nextRequest();
    const old = { date: a.date, item: '舊的' + i, amount: sh.val(a.row, 14) };
    g.call('deleteEntry_', { y: 2026, m: 11, row: a.row, ...old }); g.nextRequest();
    const b = g.call('addEntry_', { date: '2026-11-06', cat: '娛樂', item: '新的' + i, amount: R.int(1000, 2000), pay: '現金' }); g.nextRequest();
    assert.equal(b.row, a.row, '空列會被下一筆撿走（前提）');
    const before = snap(sh, 16);
    assert.throws(() => g.call('deleteEntry_', { y: 2026, m: 11, row: a.row, ...old }), /已經變動/);
    assert.throws(() => g.call('updateEntry_', { y: 2026, m: 11, row: a.row, date: '2026-11-07', cat: '其他', item: 'x', amount: 1, pay: '現金', was: old }), /已經變動/);
    assert.equal(snap(sh, 16), before, '新紀錄不能被刪掉或改掉');
    // 核對相符：正常修改
    g.call('updateEntry_', { y: 2026, m: 11, row: b.row, date: '2026-11-06', cat: '娛樂', item: '新的改', amount: 5, pay: '現金', was: { date: b.date, item: '新的' + i, amount: sh.val(b.row, 14) } });
    assert.equal(sh.val(b.row, 13), '新的改');
  }
});

test('會加減金額或寫紀錄的功能都在防重送清單裡；歸還、調撥、輸入帳單重送只算一次', () => {
  const g0 = loadGas({ props: { TOKEN: 't' } });
  const RID = g0.get('RID_METHODS');
  ['add', 'update', 'delete', 'deleteLog', 'repay', 'borrow', 'borrowDefer', 'borrowForgive', 'transfer', 'setBill', 'payPrepaid', 'addIncome', 'circle', 'cardPrepay', 'lifePay', 'efUse', 'efRepay', 'undoAdd', 'saveSub', 'undoSub']
    .forEach(k => assert.ok(RID[k], k + ' 要在 RID_METHODS'));
  const { g } = fresh(36000);
  g.call('api', 't', 'transfer', { y: 2026, m: 11, from: '食物', to: '娛樂', amount: 300, rid: 'x1' }); g.nextRequest();
  g.call('api', 't', 'transfer', { y: 2026, m: 11, from: '食物', to: '娛樂', amount: 300, rid: 'x1' }); g.nextRequest();
  assert.equal(g.call('readLog_', 2026).filter(l => l.type === '調撥').length, 1, '調撥重送只記一次');
  g.call('api', 't', 'setBill', { y: 2026, m: 12, amount: 12345, rid: 'b1' }); g.nextRequest();
  const d = g.call('api', 't', 'setBill', { y: 2026, m: 12, amount: 12345, rid: 'b1' }); g.nextRequest();
  assert.ok(d.duplicate);
  assert.equal(g.call('readLog_', 2026).filter(l => l.type === '帳單' && l.m === 12 && String(l.data || '').charAt(0) !== '[').length, 1, '帳單重送只記一次');
  const it = g.call('getEnvelopes_', 2026, 11).accounts[0].items.find(x => x.safe > 0);
  g.call('borrowEnvelope_', { key: it.key, amount: 90, cat: '食物' }); g.nextRequest();
  const id = g.call('borrowsOpen_', 2026).find(b => b.amount === 90).id;
  g.call('api', 't', 'repay', { id, amount: 40, rid: 'p1' }); g.nextRequest();
  g.call('api', 't', 'repay', { id, amount: 40, rid: 'p1' }); g.nextRequest();
  assert.equal(g.call('borrowsOpen_', 2026).find(b => b.id === id).amount, 50, '歸還重送只扣一次');
});

test('月底結帳不再檢查「本月刷卡都已圈存」（使用者平常不先圈存）', () => {
  const { g } = fresh(37000);
  const c = g.call('getClose_', 2026, 11);
  assert.ok(!c.items.some(x => x.key === 'circle' || /圈存/.test(x.title)), c.items.map(x => x.title).join('、'));
});

test('對帳移出改記刷卡（moveToCard）：成功時原本那筆扣掉、多一筆刷卡；新增失敗時原本那筆（含算式與備註）照原樣還原', () => {
  let ok = 0, rolled = 0;
  for (let i = 0; i < N; i++) {
    const R = rng(38000 + i), { g, wb } = fresh(38000 + i), sh = wb.month(11);
    const a = g.call('addEntry_', { date: '2026-11-08', cat: '食物', item: '市場' + i, amount: 900, pay: '現金', note: '早餐 120＋菜 780' }); g.nextRequest();
    const useFormula = R.bool();
    if (useFormula) sh.put(a.row, 14, { v: 900, f: '=120+780' });
    const was = { date: a.date, item: '市場' + i, amount: 900 };
    const fail = R.bool();
    if (fail) fillLedger(sh, 0);   // 沒有空列：新增刷卡一定失敗
    // 假試算表不計算公式（setFormula 後的值不會重算），所以有公式的格子比公式、沒公式的比值
    const snapF = () => JSON.stringify([...sh.cells].filter(([k]) => +k.split(',')[0] >= 16).sort().map(([k, c]) => [k, c.f ? { f: c.f } : { v: c.v }]));
    const before = snapF();
    const args = { y: 2026, m: 11, row: a.row, was, amount: 120, note: '早餐 120（已移出 780 改記刷卡）', add: { date: a.date, cat: '食物', item: '全聯', amount: 780, pay: '信用卡', note: '' } };
    if (fail) {
      assert.throws(() => g.call('api', 't', 'moveToCard', { ...args }), /已經還原.*原文/);
      assert.equal(snapF(), before, '新增失敗：原本那筆的金額' + (useFormula ? '（算式）' : '') + '與備註要照原樣');
      if (useFormula) assert.equal(sh.cell(a.row, 14).f, '=120+780');
      assert.equal(g.lockState.held, false);
      rolled++;
    } else {
      const res = g.call('api', 't', 'moveToCard', { ...args }); g.nextRequest();
      assert.equal(sh.val(a.row, 14), 120); assert.match(String(sh.val(a.row, 17)), /已移出 780/);
      assert.equal(sh.val(res.row, 14), 780); assert.match(String(sh.val(res.row, 16)), /聯邦|信用卡/);
      ok++;
    }
  }
  assert.ok(ok >= 10 && rolled >= 10, JSON.stringify({ ok, rolled }));
});
