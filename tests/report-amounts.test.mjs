// 驗收報告的金額掃描：repo 公開，報告裡不能有金額；項數、版本、日期不能誤擋
import test from 'node:test';
import assert from 'node:assert/strict';
import { reportAmounts } from '../tools/report-amounts.mjs';

test('各種金額寫法都擋下，並指出行號', () => {
  for (const s of ['1234 元', '12.3 萬', '5 千元', '88 塊', '77 圓', 'NT$500', '$ 900', '1,234']) assert.deepEqual(reportAmounts('第一行\n每月剩 ' + s), ['2 ' + s], s);
});

test('項數、版本、日期、尺寸、種子不擋', () => {
  assert.deepEqual(reportAmounts('check 14 項、360 組、種子 20270301\n版本 2026.12.25-1500，390×844，2028 年 5 月，約 17%'), []);
});
