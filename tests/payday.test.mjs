// 發薪日分配、帳單同步卡費表、圈存金額、調用延後／不還的屬性測試。全程只用假試算表。
process.env.TZ = 'Asia/Taipei';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGas, rng, RUNS } from './helpers/gas.mjs';
import { buildWorkbook2026, buildWorkbook2027, SUBS_2026, FAKE_2027 } from './fixtures/workbook.mjs';

const N = Math.max(80, Math.floor(RUNS / 4));
function fresh(seed, now) {
  const g = loadGas({ props: { TOKEN: 't' }, now });
  const wb = buildWorkbook2026(g, { seed });
  return { g, wb, card: g.book(2026).getSheetByName('卡費'), card27: g.book(2027).getSheetByName('卡費') };
}
const snap = sh => JSON.stringify([[...sh.cells].sort(), [...sh.notes].sort()]);
const logs = (g, type) => g.call('readLog_', 2026).filter(l => l.type === type);
const nonFixedRow = sh => { for (let r = 1; r <= 40; r++) if (String(sh.val(r, 1)).trim() === '非固定消費') return r; return 0; };
const BILL = 15000;   // 在 App 輸入的 12 月帳單（編的整千數；repo 公開，不能用真實金額）
const money = n => '$' + n.toLocaleString('en-US');
const fixedOf = m => SUBS_2026.reduce((s, [, v]) => s + (v[m - 1] || 0), 0);

test('帳單同步：卡費表「非固定消費」＝帳單 − 固定訂閱；訂閱列不動；照任意順序刪到全刪完，卡費表一格不差；之後又改過的不准刪', () => {
  for (let i = 0; i < N; i++) {
    const R = rng(21000 + i), { g, card, card27 } = fresh(21000 + i), s0 = snap(card), s27 = snap(card27), row = nonFixedRow(card);
    const subRows = () => JSON.stringify(SUBS_2026.map((_, k) => [...Array(12)].map((__, c) => card.cell(7 + k, 2 + c))));
    const sub0 = subRows();
    for (let k = 0, n = R.int(1, 5); k < n; k++) {
      const m = R.pick([1, 2, 11, 12, 12]), amt = R.int(1, 60000);
      g.nextRequest(); g.call('setBill_', { y: 2026, m, amount: amt });
      const f = fixedOf(m);
      assert.equal(card.cell(row, 1 + m).f, '=' + amt + (f ? '-' + f : ''), m + ' 月非固定消費');
      g.nextRequest(); assert.equal(g.call('getBill_', 2026, m).bill, amt, '帳單金額以最後輸入的為準');
    }
    assert.equal(subRows(), sub0, '訂閱列不能被動到');
    // 隨機刪：只有「這格最後一次修改」能刪
    let guard = 0;
    while (logs(g, '帳單').length && guard++ < 60) {
      const l = R.pick(logs(g, '帳單')), before = snap(card), n0 = logs(g, '帳單').length;
      g.nextRequest();
      try { g.call('deleteLog_', 2026, l.row); } catch (e) { assert.match(e.message, /之後又改過/); assert.equal(snap(card), before); assert.equal(logs(g, '帳單').length, n0); }
    }
    assert.equal(snap(card), s0, '全部刪除後卡費表回到原狀');
    // 手改過就擋下
    g.nextRequest(); g.call('setBill_', { y: 2026, m: 12, amount: 9999 });
    card.put(row, 13, { v: 1, f: '=1' });
    g.nextRequest(); assert.throws(() => g.call('deleteLog_', 2026, logs(g, '帳單').pop().row), /之後又改過/);
    // 2027 的非固定那一列是公式自動連動：不改
    g.nextRequest(); g.call('setBill_', { y: 2027, m: 3, amount: 5000 });
    assert.equal(snap(card27), s27, '2027 卡費表不改');
  }
});

test('帳單同步：貼上的明細不會被當成帳單金額；帳單紀錄在「其他紀錄」列出且可刪', () => {
  const { g } = fresh(7);
  g.call('setBill_', { y: 2026, m: 12, amount: 12345 }); g.nextRequest();
  g.call('appendLog_', 2026, { type: '帳單', date: '2026-11-18', m: 12, name: '12月6日帳單（明細）', amount: 999, acct: '信用卡', data: JSON.stringify([{ amount: 999 }]) }); g.nextRequest();
  const b = g.call('getBill_', 2026, 12);
  assert.equal(b.bill, 12345); assert.equal(b.detailTotal, 999);
  const list = Array.from(g.call('getMonthLogs_', 2026, 12).list).filter(x => x.type === '帳單');
  assert.equal(list.length, 1, '只列有同步卡費表的帳單'); assert.equal(list[0].canDelete, true);
});

test('圈存：N4 加上輸入的金額；不給金額就補足尚未圈存；照新到舊刪完 N4 回原值；之後又改過的不准刪', () => {
  for (let i = 0; i < N; i++) {
    const R = rng(22000 + i), { g, wb } = fresh(22000 + i), sh = wb.month(11);
    g.call('readTopRaw_', 2026, 11); g.nextRequest();
    const n4 = () => Number(sh.val(4, 14)) || 0, start = n4(); let sum = 0;
    for (let k = 0, n = R.int(1, 4); k < n; k++) {
      const amt = R.bool(0.3) ? undefined : R.int(1, 3000);
      g.nextRequest(); const before = n4(), toC = g.call('readTopRaw_', 2026, 11).toCircle;
      if (amt === undefined && !(toC > 0)) continue;
      g.call('setCircled_', 2026, 11, amt);
      const add = amt === undefined ? Math.round(toC) : amt; sum += add;
      assert.equal(n4(), before + add);
    }
    assert.equal(n4(), start + sum);
    logs(g, '圈存').reverse().forEach(l => { g.nextRequest(); g.call('deleteLog_', 2026, l.row); });
    assert.equal(n4(), start, '全部刪除後 N4 回原值');
  }
  const { g, wb } = fresh(5); g.call('setCircled_', 2026, 11, 100); wb.month(11).set(4, 14, 7);
  g.nextRequest(); assert.throws(() => g.call('deleteLog_', 2026, logs(g, '圈存').pop().row), /之後又改過/);
});

// 發薪日清單：在假月表放入各筆金額
function payWorkbook(seed) {
  const f = fresh(seed, '2026-12-03T09:00:00+08:00'), sh = f.wb.month(12);
  sh.set(1, 2, 70000).set(2, 4, 5000).set(2, 5, 8000).set(2, 6, 3000).set(2, 7, 2000).set(3, 2, 0).set(4, 2, 30000);
  f.card.put(5, 13, { v: 8000, f: '=SUM(M7:M12)' });   // 卡費表 12 月帳單預估（假試算表不算公式）
  return f;
}
test('發薪日：每筆可記實際金額與完成；全部完成才算完成；取消會還原；全部標記完成＝照預設金額；舊格式（只有時間）視為全部完成', () => {
  for (let i = 0; i < N; i++) {
    const R = rng(23000 + i), { g } = payWorkbook(23000 + i);
    const items = () => g.call('getAllocation_', 2026, 12).list.filter(x => !x.info && x.key.indexOf('repay:') !== 0);
    const keys = items().map(x => x.key);
    assert.ok(keys.includes('card') && keys.length >= 3, '要有信用卡等多筆轉帳：' + keys);
    const want = {};
    for (let k = 0; k < R.int(1, 8); k++) {
      const key = R.pick(keys), done = R.bool(0.75), actual = R.bool() ? undefined : R.int(0, 20000);
      g.nextRequest(); g.call('setAllocItem_', { y: 2026, m: 12, key, done, actual });
      if (done) want[key] = actual === undefined ? items().find(x => x.key === key).planned : actual; else delete want[key];
    }
    g.nextRequest();
    const a = g.call('getAllocation_', 2026, 12);
    a.list.filter(x => !x.info && x.key.indexOf('repay:') !== 0).forEach(x => {
      assert.equal(!!x.done, x.key in want, x.key + ' 完成狀態');
      if (x.key in want) assert.equal(x.actual, want[x.key], x.key + ' 實際金額');
      assert.equal(x.amount, x.planned, '預設金額不因實際金額改變');
    });
    assert.equal(!!a.done, keys.every(k => k in want), '全部完成才算完成');
    // 全部標記完成／全部取消
    g.nextRequest(); const all = g.call('setAllocDone_', 2026, 12, true);
    assert.ok(all.done); all.list.filter(x => !x.info).forEach(x => assert.equal(x.actual, x.planned));
    g.nextRequest(); const none = g.call('setAllocDone_', 2026, 12, false);
    assert.ok(!none.done); none.list.forEach(x => assert.equal(x.done, ''));
  }
  // 舊格式
  const { g } = payWorkbook(9);
  g.props.set('ALLOC_2026_12', '12/2 08:00');
  const a = g.call('getAllocation_', 2026, 12);
  assert.equal(a.done, '12/2 08:00'); a.list.filter(x => !x.info).forEach(x => { assert.equal(x.done, '12/2 08:00'); assert.equal(x.actual, x.planned); });
  g.nextRequest(); const b = g.call('setAllocItem_', { y: 2026, m: 12, key: 'card', done: false });
  assert.ok(!b.done && b.list.find(x => x.key === 'card').done === '', '舊格式取消一筆：其他維持完成');
  assert.ok(b.list.filter(x => !x.info && x.key !== 'card').every(x => x.done));
});

test('發薪日信用卡：預設沒有先圈存＝整張帳單；帳單以 App 輸入為準，沒輸入用 App 記錄的帳單期間刷卡＋固定訂閱（不用卡費表預估列）', () => {
  const { g, card } = payWorkbook(11);
  card.put(5, 13, { v: 9876, f: '=SUM(M7:M12)' });   // 卡費表 12 月「聯邦預留繳款」：不能拿來用
  g.nextRequest();
  const spent = g.call('getBill_', 2026, 12).rows.reduce((a, r) => a + r.amount, 0);
  assert.ok(spent > 0, '假資料在帳單期間要有刷卡');
  let c = g.call('getAllocation_', 2026, 12).list.find(x => x.key === 'card');
  assert.equal(c.planned, spent + fixedOf(12), '沒圈存、沒輸入帳單：App 記錄的刷卡＋固定訂閱');
  const f = n => n.toLocaleString('en-US');
  assert.equal(c.billEntered, false); assert.match(c.note, new RegExp('預估：App 記錄的刷卡 \\$' + f(spent) + '＋固定訂閱 \\$' + f(fixedOf(12))));
  assert.match(c.note, /沒有先圈存，整張帳單都要轉/);
  g.call('setBill_', { y: 2026, m: 12, amount: BILL }); g.nextRequest();
  c = g.call('getAllocation_', 2026, 12).list.find(x => x.key === 'card');
  assert.equal(c.planned, BILL, '輸入帳單後：轉整張帳單'); assert.equal(c.billEntered, true); assert.ok(c.note.includes('12 月 6 日帳單 ' + money(BILL) + '（App 輸入）'), c.note);
});

test('發薪日信用卡：記錄過圈存才扣，扣的是屬於這張帳單的部分（10 月 23 日後＋11 月 22 日前），且不超過帳單', () => {
  for (let i = 0; i < N; i++) {
    const R = rng(25000 + i), { g, wb } = payWorkbook(25000 + i);
    const bill = R.int(5000, 40000);
    g.call('setBill_', { y: 2026, m: 12, amount: bill }); g.nextRequest();
    const top = mm => g.call('readTopRaw_', 2026, mm);
    // 隨機在 10、11 月記錄圈存
    const circ = {};
    for (const mm of [10, 11]) if (R.bool(0.7)) { g.nextRequest(); const t = top(mm); if (t.cardTotal > 0) { const a = R.int(1, Math.round(t.cardTotal * 1.2)); g.call('setCircled_', 2026, mm, a); circ[mm] = a; } }
    g.nextRequest();
    const t10 = top(10), t11 = top(11);
    const frac = (t, mm) => circ[mm] ? Math.min(1, (t.circled) / t.cardTotal) : 0;
    const want = Math.round(frac(t10, 10) * t10.cardNext + frac(t11, 11) * t11.cardThis);
    const c = g.call('getAllocation_', 2026, 12).list.find(x => x.key === 'card');
    const planned = c ? c.planned : 0;
    assert.equal(planned, Math.max(0, bill - want), '帳單 − 屬於這張帳單的已圈存');
    assert.ok(planned <= bill);
    if (!circ[10] && !circ[11]) assert.equal(planned, bill, '沒記錄圈存就轉整張帳單');
  }
});

test('調用：不歸還＝不再列為待歸還，但信封照樣少這筆錢；延後到某月之前不出現在發薪日清單與提醒；部分歸還留下剩餘；刪掉紀錄就回到待歸還', () => {
  for (let i = 0; i < Math.max(40, N / 2); i++) {
    const R = rng(24000 + i), { g } = fresh(24000 + i);
    const it = g.call('getEnvelopes_', 2026, 11).accounts[0].items.find(x => x.safe > 1);
    const amt = R.int(2, it.safe);
    g.call('borrowEnvelope_', { key: it.key, amount: amt, cat: '食物' }); g.nextRequest();
    const bal = () => g.call('getEnvelopes_', 2026, 11).accounts[0].items.find(x => x.key === it.key).balance;
    const b1 = bal(), id = g.call('borrowsOpen_', 2026)[0].id;
    const kind = R.pick(['forgive', 'defer', 'partial']);
    if (kind === 'forgive') {
      g.call('forgiveBorrow_', { id }); g.nextRequest();
      assert.equal(g.call('borrowsOpen_', 2026).length, 0, '不再列為待歸還');
      assert.equal(bal(), b1, '信封照樣少這筆錢');
      const env = g.call('getEnvelopes_', 2026, 11);
      assert.equal(env.borrows.length, 0); assert.equal(env.accounts[0].items.find(x => x.key === it.key).borrowed, 0);
      assert.throws(() => g.call('forgiveBorrow_', { id }), /已經歸還或設為不歸還/);
      g.call('deleteLog_', 2026, logs(g, '調用不還').pop().row); g.nextRequest();
      assert.equal(g.call('borrowsOpen_', 2026).length, 1, '刪掉紀錄就回到待歸還'); assert.equal(bal(), b1);
    } else if (kind === 'defer') {
      g.setNow('2026-12-03T09:00:00+08:00'); g.nextRequest();
      const inPay = () => g.call('getAllocation_', 2026, 12).list.some(x => x.key === 'repay:' + id);
      const inTips = () => g.call('getDashboard_', '2026-12-03').tips.some(t => t.action === 'repay' && t.id === id);
      const inTipsLate = () => { g.nextRequest(); return g.call('getDashboard_', '2026-12-20').tips.some(t => t.action === 'repay' && t.id === id); };   // 發薪日分配收起後
      assert.ok(inPay() && !inTips(), '延後前會出現在發薪日清單（今日建議不重複列）');
      assert.ok(inTipsLate(), '發薪日分配收起後，今日建議會列');
      assert.throws(() => g.call('deferBorrow_', { id, until: '2026-12' }), /之後/);
      g.nextRequest(); g.call('deferBorrow_', { id, until: '2027-02' }); g.nextRequest();
      assert.ok(!inPay() && !inTips() && !inTipsLate(), '延後的月份之前不出現');
      assert.equal(g.call('borrowsOpen_', 2026)[0].until, '2027-02');
      g.call('deleteLog_', 2026, logs(g, '調用延後').pop().row); g.nextRequest();
      assert.ok(inPay(), '刪掉延後紀錄就恢復');
    } else {
      const part = R.int(1, amt - 1);
      assert.throws(() => g.call('repayBorrow_', { id, amount: amt + 1 }), /之間/);
      g.call('repayBorrow_', { id, amount: part }); g.nextRequest();
      assert.equal(g.call('borrowsOpen_', 2026)[0].amount, amt - part, '部分歸還留下剩餘');
    }
  }
});

test('圈存：同一個請求送兩次（逾時重送）只加一次', () => {
  const { g, wb } = fresh(31);
  g.call('readTopRaw_', 2026, 11); g.nextRequest();
  const before = Number(wb.month(11).val(4, 14)) || 0;
  g.call('api', 't', 'circle', { y: 2026, m: 11, amount: 200, rid: 'r-circle-1' }); g.nextRequest();
  g.call('api', 't', 'circle', { y: 2026, m: 11, amount: 200, rid: 'r-circle-1' }); g.nextRequest();
  assert.equal(Number(wb.month(11).val(4, 14)), before + 200);
  assert.equal(logs(g, '圈存').length, 1);
});

test('發薪日台銀拆兩筆：房貸 → 台銀房貸戶、其餘 → 台銀 B 帳戶，兩筆加起來＝原本轉台銀的總額；房貸照台銀預留表「房貸」那一列', () => {
  for (let i = 0; i < N; i++) {
    const R = rng(24000 + i), { g, wb } = payWorkbook(24000 + i);
    const tw = g.book(2026).getSheetByName('台銀帳戶(預扣及攤平)');
    const loanRow = [...Array(40).keys()].map(k => k + 1).find(r => String(tw.val(r, 16)).trim() === '房貸');
    assert.ok(loanRow, '假試算表要有「房貸」標題');
    const loan = R.int(0, 40000), total = R.int(0, 60000);
    tw.set(loanRow, 16 + 12, loan); wb.month(12).set(2, 4, total); g.nextRequest();
    const list = g.call('getAllocation_', 2026, 12).list, get = k => (list.find(x => x.key === k) || { amount: 0 }).amount;
    assert.equal(get('twLoan'), Math.min(loan, total), '房貸戶＝房貸預留，不超過總額');
    assert.equal(get('twLoan') + get('twB'), total, '兩筆加起來＝月表 D2');
    assert.ok(!list.some(x => x.key === '郵局日常戶>台銀 B 帳戶'), '不再出現合併的那一筆');
    if (get('twLoan')) assert.equal(list.find(x => x.key === 'twLoan').to, '台銀房貸戶');
    if (get('twB')) assert.equal(list.find(x => x.key === 'twB').to, '台銀 B 帳戶');
  }
  // 找不到「房貸」標題：全部歸 B 帳戶，總額不變
  const { g } = payWorkbook(5), tw = g.book(2026).getSheetByName('台銀帳戶(預扣及攤平)');
  for (let r = 1; r <= 40; r++) if (String(tw.val(r, 16)).trim() === '房貸') tw.set(r, 16, '');
  g.nextRequest();
  const list = g.call('getAllocation_', 2026, 12).list;
  assert.ok(!list.some(x => x.key === 'twLoan')); assert.equal(list.find(x => x.key === 'twB').amount, 5000);
});

test('發薪日台銀拆兩筆：拆開前已按「已轉」的合併那一筆，兩筆都算完成；之後改其中一筆，另一筆維持完成', () => {
  const { g } = payWorkbook(6), tw = g.book(2026).getSheetByName('台銀帳戶(預扣及攤平)');
  const loanRow = [...Array(40).keys()].map(k => k + 1).find(r => String(tw.val(r, 16)).trim() === '房貸');
  tw.set(loanRow, 28, 3000); g.nextRequest();
  g.props.set('ALLOC_2026_12', JSON.stringify({ items: { '郵局日常戶>台銀 B 帳戶': { at: '12/2 08:00', actual: 5000 } } }));
  let a = g.call('getAllocation_', 2026, 12);
  const pick = k => a.list.find(x => x.key === k);
  assert.equal(pick('twLoan').amount, 3000); assert.equal(pick('twB').amount, 2000);
  assert.equal(pick('twLoan').done, '12/2 08:00'); assert.equal(pick('twB').done, '12/2 08:00');
  g.nextRequest(); a = g.call('setAllocItem_', { y: 2026, m: 12, key: 'twLoan', done: false });
  assert.equal(pick('twLoan').done, ''); assert.equal(pick('twB').done, '12/2 08:00'); assert.equal(pick('twB').actual, 2000);
  assert.ok(!('郵局日常戶>台銀 B 帳戶' in JSON.parse(g.props.get('ALLOC_2026_12')).items), '舊的合併 key 展開後移除');
});

test('發薪日台銀拆兩筆（2027）：房貸讀「【每月標準預扣平攤表】」下面那一列，不會讀到上面實際支出的「房貸」', () => {
  const g = loadGas({ props: { TOKEN: 't' } });
  buildWorkbook2027(g, rng(1));
  const tw = g.book(2027).getSheetByName('台銀帳戶_預扣及攤平');
  tw.set(7, 1 + 3, 99999); tw.set(11, 1 + 3, FAKE_2027.loan);
  assert.equal(g.call('twLoanAlloc_', 2027, 3), FAKE_2027.loan);
  tw.set(10, 1, '其他');
  assert.equal(g.call('twLoanAlloc_', 2027, 3), 0, '找不到平攤表標題就不拆');
});

test('調用編號寫進 App紀錄 不會被試算表轉成時間；舊版寫成純文字（已被轉成 2026:56:00）的「不還」「歸還」也認得', () => {
  for (const kind of ['forgive', 'repay']) {
    const { g } = payWorkbook(31);
    g.nextRequest();
    const it = g.call('getEnvelopes_', 2026, 11).accounts[0].items.find(x => x.safe > 0 && !x.life);
    g.call('borrowEnvelope_', { key: it.key, amount: 80, cat: '食物' }); g.nextRequest();
    const b = g.call('borrowsOpen_', 2026).find(x => x.amount === 80);
    // 模擬舊版：資料欄直接寫編號字串，假試算表和真的一樣會把它轉成時間
    g.call('appendLog_', 2026, { type: kind === 'forgive' ? '調用不還' : '調用歸還', m: 12, name: b.name, amount: kind === 'forgive' ? b.amount : 30, acct: b.acct, target: b.key, data: b.id });
    g.nextRequest();
    const raw = g.book(2026).getSheetByName('App紀錄'), last = raw.getLastRow();
    assert.ok(raw.val(last, 11) instanceof Date, '假試算表要和真的一樣把編號轉成時間');
    const open = g.call('borrowsOpen_', 2026).find(x => x.id === b.id);
    if (kind === 'forgive') assert.equal(open, undefined, '舊的不還紀錄要生效');
    else assert.equal(open.amount, 50, '舊的歸還紀錄要扣掉');
  }
  // 新版寫入：資料欄是文字，不會被轉型
  const { g } = payWorkbook(32);
  g.nextRequest();
  const it = g.call('getEnvelopes_', 2026, 11).accounts[0].items.find(x => x.safe > 0 && !x.life);
  g.call('borrowEnvelope_', { key: it.key, amount: 80, cat: '食物' }); g.nextRequest();
  const b = g.call('borrowsOpen_', 2026).find(x => x.amount === 80);
  g.call('forgiveBorrow_', { id: b.id }); g.nextRequest();
  const sh = g.book(2026).getSheetByName('App紀錄');
  assert.equal(typeof sh.val(sh.getLastRow(), 11), 'string');
  assert.equal(g.call('borrowsOpen_', 2026).find(x => x.id === b.id), undefined);
  assert.throws(() => g.call('forgiveBorrow_', { id: b.id }), /已經歸還或設為不歸還/, '再按一次會擋下，不會重複記');
});

test('今日建議「6 號扣卡費」和發薪日分配同一個金額：整張帳單（App 輸入優先，否則 App 記錄的刷卡＋固定訂閱），不用月表 E2', () => {
  const { g, wb } = payWorkbook(41);
  const staleE2 = 8000;
  wb.month(12).set(2, 5, staleE2);   // 月表 E2：試算表假設上月已圈存後的金額（不能拿來當扣款金額）
  g.nextRequest(); const est = g.call('getBill_', 2026, 12).rows.reduce((a, r) => a + r.amount, 0) + fixedOf(12);
  assert.notEqual(est, staleE2, '假資料的預估要和 E2 不同，才分得出用了哪一個');
  const tip = () => { g.nextRequest(); return g.call('getDashboard_', '2026-12-03').tips.map(x => x.text).find(x => /扣卡費/.test(x)); };
  const card = () => g.call('getAllocation_', 2026, 12).list.find(x => x.key === 'card').planned;
  let t = tip();
  assert.ok(t.startsWith('6 號扣卡費 $' + est.toLocaleString('en-US') + '（預估：App 記錄的刷卡 $'), t);
  assert.match(t, /；收到帳單後請到「信用卡對帳」輸入）/);
  assert.ok(!t.includes(money(staleE2)), t); assert.equal(card(), est);
  g.call('setBill_', { y: 2026, m: 12, amount: BILL });
  t = tip();
  assert.ok(t.startsWith('6 號扣卡費 ' + money(BILL) + '（App 輸入的帳單）'), t); assert.equal(card(), BILL);
  g.nextRequest(); t = g.call('getDashboard_', '2026-12-06').tips.map(x => x.text).find(x => /扣卡費/.test(x));
  assert.ok(t.startsWith('今天扣卡費 ' + money(BILL)), t);
  g.nextRequest(); assert.ok(!g.call('getDashboard_', '2026-12-07').tips.some(x => /扣卡費/.test(x.text)), '7 號以後不提醒');
});

test('今日建議：不催圈存；卡費提醒看發薪日「信用卡待繳戶」轉了多少（夠／還差）；發薪日分配已列出的待歸還不重複', () => {
  const { g, wb } = payWorkbook(42);
  // 11 月有刷卡沒圈存：試算表的尚待圈存 > 0，今日建議也不能催
  wb.month(12).set(2, 12, 3000).set(3, 16, 3000);
  g.setNow('2026-11-18T10:00:00+08:00'); g.nextRequest();   // 11 月借的，12 月發薪日才要還
  const it = g.call('getEnvelopes_', 2026, 11).accounts[0].items.find(x => x.safe > 0 && !x.life);
  g.call('borrowEnvelope_', { key: it.key, amount: 70, cat: '食物' }); g.setNow('2026-12-03T09:00:00+08:00'); g.nextRequest();
  const bid = g.call('borrowsOpen_', 2026).find(b => b.amount === 70).id;
  g.call('setBill_', { y: 2026, m: 12, amount: BILL });
  const dash = day => { g.nextRequest(); return g.call('getDashboard_', '2026-12-' + String(day).padStart(2, '0')); };
  const cardTip = d => d.tips.find(x => /扣卡費/.test(x.text));
  let d = dash(3);
  assert.ok(!d.tips.some(x => x.action === 'circle' || /圈存/.test(x.text)), '不催圈存：' + d.tips.map(x => x.text));
  assert.ok(d.payday.list.some(x => x.key === 'repay:' + bid), '發薪日分配有列這筆歸還');
  assert.ok(!d.tips.some(x => x.action === 'repay' && x.id === bid), '今日建議不重複列');
  assert.equal(cardTip(d).level, 'info'); assert.match(cardTip(d).text, /請確認待繳戶餘額足夠/);
  // 少轉 2,000
  g.nextRequest(); g.call('setAllocItem_', { y: 2026, m: 12, key: 'card', done: true, actual: BILL - 2000 });
  d = dash(3); assert.equal(cardTip(d).level, 'warn'); assert.ok(cardTip(d).text.endsWith('發薪日只轉了 ' + money(BILL - 2000) + ' 到待繳戶，還差 $2,000。'), cardTip(d).text);
  // 照帳單轉
  g.nextRequest(); g.call('setAllocItem_', { y: 2026, m: 12, key: 'card', done: true });
  d = dash(3); assert.equal(cardTip(d).level, 'ok'); assert.equal(cardTip(d).text, '6 號扣卡費 ' + money(BILL) + '（App 輸入的帳單），發薪日已轉 ' + money(BILL) + ' 到待繳戶，足夠。');
  // 還有待歸還時發薪日分配顯示到 15 號；16 號收起後，待歸還要回到今日建議
  d = dash(15); assert.ok(d.payday); assert.ok(!d.tips.some(x => x.action === 'repay' && x.id === bid));
  d = dash(16); assert.equal(d.payday, null); assert.ok(d.tips.some(x => x.action === 'repay' && x.id === bid), '發薪日分配收起後，待歸還回到今日建議');
  // 晚間提醒：5 號附金額，週日不再提圈存
  g.setNow('2026-12-05T20:00:00+08:00'); g.nextRequest();
  const msg = g.call('dailyCheck_');
  const text = typeof msg === 'string' ? msg : JSON.stringify(msg);
  assert.ok(text.includes('明天 6 號扣卡費 ' + money(BILL)), text); assert.doesNotMatch(text, /圈存/);
});

test('跨年：2027 年 1 月帳單的預估含 2026/11/23～12/22 的刷卡（2027 卡費表看不到，只有固定訂閱）', () => {
  const g = loadGas({ props: { TOKEN: 't' }, now: '2026-12-20T10:00:00+08:00' });
  buildWorkbook2026(g, { seed: 51 }); buildWorkbook2027(g, rng(51));
  // 2026 年刷卡：期間內 11/25、12/10、12/22；期間外 11/22（上一期）、12/23（下一期）、現金
  [['2026-11-25', 310, '信用卡'], ['2026-12-10', 1200, '信用卡'], ['2026-12-22', 45, '信用卡'], ['2026-11-22', 999, '信用卡'], ['2026-12-23', 777, '信用卡'], ['2026-12-11', 500, '現金']]
    .forEach(([date, amount, pay]) => { g.nextRequest(); g.call('addEntry_', { date, cat: '食物', item: '測試', amount, pay, noTopup: true }); });
  g.nextRequest();
  const rows = g.call('getBill_', 2027, 1).rows, spent = rows.reduce((a, r) => a + r.amount, 0);
  assert.ok(rows.length && rows.every(r => r.date >= '2026-11-23' && r.date <= '2026-12-22'), '帳單期間的刷卡從 2026 的表讀');
  const fixed = g.call('subsForBill_', 2027, 1).reduce((a, x) => a + x.amount, 0);
  const cb = g.call('cardBillPlan_', 2027, 1);
  assert.equal(cb.entered, false); assert.equal(cb.spent, spent); assert.equal(cb.fixed, fixed);
  assert.equal(cb.bill, spent + fixed, '預估＝2026 年的刷卡＋2027 年 1 月固定訂閱');
  assert.equal(spent, 310 + 1200 + 45, '只算期間內的刷卡');
});

test('發薪日分配的順序：先轉進日常戶，再信用卡、房貸、B 帳戶，其他照原順序，歸還調用最後；順序不影響金額', () => {
  for (let i = 0; i < 40; i++) {
    const R = rng(52000 + i), { g, wb } = payWorkbook(52000 + i);
    const tw = g.book(2026).getSheetByName('台銀帳戶(預扣及攤平)');
    const loanRow = [...Array(40).keys()].map(k => k + 1).find(r => String(tw.val(r, 16)).trim() === '房貸');
    tw.set(loanRow, 28, R.int(0, 6000)); wb.month(12).set(2, 4, R.int(0, 9000)).set(3, 2, R.int(0, 8000)).set(2, 7, R.int(0, 6000));
    g.setNow('2026-11-18T10:00:00+08:00'); g.nextRequest();
    if (R.bool()) { const it = g.call('getEnvelopes_', 2026, 11).accounts[0].items.find(x => x.safe > 0 && !x.life); g.call('borrowEnvelope_', { key: it.key, amount: 60, cat: '食物' }); }
    g.setNow('2026-12-03T09:00:00+08:00'); g.nextRequest();
    const list = g.call('getAllocation_', 2026, 12).list.filter(x => !x.info);
    const rank = x => x.key.startsWith('repay:') ? 5 : x.to === '郵局日常戶' ? 0 : ({ card: 1, twLoan: 2, twB: 3 })[x.key] ?? 4;
    const ranks = list.map(rank);
    assert.deepEqual(ranks, ranks.slice().sort((a, b) => a - b), '順序：' + list.map(x => x.key).join(','));
  }
});
