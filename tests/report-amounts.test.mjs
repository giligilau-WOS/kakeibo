// 驗收報告與測試檔的金額掃描：repo 公開，不能有實際金額；項數、版本、日期、亂數種子不能誤擋
import test from 'node:test';
import assert from 'node:assert/strict';
import { reportAmounts, testAmounts } from '../tools/report-amounts.mjs';

test('各種金額寫法都擋下，並指出行號', () => {
  for (const s of ['1234 元', '12.3 萬', '5 千元', '88 塊', '77 圓', 'NT$500', '$ 900', '1,234']) assert.deepEqual(reportAmounts('第一行\n每月剩 ' + s), ['2 ' + s], s);
});

test('項數、版本、日期、尺寸、種子不擋', () => {
  assert.deepEqual(reportAmounts('check 14 項、360 組、種子 20270301\n版本 2026.12.25-1500，390×844，2028 年 5 月，約 17%'), []);
});

// 要被擋下的樣本用加法組出來，這個檔案本身才不會被掃描擋下
test('測試檔：尾數具體的五、六位數和千分位數字擋下，只回報行號', () => {
  const comma = n => n.toLocaleString('en-US');
  for (const n of [10000 + 1, 41000 + 730, 99000 + 50, 300000 + 20]) {
    for (const s of ['amount: ' + n + ' }', 'set(1, -' + n + ')', '=500+MAX(0,' + n + '-A1)', '(' + n + ', 13);', '帳單 $' + comma(n) + '（', comma(n) + ' 後']) assert.deepEqual(testAmounts('第一行\n' + s), [2], s);
  }
  assert.deepEqual(testAmounts('$' + comma(6000 + 210)), [1], '有千分位的四位數也擋');
});

test('測試檔：整百、明顯是編的、門檻上限、代號、日期、種子、小數不擋', () => {
  for (const s of ['15000', '31500 + i', '$22,000', '12345', '54321', '99999', '1,234', '1,000～1,999 黃', '009816', '20261118', '1103515245', '2654435761', '#123456', 'AB12345678', '0.12355', '1440, 1080', '2026.12.31-1300']) assert.deepEqual(testAmounts(s), [], s);
});
