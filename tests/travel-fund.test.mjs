// 國旅專款＝周轉金（2027 起）：國旅補助存回專款、帳單裡的國旅刷卡由專款付並寫進撥出列、額度與待核銷、提醒。
// 屬性測試：寫入後刪除／取消要完全還原（往返）、同一個動作重複做不會多寫（冪等）、之後被改過就擋下且不改任何東西。全程只用假試算表，金額虛構。
process.env.TZ = 'Asia/Taipei';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGas, rng, RUNS } from './helpers/gas.mjs';
import { buildWorkbook2026, buildWorkbook2027, FAKE_2027 } from './fixtures/workbook.mjs';

const N = Math.max(20, Math.floor(RUNS / 5));
function fresh(seed, now) {
  const g = loadGas({ props: { TOKEN: 't' }, now: now || '2027-03-10T10:00:00+08:00' });
  buildWorkbook2026(g, { seed });
  const wb = buildWorkbook2027(g, rng(seed));
  wb.inc.set(6, 1, '不休假獎金/國旅卡核銷');   // 2027 收入表的國旅卡核銷那一列（版面照真實試算表）
  return { g, wb };
}
// 在月表記帳區寫一筆（K:Q）
function led(wb, m, i, date, cat, item, amt, pay) {
  wb.month(m).set(16 + i, 11, date).set(16 + i, 12, cat).set(16 + i, 13, item).set(16 + i, 14, amt).set(16 + i, 16, pay || '聯邦信用卡').set(16 + i, 17, '');
}
const snap = (wb, sheets) => JSON.stringify(sheets.map(n => { const sh = wb.book.getSheetByName(n); return [[...sh.cells].sort(), [...(sh.notes || new Map())].sort()]; }));
const total = c => c.f ? c.f.slice(1).split('+').reduce((a, x) => a + Number(x), 0) : (Number(c.v) || 0);
const SHEETS = ['收入', '永豐銀行準備金定期定額'];

test('國旅補助：同時加到收入表國旅卡核銷與永豐國旅攤提（一進一出），不加任何科目預算；任意多筆後照可刪順序全刪，兩張表一格不差', () => {
  for (let i = 0; i < N; i++) {
    const R = rng(31000 + i), { g, wb } = fresh(31000 + i), s0 = snap(wb, SHEETS);
    const added = {};
    const n = R.int(1, 4);
    for (let k = 0; k < n; k++) {
      const m = R.int(1, 12), amt = R.int(5, 80) * 100;
      g.nextRequest();
      const r = g.call('addIncome_', { date: '2027-' + String(m).padStart(2, '0') + '-0' + R.int(1, 9), type: '國旅補助', amount: amt, cat: '食物' });
      assert.match(r.message, /存回永豐國旅專款/);
      added[m] = (added[m] || 0) + amt;
    }
    for (const m of Object.keys(added).map(Number)) {
      assert.equal(total(wb.inc.cell(6, 1 + m)), added[m], m + ' 月收入表國旅卡核銷＝補助合計');
      const base = FAKE_2027.travelAlloc(m);
      assert.equal(total(wb.yf.cell(70, 1 + m)), base + added[m], m + ' 月國旅攤提＝原本＋補助');
    }
    const logs = g.call('readLog_', 2027).filter(l => l.type === '收入');
    assert.ok(logs.every(l => !JSON.parse(l.data).cat), '國旅補助不加到科目預算');
    // 由新到舊刪（同一格只有最後一筆能刪）
    for (const l of logs.slice().reverse()) { g.nextRequest(); g.call('deleteLog_', 2027, l.row); }
    assert.equal(snap(wb, SHEETS), s0, '全刪完兩張表都回到原樣（含備註）');
  }
});

test('國旅補助：記完後有人改了永豐國旅攤提那一格，刪除會被擋下，收入表也不動', () => {
  const { g, wb } = fresh(31500);
  g.call('addIncome_', { date: '2027-05-03', type: '國旅補助', amount: 4000 });
  wb.yf.put(70, 1 + 5, { v: 9999, f: '=9999' });
  const before = snap(wb, SHEETS), row = g.call('readLog_', 2027).find(l => l.type === '收入').row;
  g.nextRequest();
  assert.throws(() => g.call('deleteLog_', 2027, row), /國旅攤提那一格在這筆之後又改過/);
  assert.equal(snap(wb, SHEETS), before, '被擋下時兩張表都不改');
});

test('國旅補助只在有國旅專款的年度（2027 起）：2026 選不到、硬送會擋下且不寫任何格子', () => {
  const { g } = fresh(31600);
  assert.ok(g.call('getIncomes_', 2027, 3).types.includes('國旅補助'));
  assert.ok(!g.call('getIncomes_', 2026, 11).types.includes('國旅補助'));
  const inc26 = g.book(2026).getSheetByName('收入'), s = JSON.stringify([...inc26.cells].sort());
  assert.throws(() => g.call('addIncome_', { date: '2026-11-03', type: '國旅補助', amount: 3000 }), /2027 年起才有/);
  assert.equal(JSON.stringify([...inc26.cells].sort()), s);
});

test('發薪日分配：帳單期間的國旅刷卡拆成「永豐國旅專款 → 信用卡待繳戶」，郵局日常戶只轉其餘；兩筆合計＝原本整張帳單', () => {
  for (let i = 0; i < N; i++) {
    const R = rng(32000 + i), { g, wb } = fresh(32000 + i, '2027-03-03T09:00:00+08:00');
    const sh = wb.month(3); sh.set(1, 2, FAKE_2027.salary).set(2, 4, FAKE_2027.twTotal).set(2, 8, 30000).set(3, 2, 10000);
    let k = 0, trav = 0, all = 0;
    const n = R.int(2, 6);
    for (let j = 0; j < n; j++) {
      const isT = R.bool(), amt = R.int(3, 60) * 100, d = R.int(1, 22);
      led(wb, 2, k++, '2027-02-' + String(d).padStart(2, '0'), isT ? '國旅專款(不扣日常預算)' : '食物', (isT && R.bool() ? '【旅宿】' : '') + '某店', amt);
      all += amt; if (isT) trav += amt;
    }
    g.nextRequest();
    const list = g.call('getAllocation_', 2027, 3).list, card = list.find(x => x.key === 'card'), tr = list.find(x => x.key === 'travel');
    const cb = g.call('cardBillPlan_', 2027, 3);
    assert.equal(cb.spent, all, '帳單期間刷卡都算到');
    assert.equal((card ? card.amount : 0) + (tr ? tr.amount : 0), cb.bill - cb.circled - cb.twPaid, '兩筆合計＝原本要轉的整張帳單');
    assert.equal(tr ? tr.amount : 0, trav, '國旅那筆＝帳單期間的國旅刷卡');
    if (tr) { assert.equal(tr.from, '永豐國旅專款'); assert.equal(tr.to, '信用卡待繳戶'); assert.match(card.note, /由永豐國旅專款付/); }
  }
});

test('國旅撥出：標成已轉寫進永豐表當月「旅遊專款撥出」；改實際金額只留最新一筆（冪等）；取消或全部取消就完全還原；之後被改過就擋下且狀態不變', () => {
  for (let i = 0; i < N; i++) {
    const R = rng(33000 + i), { g, wb } = fresh(33000 + i, '2027-03-03T09:00:00+08:00');
    wb.month(3).set(1, 2, FAKE_2027.salary).set(2, 4, FAKE_2027.twTotal).set(2, 8, 30000).set(3, 2, 10000);
    const amt = R.int(5, 90) * 100;
    led(wb, 2, 0, '2027-02-10', '國旅專款(不扣日常預算)', '【旅宿】民宿', amt);
    g.nextRequest();
    const s0 = snap(wb, SHEETS), orig = total(wb.yf.cell(61, 1 + 3));
    const logsT = () => g.call('readLog_', 2027).filter(l => l.type === '國旅撥出');
    const a1 = R.pick([amt, amt - 100, amt + 300]);
    g.call('setAllocItem_', { y: 2027, m: 3, key: 'travel', done: true, actual: a1 });
    assert.equal(total(wb.yf.cell(61, 4)), orig + a1, '撥出列＝原本＋實際金額');
    g.call('setAllocItem_', { y: 2027, m: 3, key: 'travel', done: true, actual: a1 });
    assert.equal(logsT().length, 1, '同一個金額再按一次不會多寫');
    const a2 = a1 + R.int(1, 9) * 100;
    g.call('setAllocItem_', { y: 2027, m: 3, key: 'travel', done: true, actual: a2 });
    assert.equal(total(wb.yf.cell(61, 4)), orig + a2, '改金額：只留最新的');
    assert.equal(logsT().length, 1);
    g.call('setAllocItem_', { y: 2027, m: 3, key: 'travel', done: false });
    assert.equal(snap(wb, SHEETS), s0, '取消：永豐表完全還原'); assert.equal(logsT().length, 0);
    // 全部標記完成／全部取消也同步
    g.call('setAllocDone_', 2027, 3, true);
    assert.equal(total(wb.yf.cell(61, 4)), orig + amt, '全部完成：寫預設金額');
    g.call('setAllocDone_', 2027, 3, false);
    assert.equal(snap(wb, SHEETS), s0, '全部取消：完全還原');
    // 寫入後被改過：取消會擋下，App 的狀態也不變
    g.call('setAllocItem_', { y: 2027, m: 3, key: 'travel', done: true });
    wb.yf.put(61, 4, { v: 1, f: '=1' });
    const st = g.props.get('ALLOC_2027_3');
    assert.throws(() => g.call('setAllocItem_', { y: 2027, m: 3, key: 'travel', done: false }), /又改過/);
    assert.equal(g.props.get('ALLOC_2027_3'), st, '擋下時發薪日分配的狀態不變');
  }
});

test('國旅狀態：旅宿／一般額度、待核銷（補助先抵最早的消費）、最早未核銷日期；信封頁帶出周轉金餘額', () => {
  for (let i = 0; i < N; i++) {
    const R = rng(34000 + i), { g, wb } = fresh(34000 + i, '2027-10-15T10:00:00+08:00');
    const sp = [];
    for (let j = 0; j < R.int(1, 6); j++) {
      const m = R.int(1, 9), d = R.int(1, 28), amt = R.int(5, 60) * 100, lodge = R.bool();
      led(wb, m, j, '2027-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0'), '國旅專款(不扣日常預算)', (lodge ? '【旅宿】' : '') + '某處', amt);
      sp.push({ date: '2027-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0'), amt, lodge });
    }
    const sub = R.pick([0, 1000, 5000]);
    if (sub) g.call('addIncome_', { date: '2027-10-01', type: '國旅補助', amount: sub });
    g.nextRequest();
    const st = g.call('travelStatus_', 2027, 10);
    const lodge = sp.filter(x => x.lodge).reduce((a, x) => a + x.amt, 0), tot = sp.reduce((a, x) => a + x.amt, 0), gen = tot - lodge;
    assert.equal(st.lodge, lodge); assert.equal(st.general, gen); assert.equal(st.subsidy, sub);
    assert.equal(st.lodgeLeft, Math.max(0, 8000 - lodge));
    assert.equal(st.freeLeft, Math.max(0, 8000 - gen - Math.max(0, lodge - 8000)), '旅宿超過 8,000 的部分算進自行運用');
    assert.equal(st.pending, Math.max(0, Math.min(tot, 16000) - sub));
    // 最早未核銷：依日期累加，第一筆讓累計超過補助的消費
    const s = sp.slice().sort((a, b) => (a.date < b.date ? -1 : 1)); let cum = 0, old = '';
    s.forEach(x => { cum += x.amt; if (!old && cum > sub && cum - x.amt < 16000) old = x.date; });
    assert.equal(st.oldest, old);
    const env = g.call('getEnvelopes_', 2027, 10);
    const it = env.accounts.flatMap(a => a.items).find(x => x.key === '永豐:61');
    assert.equal(env.travel.fund, it.balance, '信封頁的周轉金＝國旅專款信封水位');
  }
});

test('今日提醒：10 月起旅宿額度沒用完、已刷超過 30 天沒拿到補助，各給一則每週提醒；9 月以前不提醒旅宿', () => {
  const run = (now, lodgeAmt, oldDate) => {
    const { g, wb } = fresh(35000, now);
    if (lodgeAmt) led(wb, 6, 0, '2027-06-05', '國旅專款(不扣日常預算)', '【旅宿】飯店', lodgeAmt);
    if (oldDate) led(wb, +oldDate.slice(5, 7), 1, oldDate, '國旅專款(不扣日常預算)', '餐廳', 3000);
    g.nextRequest();
    return g.call('getDashboard_', now.slice(0, 10)).tips.filter(t => t.weekly);
  };
  let t = run('2027-10-20T10:00:00+08:00', 3000, '');
  assert.ok(t.some(x => x.weekly === 'travel-lodge' && /旅宿額度還剩 \$5,000/.test(x.text)));
  t = run('2027-09-20T10:00:00+08:00', 3000, '');
  assert.ok(!t.some(x => x.weekly === 'travel-lodge'), '9 月還不提醒旅宿');
  t = run('2027-10-20T10:00:00+08:00', 8000, '2027-08-01');
  assert.ok(!t.some(x => x.weekly === 'travel-lodge'), '旅宿用完就不提醒');
  assert.ok(t.some(x => x.weekly === 'travel-claim' && /記得申請核銷/.test(x.text)), '刷超過 30 天沒拿補助要提醒');
  t = run('2027-08-20T10:00:00+08:00', 0, '2027-08-10');
  assert.ok(!t.some(x => x.weekly === 'travel-claim'), '10 天內不提醒申請');
});

test('國旅只刷國旅卡：2027 起記成現金或一卡通（新增、修改）都擋下且不寫任何格子；信用卡照常；2026 的舊紀錄不擋', () => {
  const { g, wb } = fresh(36000, '2027-05-10T10:00:00+08:00');
  const sh = wb.month(5), cells = () => JSON.stringify([...sh.cells].sort());
  const s0 = cells();
  for (const pay of ['現金', '一卡通']) {
    g.nextRequest();
    assert.throws(() => g.call('addEntry_', { date: '2027-05-10', cat: '國旅', item: '民宿', amount: 2000, pay }), /國旅只能刷國旅卡/, pay + ' 要擋下');
    assert.equal(cells(), s0, pay + '：月表不動');
  }
  g.nextRequest();
  const r = g.call('addEntry_', { date: '2027-05-10', cat: '國旅', item: '民宿', amount: 2000, pay: '信用卡' });
  assert.ok(r.ok, '信用卡照常記');
  const row = g.call('readLedger_', 2027, 5).find(x => x.cat === '國旅').row, s1 = cells();
  g.nextRequest();
  assert.throws(() => g.call('updateEntry_', { y: 2027, m: 5, row, date: '2027-05-10', cat: '國旅', item: '民宿', amount: 2000, pay: '現金' }), /國旅只能刷國旅卡/);
  assert.equal(cells(), s1, '修改被擋下時不動');
  g.nextRequest();
  assert.ok(g.call('addEntry_', { date: '2026-11-10', cat: '國旅', item: '舊帳', amount: 500, pay: '現金' }).ok, '2026 沒有國旅專款，不擋');
});
