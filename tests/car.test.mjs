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
  const R0 = rng(7500), R = () => R0.next(), keys = ['gross1', 'net1', 'gross2', 'net2', 'backpay', 'efLock', 'efTarget', 'pchome', 'gemini', 'subsCutAmt', 'yetiSale', 'carDisc', 'ins1', 'ins2', 'whiteMonthly', 'yetiEnv', 'yetiRefund', 'carFlags'];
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

test('api 路由：carData 要密碼', () => {
  const { g } = fresh(7600, '2026-12-03T09:00:00+08:00');
  assert.throws(() => g.call('api', 'wrong', 'carData', {}), /密碼/);
  assert.ok(g.call('api', 't', 'carData', {}).total);
});
