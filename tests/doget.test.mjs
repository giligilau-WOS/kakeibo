// doGet：iPhone 捷徑的入口（?action=add／summary／check）照常運作；舊網頁版移除後，直接打開只顯示提示。全程只用假試算表。
process.env.TZ = 'Asia/Taipei';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGas } from './helpers/gas.mjs';
import { buildWorkbook2026 } from './fixtures/workbook.mjs';

function fresh() { const g = loadGas({ props: { TOKEN: 't' } }); const wb = buildWorkbook2026(g, { seed: 51000 }); return { g, wb }; }
const get = (g, parameter) => g.call('doGet', { parameter }).text;

test('捷徑記帳（action=add）寫進流水帳並回報剩餘；摘要與晚間提醒回傳文字', () => {
  const { g, wb } = fresh();
  const before = g.call('readLedgerRaw_', 2026, 11).length;
  const msg = get(g, { k: 't', action: 'add', date: '2026-11-15', cat: '食物', item: '捷運早餐', amt: '85', pay: '現金' });
  assert.match(msg, /已記錄 11\/15（現金）捷運早餐 \$85/);
  g.nextRequest();
  const rows = g.call('readLedgerRaw_', 2026, 11);
  assert.equal(rows.length, before + 1); assert.ok(rows.some(r => r.item === '捷運早餐' && r.amount === 85));
  assert.match(get(g, { k: 't', action: 'summary' }), /本月還能花 \$/);
  assert.match(get(g, { k: 't', action: 'check' }), /本月還能花 \$/);
});

test('直接打開網址只顯示「請改用 GitHub 版」；密碼錯誤顯示未授權；api 參數照常', () => {
  const { g } = fresh();
  const t = get(g, { k: 't' });
  assert.match(t, /請改用 GitHub 版 App/); assert.match(t, /https:\/\/giligilau-wos\.github\.io\/kakeibo\//);
  assert.match(get(g, { k: 'wrong' }), /未授權/);
  assert.match(get(g, { k: 't', api: 'version' }), /"backend"/);
});

test('doPost：內容不是 JSON 時回報「請求格式錯誤」，不會誤報成密碼錯誤，也不回傳請求內容', () => {
  const { g } = fresh();
  const out = JSON.parse(g.call('doPost', { postData: { contents: '{"k":"t","method":"version"' } }).text);   // 少了結尾的 }
  assert.equal(out.ok, false);
  assert.match(out.error, /請求格式錯誤/); assert.doesNotMatch(out.error, /密碼/); assert.doesNotMatch(out.error, /"k":"t"/);
});

test('電子發票 CSV：店名或品名的雙引號裡有逗號時不會錯欄', () => {
  const { g } = fresh();
  assert.deepEqual(Array.from(g.call('splitCsv_', '"A, B 店",123,"說 ""好"" 的"')), ['A, B 店', '123', '說 "好" 的']);
  const csv = ['M,載具,x,1151201,12345678,"好吃, 便當店",AB12345678,85,開立', 'D,AB12345678,85,"排骨, 便當"'].join('\n');
  const inv = Array.from(g.call('parseInvoices_', csv));
  assert.equal(inv.length, 1);
  assert.equal(inv[0].store, '好吃, 便當店'); assert.equal(inv[0].amount, 85); assert.equal(inv[0].date, '2026-12-01');
  assert.equal(inv[0].items[0].name, '排骨, 便當');
});
