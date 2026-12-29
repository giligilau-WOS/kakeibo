// 提前繳卡費的屬性測試：帳單前一個月先繳掉（整張或部分），記錄、發薪日扣除、提醒、刪除還原。全程只用假試算表，金額虛構。
process.env.TZ = 'Asia/Taipei';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGas, rng, RUNS } from './helpers/gas.mjs';
import { buildWorkbook2026, buildWorkbook2027 } from './fixtures/workbook.mjs';

const N = RUNS;
const f = n => n.toLocaleString('en-US');
// 帳單月份 → 繳款月份：同年（12 月帳單、11 月繳）與跨年（2027/1 帳單、2026/12 繳）
const CASES = [{ y: 2026, m: 12, py: 2026, pm: 11, now: '2026-11-29T10:00:00+08:00' }, { y: 2027, m: 1, py: 2026, pm: 12, now: '2026-12-29T10:00:00+08:00' }];
function fresh(seed, now) {
  const g = loadGas({ props: { TOKEN: 't' }, now });
  buildWorkbook2026(g, { seed }); buildWorkbook2027(g, rng(seed));
  g.call('logSheet_', 2026); g.call('logSheet_', 2027);
  g.nextRequest();
  return g;
}
const pays = (g, C) => g.call('readLog_', C.py).filter(l => l.type === '提前繳卡費');
const n4cell = (g, C) => g.book(C.py).getSheetByName(C.py + '年' + C.pm + '月').cell(4, 14);
const n4 = (g, C) => Number(n4cell(g, C).v) || 0;
// 除了 N4、App紀錄 以外，兩本試算表的所有格子。P3（尚待圈存＝刷卡−N4）在真試算表是公式，假試算表會照著重算，所以也排除
function others(g, C) {
  // 假試算表讀到月表時才重算公式格：比對前每個月表都先讀一次，剩下的差異才是程式寫的
  for (const y of [2026, 2027]) for (const sh of g.book(y).sheets.values()) if (/年\d+月$/.test(sh.getName())) sh.getRange('A1').getValue();
  return JSON.stringify([2026, 2027].map(y => [...g.book(y).sheets.values()].filter(sh => sh.getName() !== 'App紀錄').map(sh => [sh.getName(),
    [...sh.cells].filter(([k]) => !(sh.getName() === C.py + '年' + C.pm + '月' && (k === '4,14' || k === '3,16'))).sort(), [...(sh.notes || new Map())].sort()])));
}
const day = (C, d) => C.py + '-' + String(C.pm).padStart(2, '0') + '-' + String(d).padStart(2, '0');
const cardRow = (g, C) => g.call('getAllocation_', C.y, C.m).list.find(x => x.key === 'card');

test('假試算表的格子編號格式和這份測試的比對一致（N4 有被排除、其他格沒有）', () => {
  const g = fresh(1, CASES[0].now), a = others(g, CASES[0]);
  g.book(2026).getSheetByName('2026年11月').set(4, 14, 777); assert.equal(others(g, CASES[0]), a, '改 N4 不算');
  g.book(2026).getSheetByName('2026年11月').set(4, 13, 777); assert.notEqual(others(g, CASES[0]), a, '改別格要看得出來');
});

test('提前繳：N4 加上金額、發薪日只轉還沒繳的、和圈存不重複扣；只動 N4 與 App紀錄；照新到舊刪完一切還原', () => {
  for (let i = 0; i < N; i++) {
    const C = CASES[i % 2], R = rng(61000 + i), g = fresh(61000 + i, C.now);
    if (R.bool()) g.book(C.py).getSheetByName(C.py + '年' + C.pm + '月').set(4, 14, R.bool() ? '' : 0);
    const bill = R.int(2000, 60000);
    g.call('setBill_', { y: C.y, m: C.m, amount: bill }); g.nextRequest();
    if (R.bool()) { g.call('setCircled_', C.py, C.pm, R.int(1, 3000)); g.nextRequest(); }
    const c0 = { ...n4cell(g, C) }, start = n4(g, C), oth = others(g, C), circled = g.call('cardBillPlan_', C.y, C.m).circled;
    g.nextRequest(); const base = cardRow(g, C), base0 = base ? base.planned : 0;
    assert.equal(base0, Math.max(0, bill - circled), '沒提前繳：整張帳單扣掉圈存');
    let paid = 0; const n = R.int(1, 4);
    for (let k = 0; k < n && paid < bill; k++) {
      const amt = R.bool(0.3) ? bill - paid : R.int(1, bill - paid);
      g.nextRequest(); const r = g.call('recordCardPrepay_', { y: C.y, m: C.m, date: day(C, R.int(1, 29)), amount: amt }); paid += amt;
      assert.equal(r.prepaid, paid); assert.match(r.message, paid === bill ? /已繳清$/ : new RegExp('還剩 \\$' + f(bill - paid) + '$'));
      assert.equal(n4(g, C), start + paid, 'N4 加上繳款金額');
      g.nextRequest(); const cb = g.call('cardBillPlan_', C.y, C.m);
      assert.equal(cb.prepaid, paid); assert.equal(cb.circled, circled, '提前繳的部分不能再被當成圈存');
      const a = g.call('getAllocation_', C.y, C.m), card = a.list.find(x => x.key === 'card'), info = a.list.find(x => x.key === 'card0');
      assert.equal(card ? card.planned : 0, Math.max(0, bill - circled - paid), '發薪日只轉還沒繳的');
      assert.equal(!!card, !info, '不用轉時改顯示說明列');
      if (paid >= bill) assert.match(info.note, /已繳清，不用轉$/);
    }
    assert.equal(others(g, C), oth, '除了 N4 與 App紀錄，其他格子都不動');
    // 其他紀錄列得到、可刪；不是最新那筆會被擋下且不改任何東西
    g.nextRequest(); const list = Array.from(g.call('getMonthLogs_', C.py, C.pm).list).filter(x => x.type === '提前繳卡費');
    assert.equal(list.length, pays(g, C).length); assert.ok(list.every(x => x.canDelete));
    const ls = pays(g, C);
    if (ls.length > 1) { const b4 = n4(g, C); g.nextRequest(); assert.throws(() => g.call('deleteLog_', C.py, ls[0].row, { type: '提前繳卡費', amount: ls[0].amount }), /之後又改過/); assert.equal(n4(g, C), b4); assert.equal(pays(g, C).length, ls.length); }
    for (const l of ls.slice().reverse()) { g.nextRequest(); g.call('deleteLog_', C.py, l.row, { type: '提前繳卡費', amount: l.amount }); }
    g.nextRequest();
    assert.equal(n4(g, C), start); assert.equal(n4cell(g, C).f || '', c0.f || '', 'N4 原本是公式就還原公式'); assert.equal(others(g, C), oth);
    const back = cardRow(g, C); assert.equal(back ? back.planned : 0, base0, '刪完後發薪日回到原本金額');
  }
});

test('提前繳：N4 原本是公式，刪除後公式還原', () => {
  const C = CASES[1], g = fresh(7, C.now);
  g.book(2026).getSheetByName('2026年12月').put(4, 14, { v: 300, f: '=100+200' });
  g.call('setBill_', { y: 2027, m: 1, amount: 4321 }); g.nextRequest();
  g.call('recordCardPrepay_', { y: 2027, m: 1, date: '2026-12-24', amount: 1000 }); g.nextRequest();
  assert.equal(n4(g, C), 1300);
  g.call('deleteLog_', 2026, pays(g, C)[0].row);
  assert.equal(n4cell(g, C).f, '=100+200');
});

test('提前繳：和圈存交錯記錄再照新到舊刪，N4 回原值；順序不影響發薪日金額', () => {
  for (let i = 0; i < N; i++) {
    const C = CASES[i % 2], R = rng(62000 + i), g = fresh(62000 + i, C.now), bill = R.int(20000, 60000);
    g.call('setBill_', { y: C.y, m: C.m, amount: bill }); g.nextRequest();
    const start = n4(g, C), total = g.call('readTopRaw_', C.py, C.pm).cardTotal, half = g.call('readTopRaw_', C.py, C.pm).cardThis;
    let circ = 0, paid = 0;
    for (let k = 0; k < 4; k++) {
      const amt = R.int(1, 2000); g.nextRequest();
      if (R.bool()) { g.call('setCircled_', C.py, C.pm, amt); circ += amt; } else { g.call('recordCardPrepay_', { y: C.y, m: C.m, date: day(C, 5), amount: amt }); paid += amt; }
    }
    g.nextRequest(); const cb = g.call('cardBillPlan_', C.y, C.m);
    assert.equal(cb.prepaid, paid);
    const share = total > 0 ? Math.min(1, (start + circ) / total) * half : 0;
    const pp = C.pm === 1 ? { y: C.py - 1, m: 12 } : { y: C.py, m: C.pm - 1 }, t2 = g.call('readTopRaw_', pp.y, pp.m), late = t2.cardTotal > 0 && t2.circled > 0 ? Math.min(1, t2.circled / t2.cardTotal) * t2.cardNext : 0;
    assert.equal(cb.circled, Math.round(late + share), '圈存只算圈存記錄的部分');
    for (const l of g.call('readLog_', C.py).filter(l => l.type === '圈存' || l.type === '提前繳卡費').reverse()) { g.nextRequest(); g.call('deleteLog_', C.py, l.row); }
    assert.equal(n4(g, C), start);
  }
});

test('提前繳：同一個請求送兩次（逾時重送）只記一次；刪除重送也不會多刪', () => {
  for (const C of CASES) {
    const g = fresh(31, C.now), start = n4(g, C);
    g.call('setBill_', { y: C.y, m: C.m, amount: 9000 }); g.nextRequest();
    const a = { y: C.y, m: C.m, date: day(C, 24), amount: 4000, rid: 'pp-1' };
    g.call('api', 't', 'cardPrepay', a); g.nextRequest();
    assert.ok(g.call('api', 't', 'cardPrepay', a).duplicate); g.nextRequest();
    assert.equal(n4(g, C), start + 4000); assert.equal(pays(g, C).length, 1);
    const del = { y: C.py, row: pays(g, C)[0].row, type: '提前繳卡費', amount: 4000, rid: 'pp-2' };
    g.call('api', 't', 'deleteLog', del); g.nextRequest(); g.call('api', 't', 'deleteLog', del); g.nextRequest();
    assert.equal(n4(g, C), start); assert.equal(pays(g, C).length, 0);
  }
});

test('提前繳：帳單沒輸入、金額不對、日期不在帳單前一個月或還沒到，都擋下且什麼都不寫', () => {
  for (const C of CASES) {
    const g = fresh(41, C.now), snap = () => JSON.stringify([others(g, C), n4(g, C), pays(g, C).length]);
    const go = a => { g.nextRequest(); return g.call('recordCardPrepay_', { y: C.y, m: C.m, date: day(C, 24), amount: 100, ...a }); };
    let s = snap();
    assert.throws(() => go({}), /請先輸入 \d+ 月 6 日的帳單金額/); assert.equal(snap(), s);
    g.nextRequest(); g.call('setBill_', { y: C.y, m: C.m, amount: 5000 }); s = snap();
    const ym = C.y + '-' + String(C.m).padStart(2, '0');
    [[{ amount: 0 }, /請輸入繳款金額/], [{ amount: -5 }, /請輸入繳款金額/], [{ amount: 'abc' }, /請輸入繳款金額/], [{ amount: 5001 }, /超過這張帳單還沒繳的 \$5,000/],
     [{ date: day(C, 30) }, /還沒到/], [{ date: C.py + '-' + (C.pm - 1) + '-15' }, /要在 \d+ 年 \d+ 月/], [{ date: day(C, 0) }, /日期不正確/], [{ date: '亂寫' }, /日期不正確/], [{ y: 2026, m: 13 }, /月份不正確/]]
      .forEach(([a, re]) => { assert.throws(() => go(a), re, JSON.stringify(a)); assert.equal(snap(), s, '擋下時什麼都不寫：' + JSON.stringify(a)); });
    // 帳單當月才繳：請用發薪日分配的「已轉」（當月應有現金期初已扣過刷卡，再扣會重複）
    g.setNow(ym + '-04T10:00:00+08:00'); assert.throws(() => go({ date: ym + '-03' }), /發薪日分配/); assert.equal(snap(), s);
    // 次月補記上個月繳的可以；繳清後不能再記
    go({ amount: 5000 }); assert.throws(() => go({ amount: 1 }), /已經記錄繳清/);
  }
  // 月底邊界：2027 年 2 月沒有 29 日；2/28、12/31 可以記
  const e = fresh(43, '2027-03-02T10:00:00+08:00');
  e.call('setBill_', { y: 2027, m: 3, amount: 900 }); e.nextRequest();
  assert.throws(() => e.call('recordCardPrepay_', { y: 2027, m: 3, date: '2027-02-29', amount: 5 }), /日期不正確/); e.nextRequest();
  assert.equal(e.call('recordCardPrepay_', { y: 2027, m: 3, date: '2027-02-28', amount: 900 }).prepaid, 900); e.nextRequest();
  e.call('setBill_', { y: 2027, m: 1, amount: 700 }); e.nextRequest();
  assert.equal(e.call('recordCardPrepay_', { y: 2027, m: 1, date: '2026-12-31', amount: 700 }).prepaid, 700); e.nextRequest();
  assert.equal(e.call('getBill_', 2027, 3).prepaid, 900, '兩張帳單各算各的');
  const g = fresh(42, '2026-12-29T10:00:00+08:00');   // 2025 是舊格式，不能寫
  g.call('setBill_', { y: 2026, m: 1, amount: 100 }); g.nextRequest();
  assert.throws(() => g.call('recordCardPrepay_', { y: 2026, m: 1, date: '2025-12-20', amount: 50 }), /2025 年的試算表不支援/);
});

test('提前繳：寫紀錄那一步失敗時，N4 改回原值（不留下沒有紀錄的金額）', () => {
  const C = CASES[1], g = fresh(51, C.now), start = n4(g, C);
  g.call('setBill_', { y: 2027, m: 1, amount: 5000 }); g.nextRequest();
  const orig = g.ctx.appendLog_; g.ctx.appendLog_ = () => { throw new Error('Google 忙線'); };
  try { assert.throws(() => g.call('recordCardPrepay_', { y: 2027, m: 1, date: '2026-12-24', amount: 3000 }), /Google 忙線/); } finally { g.ctx.appendLog_ = orig; }
  g.nextRequest(); assert.equal(n4(g, C), start); assert.equal(pays(g, C).length, 0);
});

test('提前繳：今日建議與晚間提醒。繳清顯示已繳清、不警告還差；部分繳只說剩下的；說明列不影響「全部完成」', () => {
  const g = fresh(71, '2026-12-29T10:00:00+08:00');
  g.book(2027).getSheetByName('2027年1月').set(1, 2, 70000).set(2, 4, 5000).set(2, 6, 3000);
  g.call('setBill_', { y: 2027, m: 1, amount: 8000 }); g.nextRequest();
  g.call('recordCardPrepay_', { y: 2027, m: 1, date: '2026-12-24', amount: 5000 });
  const tip = d => { g.nextRequest(); return g.call('getDashboard_', d).tips.find(x => /卡費 \$/.test(x.text)); };
  const night = () => { g.setNow('2027-01-05T20:00:00+08:00'); g.nextRequest(); const r = JSON.stringify(g.call('dailyCheck_')); g.setNow('2027-01-03T09:00:00+08:00'); return r; };
  g.setNow('2027-01-03T09:00:00+08:00');
  let t = tip('2027-01-03');
  assert.equal(t.text, '6 號扣卡費 $3,000（帳單 $8,000，12/24 已提前繳 $5,000），請確認待繳戶餘額足夠。');
  assert.match(night(), /明天 6 號扣卡費 \$3,000/);
  g.nextRequest(); const part = cardRow(g, CASES[1]);
  assert.equal(part.planned, 3000); assert.match(part.note, /12\/24 已提前繳 \$5,000＝ \$3,000/);
  g.nextRequest(); g.call('setAllocItem_', { y: 2027, m: 1, key: 'card', done: true });
  t = tip('2027-01-03'); assert.equal(t.level, 'ok'); assert.match(t.text, /足夠。$/);
  g.nextRequest(); g.call('setAllocItem_', { y: 2027, m: 1, key: 'card', done: false });
  g.nextRequest(); g.call('recordCardPrepay_', { y: 2027, m: 1, date: '2026-12-26', amount: 3000 });
  t = tip('2027-01-03'); assert.equal(t.level, 'ok');
  assert.equal(t.text, '1 月 6 日卡費 $8,000，12/24 已提前繳 $5,000、12/26 已提前繳 $3,000，已繳清，不用再轉。');
  const n = night(); assert.match(n, /1 月 6 日卡費 \$8,000 已提前繳清/); assert.doesNotMatch(n, /確認待繳戶/);
  g.nextRequest(); let a = g.call('getAllocation_', 2027, 1);
  const todo = a.list.filter(x => !x.info); assert.ok(todo.length > 0 && !a.done);
  todo.forEach(x => { g.nextRequest(); g.call('setAllocItem_', { y: 2027, m: 1, key: x.key, done: true }); });
  g.nextRequest(); assert.ok(g.call('getAllocation_', 2027, 1).done, '其他都已轉就算完成，不用理會卡費說明列');
});

test('提前繳＋國旅刷卡（2027）：國旅那份改從國旅專款撥回日常戶；日常戶前後合計付出＝帳單−國旅，專款付出＝國旅', () => {
  let seen = 0;
  for (let i = 0; i < N; i++) {
    const R = rng(63000 + i), g = fresh(63000 + i, '2027-03-28T10:00:00+08:00'), sh = g.book(2027).getSheetByName('2027年3月');
    const travel = R.int(1, 40) * 100, bill = travel + R.int(0, 20000);
    sh.set(16, 11, '2027-03-10').set(16, 12, '國旅專款(不扣日常預算)').set(16, 13, '車票').set(16, 14, travel).set(16, 16, '聯邦信用卡').set(16, 17, '');
    g.call('setBill_', { y: 2027, m: 4, amount: bill }); g.nextRequest();
    const cb0 = g.call('cardBillPlan_', 2027, 4); if (cb0.travel !== travel || cb0.circled || cb0.twPaid) continue; seen++;
    const paid = R.bool(0.4) ? bill : R.int(1, bill);
    g.call('recordCardPrepay_', { y: 2027, m: 4, date: '2027-03-25', amount: paid }); g.nextRequest();
    const l = g.call('getAllocation_', 2027, 4).list, card = l.find(x => x.key === 'card'), tr = l.find(x => x.key === 'travel');
    assert.equal(tr.to, '郵局日常戶'); assert.equal(tr.planned, travel);
    assert.equal(paid + (card ? card.planned : 0), bill, '帳單剛好付完');
    assert.equal(paid + (card ? card.planned : 0) - tr.planned, bill - travel, '日常戶實際負擔不含國旅');
  }
  assert.ok(seen >= N / 2, '要真的測到有國旅刷卡的情況：' + seen);
});
