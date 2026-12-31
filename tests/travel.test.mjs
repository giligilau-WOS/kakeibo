// 國旅專款（2027）：每月攤提存在永豐活存，8 月撥出；預扣信封和發薪日分配的顯示。全程只用假試算表。
process.env.TZ = 'Asia/Taipei';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGas, rng } from './helpers/gas.mjs';
import { buildWorkbook2026, buildWorkbook2027, FAKE_2027 } from './fixtures/workbook.mjs';

function fresh(seed, now) {
  const g = loadGas({ props: { TOKEN: 't' }, now });
  buildWorkbook2026(g, { seed });
  const wb = buildWorkbook2027(g, rng(seed));
  return { g, wb };
}
const alloc = FAKE_2027.travelAlloc, PAYOUT = FAKE_2027.travelPayout;
const sum = (a, b) => { let s = 0; for (let m = a; m <= b; m++) s += alloc(m); return s; };

test('國旅專款信封：已存＝攤提累計、8 月撥出後水位＝累計－撥出；年底預估＝9～12 月預存給明年的；不再當成帳戶的單獨一行', () => {
  for (let m = 1; m <= 12; m++) {
    const { g } = fresh(60 + m, '2027-' + String(m).padStart(2, '0') + '-10T10:00:00+08:00');
    g.nextRequest();
    const a = g.call('getEnvelopes_', 2027, m).accounts.find(x => x.acct === '永豐');
    const it = a.items.find(x => x.name === '國旅專款');
    assert.ok(it, m + ' 月要有國旅專款信封');
    assert.equal(it.key, '永豐:61');
    assert.equal(it.allocYTD, sum(1, m), m + ' 月已存');
    assert.equal(it.paidYTD, m >= 8 ? PAYOUT : 0, m + ' 月已撥出');
    assert.equal(it.balance, sum(1, m) - (m >= 8 ? PAYOUT : 0), m + ' 月水位');
    assert.equal(it.allocYear, sum(1, 12)); assert.equal(it.yearEnd, sum(9, 12), '年底留 9～12 月預存的給明年');
    assert.ok(!a.lines.some(l => /旅遊專款/.test(l.label)), '不再列成帳戶的單獨一行');
  }
  // 8 月撥出前一刻（7 月底）剛好存滿要撥出的金額
  assert.equal(sum(1, 8), PAYOUT);
});

test('國旅專款：攤提在永豐表第 70 列，信封讀得到（envRaw_ 讀取範圍要包含第 70 列）', () => {
  const { g, wb } = fresh(71, '2027-03-10T10:00:00+08:00');
  wb.yf.set(70, 1 + 3, 999); g.nextRequest();
  const it = g.call('getEnvelopes_', 2027, 3).accounts.flatMap(a => a.items).find(x => x.name === '國旅專款');
  assert.equal(it.allocYTD, sum(1, 2) + 999, '改第 70 列的 3 月攤提，信封跟著變');
});

test('發薪日分配：轉永豐那一筆的說明寫出國旅專款攤提金額；沒有攤提的月份不寫', () => {
  const { g, wb } = fresh(72, '2027-03-03T09:00:00+08:00');
  const sh = wb.month(3);
  sh.set(1, 2, FAKE_2027.salary).set(2, 4, FAKE_2027.twTotal).set(2, 8, 30000).set(3, 2, 10000);   // H2＝永豐準備金存入、B3＝永豐回補
  g.nextRequest();
  let x = g.call('getAllocation_', 2027, 3).list.find(r => r.to === '永豐' || r.from === '永豐');
  assert.ok(x, '要有永豐那一筆'); assert.equal(x.amount, 20000);
  assert.ok(x.note.includes('平滑中心（含國旅專款攤提 $' + alloc(3).toLocaleString('en-US') + '）＋0050 定期定額'), x.note);
  wb.yf.set(70, 1 + 3, 0); g.nextRequest();
  x = g.call('getAllocation_', 2027, 3).list.find(r => r.to === '永豐' || r.from === '永豐');
  assert.doesNotMatch(x.note, /國旅/);
});
