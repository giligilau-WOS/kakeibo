// 資料安全（第 2 批）：寫入一律在鎖內、鎖可重入且一定會放、忙碌時說清楚；殘缺結果不寫進快取；防重送編號的格式與容量。
// 假鎖是嚴格的（同一把鎖還沒放就再取會報錯），所以巢狀取鎖沒處理好會直接失敗。全程只用假試算表。
process.env.TZ = 'Asia/Taipei';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGas, rng } from './helpers/gas.mjs';
import { buildWorkbook2026, CATS } from './fixtures/workbook.mjs';

function fresh(seed) {
  const g = loadGas({ props: { TOKEN: 't' } });
  const wb = buildWorkbook2026(g, { seed });
  return { g, wb };
}

test('每個寫入 method 都在鎖內執行；讀取不排隊；防重送的 method 一定也是寫入 method', () => {
  const { g } = fresh(41000);
  const W = g.get('WRITE_METHODS'), RID = g.get('RID_METHODS');
  Object.keys(RID).forEach(k => assert.ok(W[k], k + '：會防重送就是寫入，要在 WRITE_METHODS'));
  ['add', 'update', 'delete', 'deleteLog', 'transfer', 'setBill', 'repay', 'borrow', 'payPrepaid', 'addIncome', 'circle', 'cardPrepay', 'saveSub', 'lifePay', 'efUse', 'setEcard', 'allocItem', 'remindAmt', 'carPresetSave']
    .forEach(k => assert.ok(W[k], k + ' 要在 WRITE_METHODS'));
  const orig = g.ctx.route_, seen = {};
  g.ctx.route_ = method => { seen[method] = g.lockState.held; return { ok: true }; };
  try {
    Object.keys(W).forEach(m => { g.call('api', 't', m, {}); assert.equal(seen[m], true, m + ' 執行時要拿著鎖'); assert.equal(g.lockState.held, false, m + ' 結束後要放鎖'); });
    ['version', 'dashboard', 'records', 'envelopes', 'bill'].forEach(m => { g.call('api', 't', m, {}); assert.equal(seen[m], false, m + ' 是讀取，不排隊'); });
  } finally { g.ctx.route_ = orig; }
});

test('鎖可重入：透過 api 記帳（含防重送、一卡通自動加值）、復原、繳費、訂閱都不會自己卡住；出錯時也一定放鎖', () => {
  for (let i = 0; i < 30; i++) {
    const R = rng(42000 + i), { g } = fresh(42000 + i);
    g.call('setEcard_', { balance: R.int(0, 400) }); g.nextRequest();
    const a = g.call('api', 't', 'add', { date: '2026-11-10', cat: R.pick(CATS), item: '測試', amount: R.int(1, 1500), pay: R.pick(['現金', '信用卡', '一卡通']), rid: 'n' + i });
    assert.equal(g.lockState.held, false); g.nextRequest();
    g.call('api', 't', 'undoAdd', { y: a.y, m: a.m, rows: a.written, rid: 'u' + i });
    assert.equal(g.lockState.held, false); g.nextRequest();
    assert.throws(() => g.call('api', 't', 'add', { date: '2026-11-10', cat: '不存在的科目', item: 'x', amount: 1, pay: '現金', rid: 'e' + i }));
    assert.equal(g.lockState.held, false, '出錯後要放鎖'); assert.equal(g.get('_lockDepth'), 0, '計數要歸零');
    g.nextRequest();
    g.call('api', 't', 'add', { date: '2026-11-11', cat: '食物', item: '之後照常', amount: 5, pay: '現金', rid: 'z' + i });   // 不會被上一次卡住
    assert.equal(g.lockState.held, false);
  }
});

test('鎖被別人拿著時，寫入回報「後端忙碌中」並附原文，且不改任何格子', () => {
  const { g } = fresh(43000);
  const snap = JSON.stringify([...g.book(2026).sheets].map(([n, sh]) => [n, [...sh.cells].sort()]));
  g.ctx.LockService.getScriptLock = () => ({ waitLock() { throw new Error('Lock timeout: another process was holding the lock'); }, releaseLock() {} });
  assert.throws(() => g.call('api', 't', 'transfer', { y: 2026, m: 11, from: '食物', to: '娛樂', amount: 10 }), /後端忙碌中.*原文：Lock timeout/);
  assert.equal(JSON.stringify([...g.book(2026).sheets].map(([n, sh]) => [n, [...sh.cells].sort()])), snap);
  assert.equal(g.get('_lockDepth'), 0);
});

test('計算途中有 safe_ 吞錯時，結果照常回傳但不寫進快取；恢復後重算出正確數字並快取', () => {
  const { g } = fresh(44000);
  g.call('transferBudget_', { y: 2026, m: 11, from: '食物', to: '娛樂', amount: 400 }); g.nextRequest();
  const good = g.call('readTopRaw_', 2026, 11);
  g.nextRequest();
  const cache = g.ctx.CacheService.getScriptCache(), key = () => 'v' + g.call('dataVer_') + ':T2026-11';
  const orig = g.ctx.transfersFor_;
  g.ctx.transfersFor_ = () => { throw new Error('模擬 Google 暫時錯誤'); };
  const bad = g.call('readTop_', 2026, 11);
  g.ctx.transfersFor_ = orig;
  assert.notEqual(bad.cats.find(c => c.name === '娛樂').budget, good.cats.find(c => c.name === '娛樂').budget, '前提：缺了調撥，數字不同');
  assert.equal(cache.get(key()), null, '殘缺的結果不能寫進快取');
  g.nextRequest();
  const again = g.call('readTop_', 2026, 11);
  assert.equal(again.cats.find(c => c.name === '娛樂').budget, good.cats.find(c => c.name === '娛樂').budget, '恢復後重算正確');
  assert.ok(cache.get(key()), '正確的結果才快取');
});

test('防重送編號：格式不對就拒絕；存很多筆也不超過 8,000 位元組，且保留最新的', () => {
  const { g } = fresh(45000);
  for (const bad of ['含 空白', 'x'.repeat(41), '中文編號', 'a;b']) assert.throws(() => g.call('api', 't', 'transfer', { y: 2026, m: 11, from: '食物', to: '娛樂', amount: 1, rid: bad }), /請求編號格式不正確/);
  const map = {};
  for (let k = 0; k < 400; k++) map['r' + String(k).padStart(3, '0') + '-'.repeat(30) + 'x'] = 1700000000000 + k;   // 長編號、比 200 筆還多
  g.call('ridSave_', map);
  const raw = g.props.get('RIDS'), saved = JSON.parse(raw);
  assert.ok(Buffer.byteLength(raw, 'utf8') <= 8000, '大小 ' + Buffer.byteLength(raw, 'utf8'));
  const keys = Object.keys(saved);
  assert.ok(keys.length > 0 && keys.length <= 200);
  assert.ok(keys.includes('r399' + '-'.repeat(30) + 'x'), '最新的一定要留著');
  assert.ok(!keys.includes('r000' + '-'.repeat(30) + 'x'), '最舊的先刪');
});
