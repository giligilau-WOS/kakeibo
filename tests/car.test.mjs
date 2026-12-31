// 購車評估（car.html）後端：只讀、回傳範圍正確、參數驗證。全程只用假試算表。
process.env.TZ = 'Asia/Taipei';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGas, rng, RUNS } from './helpers/gas.mjs';
import { buildWorkbook2026, buildWorkbook2027 } from './fixtures/workbook.mjs';

const N = Math.max(20, Math.floor(RUNS / 10));
const snap = book => JSON.stringify([...book.sheets].map(([n, sh]) => [n, [...sh.cells].sort()]));
function fresh(seed, now) {
  const g = loadGas({ props: { TOKEN: 't' }, now });
  const w26 = buildWorkbook2026(g, { seed, months: [7, 8, 9, 10, 11, 12] });
  const wb = buildWorkbook2027(g, rng(seed));
  wb.book.sheet('2027年3月');
  return { g, wb, w26 };
}

test('carData 只讀：呼叫前後兩本試算表一格不差，Script Properties 也不變', () => {
  for (let i = 0; i < N; i++) {
    const { g, wb, w26 } = fresh(7100 + i, '2026-12-03T09:00:00+08:00');
    const s27 = snap(wb.book), s26 = snap(w26.book), props = JSON.stringify([...g.props]);
    const d = g.call('getCarData_');
    assert.equal(snap(wb.book), s27);
    assert.equal(snap(w26.book), s26);
    assert.equal(JSON.stringify([...g.props]), props);
    assert.ok(Array.isArray(d.total) && Array.isArray(d.income) && Array.isArray(d.yongfeng) && Array.isArray(d.march) && Array.isArray(d.subs));
    assert.ok(d.subs.some(r => String(r[0]).startsWith('① 聯邦固定數位訂閱小計')), '要讀到卡費表的訂閱區');
    assert.ok(Array.isArray(d.post) && d.post.some(r => String(r[0]).startsWith('(=) 期末累計結餘')), '要讀到郵局優存帳戶的期末結餘');
    assert.equal(d.profile, null);
  }
});

test('carData：2026 只回傳完整的月份（7 月到上個月），2027 年起是 7～12 月', () => {
  const cases = [['2026-12-03T09:00:00+08:00', [7, 8, 9, 10, 11]], ['2026-08-15T09:00:00+08:00', [7]], ['2026-07-02T09:00:00+08:00', []], ['2027-03-01T09:00:00+08:00', [7, 8, 9, 10, 11, 12]]];
  for (const [now, want] of cases) {
    const { g } = fresh(7300, now);
    assert.equal(JSON.stringify(g.call('getCarData_').months.map(x => x.m)), JSON.stringify(want), now);
  }
});

test('carData：回傳的是顯示值且去掉尾端空白列', () => {
  const { g, wb } = fresh(7400, '2026-12-03T09:00:00+08:00');
  const d = g.call('getCarData_');
  assert.ok(d.total.length > 0 && d.total.length <= 60);
  const last = d.total[d.total.length - 1];
  assert.ok(last.some(c => c !== ''), '最後一列不能是全空白');
  d.total.forEach(r => r.forEach(c => assert.equal(typeof c, 'string')));
});

test('carProfile：存入後 carData 讀得到；不合法的數字一律拒絕且不覆蓋舊值', () => {
  const { g } = fresh(7500, '2026-12-03T09:00:00+08:00');
  const R0 = rng(7500), R = () => R0.next(), keys = ['gross1', 'net1', 'gross2', 'net2', 'backpay', 'efLock', 'efTarget', 'pchome', 'gemini', 'subsCutAmt', 'yetiSale', 'carDisc', 'ins1', 'ins2', 'whiteMonthly', 'yetiEnv', 'yetiRefund', 'carFlags', 'maint'];
  for (let i = 0; i < N; i++) {
    const args = Object.fromEntries(keys.map(k => [k, Math.floor(R() * 200000)]));
    args.subsCutText = '某訂閱'.repeat(Math.floor(R() * 60));
    const saved = g.call('saveCarProfile_', args);
    keys.forEach(k => assert.equal(saved[k], args[k]));
    assert.ok(saved.subsCutText.length <= 100);
    assert.equal(JSON.stringify(g.call('getCarData_').profile), JSON.stringify(saved));
    const bad = Object.assign({}, args, { [keys[Math.floor(R() * keys.length)]]: [-1, 'abc', 1e9, NaN][i % 4] });
    assert.throws(() => g.call('saveCarProfile_', bad), /購車參數/);
    assert.equal(JSON.stringify(g.call('getCarData_').profile), JSON.stringify(saved), '失敗時不能覆蓋舊值');
  }
});

test('carProfile：新車定保耗材 maint 會存；舊版頁面沒送 maint 時當 0，其他欄位照存', () => {
  const { g } = fresh(7550, '2026-12-18T09:00:00+08:00');
  const base = { gross1: 1, net1: 1, gross2: 1, net2: 1, backpay: 0, efLock: 0, efTarget: 0, pchome: 0, gemini: 0, subsCutAmt: 0, yetiSale: 0, carDisc: 0, ins1: 0, ins2: 0, whiteMonthly: 0, yetiEnv: 0, yetiRefund: 0, carFlags: 1 };
  assert.equal(g.call('saveCarProfile_', Object.assign({}, base, { maint: 7000 })).maint, 7000);
  const old = g.call('saveCarProfile_', base);
  assert.equal(old.maint, 0);
  assert.equal(old.gross2, 1);
  assert.throws(() => g.call('saveCarProfile_', Object.assign({}, base, { maint: -5 })), /購車參數/);
});

test('情境：可以存通膨 inflate；一次投入可以填到 2034 年（模擬延到車貸還完），2035 年拒絕', () => {
  const { g } = fresh(7650, '2026-12-18T09:00:00+08:00');
  const a = g.call('saveCarPreset_', { name: '通膨', s: Object.assign({}, S0, { inflate: 2.5, etfLumps: [{ y: 2034, m: 2, amt: 10000, src: 'bal' }] }) });
  assert.equal(a.presets[0].s.inflate, 2.5);
  assert.equal(a.presets[0].s.etfLumps[0].y, 2034);
  assert.throws(() => g.call('saveCarPreset_', { name: 'x', s: Object.assign({}, S0, { etfLumps: [{ y: 2035, m: 2, amt: 1, src: 'bal' }] }) }), /一次投入/);
});

test('情境：可以存收入加項（薪資成長 raise、不休假加班費 leavePay）；不是數字就拒絕；沒存過的舊情境不會多出欄位', () => {
  const { g } = fresh(7660, '2026-12-31T09:00:00+08:00');
  const a = g.call('saveCarPreset_', { name: '加項', s: Object.assign({}, S0, { raise: 1.5, leavePay: 12000 }) }).presets[0].s;
  assert.equal(a.raise, 1.5); assert.equal(a.leavePay, 12000);
  const old = g.call('saveCarPreset_', { name: '舊的', s: S0 }).presets.find(x => x.name === '舊的').s;
  assert.ok(!('raise' in old) && !('leavePay' in old));
  assert.throws(() => g.call('saveCarPreset_', { name: 'x', s: Object.assign({}, S0, { raise: '很多' }) }), /raise/);
});

test('實際 vs 試算：carData 帶回 2027 年已過完月份的預算、實際花費、各科目、永豐備用金；2026 年是空的；只讀', () => {
  const { g: g0 } = fresh(7700, '2026-12-21T09:00:00+08:00');
  assert.equal(g0.call('getCarData_').actual27.length, 0, '2026 年還沒有 2027 的實際資料');
  for (const [now, n] of [['2027-04-10T09:00:00+08:00', 3], ['2027-01-15T09:00:00+08:00', 0], ['2028-02-01T09:00:00+08:00', 12]]) {
    const { g, wb, w26 } = fresh(7710 + n, now);
    for (let m = 1; m <= 12; m++) { const sh = wb.month(m); [1200, 3400, 0, 800, 500, 2100].forEach((v, k) => sh.set(11, 2 + k, v * m)); sh.set(11, 8, 8000 * m); sh.set(13, 13, 999); }
    const s27 = snap(wb.book), s26 = snap(w26.book);
    const a = g.call('getCarData_').actual27;
    assert.equal(a.length, n);
    a.forEach(x => {
      const top = g.call('readTop_', 2027, x.m);
      assert.equal(x.spent, 8000 * x.m, '實際花費＝月表第 11 列合計（不含國旅）');
      assert.equal(x.budget, top.budget - top.borrowedExtra, '預算＝月表第 8 列，不含調用加額');
      assert.equal(x.cats['食物'], 3400 * x.m);
      assert.ok(!('國旅' in x.cats));
      assert.equal(x.ef, g.call('efCurrent_', 2027, x.m));
    });
    assert.equal(snap(wb.book), s27, '只讀：2027 試算表一格不動');
    assert.equal(snap(w26.book), s26);
  }
});

test('計畫預算：carData 帶回 2027 每月月表 H8（分科預算），不受總表第 5 列記帳後變實支影響；缺月表就回 null', () => {
  const { g, wb } = fresh(7750, '2027-04-10T09:00:00+08:00');
  for (let m = 1; m <= 12; m++) wb.month(m).set(8, 8, 20000 + m * 100);
  const p = g.call('getCarData_').plan27;
  assert.equal(p.length, 12);
  for (let m = 1; m <= 12; m++) assert.equal(p[m - 1], 20000 + m * 100);
  wb.book.sheets.delete('2027年7月');
  assert.equal(g.call('getCarData_').plan27, null, '少一個月表就不給，前端退回總表第 5 列');
});

test('執行中的計畫：設定、取消、找不到的拒絕；刪掉那組情境就一起取消；carData 帶回', () => {
  const { g } = fresh(7800, '2026-12-21T09:00:00+08:00');
  const a = g.call('saveCarPreset_', { name: '計畫甲', s: S0 }), id = a.presets[0].id;
  const b = g.call('saveCarPreset_', { name: '計畫乙', s: S0 }), id2 = b.presets[1].id;
  assert.equal(g.call('getCarData_').presetActive, '');
  assert.equal(g.call('setCarPresetActive_', { id }).presetActive, id);
  assert.equal(g.call('getCarData_').presetActive, id);
  assert.throws(() => g.call('setCarPresetActive_', { id: 'nope' }), /找不到/);
  assert.equal(g.call('getCarData_').presetActive, id, '失敗時不改');
  assert.equal(g.call('deleteCarPreset_', { id: id2 }).presetActive, id, '刪別組不影響');
  assert.equal(g.call('deleteCarPreset_', { id }).presetActive, '', '刪掉執行中的那組就取消');
  g.call('saveCarPreset_', { name: '計畫丙', s: S0 });
  const id3 = g.call('getCarData_').presets[0].id;
  g.call('setCarPresetActive_', { id: id3 });
  assert.equal(g.call('setCarPresetActive_', { id: '' }).presetActive, '', '空字串＝取消');
});

test('api 路由：carData 要密碼', () => {
  const { g } = fresh(7600, '2026-12-03T09:00:00+08:00');
  assert.throws(() => g.call('api', 'wrong', 'carData', {}), /密碼/);
  assert.ok(g.call('api', 't', 'carData', {}).total);
});

// ===== 購車情境（CAR_PRESETS）=====
const S0 = { car: 'CQ373', dest: 'paydown', yetiMode: 'trade', regular: 24000, lifeEnv: 3000, optIrr: 0, startMonth: 3, incMode: 's2', proj9: true, fskFree: false, etfLumps: [{ y: 2028, m: 2, amt: 20000, src: 'bal' }] };
test('情境：新增、覆蓋、刪除往返正確；carData 帶回同一份；試算表一格不動', () => {
  const { g, wb, w26 } = fresh(7600, '2026-12-10T09:00:00+08:00');
  const s27 = snap(wb.book), s26 = snap(w26.book);
  const a = g.call('saveCarPreset_', { name: '保守 3 月交車', s: S0 });
  const b = g.call('saveCarPreset_', { name: '樂觀 6 月', s: Object.assign({}, S0, { startMonth: 6, incMode: 's1' }) });
  assert.equal(b.presets.length, 2);
  assert.equal(JSON.stringify(b.presets[0].s), JSON.stringify(S0), '存的內容原封不動');
  const c = g.call('saveCarPreset_', { id: a.id, name: '保守（改）', s: Object.assign({}, S0, { regular: 22000 }) });
  assert.equal(c.presets.length, 2, '覆蓋不會多一組'); assert.equal(c.presets[0].name, '保守（改）'); assert.equal(c.presets[0].s.regular, 22000);
  assert.equal(JSON.stringify(g.call('getCarData_').presets), JSON.stringify(c.presets), 'carData 帶回同一份');
  const d = g.call('deleteCarPreset_', { id: b.id });
  assert.equal(JSON.stringify(d.presets.map(x => x.id)), JSON.stringify([a.id]));
  assert.equal(snap(wb.book), s27); assert.equal(snap(w26.book), s26);
});

test('情境：不合法一律整筆拒絕、不改舊資料（名稱、欄位、型別、上限、一次投入、要覆蓋的不存在）', () => {
  const R = rng(7700);
  for (let i = 0; i < N; i++) {
    const { g } = fresh(7700 + i, '2026-12-10T09:00:00+08:00');
    g.call('saveCarPreset_', { name: '基準', s: S0 });
    const before = g.props.get('CAR_PRESETS');
    const bad = R.pick([
      { name: '', s: S0 }, { name: 'x'.repeat(21), s: S0 },
      { name: 'a', s: Object.assign({}, S0, { gross2: 70000 }) },            // 事實欄位不收
      { name: 'a', s: Object.assign({}, S0, { regular: 'abc' }) },
      { name: 'a', s: Object.assign({}, S0, { proj9: 'yes' }) },
      { name: 'a', s: Object.assign({}, S0, { car: 'TESLA' }) },
      { name: 'a', s: Object.assign({}, S0, { etfLumps: [{ y: 2040, m: 1, amt: 1 }] }) },
      { id: 'nope', name: 'a', s: S0 }
    ]);
    assert.throws(() => g.call('saveCarPreset_', bad));
    assert.equal(g.props.get('CAR_PRESETS'), before, '被拒絕時舊資料不變');
  }
  const { g } = fresh(7799, '2026-12-10T09:00:00+08:00');
  for (let k = 0; k < 10; k++) g.call('saveCarPreset_', { name: '組' + k, s: S0 });
  const full = g.props.get('CAR_PRESETS');
  assert.throws(() => g.call('saveCarPreset_', { name: '第 11 組', s: S0 }), /最多存 10 組/);
  assert.equal(g.props.get('CAR_PRESETS'), full);
  assert.throws(() => g.call('deleteCarPreset_', { id: 'nope' }), /找不到/);
});

test('api 路由：情境存取要密碼；另存重送（同一個 rid）只存一組', () => {
  const { g } = fresh(7800, '2026-12-10T09:00:00+08:00');
  const post = body => JSON.parse(g.call('doPost', { postData: { contents: JSON.stringify(body) } }).text);
  assert.equal(post({ method: 'carPresetSave', k: 'wrong', args: { name: 'a', s: S0 } }).ok, false);
  const r1 = post({ method: 'carPresetSave', k: 't', args: { name: 'a', s: S0, rid: 'r123' } });
  const r2 = post({ method: 'carPresetSave', k: 't', args: { name: 'a', s: S0, rid: 'r123' } });
  assert.ok(r1.ok && r2.ok);
  assert.equal(JSON.parse(g.props.get('CAR_PRESETS')).length, 1, '重送不會多一組');
});
