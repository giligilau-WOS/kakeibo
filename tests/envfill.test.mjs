// 跨年信封補平：去年透支的信封從 0 開始，差額由沒分配的緩衝底金吸收；不夠就一個都不補。全程只用假試算表，金額虛構。
process.env.TZ = 'Asia/Taipei';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGas, rng, RUNS } from './helpers/gas.mjs';
import { buildWorkbook2026, buildWorkbook2027 } from './fixtures/workbook.mjs';

const N = RUNS, SHEET27 = '永豐銀行準備金定期定額', SHEET26 = '台銀帳戶(預扣及攤平)';
const sum = a => a.reduce((s, x) => s + x, 0);
const yf = (g, m) => g.call('getEnvelopes_', 2027, m).accounts.find(a => a.acct === '永豐');

// 造一組資料：deficits＝去年要透支幾個信封；spare＝沒分配的錢（實際轉入 − 各信封結轉）
function make(seed, deficits, spareOf) {
  const R = rng(seed), g = loadGas({ props: { TOKEN: 't' }, now: '2027-01-10T10:00:00+08:00' });
  buildWorkbook2026(g, { seed });
  const wb = buildWorkbook2027(g, R), tw = g.book(2026).getSheetByName(SHEET26);
  const rows = g.get('PREPAID')[2026][0].items.map(x => x[0]).filter(r => r > 11);
  for (let i = 0; i < deficits; i++) {   // 讓某個信封去年多花一筆
    const r = R.pick(rows), m = R.int(1, 12);
    tw.set(r, 1 + m, (Number(tw.val(r, 1 + m)) || 0) + R.int(1, 9000) + (R.bool() ? 3000 : 0));
  }
  g.nextRequest();
  // 標準答案另外算：去年各信封年底餘額（2026 的計算沒有跨年，不受這次改動影響）→ 依名稱對到今年的信封
  const key = n => g.call('envKeyName_', n), end26 = {};
  g.call('getEnvelopes_', 2026, 12).accounts.forEach(a => a.items.forEach(it => { end26[key(it.name)] = (end26[key(it.name)] || 0) + it.yearEnd; }));
  const names = yf(g, 1).items.map(it => it.name), raw = names.map(n => Math.round(end26[key(n)] || 0));
  const lack = sum(raw.map(c => (c < 0 ? -c : 0))), spare = spareOf(lack, R);
  wb.yf.set(3, 2, sum(raw) + spare);
  g.call('bumpVer_'); g.nextRequest();
  return { g, wb, R, raw, lack, spare };
}
// 從假試算表直接加：今年 1～m 月預存 − 支出
function moved(wb, it, m) {
  const row = +it.key.split(':')[1], ar = row === 61 ? 70 : row === 67 ? 68 : row + 25;
  let s = 0; for (let i = 1; i <= m; i++) s += (Number(wb.yf.val(ar, 1 + i)) || 0) - (Number(wb.yf.val(row, 1 + i)) || 0);
  return s;
}

test('跨年補平：夠補才補、補完剛好從 0 開始；帳戶總結餘不變、少掉的全部來自緩衝底金；每個月看到的結果一致', () => {
  let filled = 0, short = 0, edge = 0;
  for (let seed = 1; seed <= N; seed++) {
    const kind = seed % 6;
    const { g, wb, R, raw, lack, spare } = make(7000 + seed, seed % 5, (need, r) => [need, need - 1, need + r.int(1, 20000), r.int(0, 20000), 0, -r.int(1, 5000)][kind]);
    const ok = lack > 0 && spare >= lack, ms = [1, 12, R.int(2, 11)];
    if (ok) filled++; else if (lack > 0) short++;
    if (lack > 0 && kind < 2) edge++;
    const before = JSON.stringify([...Array(70)].map((_, r) => [...Array(13)].map((_, c) => wb.yf.val(r + 1, c + 1))));
    ms.forEach(m => {
      const a = yf(g, m), tag = 'seed ' + seed + '／' + m + ' 月';
      a.items.forEach((it, i) => {
        const fill = ok && raw[i] < 0 ? -raw[i] : 0;
        assert.equal(it.carryFill, fill, tag + ' ' + it.name + ' 補多少');
        assert.equal(it.carry, raw[i] + fill, tag + ' ' + it.name + ' 期初');
        if (ok) assert.ok(it.carry >= 0, tag + ' 補平後期初不會是負的');
        assert.equal(it.balance, raw[i] + fill + moved(wb, it, m), tag + ' ' + it.name + ' 水位');
        assert.equal(it.yearEnd, raw[i] + fill + moved(wb, it, 12), tag + ' ' + it.name + ' 年底預估');
      });
      assert.equal(a.carryFill, ok ? lack : 0, tag + ' 補平合計');
      assert.equal(a.carryTotal, sum(raw), tag + ' 結轉合計照原本的數字');
      // 守恆：信封＋緩衝底金＋其他進出＋尾差＝帳戶總結餘（試算表第 65 列，不受影響）
      assert.equal(a.actual, Math.round(wb.yf.val(65, 1 + m)), tag + ' 帳戶總結餘不變');
      assert.equal(a.envSum + a.buffer + sum(a.lines.map(L => L.now)) + a.tail, a.actual, tag + ' 加總');
      const noFill = a.actual - sum(a.items.map((it, i) => raw[i] + moved(wb, it, m))) - sum(a.lines.map(L => L.now));
      assert.equal(a.buffer, noFill - (ok ? lack : 0), tag + ' 緩衝底金少掉的剛好是補平的錢');
    });
    assert.equal(JSON.stringify([...Array(70)].map((_, r) => [...Array(13)].map((_, c) => wb.yf.val(r + 1, c + 1)))), before, '只重新分配，不寫試算表');
  }
  assert.ok(filled > N / 5 && short > N / 5 && edge > N / 6, '三種情況都要夠多：' + [filled, short, edge]);
});

test('沒分配的錢剛好夠就補、差 1 元就一個都不補（照樣列為透支）', () => {
  let n = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const a = make(9100 + seed, 3, need => need), b = make(9100 + seed, 3, need => need - 1);
    if (!a.lack) continue;
    n++;
    assert.equal(yf(a.g, 1).carryFill, a.lack);
    const y = yf(b.g, 1), still = y.items.filter(it => it.carry < 0);
    assert.equal(y.carryFill, 0); assert.equal(sum(still.map(it => -it.carry)), b.lack, '透支原樣保留');
    still.filter(it => it.yearEnd < 0).forEach(it => assert.ok(y.overdraft.includes(it.name), it.name + ' 仍列為透支'));
  }
  assert.ok(n >= 15, '大部分種子都要真的有透支：' + n);
});

test('去年沒有人透支、或不是跨年結轉的帳戶：什麼都不補', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const { g, lack } = make(9300 + seed, 0, () => 5000);
    assert.equal(lack, 0); assert.equal(yf(g, 1).carryFill, 0);
    [[2026, 12], [2027, 1]].forEach(([y, m]) => g.call('getEnvelopes_', y, m).accounts.filter(a => a.acct === '台銀').forEach(a => {
      assert.equal(a.carryFill, 0); assert.ok(a.items.every(it => it.carry === 0 && it.carryFill === 0));
    }));
  }
});
