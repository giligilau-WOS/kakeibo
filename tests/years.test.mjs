// 年度設定完整性：CONFIG.files 的每個年度都要有對應的設定；新增 2028 時漏了哪個要能列出來。全程只用假環境，不連正式資料。
process.env.TZ = 'Asia/Taipei';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { loadGas } from './helpers/gas.mjs';

test('現在的年度設定是完整的', () => {
  const g = loadGas({ props: { TOKEN: 't' } });
  assert.deepEqual(Array.from(g.call('configGaps_')), []);
});

test('只在 CONFIG.files 加 2028、其他設定都沒加：列出 2028 缺的每一項（2027 起的版面還要生活備用、備用金動用、國旅）', () => {
  const g = loadGas({ props: { TOKEN: 't' } });
  vm.runInContext("CONFIG.files[2028] = 'fake-2028'", g.ctx);
  const gaps = Array.from(g.call('configGaps_'));
  assert.deepEqual(gaps.sort(), ['PROFILE', 'PREPAID', 'ENV', 'SUBS', 'LIFE', 'EFUSE', 'TRAVEL'].map(k => '2028 年缺 ' + k).sort());
  // 補上其中一項就少一項
  vm.runInContext('PROFILE[2028] = PROFILE[2027]', g.ctx);
  assert.ok(!Array.from(g.call('configGaps_')).includes('2028 年缺 PROFILE'));
});

test('編輯器手動執行的函式對「有設定的最新年度」動作：加了 2028 的設定和試算表才換成 2028', () => {
  const g = loadGas({ props: { TOKEN: 't' } });
  assert.equal(g.call('newestYear_', g.get('LIFE')), 2027);
  vm.runInContext('LIFE[2028] = LIFE[2027]', g.ctx);
  assert.equal(g.call('newestYear_', g.get('LIFE')), 2027, '還沒有 2028 的試算表時不換');
  vm.runInContext("CONFIG.files[2028] = 'fake-2028'", g.ctx);
  assert.equal(g.call('newestYear_', g.get('LIFE')), 2028);
});
