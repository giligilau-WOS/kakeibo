// 家計簿前端實際操作測試（Playwright + 假後端）
// 執行：node tests/e2e.mjs
// 前端 index.html 由本機伺服器提供；送往 Apps Script 的請求全部被攔下，
// 改由「假試算表＋真正的 Code_單一檔案版.gs（doPost）」回應。其他對外連線一律擋掉。
process.env.TZ = 'Asia/Taipei';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { loadGas, rng } from './helpers/gas.mjs';
import { fakeGoogle, withVer } from './helpers/fake-script-api.mjs';
import { readFileSync } from 'node:fs';
import { buildWorkbook2026, buildWorkbook2027 } from './fixtures/workbook.mjs';

// 用環境裡已安裝的 Playwright（全域安裝，ESM import 找不到，所以用 require）
const { chromium } = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.E2E_OUT || join(root, 'tests', 'screenshots');
mkdirSync(OUT, { recursive: true });
const PORT = 8000 + Math.floor(Math.random() * 900);
const BASE = 'http://127.0.0.1:' + PORT;
const GAS_URL = 'https://script.google.com/macros/s/E2E-FAKE/exec';   // 假路徑：所有請求都在瀏覽器裡被攔下交給假後端，不會真的連出去（設定頁只接受 script.google.com）

const g = loadGas({ props: { TOKEN: 'test-token' } });
buildWorkbook2026(g);

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '-d', root], { stdio: 'ignore' });
const results = [];
let failed = 0;
async function step(name, fn) {
  try { await fn(); results.push('✔ ' + name); }
  catch (e) { failed++; results.push('✘ ' + name + '\n    ' + String(e && e.message || e).split('\n').slice(0, 6).join('\n    ')); }
}

const browser = await chromium.launch();
{ const nc = browser.newContext.bind(browser); browser.newContext = (o = {}) => nc(Object.assign({ serviceWorkers: 'block' }, o)); }   // 預設擋 Service Worker：避免它接手請求、繞過假後端（只有專門測離線開啟的步驟會打開）
try {
  // 等本機伺服器起來
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/index.html'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await ctx.addInitScript(u => { try { if (!localStorage.getItem('kakeiboCfg')) localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
  const page = await ctx.newPage();
  const consoleErrors = [], external = [], calls = [];
  let holdNext = null;   // 設成 { method, gate, done } 時，下一個該 method 的請求會被擋住，直到 gate 放行才回應（重現回應順序顛倒、背景更新晚回來）
  let offline = false, dropResponse = false, oldBackend = false, noSelfUpdate = false, selfUpdate503 = 0, htmlOnce = null, htmlLeft = 0;
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) consoleErrors.push(m.text()); });
  page.on('pageerror', e => consoleErrors.push('pageerror: ' + e.message));
  page.on('dialog', d => d.accept());
  const handler = async route => {   // 其他尺寸的頁面也共用同一個假後端
    const req = route.request(), url = req.url();
    if (url.startsWith(BASE)) return route.continue();
    if (url.startsWith(GAS_URL)) {
      const body = req.postData() || '{}';
      const parsed = JSON.parse(body);
      if (offline) { calls.push({ method: parsed.method, offline: true }); return route.abort('internetdisconnected'); }
      calls.push({ method: parsed.method, args: parsed.args });
      if (holdNext && parsed.method === holdNext.method) {   // 先把回應算好，等測試放行才送出（只擋這一個）
        const h = holdNext; holdNext = null; g.nextRequest();
        const text = g.call('doPost', { postData: { contents: body } }).text;
        await h.gate; await route.fulfill({ status: 200, contentType: 'application/json', body: text }); h.done();
        return;
      }
      if (htmlOnce === parsed.method) {   // 模擬 Google 在執行程式前就擋下（部署切換中、需要授權），回傳網頁
        if (--htmlLeft <= 0) htmlOnce = null;
        return route.fulfill({ status: 200, contentType: 'text/html', body: '<!DOCTYPE html><html><body><p>Sorry, unable to open the file at this time.</p></body></html>' });
      }
      if (selfUpdate503 > 0 && parsed.method === 'selfUpdate') {   // 模擬 Google 端暫時無法使用
        selfUpdate503--;
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Apps Script API 錯誤（HTTP 503）：The service is currently unavailable.' }) });
      }
      if (noSelfUpdate && parsed.method === 'selfUpdate')   // 模擬還沒有自我更新功能的舊後端
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: '未知的功能：selfUpdate' }) });
      g.nextRequest();
      const out = g.call('doPost', { postData: { contents: body } });
      if (parsed.method === 'selfUpdate' && JSON.parse(out.text).ok) oldBackend = false;   // 更新成功後，手機連到的就是新後端
      if (dropResponse) return route.abort('timedout');   // 試算表已寫入，但回應在路上遺失
      let text = out.text;
      if (oldBackend) { const j = JSON.parse(text); if (j.data) delete j.data.backend; text = JSON.stringify(j); }   // 模擬沒部署新版的舊後端
      return route.fulfill({ status: 200, contentType: 'application/json', body: text });
    }
    external.push(url); return route.abort();
  };
  await page.route('**/*', handler);
  const shot = n => page.screenshot({ path: join(OUT, n + '.png') });
  const toastHas = (re, ms = 5000) => page.waitForFunction(r => new RegExp(r).test(document.getElementById('toast').textContent) && document.getElementById('toast').style.display !== 'none', re.source, { timeout: ms });
  const lastCall = m => calls.filter(c => c.method === m).pop();
  const ledgerCount = () => { let n = 0; const sh = g.book(2026).getSheetByName('2026年11月'); for (let r = 16; r <= 515; r++) if (sh.val(r, 14) !== '') n++; return n; };
  const dash = () => { g.nextRequest(); return g.call('getDashboard_', '2026-11-18'); };

  await page.goto(BASE + '/index.html');

  await step('開啟：顯示記帳頁與本月還能花', async () => {
    await page.locator('#v-entry .submit').waitFor();
    const left = dash().left;
    assert.match(await page.locator('#v-entry').innerText(), new RegExp('\\$' + left.toLocaleString('en-US')));
    await shot('01-記帳頁');
  });

  let left0, n0;
  await step('記一筆現金 120（食物）→ 送出內容正確、試算表多一筆、還能花減少 120', async () => {
    left0 = dash().left; n0 = ledgerCount();
    await page.click('#v-entry [data-act="cat"][data-v="食物"]');
    for (const k of ['1', '2', '0']) await page.click('#v-entry [data-act="key"][data-v="' + k + '"]');
    await page.click('#v-entry .submit');
    await toastHas(/已記錄/);
    const c = lastCall('add');
    assert.equal(c.args.amount, 120); assert.equal(c.args.cat, '食物'); assert.equal(c.args.pay, '現金'); assert.equal(c.args.date, '2026-11-18');
    assert.equal(ledgerCount(), n0 + 1);
    assert.equal(dash().left, left0 - 120);
    await shot('02-記帳完成');
  });

  await step('今日看板：今天已花包含剛剛的 120', async () => {
    await page.click('nav [data-view="today"]');
    await page.locator('#v-today h1').waitFor();
    const d = dash();
    // 「今天還能花」那一欄的「已花 $…」（今日頁改版後拆成兩行）
    await page.waitForFunction(t => (document.querySelector('#v-today .split .col') || {}).innerText.indexOf('已花 $' + t) >= 0, d.todaySpent.toLocaleString('en-US'));
    assert.ok(d.todaySpent >= 120);
    await shot('03-今日看板');
  });

  await step('今日頁改版：iPhone 17 打開就看得到今日建議；經文一行可展開；按鈕至少 44px；3 天內到期有標示；備用金不用紅字；點科目開明細', async () => {
    const c2 = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
    await c2.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
    const p2 = await c2.newPage(); await p2.route('**/*', handler);
    await p2.goto(BASE + '/index.html'); await p2.locator('#v-entry .submit').waitFor();
    await p2.click('nav [data-view="today"]'); await p2.locator('#v-today .verse').waitFor();
    const m = await p2.evaluate(() => {
      const v = document.getElementById('v-today'), nav = document.getElementById('nav').getBoundingClientRect().top;
      const tipsHead = [...v.querySelectorAll('b')].find(b => b.textContent === '今日建議');
      const small = [...v.querySelectorAll('button')].filter(b => { const r = b.getBoundingClientRect(); return r.width && r.height < 44; }).map(b => b.textContent.trim());
      const verse = v.querySelector('.verse').getBoundingClientRect().height;
      const iv = [...v.querySelectorAll('.card')].find(c => /可投資金額/.test(c.textContent));
      return { tipsTop: tipsHead.getBoundingClientRect().bottom, nav, small, verse, ivRed: !!iv.querySelector('.over'), dueTags: [...v.querySelectorAll('.duetag')].map(x => x.textContent) };
    });
    assert.ok(m.tipsTop <= m.nav, '「今日建議」要在第一個畫面：' + m.tipsTop + ' > ' + m.nav);
    assert.deepEqual(m.small, [], '今日頁按鈕要至少 44px 高');
    assert.ok(m.verse < 60, '經文平常只占一行：' + m.verse);
    assert.ok(!m.ivRed, '緊急備用金不用紅字');
    g.nextRequest(); const due = g.call('getDashboard_', '2026-11-18').prepaid.due.filter(x => !x.paid && x.status !== 'overdue' && x.dueDate <= '2026-11-21' && x.dueDate >= '2026-11-18');
    assert.equal(m.dueTags.length, due.length, '3 天內到期的項目都要標示');
    await p2.screenshot({ path: join(OUT, '26-今日頁.png') });
    // 本月應繳：標題下列出本月項目、每項標週期、底部寫上個月已繳而這個月不用繳的（名稱虛構）
    const pc = await p2.evaluate(() => {
      const p = S.dash.prepaid, card = () => [...document.querySelectorAll('#v-today .card')].find(c => /本月應繳（預扣帳戶）/.test(c.innerText));
      const t0 = card().innerText, freq = [...card().querySelectorAll('.ppfreq')].map(x => x.textContent);
      p.justPaid = ['項目甲', '項目乙']; renderToday(); const c = card(); c.scrollIntoView({ block: 'center' });
      return { t0, freq, t1: c.innerText, m: p.m, names: p.due.map(x => x.name), every: p.due.map(x => x.every ? '每月' : '本月才有') };
    });
    assert.ok(pc.t0.includes(pc.m + ' 月預定要繳 ' + pc.names.length + ' 項：' + pc.names.join('、')), pc.t0); assert.doesNotMatch(pc.t0, /這個月不用繳/);
    assert.deepEqual(pc.freq, pc.every);
    assert.ok(pc.t1.includes('這個月不用繳：項目甲、項目乙（' + (pc.m - 1) + ' 月已繳）'), pc.t1);
    await p2.screenshot({ path: join(OUT, '26b-本月應繳.png') });
    await p2.click('#v-today .verse');
    assert.ok(await p2.evaluate(() => { const t = document.querySelector('#v-today .verse .t'); return document.querySelector('#v-today .verse').getAttribute('aria-expanded') === 'true' && t.scrollWidth <= t.clientWidth + 1 && getComputedStyle(t).whiteSpace !== 'nowrap'; }), '點經文要展開全文（不截斷）');
    assert.match(await p2.locator('#v-today .verse').innerText(), /和合本/);
    await p2.click('#v-today [data-act="tcat"][data-v="食物"]');
    await p2.waitForFunction(() => document.getElementById('v-cat') && /食物/.test(document.getElementById('v-cat').innerText) && document.getElementById('v-cat').offsetParent !== null);
    await c2.close();
  });

  await step('圖表頁改版：6 個分頁都看得到且至少 44px；曲線填滿圖表框、座標字至少 12；沒有＋−，放大後才出現還原；各科目精簡清單可點；有現金／刷卡圖例', async () => {
    const c2 = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
    await c2.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
    const p2 = await c2.newPage(); await p2.route('**/*', handler);
    await p2.goto(BASE + '/index.html'); await p2.locator('#v-entry .submit').waitFor();
    await p2.click('nav [data-view="charts"]'); await p2.locator('#chartbox svg').waitFor();
    const m = await p2.evaluate(() => {
      const card = document.querySelector('.ctabs').getBoundingClientRect();
      const tabs = [...document.querySelectorAll('.ctabs .ctab')].map(b => { const r = b.getBoundingClientRect(); return { h: r.height, inside: r.left >= card.left - 0.5 && r.right <= card.right + 0.5 }; });
      const box = document.getElementById('chartbox').getBoundingClientRect(), svg = document.querySelector('#chartbox svg').getBoundingClientRect();
      const axis = [...document.querySelectorAll('#chartbox svg text')].filter(t => /^(0|[\d.]+萬|[\d,]+|1日|15日|31日)$/.test(t.textContent)).map(t => +t.getAttribute('font-size'));
      const z = document.getElementById('chartbox-z');
      return { tabs, fill: svg.height / box.height, axis, zin: !!document.querySelector('[data-z="in"],[data-z="out"]'), resetShown: getComputedStyle(z).display !== 'none',
        rows: [...document.querySelectorAll('#v-charts .catrow')].map(b => b.getBoundingClientRect().height), okTags: [...document.querySelectorAll('#v-charts .catrow .tag')].filter(t => t.textContent === '正常').length,
        legend: /現金 \$[\d,]+/.test(document.getElementById('v-charts').innerText) && !!document.querySelector('#v-charts .sw'), hint: /按左右按鈕切換月份/.test(document.getElementById('v-charts').innerText) };
    });
    assert.equal(m.tabs.length, 6); assert.ok(m.tabs.every(t => t.h >= 44 && t.inside), '分頁要全部在卡片內、至少 44px：' + JSON.stringify(m.tabs));
    assert.ok(m.fill > 0.9, '曲線圖要填滿圖表框：' + m.fill.toFixed(2));
    assert.ok(m.axis.length >= 5 && m.axis.every(x => x >= 12), '座標字至少 12：' + m.axis);
    assert.ok(!m.zin, '不再有＋／−按鈕'); assert.ok(!m.resetShown, '沒放大時不顯示還原');
    assert.ok(m.rows.length >= 6 && m.rows.every(h => h >= 44), '各科目每列至少 44px：' + m.rows);
    assert.equal(m.okTags, 0, '「正常」不顯示標籤'); assert.ok(m.legend, '要有現金／刷卡圖例'); assert.ok(!m.hint, '月份下方不再有操作說明');
    await p2.screenshot({ path: join(OUT, '27-圖表頁.png') });
    // 6 種圖逐一檢查：字在手機上至少 12px、不超出圖表、互相不重疊
    for (let t = 0; t < 6; t++) {
      await p2.click('.ctabs [data-v="' + t + '"]');
      await p2.waitForFunction(() => document.querySelector('#chartbox svg text'), null, { timeout: 5000 });
      const r = await p2.evaluate(() => {
        const svg = document.querySelector('#chartbox svg'), vb = svg.viewBox.baseVal, scale = svg.getBoundingClientRect().width / vb.width;
        const ts = [...svg.querySelectorAll('text')].map(e => { const b = e.getBBox(); return { t: e.textContent, x: b.x, y: b.y, w: b.width, h: b.height, fs: +e.getAttribute('font-size') }; });
        const ov = []; for (let a = 0; a < ts.length; a++) for (let b = a + 1; b < ts.length; b++) { const A = ts[a], B = ts[b]; if (A.x < B.x + B.w - 1 && B.x < A.x + A.w - 1 && A.y < B.y + B.h - 1 && B.y < A.y + A.h - 1) ov.push(A.t + '／' + B.t); }
        return { tab: document.querySelector('.ctabs .on').textContent, minPx: Math.min(...ts.map(b => b.fs)) * scale,
          out: ts.filter(b => b.x < -0.5 || b.x + b.w > vb.width + 0.5 || b.y < -0.5 || b.y + b.h > vb.height + 0.5).map(b => b.t), ov };
      });
      assert.ok(r.minPx >= 12, r.tab + '：最小字 ' + r.minPx.toFixed(1) + 'px');
      assert.deepEqual(r.out, [], r.tab + '：字超出圖表');
      assert.deepEqual(r.ov, [], r.tab + '：字互相重疊');
    }
    await p2.click('.ctabs [data-v="0"]');
    // 放大後出現還原，按了就收起
    await p2.evaluate(() => { const b = document.getElementById('chartbox'); b.classList.add('zoomed'); });
    assert.ok(await p2.locator('#chartbox-z [data-z="reset"]').isVisible(), '放大後要出現還原');
    const rb = await p2.locator('#chartbox-z [data-z="reset"]').boundingBox(); assert.ok(rb.height >= 44);
    await p2.click('#chartbox-z [data-z="reset"]');
    assert.ok(!(await p2.locator('#chartbox-z [data-z="reset"]').isVisible()), '還原後按鈕收起');
    await p2.click('#v-charts .catrow[data-v="食物"]');
    await p2.waitForFunction(() => document.getElementById('v-cat').offsetParent !== null && /食物/.test(document.getElementById('v-cat').innerText));
    await c2.close();
  });

  await step('紀錄頁：看得到這筆，刪除後消失、試算表少一筆', async () => {
    await page.click('nav [data-view="records"]');
    const row = page.locator('#v-records button.li', { hasText: '$120' }).first();
    await row.waitFor();
    await shot('04-紀錄頁');
    await row.click();
    await page.click('[data-ed="del"]');
    await toastHas(/已刪除/);
    assert.ok(lastCall('delete'));
    assert.equal(ledgerCount(), n0);
    await page.waitForFunction(() => !/\$120\b/.test(document.getElementById('v-records').innerText));
    assert.equal(dash().left, left0);
  });

  await step('一卡通：餘額 320 付 500 → 提示自動加值 500，記完後餘額 320', async () => {
    await page.click('nav [data-view="entry"]');
    await page.click('#v-entry [data-act="pay"][data-v="一卡通"]');
    for (const k of ['5', '0', '0']) await page.click('#v-entry [data-act="key"][data-v="' + k + '"]');
    assert.match(await page.locator('#v-entry .amount').innerText(), /自動加值 \$500/);
    await shot('05-一卡通加值提示');
    await page.click('#v-entry .submit');
    await toastHas(/一卡通餘額約 \$320/);
    assert.equal(lastCall('add').args.pay, '一卡通');
    g.nextRequest(); assert.equal(g.call('ecardBalance_'), 320);
    await shot('06-一卡通記帳完成');
  });

  await step('預扣信封：調用 100 到日常 → 出現待歸還 → 按已歸還後消失', async () => {
    await page.click('nav [data-view="assets"]');
    await page.click('#v-assets [data-act="env"]');
    // 信封改成精簡清單：先點開一個可調用的信封，才會出現「調用到日常」
    await page.locator('#v-env .envrow').first().waitFor();
    const key = await page.evaluate(() => S.env.accounts[0].items.find(x => x.safe > 0 && !x.life).key);
    await page.click('#v-env .envrow[data-k="' + key + '"]');
    const btn = page.locator('#v-env [data-ev="borrow"]').first();
    await btn.waitFor();
    await shot('07-預扣信封');
    await btn.click();
    await page.fill('#bwAmt', '100');
    await page.click('[data-bw="ok"]');
    await toastHas(/已從「.+」調用 \$100/);
    await page.locator('#v-env [data-ev="repay"]').first().waitFor();
    assert.equal(g.call('borrowsOpen_', 2026).length, 1);
    await shot('08-待歸還');
    await page.click('#v-env [data-ev="repay"]');   // 打開「歸還／延後／不歸還」視窗
    await page.locator('#modalBox [data-rp="repay"]').waitFor();
    assert.equal(await page.inputValue('#rpAmt'), '100', '預設整筆歸還');
    await page.click('#modalBox [data-rp="repay"]');
    await toastHas(/已記錄歸還/);
    await page.waitForFunction(() => !document.querySelector('#v-env [data-ev="repay"]'));
    g.nextRequest(); assert.equal(g.call('borrowsOpen_', 2026).length, 0);
  });

  await step('離線：記帳先暫存，恢復連線後上傳，只記一筆', async () => {
    await page.click('nav [data-view="entry"]');
    await page.click('#v-entry [data-act="pay"][data-v="現金"]');
    const before = ledgerCount();
    offline = true;
    for (const k of ['8', '8']) await page.click('#v-entry [data-act="key"][data-v="' + k + '"]');
    await page.click('#v-entry .submit');
    await toastHas(/目前離線，已暫存/);
    await page.locator('#v-entry .qbar').waitFor();
    assert.match(await page.locator('#v-entry .qbar').innerText(), /1 筆離線記帳/);
    await shot('09-離線暫存');
    offline = false;
    await page.click('#v-entry [data-act="flush"]');
    await toastHas(/離線記帳已全部上傳/);
    assert.equal(ledgerCount(), before + 1);
    assert.equal(await page.locator('#v-entry .qbar').count(), 0);
  });

  await step('回應遺失：試算表已寫入、手機以為失敗而暫存，重送後仍只記一筆', async () => {
    const before = ledgerCount();
    dropResponse = true;
    for (const k of ['6', '6']) await page.click('#v-entry [data-act="key"][data-v="' + k + '"]');
    await page.click('#v-entry .submit');
    await toastHas(/目前離線，已暫存/);
    assert.equal(ledgerCount(), before + 1, '第一次其實已經寫入');
    const rid = lastCall('add').args.rid;
    assert.ok(rid, '記帳請求要帶請求編號');
    dropResponse = false;
    await page.click('#v-entry [data-act="flush"]');
    await toastHas(/離線記帳已全部上傳/);
    const resent = calls.filter(c => c.method === 'add' && c.args && c.args.rid === rid);
    assert.equal(resent.length, 2, '同一個編號送了兩次');
    assert.equal(ledgerCount(), before + 1, '重送後不應多一筆');
  });

  await step('紀錄頁：把一筆現金消費改成一卡通 → 試算表與畫面都是一卡通', async () => {
    await page.click('nav [data-view="records"]');
    const row = page.locator('#v-records button.li', { hasText: '現金' }).first();
    await row.waitFor();
    const r = +(await row.getAttribute('data-row')), sh = g.book(2026).getSheetByName('2026年11月');
    assert.equal(sh.val(r, 16), '現金');
    await row.click();
    await page.click('#modalBox [data-ed="pay"][data-v="一卡通"]');   // 支付方式改成按鈕
    await page.click('[data-ed="save"]');
    await toastHas(/已更新/);
    assert.equal(lastCall('update').args.pay, '一卡通', '前端送出的付款方式');
    assert.equal(sh.val(r, 16), '一卡通', '試算表存的付款方式');
    await page.waitForFunction(rr => { const b = document.querySelector('#v-records button.li[data-row="' + rr + '"]'); return b && /・一卡通/.test(b.innerText); }, r);
    await shot('10-紀錄頁改成一卡通');
  });

  await step('紀錄頁：編輯一卡通儲值後按儲存，科目與付款方式不變', async () => {
    await page.click('nav [data-view="records"]');
    const row = page.locator('#v-records button.li', { hasText: '一卡通自動加值' }).first();
    await row.waitFor();
    const r = +(await row.getAttribute('data-row')), sh = g.book(2026).getSheetByName('2026年11月');
    const before = [sh.val(r, 12), sh.val(r, 16)];
    await row.click();
    assert.equal(await page.getAttribute('#modalBox [data-ed="cat"][data-v="一卡通儲值"]', 'aria-pressed'), 'true', '科目維持一卡通儲值');
    // 沒修改不能儲存，所以改一下備註再存；檢查的重點：科目與付款方式不會被改掉
    await page.fill('#edNote', '測試備註（一卡通儲值）');
    await page.click('[data-ed="save"]');
    await toastHas(/已更新/);
    assert.deepEqual([sh.val(r, 12), sh.val(r, 16)], before);
    await page.click('nav [data-view="entry"]');
  });

  await step('後端回錯誤時，畫面顯示錯誤訊息、不暫存', async () => {
    const before = ledgerCount();
    // 金額超過範圍以外的錯誤：送一個後端不認得的科目
    await page.evaluate(() => { S.e.cat = '零用錢'; S.e.amt = '50'; renderEntry(); });
    await page.click('#v-entry .submit');
    await toastHas(/發生錯誤：科目錯誤/);
    assert.equal(ledgerCount(), before);
    assert.equal(await page.locator('#v-entry .qbar').count(), 0);
  });

  await step('版本：後端是新版時不顯示提醒，今日頁底部顯示前後端版本', async () => {
    assert.equal(await page.locator('#backendBar').count(), 0);
    await page.click('nav [data-view="today"]');
    const v = g.get('BACKEND_VERSION');
    await page.waitForFunction(t => document.getElementById('v-today').innerText.indexOf('後端版本 ' + t) >= 0, v);
  });

  await step('版本：手機連到沒部署新版的舊後端 → 顯示提醒，可以關閉，不影響記帳', async () => {
    oldBackend = true;
    await page.reload();
    const bar = page.locator('#backendBar');
    await bar.waitFor();
    assert.match(await bar.innerText(), /後端還沒部署新版本/);
    await shot('11-後端版本提醒');
    await bar.locator('[data-bk="close"]').click();
    assert.equal(await page.locator('#backendBar').count(), 0);
    const before = ledgerCount();
    await page.click('nav [data-view="entry"]');
    await page.click('#v-entry [data-act="pay"][data-v="現金"]');
    for (const k of ['3', '0']) await page.click('#v-entry [data-act="key"][data-v="' + k + '"]');
    await page.click('#v-entry .submit');
    await toastHas(/已記錄/);
    assert.equal(ledgerCount(), before + 1);
    oldBackend = false;
  });

  await step('立即更新：後端還沒有更新功能時顯示首次設定說明；有的話按一下就部署新版、提醒消失', async () => {
    // 假的 GitHub 與 Apps Script API：GitHub 上有比專案新的版本
    const code = readFileSync(join(root, 'Code_單一檔案版.gs'), 'utf8'), man = readFileSync(join(root, 'appsscript.json'), 'utf8');
    const f = fakeGoogle({ github: { 'Code_單一檔案版.gs': withVer(code, '2099.01.01-0000'), 'appsscript.json': man },
      files: [{ name: 'appsscript', type: 'JSON', source: man }, { name: '程式碼', type: 'SERVER_JS', source: code }, { name: 'Index', type: 'HTML', source: 'old' }] });
    g.ctx.UrlFetchApp = f.UrlFetchApp; g.ctx.ScriptApp = f.ScriptApp;
    oldBackend = true; noSelfUpdate = true;
    await page.reload();
    const bar = page.locator('#backendBar');
    await bar.waitFor();
    await bar.locator('[data-bk="update"]').click();
    await page.waitForFunction(() => /第一次需要手動設定/.test(document.getElementById('backendBar').innerText));
    await shot('12-首次設定說明');
    assert.equal(f.writes.length, 0);
    noSelfUpdate = false;
    await bar.locator('[data-bk="update"]').click();
    await toastHas(/已從 .+ 更新到 2099\.01\.01-0000/, 8000);
    await page.waitForFunction(() => !document.getElementById('backendBar'));
    assert.equal(f.deployed().deploymentConfig.description, 'GitHub 2099.01.01-0000');
    assert.equal(f.state.files.find(x => x.name === 'Index').source, 'old');
    assert.ok(calls.some(c => c.method === 'selfUpdate'));
  });

  const card = y => g.book(y).getSheetByName('卡費');
  const subRow = (y, name) => g.call('readSubs_', y).find(r => r.name === name);
  await step('固定訂閱：資產頁打開清單，顯示本期（11/6 帳單）訂閱與合計', async () => {
    await page.click('nav [data-view="assets"]');
    await page.click('#v-assets [data-act="subs"]');
    await page.locator('#v-subs .list').first().waitFor();
    const txt = await page.locator('#v-subs').innerText();
    const d = g.call('getSubs_', 2026, 11);
    assert.match(txt, new RegExp('本期固定訂閱合計\\s*\\$' + d.totals[10].toLocaleString('en-US')));
    assert.match(txt, /影音B/); assert.match(txt, /最早可以從 12 月 6 日帳單起修改/);
    await shot('13-固定訂閱清單');
  });

  await step('固定訂閱：新增 Claude 690（12 月起，含明年）→ 兩份卡費表都寫入 → 按復原後兩邊都消失', async () => {
    const before = JSON.stringify([...card(2026).cells].sort()) + JSON.stringify([...card(2027).cells].sort());
    await page.click('#v-subs [data-sb="add"]');
    await page.fill('#sbName', 'Claude'); await page.fill('#sbAmt', '690');
    assert.equal(await page.inputValue('#sbFrom'), '12');
    assert.equal(await page.isChecked('#sbNext'), true);
    await shot('14-新增訂閱');
    await page.click('[data-se="save"]');
    await toastHas(/已新增「Claude」 每期 \$690，從 12 月 6 日帳單起/);
    g.nextRequest();
    assert.deepEqual(Array.from(subRow(2026, 'Claude').values), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 690]);
    assert.deepEqual(Array.from(subRow(2027, 'Claude').values), Array(12).fill(690));
    assert.ok(calls.filter(c => c.method === 'saveSub').every(c => c.args.rid), '修改要帶請求編號');
    await page.locator('#v-subs .qbar').waitFor();
    assert.match(await page.locator('#v-subs .qbar').innerText(), /新增「Claude」/);
    await page.click('#v-subs [data-sb="undo"]');
    await toastHas(/已復原：Claude/);
    await page.waitForFunction(() => !document.querySelector('#v-subs .qbar'));
    g.nextRequest();
    assert.equal(JSON.stringify([...card(2026).cells].sort()) + JSON.stringify([...card(2027).cells].sort()), before, '復原後卡費表要回到原狀');
  });

  await step('固定訂閱：影音B 從 12 月起改成 680（只改今年）；切到明年看得到 2027 的訂閱', async () => {
    await page.click('#v-subs [data-sb="edit"][data-n="影音B"]');
    await page.fill('#sbAmt', '680');
    await page.uncheck('#sbNext');
    await page.click('[data-se="save"]');
    await toastHas(/已修改「影音B」 每期 \$680/);
    g.nextRequest();
    const v = Array.from(subRow(2026, '影音B').values);
    assert.deepEqual(v.slice(0, 11), Array(11).fill(630), '11 月以前（已扣款）不能動');
    assert.equal(v[11], 680);
    assert.deepEqual(Array.from(subRow(2027, '影音B').values), Array(12).fill(630), '沒勾明年就不動 2027');
    // 儲存後畫面直接切到修改起始的 12 月帳單（不用再按下個月）；用資料年月判斷，不看還沒換掉的舊畫面
    const rowB = () => page.locator('#v-subs [data-sb="edit"][data-n="影音B"] .amt-k').innerText();
    const onMonth = (y, m) => page.waitForFunction(([y, m]) => S.subs && S.subs.y === y && S.subs.m === m && !document.getElementById('v-subs').classList.contains('dim'), [y, m]);
    await onMonth(2026, 12);
    assert.match(await page.locator('#v-subs').innerText(), /12 月 6 日帳單/); assert.equal(await rowB(), '$680');
    await page.click('#v-subs [data-act="sb-next"]'); await onMonth(2027, 1);
    assert.match(await page.locator('#v-subs').innerText(), /2027年1月[\s\S]*購物 分期/); assert.equal(await rowB(), '$630', '明年沒有套用，維持原價');
    await shot('15-明年訂閱');
    // 還原，避免影響後面的步驟
    await page.click('#v-subs [data-act="sb-prev"]'); await onMonth(2026, 12); assert.equal(await rowB(), '$680');
    await page.click('#v-subs [data-sb="undo"]');
    await toastHas(/已復原：影音B/);
  });

  await step('固定訂閱：較早的讀取比較晚回來時，畫面停在最新的月份（不會被蓋回舊月份）', async () => {
    // 讀取中整頁不能點（.dim），所以用程式觸發的重新讀取來重現（復原訂閱、重送被擋下時都會呼叫 openSubs）
    const stable = m => page.waitForFunction(mm => !!S.subs && S.subs.m === mm && !document.getElementById('v-subs').classList.contains('dim'), m);
    await page.evaluate(() => openSubs({ y: 2026, m: 12 })); await stable(12);
    let release, done; const gate = new Promise(r => { release = r; }), finished = new Promise(r => { done = r; });
    holdNext = { method: 'subs', gate, done };
    await page.evaluate(() => openSubs({ y: 2026, m: 11 }));   // 11 月的讀取被擋住（晚回來）
    await page.evaluate(() => openSubs({ y: 2026, m: 12 }));   // 接著改讀 12 月，這次很快就回來
    await stable(12);
    release(); await finished;                                  // 11 月的舊回應現在才到
    await page.evaluate(() => new Promise(r => setTimeout(r, 0)));   // 讓頁面處理完剛到的回應（只等一輪事件，不是硬等時間）
    const txt = await page.locator('#v-subs').innerText();
    assert.match(txt, /固定訂閱｜12 月 6 日帳單/, '畫面要停在最新的 12 月');
    assert.doesNotMatch(txt, /固定訂閱｜11 月 6 日帳單/, '不能被晚到的 11 月回應蓋掉');
    assert.deepEqual(await page.evaluate(() => [S.subsYM.m, S.subs.m, document.getElementById('v-subs').classList.contains('dim')]), [12, 12, false], '選的月份和畫面資料一致、沒有卡在讀取中');
  });

  await step('信用卡對帳：顯示本期固定訂閱明細', async () => {
    await page.click('nav [data-view="records"]');
    await page.click('#v-records [data-act="bill"]');
    await page.waitForFunction(() => /本期固定訂閱：/.test(document.getElementById('modalBox').innerText));
    const bill = g.call('getBill_', 2026, 12);
    for (const x of bill.subs) assert.match(await page.locator('#modalBox').innerText(), new RegExp(x.name.replace(/[()（）]/g, '.') + ' \\$' + x.amount.toLocaleString('en-US')));
    await page.click('[data-b="close"]');
  });

  await step('回應不是資料時顯示中文說明；開啟時沒問到後端版本，之後自動補上', async () => {
    htmlOnce = 'init'; htmlLeft = 1;
    await page.reload();
    await toastHas(/後端回應的不是資料（可能正在部署新版本或需要重新授權）.*原文：Sorry, unable to open the file/);
    await shot('16-回應不是資料');
    await page.click('nav [data-view="today"]');
    const v = g.get('BACKEND_VERSION');
    await page.waitForFunction(t => document.getElementById('v-today').innerText.indexOf('後端版本 ' + t) >= 0, v, { timeout: 8000 });
  });

  await step('開啟時連續 3 次都失敗：之後只要有一個請求成功，就自動補問後端版本', async () => {
    htmlOnce = 'init'; htmlLeft = 3;
    const nVer = calls.filter(c => c.method === 'version').length;
    // 數 init 請求：第一次＋自動重試 2 次（每次間隔 4 秒），全部被擋下
    const threeInits = new Promise((res, rej) => {
      let n = 0;
      const on = req => { if (req.url().startsWith(GAS_URL) && JSON.parse(req.postData() || '{}').method === 'init' && ++n === 3) { page.off('request', on); res(); } };
      page.on('request', on);
      setTimeout(() => { page.off('request', on); rej(new Error('15 秒內只看到 ' + n + ' 次 init，開啟失敗後沒有自動重試')); }, 15000);   // 等待上限，不是硬等
    });
    await page.reload();
    await threeInits;
    await toastHas(/後端回應的不是資料/);
    assert.equal(htmlOnce, null, '三次 init 都應該被擋下');
    await page.click('nav [data-view="records"]');
    await page.locator('#v-records .list').first().waitFor();
    await page.click('nav [data-view="today"]');
    const v = g.get('BACKEND_VERSION');
    await page.waitForFunction(t => document.getElementById('v-today').innerText.indexOf('後端版本 ' + t) >= 0, v, { timeout: 8000 });
    assert.ok(calls.filter(c => c.method === 'version').length > nVer, '要自動補問版本');
  });

  // ---------------- 記帳頁改版：一個畫面記完、可以復原 ----------------
  const ledger = () => JSON.stringify([...g.book(2026).getSheetByName('2026年11月').cells].filter(([k]) => +k.split(',')[0] >= 16).sort());
  await step('記帳頁：三種 iPhone 尺寸打開時，16 個數字鍵和「記一筆」都不用捲動就按得到；iPhone 15 以上連科目也看得到', async () => {
    for (const vp of [{ width: 375, height: 667 }, { width: 390, height: 844 }, { width: 402, height: 874 }, { width: 430, height: 932 }]) {   // 402×874＝iPhone 17
      const c2 = await browser.newContext({ viewport: vp, deviceScaleFactor: 2 });
      await c2.addInitScript(u => { try { if (!localStorage.getItem('kakeiboCfg')) localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
      const p2 = await c2.newPage(); await p2.route('**/*', handler);
      await p2.goto(BASE + '/index.html'); await p2.locator('#v-entry .submit').waitFor();
      const m = await p2.evaluate(() => {
        const nav = document.getElementById('nav').getBoundingClientRect().top, dock = document.querySelector('#v-entry .dock').getBoundingClientRect().top;
        const inView = e => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= nav + 0.5; };
        const above = e => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= dock + 0.5; };   // 上方的科目／項目不能被下方固定區蓋住
        return { scrollTop: document.getElementById('v-entry').scrollTop, keys: [...document.querySelectorAll('#v-entry .keys button')].filter(inView).length,
          submit: inView(document.querySelector('#v-entry .submit')), amount: inView(document.querySelector('#v-entry .amount')),
          cats: [...document.querySelectorAll('#v-entry .cats button')].every(above), items: !!document.querySelector('#v-entry .items.wrap') && above(document.querySelector('#v-entry .items.wrap button')) };
      });
      await p2.screenshot({ path: join(OUT, '20-記帳頁-' + vp.width + '.png') });
      await c2.close();
      assert.equal(m.scrollTop, 0); assert.equal(m.keys, 16, vp.width + '：16 個數字鍵都要在畫面內'); assert.ok(m.submit, vp.width + '：記一筆要在畫面內'); assert.ok(m.amount, vp.width + '：金額要在畫面內');
      if (vp.height >= 844) { assert.ok(m.cats, vp.width + '：科目要在畫面內'); assert.ok(m.items, vp.width + '：消費項目要在畫面內'); }
    }
  });

  await step('記帳頁：輸入時金額一直看得到；⌫ 和 C 可用；摘要一行顯示、點了展開詳細且會記住', async () => {
    await page.click('nav [data-view="entry"]');
    await page.click('#v-entry [data-act="pay"][data-v="現金"]');
    await page.click('#v-entry [data-act="cat"][data-v="食物"]');
    for (const k of ['3', '4', '5']) await page.click('#v-entry .keys [data-act="key"][data-v="' + k + '"]');
    await page.click('#v-entry .bsp');
    assert.match(await page.locator('#v-entry .amount .v').innerText(), /^\$34$/);
    await page.click('#v-entry .keys [data-v="C"]');
    assert.match(await page.locator('#v-entry .amount .v').innerText(), /^\$0$/);
    assert.match(await page.locator('#v-entry .bline').innerText(), /食物｜今天(還剩|超出) \$[\d,]+｜本月(剩|超支) \$/);
    await page.click('#v-entry .bline');
    assert.match(await page.locator('#v-entry .ndetail').innerText(), /今日額度/);
    await page.reload(); await page.locator('#v-entry .ndetail').waitFor();
    await page.click('#v-entry .bline');
    assert.equal(await page.locator('#v-entry .ndetail').count(), 0);
  });

  await step('記帳頁：＋備註打開輸入框，備註會送出；消費項目不再橫向捲動被切掉', async () => {
    await page.click('#v-entry [data-act="noteopen"]');
    await page.fill('#note', '測試備註');
    await page.locator('#note').blur();   // 打字時數字鍵會收起，像手機上先按「完成」收鍵盤
    for (const k of ['5', '5']) await page.click('#v-entry .keys [data-v="' + k + '"]');
    await page.click('#v-entry .submit');
    await toastHas(/已記錄/);
    assert.equal(lastCall('add').args.note, '測試備註');
    const ov = await page.evaluate(() => { const x = document.querySelector('#v-entry .items.wrap'); return x.scrollWidth - x.clientWidth; });
    assert.ok(ov <= 1, '消費項目不應該橫向溢出：' + ov);
  });

  // 設計檢查（ui-ux-pro-max）：觸控範圍、輸入框標籤、可縮放、進度條不壓在文字上
  await step('記帳頁設計：＋備註與摘要可點範圍至少 44px；備註有標籤；允許兩指縮放；進度條是獨立細條', async () => {
    await page.click('#v-entry [data-act="pay"][data-v="現金"]');
    await page.click('#v-entry [data-act="cat"][data-v="食物"]');
    if (await page.locator('#note').count()) { await page.fill('#note', ''); await page.locator('#note').blur(); await page.evaluate(() => { S.e.noteOpen = false; renderEntry(); }); }
    const hitH = sel => page.evaluate(q => { const e = document.querySelector(q), a = getComputedStyle(e, '::after'); return Math.max(e.getBoundingClientRect().height, parseFloat(a.height) || 0); }, sel);
    assert.ok(await hitH('#v-entry [data-act="noteopen"]') >= 44, '＋備註可點範圍不足 44px');
    assert.ok(await hitH('#v-entry .bline') >= 44, '摘要可點範圍不足 44px');
    // 點在＋備註外框上方 5px 也要點得到（放大的範圍真的能點）
    const r = await page.locator('#v-entry [data-act="noteopen"]').boundingBox();
    await page.mouse.click(r.x + r.width / 2, r.y - 5);
    await page.locator('#note').waitFor();
    assert.equal(await page.evaluate(() => document.getElementById('note').closest('label').textContent.trim()), '備註');
    await page.locator('#note').blur();
    const vp = await page.evaluate(() => document.querySelector('meta[name=viewport]').content);
    assert.doesNotMatch(vp, /user-scalable=no|maximum-scale/, '不能禁止縮放：' + vp);
    for (const k of ['2', '0', '0']) await page.click('#v-entry .keys [data-v="' + k + '"]');
    const m = await page.evaluate(() => {
      const bar = document.querySelector('#v-entry .amount .mbar'), v = document.querySelector('#v-entry .amount .v').getBoundingClientRect(), b = bar.getBoundingClientRect(), l = document.querySelector('#v-entry .bline').getBoundingClientRect();
      return { h: b.height, overlapV: !(b.bottom <= v.top || b.top >= v.bottom), overlapL: b.top < l.bottom - 0.5, label: bar.getAttribute('aria-label'), oldBg: !!document.querySelector('#v-entry .amount > .fill, #v-entry .amount > .tick') };
    });
    assert.ok(m.h > 0 && m.h <= 8, '進度條應該是細條：' + m.h);
    assert.ok(!m.overlapV && !m.overlapL, '進度條不能壓在摘要或金額上');
    assert.match(m.label, /本月已用 \d+%，這個月時間過了 \d+%/);
    assert.ok(!m.oldBg, '金額框背景不應該再有進度填色');
    await shot('24-記帳頁設計');
    await page.click('#v-entry .keys [data-v="C"]');
  });

  await step('記完按「復原」：試算表回到記之前；一卡通連自動加值一起復原、餘額回到原本', async () => {
    const before = ledger();
    for (const k of ['7', '7']) await page.click('#v-entry .keys [data-v="' + k + '"]');
    await page.click('#v-entry .submit');
    await toastHas(/已記錄.*\$77/);
    await shot('21-記完可復原');
    await page.click('#toast .tact');
    await toastHas(/已復原：/);
    g.nextRequest(); assert.equal(ledger(), before, '復原後流水帳要回到原狀');
    // 一卡通：餘額不夠，會自動加值
    g.nextRequest(); const bal0 = g.call('ecardBalance_');
    await page.click('#v-entry [data-act="pay"][data-v="一卡通"]');
    for (const k of ['9', '0', '0']) await page.click('#v-entry .keys [data-v="' + k + '"]');
    assert.match(await page.locator('#v-entry .bline').innerText(), /會自動加值 \$\d/);
    await page.click('#v-entry .submit');
    await toastHas(/已自動加值/);
    await page.click('#toast .tact');
    await toastHas(/已復原：.*（含一卡通自動加值 \d 筆）/);
    g.nextRequest(); assert.equal(ledger(), before); assert.equal(g.call('ecardBalance_'), bal0);
    await page.click('#v-entry [data-act="pay"][data-v="現金"]');
  });

  await step('預扣模式：項目清單很長時，數字鍵和「記一筆繳費」也不用捲動就按得到', async () => {
    await page.click('#v-entry [data-act="pay"][data-v="預扣"]');
    await page.locator('#v-entry .ppgrid').waitFor();
    const m = await page.evaluate(() => {
      const nav = document.getElementById('nav').getBoundingClientRect().top, inView = e => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= nav + 0.5; };
      return { tall: document.getElementById('v-entry').scrollHeight > window.innerHeight, keys: [...document.querySelectorAll('#v-entry .keys button')].filter(inView).length, submit: inView(document.querySelector('#v-entry .submit')) };
    });
    assert.ok(m.tall, '預扣清單應該比畫面高（不然測不到）');
    assert.equal(m.keys, 16); assert.ok(m.submit);
    // 固定區要貼齊底部：和底部選單之間不能露出後面的內容
    const gap = await page.evaluate(() => document.getElementById('nav').getBoundingClientRect().top - document.querySelector('#v-entry .dock').getBoundingClientRect().bottom);
    assert.ok(Math.abs(gap) <= 1, '固定區和底部選單之間有 ' + gap + 'px 縫隙');
    await shot('22-預扣模式');
    await page.click('#v-entry [data-act="pay"][data-v="現金"]');
  });

  // 事故：預扣模式打開備註時，iPhone 鍵盤彈出後畫面變矮，下方固定的數字鍵把備註框蓋住
  await step('打字時（iPhone 鍵盤彈出）：備註、自行輸入框不會被下方數字鍵蓋住；鍵盤收起後數字鍵回來', async () => {
    const vp0 = page.viewportSize();
    const check = async (sel) => {
      await page.setViewportSize({ width: vp0.width, height: 380 });   // 模擬鍵盤占掉下半部
      // 等畫面處理完縮小（有上限，逾時就照當下狀態判斷，不硬等）
      await page.waitForFunction(s => { const r = document.querySelector(s).getBoundingClientRect(); return r.bottom <= window.innerHeight; }, sel, { timeout: 3000 }).catch(() => {});
      return page.evaluate(s => {
        const n = document.querySelector(s).getBoundingClientRect(), d = document.querySelector('#v-entry .dock'), dr = d.getBoundingClientRect();
        const dockShown = getComputedStyle(d).display !== 'none' && dr.height > 0;
        return { focused: document.activeElement === document.querySelector(s), top: n.top, bottom: n.bottom, h: window.innerHeight, covered: dockShown && n.bottom > dr.top + 0.5 };
      }, sel);
    };
    for (const mode of ['預扣', '現金']) {
      await page.click('#v-entry [data-act="pay"][data-v="' + mode + '"]');
      if (mode === '預扣') await page.locator('#v-entry .ppgrid').waitFor();
      if (await page.locator('#note').count() === 0) await page.click('#v-entry [data-act="noteopen"]');
      await page.focus('#note');
      const m = await check('#note');
      if (mode === '預扣') await shot('23-預扣備註打字');
      assert.ok(m.focused, mode + '：備註框要有焦點');
      assert.ok(!m.covered, mode + '：備註框被數字鍵蓋住 ' + JSON.stringify(m));
      assert.ok(m.top >= 0 && m.bottom <= m.h + 0.5, mode + '：備註框要在畫面內 ' + JSON.stringify(m));
      await page.locator('#note').blur();
      await page.setViewportSize(vp0);
      assert.ok(await page.locator('#v-entry .dock .submit').isVisible(), mode + '：鍵盤收起後「記一筆」要回來');
    }
    await page.fill('#note', ''); await page.locator('#note').blur();
  });

  await step('收入：記一筆其他收入 500 加到「其他」→ 收入表那格加上 +500、其他預算多 500；清單看得到；按復原後全部回到原狀；刪除也一樣', async () => {
    const inc = g.book(2026).getSheetByName('收入'), f0 = inc.cell(9, 12).f, note0 = inc.getRange(9, 12).getNote();
    g.nextRequest(); const b0 = g.call('readTopRaw_', 2026, 11).cats.find(c => c.name === '其他').budget;
    await page.click('#v-entry [data-act="pay"][data-v="收入"]');
    await page.locator('#v-entry .inclist, #v-entry [data-act="inctype"]').first().waitFor();
    await page.click('#v-entry [data-act="inctype"][data-v="其他收入"]');
    await page.click('#v-entry [data-act="inccat"][data-v="其他"]');
    await page.fill('#note', '主日學代墊款'); await page.locator('#note').blur();
    for (const k of ['5', '0', '0']) await page.click('#v-entry .keys [data-v="' + k + '"]');
    assert.match(await page.locator('#v-entry .bline').innerText(), /收入｜其他收入｜其他預算會增加/);
    await shot('25-記收入');
    await page.click('#v-entry .submit');
    await toastHas(/已記錄收入 11\/18 主日學代墊款 \$500，其他預算 \+\$500/);
    assert.equal(lastCall('addIncome').args.cat, '其他');
    g.nextRequest();
    assert.equal(inc.cell(9, 12).f, f0 + '+500');
    assert.equal(g.call('readTopRaw_', 2026, 11).cats.find(c => c.name === '其他').budget, b0 + 500);
    await page.waitForFunction(() => /主日學代墊款/.test(document.querySelector('#v-entry .inclist') ? document.querySelector('#v-entry .inclist').innerText : ''));
    await page.click('#toast .tact');
    await toastHas(/已復原這筆收入/);
    g.nextRequest();
    assert.equal(inc.cell(9, 12).f, f0); assert.equal(inc.getRange(9, 12).getNote(), note0);
    assert.equal(g.call('readTopRaw_', 2026, 11).cats.find(c => c.name === '其他').budget, b0);
    // 再記一筆（不加科目），從清單刪除
    for (const k of ['3', '2']) await page.click('#v-entry .keys [data-v="' + k + '"]');
    await page.click('#v-entry [data-act="inccat"][data-v=""]');
    await page.click('#v-entry .submit');
    await toastHas(/已記錄收入 11\/18 其他收入 \$32/);
    await page.locator('#v-entry [data-act="incdel"]').waitFor();
    await page.click('#v-entry [data-act="incdel"]');
    await toastHas(/已刪除紀錄/);
    g.nextRequest(); assert.equal(inc.cell(9, 12).f, f0);
    await page.click('#v-entry [data-act="pay"][data-v="現金"]');
  });

  await step('紀錄頁改版：篩選按鈕全看得到且 44px；科目＋付款方式可一起篩，顯示符合筆數與合計、可清除；其他紀錄列出收入／調撥，可刪除並還原', async () => {
    // 先準備一筆收入、一筆調撥（直接寫假試算表，像是之前用 App 記的）
    g.nextRequest(); g.call('addIncome_', { date: '2026-11-15', type: '其他收入', amount: 321, note: '測試代墊款' });
    g.nextRequest(); g.call('transferBudget_', { y: 2026, m: 11, from: '食物', to: '娛樂', amount: 77 });
    const inc = g.book(2026).getSheetByName('收入'), fInc = inc.cell(9, 12).f;
    await page.click('nav [data-view="records"]'); await page.locator('#v-records .rfil').first().waitFor();
    await page.evaluate(() => { S.recCache = {}; S.recLogs = {}; }); await page.click('#v-records [data-act="rc-prev"]'); await page.click('#v-records [data-act="rc-next"]');
    await page.locator('#v-records .rfil').first().waitFor();
    const m = await page.evaluate(() => [...document.querySelectorAll('#v-records .rfil .chip, #v-records [data-act="bill"], #v-records [data-act="invoice"]')].map(b => { const r = b.getBoundingClientRect(); return { t: b.textContent, h: r.height, inside: r.left >= 0 && r.right <= innerWidth }; }));
    assert.equal(m.length, 15); assert.ok(m.every(x => x.h >= 44 && x.inside), '篩選與對帳按鈕都要在畫面內且 44px：' + JSON.stringify(m.filter(x => x.h < 44 || !x.inside)));
    // 食物＋現金
    await page.click('#v-records [data-act="filter"][data-v="食物"]');
    await page.click('#v-records [data-act="rpay"][data-v="現金"]');
    g.nextRequest(); const rec = g.call('getRecords_', 2026, 11);
    const want = rec.rows.filter(r => r.cat === '食物' && r.pay === '現金');
    const sumText = await page.locator('#v-records .rsum').innerText();
    assert.match(sumText, new RegExp('符合 ' + want.length + ' 筆｜\\$' + want.reduce((a, r) => a + r.amount, 0).toLocaleString('en-US')));
    assert.equal(await page.locator('#v-records .li[data-act="edit"]').count(), want.length);
    assert.equal(await page.locator('#v-records .li[data-act="edit"] .chev').count(), want.length, '每筆都有 ›');
    await page.click('#v-records [data-act="rclear"]');
    assert.equal(await page.locator('#v-records .rsum').count(), 0, '清除後不再顯示符合合計');
    assert.equal(await page.locator('#v-records .li[data-act="edit"]').count(), rec.rows.length);
    // 其他紀錄
    await page.click('#v-records [data-act="rpay"][data-v="其他紀錄"]');
    await page.waitForFunction(() => /測試代墊款/.test(document.getElementById('v-records').innerText));
    assert.equal(await page.locator('#v-records [data-act="filter"]').count(), 0, '其他紀錄不顯示科目篩選');
    const txt = await page.locator('#v-records').innerText();
    assert.match(txt, /收入[\s\S]*\+\$321/); assert.match(txt, /食物 → 娛樂/);
    await shot('28-紀錄頁其他紀錄');
    const incRow = await page.locator('#v-records .li', { hasText: '測試代墊款' }).locator('[data-act="logdel"]');
    await incRow.click();
    await toastHas(/已刪除紀錄/);
    { const a = lastCall('deleteLog').args; assert.equal(a.type, '收入'); assert.equal(a.amount, 321, '刪除時帶這筆的金額，後端才能核對不刪錯'); assert.ok(a.rid, '帶請求編號'); }
    g.nextRequest(); assert.equal(inc.cell(9, 12).f, fInc.replace(/\+321$/, ''), '刪除收入後收入表還原');
    await page.waitForFunction(() => !/測試代墊款/.test(document.getElementById('v-records').innerText));
    await page.locator('#v-records .li', { hasText: '食物 → 娛樂' }).locator('[data-act="logdel"]').click();
    await toastHas(/已刪除紀錄/);
    g.nextRequest(); assert.equal(g.call('transfersFor_', 2026, 11).length, 0);
    await page.click('#v-records [data-act="rpay"][data-v="全部"]');
    await page.click('nav [data-view="entry"]');
  });

  await step('資產頁改版：工具 2×2；輸入餘額在圖表前；按鈕至少 44px；沒資料顯示說明；報稅預設收合；放入資料後 6 種圖的字都至少 12px、不超出不重疊', async () => {
    const c2 = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
    await c2.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
    const p2 = await c2.newPage(); await p2.route('**/*', handler);
    await p2.goto(BASE + '/index.html'); await p2.locator('#v-entry .submit').waitFor();
    await p2.click('nav [data-view="assets"]'); await p2.locator('#v-assets .tools').waitFor(); await p2.locator('#assetbox svg').waitFor();
    await p2.waitForFunction(() => document.querySelector('#taxBox [data-act="taxopen"]'));
    const m = await p2.evaluate(() => {
      const v = document.getElementById('v-assets'), box = r => r.getBoundingClientRect();
      const tools = [...v.querySelectorAll('.tools .tool')].map(b => ({ h: box(b).height, inside: box(b).left >= 0 && box(b).right <= innerWidth }));
      const small = [...v.querySelectorAll('button, input[data-k]')].filter(b => { const r = box(b); return r.width && r.height < 44; }).map(b => (b.getAttribute('aria-label') || b.textContent).trim());
      return { tools, small, inputTop: box(v.querySelector('input[data-k]')).top, chartTop: box(document.getElementById('assetbox')).top,
        empty: /還沒有盤點資料/.test(document.getElementById('assetbox').textContent), zeroWan: /0\.0萬/.test(document.getElementById('assetbox').textContent),
        taxCollapsed: !!v.querySelector('[data-act="taxopen"]') && !/人身保險費/.test(v.innerText) };
    });
    assert.equal(m.tools.length, 4); assert.ok(m.tools.every(t => t.h >= 44 && t.inside), '工具格要在畫面內且至少 44px');
    assert.deepEqual(m.small, [], '資產頁按鈕與輸入框要至少 44px');
    assert.ok(m.inputTop < m.chartTop, '輸入餘額要在圖表前面');
    assert.ok(m.empty && !m.zeroWan, '沒資料時顯示說明，不畫「0.0萬」');
    assert.ok(m.taxCollapsed, '報稅資料預設收合');
    await p2.screenshot({ path: join(OUT, '29-資產頁.png') });
    await p2.click('#taxBox [data-act="taxopen"]');
    await p2.waitForFunction(() => /人身保險費/.test(document.getElementById('taxBox').innerText));
    const yb = await p2.evaluate(() => [...document.querySelectorAll('#taxBox [data-act="taxy"], #taxBox [data-act="taxclose"]')].map(b => b.getBoundingClientRect().height));
    assert.ok(yb.length === 3 && yb.every(h => h >= 44), '年度切換與收起按鈕至少 44px：' + yb);
    await p2.click('#taxBox [data-act="taxclose"]');
    await p2.waitForFunction(() => document.querySelector('#taxBox [data-act="taxopen"]'));
    // 放入虛構的盤點資料，逐一檢查每種圖的字
    await p2.evaluate(() => {
      const a = S.asset, R = i => 1000000 + i * 23000 + (i % 3) * 9000;
      a.history = Array.from({ length: 11 }, (_, i) => R(i)); a.prevTotal = a.history[9]; a.yearStart = 980000;
      a.series = Object.assign({}, a.series, { income: Array.from({ length: 11 }, (_, i) => 90000 + i * 800), expense: Array.from({ length: 11 }, (_, i) => 61000 + (i % 4) * 7000),
        liquid: Array.from({ length: 11 }, (_, i) => 300000 + i * 5000), emergency: Array.from({ length: 11 }, (_, i) => 120000 + i * 3000), pool: Array.from({ length: 11 }, (_, i) => 40000 - i * 2000), reserve: Array.from({ length: 11 }, (_, i) => 60000 + i * 1500) });
      a.target = 150000;
      a.lastYear = { total: Array.from({ length: 12 }, (_, i) => 900000 + i * 15000), income: Array.from({ length: 12 }, () => 88000), expense: Array.from({ length: 12 }, () => 70000), liquid: Array.from({ length: 12 }, () => 280000) };
      a.accounts.forEach((x, i) => { x.prev = 50000 * (i + 1); S.assetVals[x.key] = String(52000 * (i + 1)); });
      renderAssets();
    });
    const n = await p2.locator('#v-assets .atab').count();
    assert.ok(n >= 5);
    for (let t = 0; t < n; t++) {
      await p2.click('#v-assets .atab[data-v="' + t + '"]');
      const r = await p2.evaluate(() => {
        const svg = document.querySelector('#assetbox svg'), vb = svg.viewBox.baseVal, scale = svg.getBoundingClientRect().width / vb.width;
        const ts = [...svg.querySelectorAll('text')].map(e => { const b = e.getBBox(); return { t: e.textContent, x: b.x, y: b.y, w: b.width, h: b.height, fs: +e.getAttribute('font-size') }; });
        const ov = []; for (let a = 0; a < ts.length; a++) for (let b = a + 1; b < ts.length; b++) { const A = ts[a], B = ts[b]; if (A.x < B.x + B.w - 1 && B.x < A.x + A.w - 1 && A.y < B.y + B.h - 1 && B.y < A.y + A.h - 1) ov.push(A.t + '／' + B.t); }
        return { tab: document.querySelector('#v-assets .atab.on').textContent, n: ts.length, minPx: Math.min(...ts.map(b => b.fs)) * scale,
          out: ts.filter(b => b.x < -0.5 || b.x + b.w > vb.width + 0.5 || b.y < -0.5 || b.y + b.h > vb.height + 0.5).map(b => b.t), ov };
      });
      assert.ok(r.n > 0, r.tab + '：要有文字');
      assert.ok(r.minPx >= 12, r.tab + '：最小字 ' + r.minPx.toFixed(1) + 'px');
      assert.deepEqual(r.out, [], r.tab + '：字超出圖表');
      assert.deepEqual(r.ov, [], r.tab + '：字互相重疊');
      await p2.locator('#assetbox').screenshot({ path: join(OUT, '33-資產圖表-' + t + '.png') });
    }
    await c2.close();
  });

  await step('預扣信封改版：精簡清單、依狀況排序（透支／借出 → 近期要繳 → 今年不用再繳）、點開才有明細與 44px 調用按鈕', async () => {
    const c2 = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
    await c2.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
    const p2 = await c2.newPage(); await p2.route('**/*', handler);
    await p2.goto(BASE + '/index.html'); await p2.locator('#v-entry .submit').waitFor();
    await p2.evaluate(() => openEnv()); await p2.locator('#v-env .envrow').first().waitFor();
    // 放入兩個有狀況的信封（虛構），確認排到最前面並有標籤
    await p2.evaluate(() => { const it = S.env.accounts[0].items; const a = it[it.length - 1], b = it[it.length - 2]; a.balance = -300; a.yearEnd = -100; b.borrowed = 500; renderEnv(); });
    const m = await p2.evaluate(() => {
      const items = S.env.accounts[0].items, keyOrder = [...document.querySelectorAll('#v-env .envrow')].map(b => b.dataset.k);
      const rank = it => it.life ? [-1, 0] : (it.balance < 0 || it.yearEnd < 0 || it.borrowed) ? [0, 0] : it.pending ? [1, S.env.m] : it.next ? [1, it.next.m] : [2, 0];
      const want = items.map((it, i) => ({ k: it.key, r: rank(it), i })).sort((x, y) => x.r[0] - y.r[0] || x.r[1] - y.r[1] || x.i - y.i).map(x => x.k);
      const rows = [...document.querySelectorAll('#v-env .envrow')].map(b => b.getBoundingClientRect().height);
      const first2 = [...document.querySelectorAll('#v-env .envrow')].slice(0, 2).map(b => b.innerText);
      return { n: items.length, keyOrder, want, rows, first2, borrowVisible: !!document.querySelector('#v-env [data-ev="borrow"]'), back: document.querySelector('#v-env [data-ev="back"]').getBoundingClientRect() };
    });
    assert.equal(m.keyOrder.length, m.n, '每個信封一列');
    assert.deepEqual(m.keyOrder, m.want, '依狀況排序');
    assert.ok(m.rows.every(h => h >= 44), '每列至少 44px');
    assert.ok(m.first2.some(t => /透支/.test(t)) && m.first2.some(t => /已借出/.test(t)), '有狀況的排最前面並標示：' + m.first2);
    assert.ok(!m.borrowVisible, '沒點開時不顯示調用按鈕');
    assert.ok(m.back.width >= 44 && m.back.height >= 44, '返回按鈕至少 44px');
    await p2.screenshot({ path: join(OUT, '35-預扣信封.png') });
    // 透支說明三種情況（虛構金額）：其他信封墊付、緩衝底金墊付、帳戶真的不夠才叫人補錢
    const card = await p2.evaluate(() => {
      const base = { overdraft: ['甲', '乙'], overdraftSum: -700, overdraftSumYE: -700, actual: 5000, actualYearEnd: 4000, lowActual: 4000 };
      return [{ buffer: 0, bufferAfterOffset: -700, bufferAfterOffsetYE: -700 }, { buffer: 900, bufferAfterOffset: 200, bufferAfterOffsetYE: 200 }, { buffer: 0, bufferAfterOffset: -700, bufferAfterOffsetYE: -700, lowActual: -300 }, { buffer: 0, bufferAfterOffset: -700, bufferAfterOffsetYE: -900, overdraftSumYE: -900 }]
        .map(o => { Object.assign(S.env.accounts[0], base, o); renderEnv(); return document.querySelector('#v-env').innerText; });
    });
    assert.match(card[0], /2 個信封透支共 \$700：甲、乙。[\s\S]*由其他信封的餘額墊付；帳戶實際還有 \$5,000（年底預估 \$4,000）/); assert.doesNotMatch(card[0], /補錢/);
    assert.match(card[1], /由緩衝底金墊付，墊付後緩衝還剩 \$200/); assert.doesNotMatch(card[1], /補錢|其他信封的餘額/);
    assert.match(card[2], /帳戶到年底前最多會不足 \$300，需要補錢進來/);
    assert.match(card[3], /透支（目前共 \$700，年底預估共 \$900）/);
    await p2.evaluate(() => { Object.assign(S.env.accounts[0], { overdraftSumYE: -700, bufferAfterOffsetYE: -700 }); renderEnv(); scrollTo(0, 0); });
    await p2.screenshot({ path: join(OUT, '35b-透支說明.png') });
    const k = await p2.evaluate(() => S.env.accounts[0].items.find(x => x.safe > 0 && !x.life && !x.borrowed && x.balance >= 0).key);
    await p2.click('#v-env .envrow[data-k="' + k + '"]');
    assert.equal(await p2.getAttribute('#v-env .envrow[data-k="' + k + '"]', 'aria-expanded'), 'true');
    assert.match(await p2.locator('#v-env .envitem.open .envdet').innerText(), /已預存 \$[\d,]+（全年 \$[\d,]+）｜已支出[\s\S]*年底預估/);
    const bb = await p2.locator('#v-env .envitem.open [data-ev="borrow"]').boundingBox(); assert.ok(bb.height >= 44, '調用按鈕至少 44px');
    await p2.click('#v-env .envrow[data-k="' + k + '"]');
    assert.equal(await p2.locator('#v-env [data-ev="borrow"]').count(), 0, '再點一次收起');
    const tiny = await p2.evaluate(() => [...document.querySelectorAll('#v-env *')].filter(e => e.childNodes.length && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 12).map(e => e.textContent.trim().slice(0, 10)));
    assert.deepEqual(tiny, [], '沒有小於 12px 的字');
    await c2.close();
  });

  await step('固定訂閱改版：顯示下一期、每筆有 ›、沒扣款的用 44px 按鈕展開；編輯視窗是月曆並即時預覽會改哪幾個月', async () => {
    const c2 = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
    await c2.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
    const p2 = await c2.newPage(); await p2.route('**/*', handler); p2.on('dialog', d => d.dismiss());
    await p2.goto(BASE + '/index.html'); await p2.locator('#v-entry .submit').waitFor();
    await p2.evaluate(() => openSubs()); await p2.locator('#v-subs [data-sb="edit"]').first().waitFor();
    const d = await p2.evaluate(() => ({ m: S.subs.m, totals: S.subs.totals, on: S.subs.rows.filter(r => r.values[S.subs.m - 1]).length, off: S.subs.rows.filter(r => !r.values[S.subs.m - 1]).length }));
    const txt = await p2.locator('#v-subs').innerText();
    assert.match(txt, new RegExp('下一期（' + (d.m + 1) + ' 月 6 日帳單）\\$' + d.totals[d.m].toLocaleString('en-US')));
    assert.equal(await p2.locator('#v-subs [data-sb="edit"] .chev').count(), d.on, '每筆都有 ›');
    const tg = await p2.locator('#v-subs [data-sb="offtoggle"]').boundingBox(); assert.ok(tg.height >= 44);
    await p2.click('#v-subs [data-sb="offtoggle"]');
    assert.equal(await p2.locator('#v-subs [data-sb="edit"]').count(), d.on + d.off, '展開後列出沒扣款的');
    const small = await p2.evaluate(() => [...document.querySelectorAll('#v-subs button')].filter(b => b.getBoundingClientRect().height < 44).map(b => b.textContent.trim()));
    assert.deepEqual(small, [], '按鈕至少 44px');
    // 編輯：月曆＋預覽
    const name = await p2.evaluate(() => S.subs.rows.find(r => r.values[S.subs.m - 1]).name);
    await p2.click('#v-subs [data-sb="edit"][data-n="' + name + '"]');
    await p2.locator('#modalBox .mgrid').waitFor();
    assert.equal(await p2.locator('#modalBox .mgrid > div').count(), 12, '12 個月的月曆');
    assert.equal(await p2.locator('#modalBox .mgrid .chg').count(), 0, '還沒改之前沒有標色');
    const minFrom = await p2.evaluate(() => S.subs.minFrom);
    await p2.fill('#sbAmt', '999');
    await p2.selectOption('#sbFrom', String(minFrom));
    const chg = await p2.locator('#modalBox .mgrid .chg').count();
    assert.equal(chg, 13 - minFrom, '從 ' + minFrom + ' 月起到 12 月都標成新金額');
    assert.match(await p2.locator('#sbSum').innerText(), new RegExp('會改 ' + minFrom + '～12 月，共 ' + (13 - minFrom) + ' 期'));
    await p2.screenshot({ path: join(OUT, '36-訂閱編輯預覽.png') });
    await p2.click('[data-se="cancel"]');
    await c2.close();
  });

  await step('月底結帳：進度條看得到、完成按鈕固定在底部不被壓扁；未完成排前面、已完成收起；按鈕 44px、現金輸入有框；手動打勾會更新', async () => {
    const c2 = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
    await c2.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
    const p2 = await c2.newPage(); await p2.route('**/*', handler); p2.on('dialog', d => d.dismiss());
    await p2.goto(BASE + '/index.html'); await p2.locator('#v-entry .submit').waitFor();
    await p2.evaluate(() => openClose(2026, 11)); await p2.locator('#modalBox .clitem').first().waitFor();
    const m = await p2.evaluate(() => {
      const box = document.getElementById('modalBox'), br = box.getBoundingClientRect(), r = e => e.getBoundingClientRect();
      const bar = box.querySelector('.bar'), fin = box.querySelector('[data-cl="finish"]');
      const items = S.closeData.items, todo = items.filter(x => !x.ok).map(x => x.title), done = items.filter(x => x.ok).length;
      const shown = [...box.querySelectorAll('.clitem')].map(e => e.textContent);
      const small = [...box.querySelectorAll('.clitem button, .mfoot .submit, [data-cl="donetoggle"]')].filter(b => r(b).height < 44).map(b => b.textContent);
      const cash = document.getElementById('clCash');
      return { barH: r(bar).height, barW: r(bar).width, finH: r(fin).height, finVisible: r(fin).bottom <= br.bottom + 1 && r(fin).top >= br.top, scrolls: box.scrollHeight > box.clientHeight,
        todo, done, shownFirst: shown.slice(0, todo.length), shownN: shown.length, small, cashBorder: cash ? getComputedStyle(cash).borderTopWidth : '', cashH: cash ? r(cash).height : 0 };
    });
    assert.ok(m.barH >= 8 && m.barW > 100, '進度條要看得到：' + m.barW + '×' + m.barH);
    assert.ok(m.finH >= 44, '完成按鈕不能被壓扁：' + m.finH);
    assert.ok(m.scrolls, '測試資料要讓清單比視窗長（不然測不到固定底部）');
    assert.ok(m.finVisible, '清單很長時，完成按鈕仍在視窗內看得到');
    assert.equal(m.shownN, m.todo.length, '已完成的先收起來');
    m.todo.forEach((t, i) => assert.ok(m.shownFirst[i].includes(t), '未完成的照原順序排前面：' + t));
    assert.deepEqual(m.small, [], '按鈕至少 44px');
    assert.ok(parseFloat(m.cashBorder) >= 1 && m.cashH >= 44, '現金輸入要有框且 44px：' + m.cashBorder + ' ' + m.cashH);
    await p2.screenshot({ path: join(OUT, '37-月底結帳.png') });
    await p2.click('#modalBox [data-cl="donetoggle"]');
    assert.equal(await p2.locator('#modalBox .clitem').count(), m.todo.length + m.done, '展開後列出已完成的');
    // 手動打勾（電子發票）
    await p2.click('#modalBox [data-cl="tick"][data-k="invoice"]');
    await p2.waitForFunction(() => S.closeData.items.find(x => x.key === 'invoice').ok);
    assert.match(await p2.locator('#modalBox').innerText(), new RegExp('完成 ' + (m.done + 1) + ' ／'));
    await p2.click('#modalBox [data-cl="tick"][data-k="invoice"]');
    await p2.waitForFunction(() => !S.closeData.items.find(x => x.key === 'invoice').ok);
    await c2.close();
  });

  await step('明年預算試算：結果在最上面；加減金額打字就更新且輸入框不跳掉；基礎選項有說明；按鈕 44px；圖表字至少 12px', async () => {
    const c2 = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
    await c2.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
    const p2 = await c2.newPage(); await p2.route('**/*', handler);
    await p2.goto(BASE + '/index.html'); await p2.locator('#v-entry .submit').waitFor();
    await p2.evaluate(() => openPlan()); await p2.locator('#plRes').waitFor();
    const m = await p2.evaluate(() => {
      const v = document.getElementById('v-plan'), r = e => e.getBoundingClientRect();
      const method = [...v.querySelectorAll('.card b')].find(b => b.textContent === '試算方式');
      const small = [...v.querySelectorAll('button, input')].filter(b => r(b).height < 44 || r(b).width < 44).map(b => (b.getAttribute('aria-label') || b.textContent).trim());
      const svg = document.querySelector('#plChart svg'), vb = svg.viewBox.baseVal, scale = svg.getBoundingClientRect().width / vb.width;
      const ts = [...svg.querySelectorAll('text')].map(e => { const b = e.getBBox(); return { t: e.textContent, x: b.x, y: b.y, w: b.width, h: b.height, fs: +e.getAttribute('font-size') }; });
      const ov = []; for (let a = 0; a < ts.length; a++) for (let b = a + 1; b < ts.length; b++) { const A = ts[a], B = ts[b]; if (A.x < B.x + B.w - 1 && B.x < A.x + A.w - 1 && A.y < B.y + B.h - 1 && B.y < A.y + A.h - 1) ov.push(A.t + '／' + B.t); }
      return { resTop: r(document.getElementById('plRes')).top, methodTop: r(method).top, small, minPx: Math.min(...ts.map(b => b.fs)) * scale, ov, desc: v.innerText };
    });
    assert.ok(m.resTop < m.methodTop, '試算結果要在試算方式上面');
    assert.deepEqual(m.small, [], '按鈕與輸入框至少 44px');
    assert.ok(m.minPx >= 12, '圖表最小字 ' + m.minPx.toFixed(1)); assert.deepEqual(m.ov, [], '圖表字不重疊');
    assert.match(m.desc, /已過的月份取實際花費和預算中較高的/);
    await p2.click('#v-plan [data-pl="src"][data-v="budget"]');
    assert.match(await p2.locator('#v-plan').innerText(), /每個月都用今年的預算/);
    // 打字就更新（不用點別處），輸入框保持焦點
    const before = await p2.locator('#plRes').innerText();
    const before2 = await p2.evaluate(() => planCalc().sumAll(planCalc().plan));
    await p2.click('#v-plan input[data-adj="1"]');
    await p2.keyboard.type('1000');
    const after = await p2.evaluate(() => ({ total: planCalc().sumAll(planCalc().plan), res: document.getElementById('plRes').innerText, focus: document.activeElement && document.activeElement.dataset.adj, val: document.activeElement && document.activeElement.value }));
    assert.equal(after.total, before2 + 12000, '食物每月 +1,000 → 全年 +12,000');
    assert.notEqual(after.res, before, '結果要馬上更新');
    assert.equal(after.focus, '1', '輸入框保持焦點'); assert.equal(after.val, '1000');
    assert.match(after.res, new RegExp('\\$' + after.total.toLocaleString('en-US')));
    assert.doesNotMatch(after.res, /\$-/, '負數要寫成 −$，不是 $-');
    await p2.screenshot({ path: join(OUT, '38-預算試算.png') });
    await c2.close();
  });

  await step('信用卡對帳：明細框填滿寬度；沒輸入或吻合時收起、對不上自動展開；收合不會清掉輸入；清單不另外捲動；關閉固定在底部', async () => {
    const c2 = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
    await c2.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
    const p2 = await c2.newPage(); await p2.route('**/*', handler);
    await p2.goto(BASE + '/index.html'); await p2.locator('#v-entry .submit').waitFor();
    await p2.evaluate(() => openBill({ y: 2026, m: 11 })); await p2.locator('#billAmt').waitFor();
    const vis = sel => p2.locator(sel).isVisible();
    const st0 = await p2.evaluate(() => S.billMatch);
    if (await p2.locator('#billAmt').inputValue() === '') {
      assert.ok(!(await vis('#sec-detail')) && !(await vis('#sec-find')), '還沒輸入帳單金額時，逐筆比對和找差異先收起');
    }
    // 輸入一個對不上的金額 → 自動展開
    const rec = await p2.evaluate(() => +document.querySelector('#modalBox .card b').textContent.replace(/[$,]/g, ''));
    await p2.fill('#billAmt', String(rec + 123));
    await p2.click('[data-b="save"]');
    await p2.waitForFunction(() => /帳單比紀錄多 \$123/.test(document.getElementById('modalBox').innerText));
    assert.ok(await vis('#sec-detail') && await vis('#sec-find'), '對不上時自動展開');
    assert.equal(await p2.inputValue('#findAmt'), '123', '找差異預先填好差額');
    const m = await p2.evaluate(() => { const t = document.getElementById('billText'), c = t.closest('.card'), r = e => e.getBoundingClientRect(), box = document.getElementById('modalBox');
      const close = box.querySelector('[data-b="close"]'), rows = document.getElementById('billRows');
      return { ta: r(t).width, inner: c.clientWidth - parseFloat(getComputedStyle(c).paddingLeft) - parseFloat(getComputedStyle(c).paddingRight), border: getComputedStyle(t).borderTopWidth,
        closeIn: r(close).bottom <= r(box).bottom + 1 && r(close).top >= r(box).top, scrolls: box.scrollHeight > box.clientHeight, rowsOverflow: getComputedStyle(rows).overflowY, rowsMax: getComputedStyle(rows).maxHeight }; });
    assert.ok(Math.abs(m.ta - m.inner) <= 1, '明細框要填滿卡片寬度：' + m.ta + ' / ' + m.inner);
    assert.ok(parseFloat(m.border) >= 1, '明細框要有框線');
    assert.ok(m.scrolls && m.closeIn, '視窗很長時，關閉仍在底部看得到');
    assert.ok(m.rowsOverflow !== 'auto' && m.rowsMax === 'none', '刷卡清單不另外捲動');
    // 收合不會清掉打到一半的明細
    await p2.fill('#billText', '10/07 停車 594');
    await p2.click('[data-b="sec"][data-s="detail"]'); assert.ok(!(await vis('#sec-detail')));
    await p2.click('[data-b="sec"][data-s="detail"]'); assert.equal(await p2.inputValue('#billText'), '10/07 停車 594', '收合再展開，輸入還在');
    // 逐筆比對後，刷卡清單自動展開
    assert.ok(!(await vis('#billRows')) || st0, '比對前刷卡清單收起');
    await p2.click('[data-b="match"]');
    await p2.waitForFunction(() => !document.getElementById('billRows').hidden);
    await p2.screenshot({ path: join(OUT, '39-信用卡對帳.png') });
    // 輸入吻合的金額 → 收起
    await p2.fill('#billAmt', String(rec));
    await p2.click('[data-b="save"]');
    await p2.waitForFunction(() => /完全吻合/.test(document.getElementById('modalBox').innerText));
    assert.ok(!(await vis('#sec-detail')) && !(await vis('#sec-find')), '吻合時收起');
    await c2.close();
  });

  await step('電子發票比對：中文選檔按鈕；比對後匯入區收成一行；科目全看得到且 44px；改了名稱再換科目不會被清掉；補記、忽略後剩餘張數更新；關閉固定在底部', async () => {
    const c2 = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
    await c2.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
    const p2 = await c2.newPage(); await p2.route('**/*', handler);
    await p2.goto(BASE + '/index.html'); await p2.locator('#v-entry .submit').waitFor();
    await p2.evaluate(() => openInvoices()); await p2.locator('#invText').waitFor();
    assert.ok(await p2.locator('label[for="invFile"]').isVisible(), '中文選檔按鈕');
    assert.doesNotMatch(await p2.locator('#modalBox').innerText(), /Choose File|No file chosen/);
    // 虛構的發票（金額避開測試資料裡的紀錄）
    const csv = ['M|載具|手機條碼|20261105|12345678|測試超市|AB12345678|1237|開立', 'D|AB12345678|1237|雜貨',
      'M|載具|手機條碼|20261109|87654321|測試咖啡|CD87654321|1311|開立', 'M|載具|手機條碼|20261112|11223344|測試加油站|EF11223344|1419|開立'].join('\n');
    await p2.setInputFiles('#invFile', { name: '發票.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
    await p2.waitForFunction(() => document.getElementById('invText').value.includes('測試超市'));
    assert.equal(await p2.locator('#invFileName').innerText(), '發票.csv');
    await p2.click('[data-iv="go"]');
    await p2.waitForFunction(() => /還有 3 張沒處理/.test(document.getElementById('modalBox').innerText));
    assert.ok(!(await p2.locator('#invIn').isVisible()) && /已讀入 3 張發票/.test(await p2.locator('#invHead').innerText()), '比對後匯入區收成一行');
    const m = await p2.evaluate(() => {
      const box = document.getElementById('modalBox'), r = e => e.getBoundingClientRect();
      const card = box.querySelector('.invcard'), cr = r(card);
      const chips = [...card.querySelectorAll('[data-iv="cat"]')].map(b => ({ h: r(b).height, inside: r(b).left >= cr.left && r(b).right <= cr.right }));
      const small = [...box.querySelectorAll('#invRes button, #invRes input')].filter(b => r(b).height < 44).map(b => b.textContent);
      const close = box.querySelector('[data-iv="close"]');
      return { chips, small, bg: getComputedStyle(card).backgroundColor, closeIn: r(close).bottom <= r(box).bottom + 1, scrolls: box.scrollHeight > box.clientHeight };
    });
    assert.equal(m.chips.length, 7); assert.ok(m.chips.every(c => c.h >= 44 && c.inside), '科目全部在卡片內且 44px');
    assert.deepEqual(m.small, [], '按鈕與輸入框至少 44px');
    assert.ok(m.scrolls && m.closeIn, '關閉固定在底部');
    await p2.screenshot({ path: join(OUT, '40-電子發票.png') });
    // 改名稱再換科目，名稱保留
    await p2.fill('#ivItem0', '週末採買');
    await p2.click('#invRes .invcard >> nth=0 >> [data-v="其他"]');
    assert.equal(await p2.inputValue('#ivItem0'), '週末採買', '換科目不會清掉改過的名稱');
    // 補記第一張（現金）
    const n0 = ledgerCount();
    await p2.click('#invRes .invcard >> nth=0 >> [data-iv="add"]');
    await p2.waitForFunction(() => /還有 2 張沒處理/.test(document.getElementById('modalBox').innerText));
    g.nextRequest(); assert.equal(ledgerCount(), n0 + 1);
    const last = lastCall('add').args; assert.equal(last.item, '週末採買'); assert.equal(last.cat, '其他'); assert.equal(last.amount, 1237); assert.equal(last.pay, '現金');
    // 忽略一張
    await p2.click('#invRes .invcard >> nth=0 >> [data-iv="ignore"]');
    await p2.waitForFunction(() => /還有 1 張沒處理/.test(document.getElementById('modalBox').innerText));
    // 已有紀錄的可以展開
    await p2.click('[data-iv="mtoggle"]');
    assert.ok(await p2.locator('#invMatched').isVisible());
    assert.match(await p2.locator('#invMatched').innerText(), /測試超市 \$1,237/);
    await c2.close();
  });

  await step('編輯紀錄：科目／支付方式用按鈕；沒修改不能存；金額可用算式；錯誤顯示在欄位下；刪除在最下面且可以復原', async () => {
    const c2 = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
    await c2.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
    const p2 = await c2.newPage(); await p2.route('**/*', handler); p2.on('dialog', d => d.accept());
    await p2.goto(BASE + '/index.html'); await p2.locator('#v-entry .submit').waitFor();
    await p2.click('nav [data-view="records"]');
    const row = p2.locator('#v-records button.li', { hasText: '現金' }).first(); await row.waitFor();
    const r = +(await row.getAttribute('data-row')), sh = g.book(2026).getSheetByName('2026年11月');
    const orig = [sh.val(r, 11), sh.val(r, 12), sh.val(r, 13), sh.val(r, 14), sh.val(r, 16)];
    await row.click(); await p2.locator('#modalBox [data-ed="cat"]').first().waitFor();
    const m = await p2.evaluate(() => { const box = document.getElementById('modalBox'), r = e => e.getBoundingClientRect();
      const chips = [...box.querySelectorAll('[data-ed="cat"],[data-ed="pay"]')].map(b => ({ h: r(b).height, inside: r(b).left >= r(box).left && r(b).right <= r(box).right }));
      const save = box.querySelector('[data-ed="save"]'), del = box.querySelector('[data-ed="del"]');
      return { chips, selects: box.querySelectorAll('select').length, saveDisabled: save.disabled, saveText: save.textContent, delBelow: r(del).top > r(save).bottom, delH: r(del).height }; });
    assert.equal(m.selects, 0, '不再用下拉選單');
    assert.ok(m.chips.length >= 10 && m.chips.every(c => c.h >= 44 && c.inside), '科目與支付方式按鈕都看得到且 44px');
    assert.ok(m.saveDisabled && /還沒有修改/.test(m.saveText), '沒修改時不能儲存');
    assert.ok(m.delBelow && m.delH >= 44, '刪除在儲存下面、至少 44px');
    // 算式
    await p2.fill('#edAmt', '120+35');
    assert.equal(await p2.locator('#edCalc').innerText(), '＝ $155');
    assert.ok(!(await p2.locator('[data-ed="save"]').isDisabled()), '有修改才可以儲存');
    // 欄位錯誤
    await p2.fill('#edItem', '');
    await p2.click('[data-ed="save"]');
    assert.equal(await p2.locator('#edItemErr').innerText(), '請輸入項目');
    assert.equal(sh.val(r, 13), orig[2], '有錯誤時不送出');
    await p2.fill('#edItem', '測試改名');
    await p2.click('#modalBox [data-ed="cat"][data-v="娛樂"]');
    await p2.click('[data-ed="save"]');
    await p2.waitForFunction(() => /已更新/.test(document.getElementById('toast').textContent));
    assert.deepEqual([sh.val(r, 12), sh.val(r, 13), sh.val(r, 14)], ['娛樂', '測試改名', 155]);
    assert.equal(lastCall('update').args.amount, 155);
    // 刪除後復原
    const n0 = ledgerCount();
    await p2.locator('#v-records button.li', { hasText: '測試改名' }).first().click();
    await p2.click('#modalBox [data-ed="del"]');
    await p2.waitForFunction(() => /已刪除.*測試改名/.test(document.getElementById('toast').textContent));
    assert.equal(ledgerCount(), n0 - 1);
    await p2.click('#toast .tact');
    await p2.waitForFunction(() => /已復原「測試改名」/.test(document.getElementById('toast').textContent));
    g.nextRequest(); assert.equal(ledgerCount(), n0, '復原後筆數回來');
    const back = lastCall('add').args; assert.equal(back.item, '測試改名'); assert.equal(back.amount, 155); assert.equal(back.cat, '娛樂'); assert.equal(back.noTopup, true);
    await c2.close();
  });

  await step('設定：密碼不顯示；貼完整網址會自動拆開；連線失敗保留輸入；外觀三選一；版本與資料區；沒設定連線時不能關', async () => {
    const c2 = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2 });
    await c2.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); localStorage.removeItem('kakeiboTheme'); } catch (e) {} }, GAS_URL);
    const p2 = await c2.newPage(); await p2.route('**/*', handler);
    await p2.goto(BASE + '/index.html'); await p2.locator('#v-entry .submit').waitFor();
    await p2.click('nav [data-view="today"]'); await p2.locator('#v-today [data-act="cfg"]').waitFor();
    await p2.click('#v-today [data-act="cfg"]'); await p2.locator('#modalBox .setsec').first().waitFor();
    const txt = await p2.locator('#modalBox').innerText();
    assert.doesNotMatch(txt, /test-token/, '畫面上不能出現密碼');
    assert.match(txt, /已連線 ✓/); assert.match(txt, /密碼 ••••••/);
    assert.match(txt, new RegExp('前端 ' + await p2.evaluate(() => APP_VERSION)));
    const small = await p2.evaluate(() => [...document.querySelectorAll('#modalBox button')].filter(b => b.getBoundingClientRect().height < 44).map(b => b.textContent));
    assert.deepEqual(small, [], '按鈕至少 44px');
    await p2.screenshot({ path: join(OUT, '41-設定.png') });
    // 外觀：深色 → 跟隨系統
    await p2.click('#modalBox [data-cfg="theme"][data-v="dark"]');
    assert.equal(await p2.evaluate(() => [document.documentElement.getAttribute('data-theme'), localStorage.getItem('kakeiboTheme')].join()), 'dark,dark');
    await p2.click('#modalBox [data-cfg="theme"][data-v="system"]');
    assert.equal(await p2.evaluate(() => localStorage.getItem('kakeiboTheme')), null, '跟隨系統時不存設定');
    // 變更連線：貼完整網址自動拆開、密碼欄隱藏
    await p2.click('#modalBox [data-cfg="edit"]');
    assert.equal(await p2.getAttribute('#cfgKey', 'type'), 'password');
    await p2.fill('#cfgUrl', GAS_URL + '?k=secret123');   // 假後端、錯的密碼 → 連線失敗（不對外連線）
    await p2.dispatchEvent('#cfgUrl', 'input');
    assert.equal(await p2.inputValue('#cfgUrl'), GAS_URL);
    assert.equal(await p2.inputValue('#cfgKey'), 'secret123');
    await p2.click('#modalBox [data-cfg="showkey"]'); assert.equal(await p2.getAttribute('#cfgKey', 'type'), 'text');
    await p2.click('#modalBox [data-cfg="showkey"]'); assert.equal(await p2.getAttribute('#cfgKey', 'type'), 'password');
    // 連線失敗（假網址被擋）→ 輸入保留、錯誤在欄位下
    await p2.click('#modalBox [data-cfg="save"]');
    await p2.waitForFunction(() => /連線失敗/.test(document.getElementById('cfgErr').textContent));
    assert.equal(await p2.inputValue('#cfgUrl'), GAS_URL, '失敗後保留剛輸入的網址');
    assert.equal(await p2.inputValue('#cfgKey'), 'secret123');
    assert.equal(await p2.evaluate(() => JSON.parse(localStorage.getItem('kakeiboCfg')).k), 'test-token', '失敗時不改原本的設定');
    // 後端回的是網頁（部署切換中、要重新授權）：寫出原因與原文，不是 JSON 解析錯誤
    htmlOnce = 'form'; htmlLeft = 1;
    await p2.click('#modalBox [data-cfg="save"]');
    await p2.waitForFunction(() => /回應的不是資料/.test(document.getElementById('cfgErr').textContent));
    const cfgMsg = await p2.locator('#cfgErr').innerText();
    assert.match(cfgMsg, /原文：/); assert.doesNotMatch(cfgMsg, /JSON|Unexpected/);
    assert.equal(await p2.evaluate(() => JSON.parse(localStorage.getItem('kakeiboCfg')).k), 'test-token');
    await p2.click('#modalBox [data-cfg="noedit"]');
    assert.match(await p2.locator('#modalBox').innerText(), /已連線 ✓/);
    await c2.close();
    // 沒設定連線：一打開就是設定，沒有關閉按鈕
    const c3 = await browser.newContext({ viewport: { width: 402, height: 874 } });
    const p3 = await c3.newPage(); await p3.route('**/*', handler);
    await p3.goto(BASE + '/index.html'); await p3.locator('#cfgUrl').waitFor();
    assert.equal(await p3.locator('#modalBox [data-cfg="close"]').count(), 0, '沒設定連線時不能關');
    await c3.close();
  });

  await step('安全：設定頁只接受 script.google.com 的網址（密碼不會送到別的網站）；對帳的退款店名不會被當成 HTML 執行', async () => {
    const c2 = await browser.newContext({ viewport: { width: 402, height: 874 } });
    await c2.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
    const p2 = await c2.newPage(); await p2.route('**/*', handler);
    try {
      await p2.goto(BASE + '/index.html'); await p2.locator('#v-entry .submit').waitFor();
      await p2.evaluate(() => openSettings()); await p2.click('#modalBox [data-cfg="edit"]');
      const ext0 = external.length;
      for (const bad of ['https://evil.example.com/macros/s/x/exec?k=zzz', 'http://script.google.com/macros/s/x/exec?k=zzz', 'https://script.google.com.evil.example/macros/s/x/exec?k=zzz']) {
        await p2.fill('#cfgUrl', bad); await p2.dispatchEvent('#cfgUrl', 'input');
        await p2.click('#modalBox [data-cfg="save"]');
        await p2.waitForFunction(() => /script\.google\.com/.test(document.getElementById('cfgErr').textContent));
      }
      assert.equal(external.length, ext0, '被擋下的網址一個請求都不能送出');
      assert.equal(await p2.evaluate(() => JSON.parse(localStorage.getItem('kakeiboCfg')).k), 'test-token', '設定不變');
      await p2.click('#modalBox [data-cfg="noedit"]'); await p2.evaluate(() => closeModal());
      // 對帳結果：退款店名含 HTML
      await p2.evaluate(() => { openModal('<div id="matchRes"></div>'); renderMatch({ matched: [], lines: 1, billTotal: -50, billOnly: [], appOnly: [], parsed: [], cancelled: [],
        refunds: [{ desc: '<img src=x onerror="window.__xss=1">退款', amount: -50 }] }); });
      await p2.waitForTimeout(200);
      assert.equal(await p2.evaluate(() => window.__xss), undefined, '店名裡的 HTML 不能被執行');
      assert.match(await p2.locator('#matchRes').innerText(), /<img src=x onerror="window.__xss=1">退款/, '原樣顯示成文字');
      assert.equal(await p2.locator('#matchRes img').count(), 0);
    } finally { await c2.close(); }
  });

  await step('深色模式：記帳、今日、圖表、紀錄、資產與彈出視窗，所有文字對比都達標（一般字 4.5:1、大字 3:1）', async () => {
    const c2 = await browser.newContext({ viewport: { width: 402, height: 874 }, colorScheme: 'dark' });
    await c2.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); localStorage.setItem('kakeiboTheme', 'dark'); } catch (e) {} }, GAS_URL);
    const p2 = await c2.newPage(); await p2.route('**/*', handler); p2.on('dialog', d => d.dismiss());
    await p2.goto(BASE + '/index.html'); await p2.locator('#v-entry .submit').waitFor();
    const audit = sel => p2.evaluate(sel => {
      const parse = c => { const m = String(c).match(/rgba?\(([^)]+)\)/); if (!m) return null; const a = m[1].split(',').map(parseFloat); return { r: a[0], g: a[1], b: a[2], a: a.length > 3 ? a[3] : 1 }; };
      const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
      const blend = (t, b) => ({ r: t.r * t.a + b.r * (1 - t.a), g: t.g * t.a + b.g * (1 - t.a), b: t.b * t.a + b.b * (1 - t.a), a: 1 });
      const bgOf = el => { const st = []; for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0) { st.push(c); if (c.a >= 0.99) break; } } let base = st.length && st[st.length - 1].a >= 0.99 ? st.pop() : parse(getComputedStyle(document.body).backgroundColor); while (st.length) base = blend(st.pop(), base); return base; };
      const op = el => { let o = 1; for (let e = el; e; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity); return o; };
      const bad = [], w = document.createTreeWalker(document.querySelector(sel), NodeFilter.SHOW_TEXT); let n;
      while ((n = w.nextNode())) {
        const t = n.textContent.trim(), el = n.parentElement; if (!t || !el) continue;
        const r = el.getBoundingClientRect(); if (!r.width || !r.height || el.closest('[hidden],button[disabled],.past')) continue;
        const cs = getComputedStyle(el), svg = el instanceof SVGElement; let fg = parse(svg ? cs.fill : cs.color); if (!fg) continue;
        const bg = bgOf(svg ? el.ownerSVGElement : el); if (fg.a < 1) fg = blend(fg, bg); const o = op(el); if (o < 1) fg = blend({ ...fg, a: o }, bg);
        const fs = parseFloat(cs.fontSize) * (svg ? el.ownerSVGElement.getBoundingClientRect().width / (el.ownerSVGElement.viewBox.baseVal.width || 1) : 1);
        const x = lum(fg), y = lum(bg), c = (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05), need = fs >= 18.66 || (fs >= 14 && +cs.fontWeight >= 700) ? 3 : 4.5;
        if (c < need) bad.push(t.slice(0, 16) + ' ' + c.toFixed(2));
      }
      return [...new Set(bad)];
    }, sel);
    const pages = [
      ['記帳（超支）', async () => { for (let k = 0; k < 4; k++) await p2.click('#v-entry .keys [data-v="9"]'); }, '#v-entry'],
      ['記帳（信用卡）', async () => { await p2.click('#v-entry [data-act="pay"][data-v="信用卡"]'); }, '#v-entry'],
      ['今日', async () => { await p2.evaluate(() => { S.e.amt = ''; }); await p2.click('nav [data-view="today"]'); await p2.locator('#v-today .verse').waitFor(); }, '#v-today'],
      ['圖表', async () => { await p2.click('nav [data-view="charts"]'); await p2.locator('#chartbox svg').waitFor(); await p2.click('.ctabs [data-v="1"]'); }, '#v-charts'],
      ['紀錄', async () => { await p2.click('nav [data-view="records"]'); await p2.locator('#v-records .rfil').first().waitFor(); }, '#v-records'],
      ['資產', async () => { await p2.click('nav [data-view="assets"]'); await p2.locator('#v-assets .tools').waitFor(); }, '#v-assets'],
      ['月底結帳視窗', async () => { await p2.evaluate(() => openClose(2026, 11)); await p2.locator('#modalBox .clitem').first().waitFor(); }, '#modalBox'],
    ];
    const fails = [];
    for (const [name, go, sel] of pages) { await go(); const b = await audit(sel); if (b.length) fails.push(name + '：' + b.join('、')); }
    await p2.screenshot({ path: join(OUT, '42-深色模式.png') });
    assert.deepEqual(fails, [], '深色模式對比不足');
    await c2.close();
  });

  await step('提示不會蓋住「後端還沒部署新版本」提醒列：先有提醒列、後有提醒列、關掉提醒列三種情況', async () => {
    const c2 = await browser.newContext({ viewport: { width: 402, height: 874 } });
    await c2.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
    const p2 = await c2.newPage(); await p2.route('**/*', handler);
    await p2.goto(BASE + '/index.html'); await p2.locator('#v-entry .submit').waitFor();
    const overlap = () => p2.evaluate(() => { const a = document.getElementById('backendBar'), b = document.getElementById('toast'); if (!a || b.style.display === 'none') return null; const x = a.getBoundingClientRect(), y = b.getBoundingClientRect(); return !(y.top >= x.bottom || y.bottom <= x.top); });
    // 1. 先有提醒列，再跳提示
    await p2.evaluate(() => { checkBackend('2000.01.01'); toast('測試提示一', 8000); });
    assert.equal(await overlap(), false, '提示要在提醒列下方');
    await p2.screenshot({ path: join(OUT, '43-提示與提醒列.png') });
    // 2. 關掉提醒列，再跳提示 → 回到頂端
    await p2.click('#backendBar [data-bk="close"]');
    await p2.evaluate(() => toast('測試提示二', 8000));
    assert.equal(await p2.evaluate(() => document.getElementById('toast').style.top), '', '沒有提醒列時提示回到頂端');
    // 3. 提示已經在畫面上，提醒列才出現 → 提示往下移
    await p2.evaluate(() => { toast('測試提示三', 8000); checkBackend('2000.01.01'); });
    assert.equal(await overlap(), false, '提醒列後出現時，提示也要讓開');
    await c2.close();
  });

  await step('橫向與平板：手機橫向記帳頁每個按鈕都點得到、能記一筆；iPad 與電腦沒有橫向捲動、文字不被切掉', async () => {
    const open = async vp => { const c = await browser.newContext({ viewport: vp, hasTouch: true }); await c.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL); const pg = await c.newPage(); await pg.route('**/*', handler); await pg.goto(BASE + '/index.html'); await pg.locator('#v-entry .submit').waitFor(); return { c, pg }; };
    // 手機橫向：上方按鈕沒被固定區蓋住（點下去的位置就是按鈕本身）
    const L = await open({ width: 874, height: 402 });
    const cover = await L.pg.evaluate(() => [...document.querySelectorAll('#v-entry .seg, #v-entry [data-act="cat"], #v-entry .dock .keys button, #v-entry .dock .submit')].filter(b => {
      const r = b.getBoundingClientRect(); if (r.bottom <= 0 || r.top >= innerHeight) return false;   // 要往下捲才看到的不算
      const e = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, innerHeight - r.top - 2)); return !(e && (e === b || b.contains(e)));
    }).map(b => b.textContent.trim()));
    assert.deepEqual(cover, [], '手機橫向時被蓋住的按鈕');
    const sb = await L.pg.evaluate(() => { const r = document.querySelector('#v-entry .dock .submit').getBoundingClientRect(), n = document.getElementById('nav').getBoundingClientRect(); return { bottom: r.bottom, nav: n.top }; });
    assert.ok(sb.bottom <= sb.nav + 1, '「記一筆」要在底部導覽列上方');
    const before = ledgerCount();
    await L.pg.click('#v-entry [data-act="pay"][data-v="信用卡"]');
    await L.pg.click('#v-entry [data-act="cat"][data-v="油料"]');
    for (const k of ['4', '2']) await L.pg.click('#v-entry .keys [data-v="' + k + '"]');
    await L.pg.click('#v-entry .dock .submit');
    await L.pg.waitForFunction(() => /已記錄/.test(document.getElementById('toast').textContent));
    g.nextRequest(); assert.equal(ledgerCount(), before + 1, '手機橫向可以記一筆');
    assert.equal(lastCall('add').args.amount, 42); assert.equal(lastCall('add').args.pay, '信用卡');
    await L.pg.screenshot({ path: join(OUT, '44-手機橫向記帳.png') });
    await L.c.close();
    // iPad／電腦：沒有橫向捲動、分頁與付款方式文字不被切掉
    for (const vp of [{ width: 820, height: 1180 }, { width: 1180, height: 820 }, { width: 1440, height: 900 }]) {
      const T = await open(vp);
      for (const [view, sel] of [['today', '#v-today'], ['charts', '#v-charts'], ['records', '#v-records'], ['assets', '#v-assets']]) {
        await T.pg.click('nav [data-view="' + view + '"]'); await T.pg.waitForTimeout(400);
        const m = await T.pg.evaluate(sel => ({ h: document.scrollingElement.scrollWidth - innerWidth,
          clip: [...document.querySelectorAll(sel + ' button, #v-entry .seg')].filter(b => b.getBoundingClientRect().width && (b.scrollWidth > b.clientWidth + 2 || b.scrollHeight > b.clientHeight + 2)).map(b => b.textContent.trim()) }), sel);
        assert.ok(m.h <= 1, vp.width + '×' + vp.height + ' ' + view + ' 有橫向捲動 ' + m.h);
        assert.deepEqual(m.clip, [], vp.width + '×' + vp.height + ' ' + view + ' 文字被切掉');
      }
      if (vp.width >= 1000) {   // 寬版右欄的付款方式只有一行
        const lines = await T.pg.evaluate(() => [...document.querySelectorAll('#v-entry .seg')].map(b => { const rg = document.createRange(); rg.selectNodeContents(b); return rg.getClientRects().length; }));
        assert.ok(lines.every(n => n === 1), '寬版付款方式不能折行：' + lines);
      }
      await T.c.close();
    }
  });

  await step('發薪日分配：每筆可改實際金額並按已轉；信用卡沒輸入帳單時可去輸入；待歸還可延後；圈存可輸入金額', async () => {
    // 先在 11 月借一筆，之後切到 12/3（發薪日）
    g.nextRequest();
    const it = g.call('getEnvelopes_', 2026, 11).accounts[0].items.find(x => x.safe > 0 && !x.life);
    g.call('borrowEnvelope_', { key: it.key, amount: 50, cat: '食物' });
    const bid = g.call('borrowsOpen_', 2026).find(b => b.amount === 50).id;
    const m12 = g.book(2026).getSheetByName('2026年12月');
    m12.set(1, 2, 70000).set(2, 4, 5000).set(2, 5, 8000).set(2, 6, 3000).set(2, 7, 2000);
    g.book(2026).getSheetByName('卡費').put(5, 13, { v: 8000, f: '=SUM(M7:M12)' });   // 12 月帳單預估（假試算表不算公式）
    g.setNow('2026-12-03T09:00:00+08:00');
    const c2 = await browser.newContext({ viewport: { width: 402, height: 874 } });
    await c2.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
    const p2 = await c2.newPage(); await p2.route('**/*', handler); p2.on('dialog', d => d.accept());
    try {
      await p2.goto(BASE + '/index.html'); await p2.locator('#v-entry .submit').waitFor();
      await p2.click('nav [data-view="today"]'); await p2.locator('.payrow').first().waitFor();
      const txt = await p2.locator('#v-today').innerText();
      assert.match(txt, /發薪日分配｜12月/); assert.match(txt, /12 月 6 日帳單 \$[\d,]+（預估：App 記錄的刷卡 \$[\d,]+＋固定訂閱 \$[\d,]+）；沒有先圈存，整張帳單都要轉/);
      // 日常戶淨增＝薪資＋轉入－轉出，和清單上的金額一致
      const net = await p2.evaluate(() => { const n = payNet(S.dash.payday); return { n, txt: document.getElementById('v-today').innerText }; });
      assert.equal(net.n.net, net.n.salary + net.n.inn - net.n.out);
      assert.match(net.txt, /日常戶淨增（不含上月結餘）/); assert.ok(net.txt.includes('－轉出 $' + net.n.out.toLocaleString('en-US')), '顯示轉出合計');
      assert.ok(await p2.locator('[data-act="paybill"]').isVisible(), '信用卡沒輸入帳單時有「去輸入帳單」');
      const small = await p2.evaluate(() => [...document.querySelectorAll('.payrow button, .payrow input')].filter(b => b.getBoundingClientRect().height < 44).map(b => b.textContent));
      assert.deepEqual(small, [], '按鈕與輸入框至少 44px');
      // 第一筆少轉 500
      const key = await p2.getAttribute('.payrow [data-act="paydone"] >> nth=0', 'data-k');
      const planned = +(await p2.inputValue('[data-payamt="' + key + '"]'));
      await p2.fill('[data-payamt="' + key + '"]', String(planned - 500));
      await p2.click('[data-act="paydone"][data-k="' + key + '"]');
      await p2.waitForFunction(() => /少轉 \$500/.test(document.getElementById('v-today').innerText));
      g.nextRequest(); const st = g.call('getAllocation_', 2026, 12).list.find(x => x.key === key);
      assert.equal(st.actual, planned - 500); assert.ok(st.done);
      await p2.screenshot({ path: join(OUT, '45-發薪日分配.png') });
      await p2.click('[data-act="payundo"][data-k="' + key + '"]');
      await p2.waitForFunction(k => !!document.querySelector('[data-act="paydone"][data-k="' + k + '"]'), key);
      // 待歸還：延後
      await p2.click('[data-act="payrepay"][data-id="' + bid + '"]');
      await p2.locator('#rpUntil').waitFor();
      await p2.selectOption('#rpUntil', '2027-02');
      await p2.click('#modalBox [data-rp="defer"]');
      await p2.waitForFunction(id => !document.querySelector('[data-act="payrepay"][data-id="' + id + '"]'), bid);
      g.nextRequest(); assert.equal(g.call('borrowsOpen_', 2026).find(b => b.id === bid).until, '2027-02');
      // 全部標記完成 → 收起成一行；查看 → 全部取消
      await p2.click('[data-act="allocdone"]');
      await p2.waitForFunction(() => /已完成 12 月薪資分配/.test(document.getElementById('v-today').innerText));
      await p2.click('[data-act="payopen"]'); await p2.click('[data-act="allocundo"]');
      await p2.waitForFunction(() => !!document.querySelector('[data-act="allocdone"]'));
      // 去輸入帳單 → 打開對帳
      await p2.click('[data-act="paybill"]');
      await p2.waitForFunction(() => /2026年12月6日帳單/.test(document.getElementById('modalBox').innerText));
      await p2.evaluate(() => closeModal());
    } finally {
      await c2.close();
      g.setNow('2026-11-18T10:00:00+08:00'); g.nextRequest();
      const lg = g.call('readLog_', 2026).filter(l => l.type === '調用延後' || (l.type === '調用' && l.amount === 50));
      lg.reverse().forEach(l => { try { g.call('deleteLog_', 2026, l.row); g.nextRequest(); } catch (e) {} });   // 還原，避免影響後面的步驟
    }
    // 圈存：輸入金額（11 月）
    const c3 = await browser.newContext({ viewport: { width: 402, height: 874 } });
    await c3.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
    const p3 = await c3.newPage(); await p3.route('**/*', handler);
    await p3.goto(BASE + '/index.html'); await p3.locator('#v-entry .submit').waitFor();
    // 今日建議不再催圈存（使用者平常不先圈存）；記錄圈存改從「信用卡帳單對帳」進去
    await p3.click('nav [data-view="today"]'); await p3.locator('#v-today .tip').first().waitFor();
    assert.doesNotMatch(await p3.locator('#v-today').innerText(), /尚未圈存/, '今日建議不催圈存');
    const n4 = () => Number(g.book(2026).getSheetByName('2026年11月').val(4, 14)) || 0, before = n4();
    await p3.click('nav [data-view="records"]'); await p3.click('#v-records [data-act="bill"]');
    await p3.locator('#modalBox [data-b="circle"]').waitFor();
    await p3.screenshot({ path: join(OUT, '47-對帳-記錄圈存入口.png') });
    await p3.click('#modalBox [data-b="circle"]'); await p3.locator('#ciAmt').waitFor();
    assert.match(await p3.locator('#modalBox').innerText(), /記錄圈存｜11月/);
    await p3.fill('#ciAmt', '123'); await p3.click('#modalBox [data-ci="ok"]');
    await p3.waitForFunction(() => /已記錄圈存 \$123/.test(document.getElementById('toast').textContent));
    await p3.locator('#billAmt').waitFor();   // 記完回到對帳
    assert.equal(n4(), before + 123);
    g.nextRequest(); g.call('deleteLog_', 2026, g.call('readLog_', 2026).filter(l => l.type === '圈存').pop().row); g.nextRequest();
    assert.equal(n4(), before, '還原');
    await c3.close();
  });

  await step('提前繳卡費：帳單沒輸入不能按；部分繳、繳清、超過擋下；發薪日與今日建議顯示已繳清；其他紀錄列得到；刪除後還原', async () => {
    g.setNow('2026-11-29T10:00:00+08:00'); g.nextRequest();
    const n4 = () => Number(g.book(2026).getSheetByName('2026年11月').val(4, 14)) || 0, before = n4();
    const logs0 = g.call('readLog_', 2026).length;
    const m12 = g.book(2026).getSheetByName('2026年12月'); m12.set(1, 2, 70000).set(2, 4, 5000).set(2, 6, 3000);
    const c4 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    await c4.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
    const p4 = await c4.newPage(), errs = []; await p4.route('**/*', handler); p4.on('dialog', d => d.accept()); p4.on('pageerror', e => errs.push(e.message));
    const box = () => p4.locator('#ppBox').innerText();
    try {
      await p4.goto(BASE + '/index.html'); await p4.locator('#v-entry .submit').waitFor();
      await p4.click('nav [data-view="records"]'); await p4.click('#v-records [data-act="bill"]'); await p4.locator('#ppBox').waitFor();
      assert.match(await p4.locator('#modalBox').innerText(), /2026年12月6日帳單/);
      assert.ok(await p4.locator('#ppBox [data-b="prepay"]').isDisabled(), '帳單沒輸入不能按'); assert.match(await box(), /先輸入上面的帳單金額/);
      await p4.fill('#billAmt', '7300'); await p4.click('#modalBox [data-b="save"]');
      await p4.waitForFunction(() => { const b = document.querySelector('#ppBox [data-b="prepay"]'); return b && !b.disabled; });
      // 預設：今天、整張帳單
      await p4.click('#ppBox [data-b="prepay"]'); await p4.locator('#ppAmt').waitFor();
      assert.equal(await p4.inputValue('#ppDate'), '2026-11-29'); assert.equal(await p4.inputValue('#ppAmt'), '7300');
      await p4.screenshot({ path: join(OUT, '60-提前繳卡費-輸入.png') });
      const n0 = calls.filter(c => c.method === 'cardPrepay').length;
      await p4.fill('#ppAmt', '7301'); await p4.click('#modalBox [data-pp="ok"]'); assert.match(await p4.locator('#ppErr').innerText(), /超過還沒繳的 \$7,300/);
      await p4.fill('#ppAmt', '5000'); await p4.fill('#ppDate', '2026-12-01'); await p4.click('#modalBox [data-pp="ok"]'); assert.match(await p4.locator('#ppErr').innerText(), /要在 11 月/);
      assert.equal(calls.filter(c => c.method === 'cardPrepay').length, n0, '擋下時不送出');
      await p4.fill('#ppDate', '2026-11-24'); await p4.click('#modalBox [data-pp="ok"]');
      await p4.waitForFunction(() => /還沒繳 \$2,300/.test((document.getElementById('ppBox') || {}).innerText || ''));
      assert.match(await box(), /✓ 11\/24 已提前繳 \$5,000/); assert.equal(n4(), before + 5000);
      // 繳清剩下的
      await p4.click('#ppBox [data-b="prepay"]'); assert.equal(await p4.inputValue('#ppAmt'), '2300'); await p4.click('#modalBox [data-pp="ok"]');
      await p4.waitForFunction(() => /已繳清/.test((document.getElementById('ppBox') || {}).innerText || ''));
      assert.equal(await p4.locator('#ppBox [data-b="prepay"]').count(), 0, '繳清後不再出現按鈕'); assert.equal(n4(), before + 7300);
      const small = await p4.evaluate(() => [...document.querySelectorAll('#ppBox button')].filter(b => b.getBoundingClientRect().height < 44).length); assert.equal(small, 0, '按鈕至少 44px');
      assert.ok(await p4.evaluate(() => document.getElementById('modalBox').scrollWidth <= document.getElementById('modalBox').clientWidth + 1), '視窗不能左右捲動');
      await p4.locator('#ppBox').scrollIntoViewIfNeeded(); await p4.screenshot({ path: join(OUT, '61-提前繳卡費-已繳清.png') });
      // 其他紀錄
      await p4.click('#modalBox [data-b="close"]');
      await p4.click('#v-records [data-act="rpay"][data-v="其他紀錄"]'); await p4.waitForFunction(() => (document.getElementById('v-records').innerText.match(/提前繳卡費/g) || []).length === 2);
      assert.match(await p4.locator('#v-records').innerText(), /12月6日帳單[\s\S]*從郵局日常戶提前繳/);
      // 12/3 發薪日
      g.setNow('2026-12-03T09:00:00+08:00'); await p4.reload(); await p4.locator('#v-entry .submit').waitFor();
      await p4.click('nav [data-view="today"]'); await p4.locator('.payrow').first().waitFor();
      const today = await p4.locator('#v-today').innerText();
      assert.match(today, /12 月 6 日帳單 \$7,300，11\/24 已提前繳 \$5,000、11\/29 已提前繳 \$2,300，已繳清，不用轉/);
      assert.match(today, /已繳清，不用再轉。/); assert.doesNotMatch(today, /還差 \$/); assert.equal(await p4.locator('[data-payamt="card"]').count(), 0);
      await p4.screenshot({ path: join(OUT, '62-發薪日-已提前繳清.png'), fullPage: true });
      // 從帳單視窗刪除（只能從最新的開始刪；刪舊的會說明原因）
      await p4.click('nav [data-view="records"]'); await p4.click('#v-records [data-act="bill"]'); await p4.locator('#ppBox [data-b="ppdel"]').first().waitFor();
      await p4.locator('#ppBox [data-b="ppdel"]').first().click(); await p4.waitForFunction(() => /之後又改過/.test(document.getElementById('toast').textContent)); assert.equal(n4(), before + 7300, '擋下時不改');
      await p4.locator('#ppBox [data-b="ppdel"]').last().click(); await p4.waitForFunction(() => /還沒繳 \$2,300/.test((document.getElementById('ppBox') || {}).innerText || ''));
      await p4.locator('#ppBox [data-b="ppdel"]').last().click(); await p4.waitForFunction(() => /我已提前繳/.test((document.getElementById('ppBox') || {}).innerText || ''));
      assert.equal(n4(), before, '全部刪除後還原'); assert.deepEqual(errs, []);
    } finally {
      await c4.close(); g.nextRequest();
      g.call('readLog_', 2026).slice(logs0).reverse().forEach(l => { try { g.nextRequest(); g.call('deleteLog_', 2026, l.row); } catch (e) {} });
      m12.set(1, 2, '').set(2, 4, '').set(2, 6, ''); g.setNow('2026-11-18T10:00:00+08:00'); g.nextRequest();
    }
  });

  await step('立即更新遇到 Google 暫時無法使用（503）：附原文與重試說明、按鈕恢復；重試時清掉舊的失敗訊息', async () => {
    await page.evaluate(() => { const b = document.getElementById('backendBar'); if (b) b.remove(); checkBackend('2000.01.01'); });
    selfUpdate503 = 1;
    await page.click('#backendBar [data-bk="update"]');
    await page.waitForFunction(() => /HTTP 503/.test(document.getElementById('bkMsg').textContent));
    const t = await page.locator('#bkMsg').innerText();
    assert.match(t, /The service is currently unavailable/, '要附上原文'); assert.match(t, /等幾分鐘再按一次/);
    assert.equal(await page.locator('#backendBar [data-bk="update"]').innerText(), '立即更新', '失敗後按鈕恢復');
    // 重試：舊訊息要先清掉（這次成功）
    oldBackend = false;
    const right = await page.evaluate(() => { document.querySelector('#backendBar [data-bk="update"]').click(); return document.getElementById('bkMsg').textContent; });
    assert.doesNotMatch(right, /HTTP 503/, '按下重試的同一刻就要清掉舊的失敗訊息');
    await page.waitForFunction(() => !document.getElementById('backendBar'));
  });

  await step('離線暫存後按「復原」：從佇列拿掉，恢復連線後也不會上傳', async () => {
    const before = ledger(), nAdd = calls.filter(c => c.method === 'add' && !c.offline).length;
    offline = true;
    for (const k of ['4', '4']) await page.click('#v-entry .keys [data-v="' + k + '"]');
    await page.click('#v-entry .submit');
    await toastHas(/目前離線，已暫存/);
    await page.click('#toast .tact');
    await toastHas(/已取消這筆暫存的記帳/);
    assert.equal(await page.locator('#v-entry .qbar').count(), 0);
    offline = false;
    assert.equal(await page.evaluate(() => S.queue.length), 0);
    assert.equal(calls.filter(c => c.method === 'add' && !c.offline).length, nAdd, '不能上傳');
    assert.equal(ledger(), before);
  });

  await step('離線暫存在設定頁刪除：今日看板的數字退回原本；看板已從後端重讀過就不再多減', async () => {
    const nums = () => page.evaluate(() => { const d = S.dash, c = d.cats.find(x => x.name === '食物'); return JSON.stringify([d.spent, d.left, d.cardSpent, d.count, d.todaySpent, d.todayLeft, c.total, c.cash, c.card, c.today || 0]); });
    const queueOne = async pay => {
      offline = true;
      await page.evaluate(p => { S.e.cat = '食物'; S.e.pay = p; S.e.custom = false; S.e.date = S.form.today; renderEntry(); }, pay);
      for (const k of ['4', '4']) await page.click('#v-entry .keys [data-v="' + k + '"]');
      await page.click('#v-entry .submit'); await page.waitForFunction(() => S.queue.length === 1);   // 不看提示文字：上一筆的提示可能還在
    };
    const del = async () => {
      await page.evaluate(() => openSettings()); await page.click('#modalBox [data-cfg="qdel"]');
      await page.waitForFunction(() => S.queue.length === 0); await page.evaluate(() => closeModal());
    };
    await page.click('nav [data-view="entry"]');
    await page.evaluate(() => call('dashboard', {}).then(d => { S.dash = d; S.dashStale = false; }));
    const n0 = await nums();
    try {
      for (const pay of ['現金', '信用卡', '一卡通']) {
        await queueOne(pay); assert.notEqual(await nums(), n0, '離線時先加在畫面上');
        await del(); assert.equal(await nums(), n0, pay + '：刪除暫存後看板退回原本');
      }
      await queueOne('現金'); offline = false;
      await page.evaluate(() => call('dashboard', {}).then(d => { S.dash = d; }));   // 看板重讀過：不含這筆暫存
      await del(); assert.equal(await nums(), n0, '重讀過的看板不能再減一次');
    } finally { offline = false; }
  });

  await step('生活備用與緊急備用金（2027/3）：建立、支付／動用、刪除還原、取消，試算表回到原樣', async () => {
    g.setNow('2027-03-10T10:00:00+08:00');
    const wb = buildWorkbook2027(g, rng(7));
    const snap27 = () => JSON.stringify([...wb.book.sheets].filter(([n]) => n !== 'App紀錄').map(([n, sh]) => [n, [...sh.cells].sort()]));
    const s0 = snap27();
    // 另開一個沒有快取的瀏覽器環境：日期以手機時鐘（2027/3/10）為準
    const ctx3 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    await ctx3.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
    const p3 = await ctx3.newPage();
    try {
      await p3.clock.setFixedTime(new Date('2027-03-10T10:00:00+08:00'));
      p3.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) consoleErrors.push(m.text()); });
      p3.on('pageerror', e => consoleErrors.push('pageerror: ' + e.message));
      p3.on('dialog', d => d.accept());
      await p3.route('**/*', handler);
      const toast3 = (re, ms = 5000) => p3.waitForFunction(r => new RegExp(r).test(document.getElementById('toast').textContent) && document.getElementById('toast').style.display !== 'none', re.source, { timeout: ms });
      await p3.goto(BASE + '/index.html');
      // 假的 2027 試算表沒有月報資料，資產頁讀不到；從資產頁點進信封頁已在 2026 的步驟測過，這裡直接開信封頁
      await p3.waitForFunction(() => typeof openEnv === 'function');
      await p3.evaluate(() => openEnv());
      await p3.locator('#v-env [data-ev="lifesetup"]').waitFor();
      await p3.screenshot({ path: join(OUT, '30-生活備用-建立前.png') });
      await p3.click('#v-env [data-ev="lifesetup"]');
      await toast3(/已建立 2027 年生活備用信封/);
      await p3.locator('#v-env [data-ev="lifepay"]').waitFor();
      g.nextRequest(); assert.equal(g.call('lifeReady_', 2027), true);
      await p3.click('#v-env [data-ev="lifepay"]');
      await p3.fill('#lpAmt', '1500');
      await p3.fill('#lpNote', '飲水機修理');
      await p3.screenshot({ path: join(OUT, '31-生活備用-支付.png') });
      await p3.click('[data-lp="ok"]');
      await toast3(/已從生活備用支付 \$1,500/);
      await p3.locator('#v-env [data-ev="lifedel"]').waitFor();
      assert.equal(Number(wb.yf.val(67, 4)), 1500, '永豐第 67 列 3 月');
      const pay = lastCall('lifePay');
      assert.equal(pay.args.amount, 1500); assert.equal(pay.args.cat, '其他'); assert.equal(pay.args.note, '飲水機修理');
      await p3.locator('#v-env [data-ev="lifedel"]').scrollIntoViewIfNeeded();
      await p3.screenshot({ path: join(OUT, '32-生活備用-支付後.png') });
      await p3.click('#v-env [data-ev="lifedel"]');
      await toast3(/已刪除紀錄/);
      await p3.locator('#v-env [data-ev="lifeundo"]').waitFor();
      assert.equal(Number(wb.yf.val(67, 4)), 0);
      await p3.click('#v-env [data-ev="lifeundo"]');
      await toast3(/已取消 2027 年生活備用信封/);
      await p3.locator('#v-env [data-ev="lifesetup"]').waitFor();
      assert.equal(snap27(), s0, '取消後 2027 試算表要回到原樣');
      // 緊急備用金：啟用 → 動用 3,000 到食物 → 調用視窗提示先用備用金 → 刪除紀錄 → 取消
      await p3.click('#v-env [data-ev="efsetup"]');
      await toast3(/已啟用 2027 年緊急備用金動用/);
      await p3.locator('#v-env [data-ev="efuse"]').waitFor();
      await p3.click('#v-env [data-ev="efuse"]');
      await p3.fill('#efAmt', '3000');
      await p3.click('[data-ef="cat"][data-v="食物"]');
      await p3.fill('#efNote', '機車大修');
      await p3.screenshot({ path: join(OUT, '33-緊急備用金-動用.png') });
      await p3.click('[data-ef="ok"]');
      await toast3(/已從緊急備用金動用 \$3,000，食物預算 \+\$3,000/);
      await p3.locator('#v-env [data-ev="efdel"]').waitFor();
      assert.equal(Number(wb.yf.val(69, 4)), 3000, '永豐第 69 列 3 月');
      const use = lastCall('efUse');
      assert.equal(use.args.amount, 3000); assert.equal(use.args.cat, '食物'); assert.ok(use.args.rid, '要帶請求編號');
      await p3.screenshot({ path: join(OUT, '34-緊急備用金-卡片.png') });
      { const k = await p3.evaluate(() => S.env.accounts.flatMap(a => a.items).find(x => x.safe > 0 && !x.life).key); await p3.click('#v-env .envrow[data-k="' + k + '"]'); }   // 精簡清單：先點開信封
      await p3.locator('#v-env [data-ev="borrow"]').first().click();
      await p3.waitForFunction(() => /建議先從緊急備用金動用/.test(document.getElementById('modalBox').innerText));
      await p3.click('[data-bw="cancel"]');
      await p3.click('#v-env [data-ev="efdel"]');
      await toast3(/已刪除紀錄/);
      await p3.locator('#v-env [data-ev="efundo"]').waitFor();
      assert.equal(Number(wb.yf.val(69, 4)), 0);
      await p3.click('#v-env [data-ev="efundo"]');
      await toast3(/已取消 2027 年緊急備用金動用/);
      await p3.locator('#v-env [data-ev="efsetup"]').waitFor();
    } finally {
      await ctx3.close();
      g.setNow('2026-11-18T10:00:00+08:00');
    }
  });

  await step('跨年信封補平（2027/1）：去年透支的信封從 0 開始、說明寫出是哪幾個；點開看得到去年透支多少；緩衝不夠就照樣顯示透支', async () => {
    g.setNow('2027-01-10T10:00:00+08:00');
    const wb = buildWorkbook2027(g, rng(11)), tw26 = g.book(2026).getSheetByName('台銀帳戶(預扣及攤平)');
    wb.book.sheet('選單').set(2, 1, '午餐').set(2, 2, '食物');   // 假的 2027 試算表補上記帳頁要讀的選單
    // 挑一個 2026、2027 都有的信封，讓它去年多花到剛好透支 900（虛構金額）
    g.nextRequest();
    const yf = () => { g.call('bumpVer_'); g.nextRequest(); return g.call('getEnvelopes_', 2027, 1).accounts.find(a => a.acct === '永豐'); };
    const it27 = yf().items.find(x => x.carry > 0 && !x.life && x.name !== '國旅專款');
    const it26 = g.call('getEnvelopes_', 2026, 12).accounts[0].items.find(x => g.call('envKeyName_', x.name) === g.call('envKeyName_', it27.name));
    const row26 = +it26.key.split(':')[1], old26 = tw26.val(row26, 2), name = it27.name;
    tw26.set(row26, 2, (Number(old26) || 0) + it27.carry + 900);
    wb.yf.set(3, 2, yf().carryTotal + 5000);   // 沒分配的錢 5,000，夠補
    g.call('bumpVer_'); g.nextRequest();
    const ctxF = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    await ctxF.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
    const pF = await ctxF.newPage();
    try {
      await pF.clock.setFixedTime(new Date('2027-01-10T10:00:00+08:00'));
      pF.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) consoleErrors.push(m.text()); });
      pF.on('pageerror', e => consoleErrors.push('pageerror: ' + e.message));
      await pF.route('**/*', handler);
      await pF.goto(BASE + '/index.html'); await pF.locator('#v-entry .submit').waitFor();
      await pF.evaluate(() => openEnv());
      const row = pF.locator('#v-env .envrow[data-k="' + it27.key + '"]'); await row.waitFor();
      const note = pF.locator('#v-env .card', { hasText: '年底各信封結轉' });
      assert.ok((await note.innerText()).includes('去年透支 $900 已由緩衝底金補平：' + name + ' $900。'), '說明寫出補了誰、補多少');
      assert.match(await note.innerText(), /2026 年底各信封結轉/);
      assert.doesNotMatch(await row.innerText(), /透支/, '補平後不再標示透支');
      await row.click();
      assert.match(await pF.locator('#v-env .envitem.open .envdet', { hasText: '去年透支' }).innerText(), /去年透支 \$900，已由緩衝底金補平/);
      assert.equal(await pF.evaluate(() => { const t = document.getElementById('toast'); return t.style.display === 'none' ? '' : t.textContent; }), '', '畫面上沒有錯誤提示');
      await note.scrollIntoViewIfNeeded();
      await pF.screenshot({ path: join(OUT, '43-跨年補平.png') });
      // 沒分配的錢只有 899：差 1 元就不補，照樣列為透支（金額帶負號）
      wb.yf.set(3, 2, yf().carryTotal + 899); g.call('bumpVer_'); g.nextRequest();
      await pF.evaluate(() => { S.env = null; openEnv(); });
      await row.waitFor();
      assert.doesNotMatch(await note.innerText(), /補平/);
      assert.match(await pF.locator('#v-env .envitem.open .envdet', { hasText: '去年結轉' }).innerText(), /去年結轉 −\$900/);
    } finally {
      tw26.set(row26, 2, old26);
      await ctxF.close();
      g.setNow('2026-11-18T10:00:00+08:00');
    }
  });

  await step('國旅周轉金（2027/10）：國旅只在信用卡出現；記國旅選旅宿 → 項目加【旅宿】；收入選國旅補助 → 不能選科目、存回國旅專款；信封頁國旅卡片顯示額度與補助；旅宿提醒每週只在第一天顯示', async () => {
    g.setNow('2027-10-20T10:00:00+08:00');
    const wb = buildWorkbook2027(g, rng(9));
    wb.inc.set(6, 1, '不休假獎金/國旅卡核銷');
    wb.book.sheet('選單').set(2, 1, '民宿').set(2, 2, '國旅專款(不扣日常預算)');   // 假的 2027 試算表補上記帳頁要讀的選單
    const ctx4 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    await ctx4.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
    const p4 = await ctx4.newPage();
    try {
      await p4.clock.setFixedTime(new Date('2027-10-20T10:00:00+08:00'));
      p4.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) consoleErrors.push(m.text()); });
      p4.on('pageerror', e => consoleErrors.push('pageerror: ' + e.message));
      p4.on('dialog', d => d.accept());
      await p4.route('**/*', handler);
      const toast4 = (re, ms = 5000) => p4.waitForFunction(r => new RegExp(r).test(document.getElementById('toast').textContent) && document.getElementById('toast').style.display !== 'none', re.source, { timeout: ms });
      await p4.goto(BASE + '/index.html'); await p4.locator('#v-entry .submit').waitFor();
      // 1) 國旅：選旅宿，項目前加【旅宿】
      await p4.click('#v-entry [data-act="pay"][data-v="信用卡"]');
      await p4.click('#v-entry [data-act="cat"][data-v="國旅"]');
      // 國旅只在信用卡出現：切到現金，國旅消失、科目換回第一個；切回信用卡再選國旅
      await p4.click('#v-entry [data-act="pay"][data-v="現金"]');
      assert.equal(await p4.locator('#v-entry [data-act="cat"][data-v="國旅"]').count(), 0, '現金看不到國旅');
      assert.notEqual(await p4.evaluate(() => S.e.cat), '國旅', '切到現金時科目換掉');
      await p4.click('#v-entry [data-act="pay"][data-v="一卡通"]');
      assert.equal(await p4.locator('#v-entry [data-act="cat"][data-v="國旅"]').count(), 0, '一卡通看不到國旅');
      await p4.click('#v-entry [data-act="pay"][data-v="信用卡"]');
      await p4.click('#v-entry [data-act="cat"][data-v="國旅"]');
      await p4.click('#v-entry [data-act="lodge"][data-v="1"]');
      await p4.evaluate(() => { S.e.custom = true; S.e.customText = '墾丁民宿'; S.e.amt = '3000'; renderEntry(); });
      await p4.screenshot({ path: join(OUT, '40-國旅-旅宿.png') });
      await p4.click('#v-entry .submit'); await toast4(/記|已/);
      g.nextRequest();
      const sh10 = g.book(2027).getSheetByName('2027年10月');
      let hit = null; for (let r = 16; r <= 40; r++) if (sh10.val(r, 14) !== '' && sh10.val(r, 14) !== undefined && /民宿/.test(String(sh10.val(r, 13)))) hit = String(sh10.val(r, 13));
      assert.equal(hit, '【旅宿】墾丁民宿', '旅宿的項目前面加【旅宿】');
      // 2) 收入：國旅補助
      const y70 = () => wb.yf.cell(70, 11), i6 = () => wb.inc.cell(6, 11), f70 = y70().f || String(y70().v);
      await p4.click('#v-entry [data-act="pay"][data-v="收入"]');
      await p4.locator('#v-entry [data-act="inctype"][data-v="國旅補助"]').waitFor();
      await p4.click('#v-entry [data-act="inctype"][data-v="國旅補助"]');
      assert.equal(await p4.locator('#v-entry [data-act="inccat"]').count(), 0, '國旅補助不能選科目');
      assert.match(await p4.locator('#v-entry').innerText(), /存回永豐國旅專款/);
      await p4.evaluate(() => { S.e.amt = '2000'; renderEntry(); });
      await p4.screenshot({ path: join(OUT, '41-國旅補助.png') });
      await p4.click('#v-entry .submit'); await toast4(/已記錄國旅補助/);
      assert.match(y70().f, /\+2000$/, '永豐國旅攤提那格加上補助'); assert.match(i6().f, /2000/, '收入表國旅卡核銷加上補助');
      const callI = calls.filter(c => c.method === 'addIncome').pop();
      assert.equal(callI.args.type, '國旅補助'); assert.equal(callI.args.cat, '', '沒有送科目');
      // 3) 信封頁國旅卡片
      await p4.evaluate(() => openEnv());
      await p4.locator('#travelCard').waitFor();
      const tc = await p4.locator('#travelCard').innerText();
      assert.match(tc, /旅宿／觀光旅遊業：已刷 \$3,000／8,000｜還剩 \$5,000/); assert.match(tc, /已拿補助 \$2,000/); assert.match(tc, /還沒拿到補助 \$1,000/);
      await p4.locator('#travelCard').screenshot({ path: join(OUT, '42-國旅專款卡片.png') });
      // 信封清單不再重複列國旅專款（上方已有專屬卡片），信封合計註明含國旅
      const envTxt = await p4.locator('#v-env').innerText();
      assert.equal(await p4.locator('#v-env .envlist .envrow', { hasText: '國旅專款' }).count(), 0, '永豐清單沒有國旅那列');
      assert.match(envTxt, /含國旅專款，見上方/);
      // 4) 每週提醒：同一週的第一天顯示；同一週的其他天不顯示；下一週又顯示
      const wt = await p4.evaluate(() => {
        const L = [{ weekly: 'travel-lodge', text: 'x' }, { text: 'y' }];
        localStorage.removeItem('kakeiboTipWeek');
        const a = weeklyTips(L).length, b = weeklyTips(L).length;   // 同一天：兩次都顯示
        const s0 = JSON.parse(localStorage.getItem('kakeiboTipWeek')); s0['travel-lodge'].day = 'other'; localStorage.setItem('kakeiboTipWeek', JSON.stringify(s0));
        const c = weeklyTips(L).length;   // 同一週的另一天：不顯示
        s0['travel-lodge'].wk = 'old'; localStorage.setItem('kakeiboTipWeek', JSON.stringify(s0));
        const d = weeklyTips(L).length;   // 新的一週：又顯示
        return [a, b, c, d];
      });
      assert.deepEqual(wt, [2, 2, 1, 2]);
    } finally { await ctx4.close(); }
  });

  await step('資金提醒（App提醒表）：今日頁依日期分組、今天標「今天」；打勾寫回 I 欄、取消清空；改實際金額寫回 D 欄；公式列不能改；全部完成收起；表外日期不顯示', async () => {
    // 假資料（金額是編的）：兩段、四個步驟，其中一列 D 是公式（不能在 App 改）
    const sh = g.book(2026).sheet('App提醒');
    g.get('REMIND_HEAD').forEach((h, i) => sh.set(1, i + 1, h));
    sh.set(2, 1, '2026-12-18').set(2, 2, '甲收入入帳').set(2, 3, '留在日常戶').set(2, 4, 1100).set(2, 5, '假備註一');
    sh.set(3, 1, '2026-12-18').set(3, 2, '甲收入入帳').set(3, 3, '轉到儲蓄').set(3, 4, 2200);
    sh.set(4, 1, '2026-12-24').set(4, 2, '乙收入入帳').set(4, 3, '繳卡費').set(4, 4, 3300).set(4, 6, '是');
    sh.put(5, 1, { v: '2026-12-24', f: '' }); sh.set(5, 2, '乙收入入帳').set(5, 3, '剩下的轉儲蓄').put(5, 4, { v: 4400, f: '=9999-D4' }); sh.set(5, 6, '是').set(5, 5, '合計說明');
    sh.set(6, 1, '2027-03-01').set(6, 3, '太晚的提醒，不顯示').set(6, 4, 5500);
    g.setNow('2026-12-18T10:00:00+08:00');
    const c5 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    await c5.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
    const p5 = await c5.newPage(); await p5.route('**/*', handler); p5.on('dialog', d => d.accept());
    p5.on('pageerror', e => consoleErrors.push('pageerror: ' + e.message));
    try {
      await p5.goto(BASE + '/index.html'); await p5.locator('#v-entry .submit').waitFor();
      await p5.click('nav [data-view="today"]'); await p5.locator('#remindCard').waitFor();
      const card = p5.locator('#remindCard');
      let t = await card.innerText();
      assert.match(t, /資金提醒/); assert.match(t, /0／4 完成/);
      assert.match(t, /12\/18｜甲收入入帳\s*今天/); assert.match(t, /12\/24｜乙收入入帳\s*還沒到/);
      assert.match(t, /留在日常戶\s*\$1,100/); assert.match(t, /假備註一/); assert.match(t, /剩下的轉儲蓄\s*\$4,400/); assert.match(t, /合計說明/);
      assert.doesNotMatch(t, /太晚的提醒/);
      assert.equal(await card.locator('[data-remindamt]').count(), 1, '只有 F 欄「是」且不是公式的那列能改金額');
      const small = await p5.evaluate(() => [...document.querySelectorAll('#remindCard label, #remindCard button, #remindCard input.f')].filter(b => b.getBoundingClientRect().height < 44).map(b => b.textContent || b.className));
      assert.deepEqual(small, [], '觸控區至少 44px');
      // 打勾 → 寫回 I 欄、送出的請求正確
      await card.locator('[data-remind="2026:2"]').check();
      await p5.waitForFunction(() => /1／4 完成/.test(document.getElementById('remindCard').innerText));
      assert.equal(sh.val(2, 9), '2026-12-18');
      assert.deepEqual(calls.filter(c => c.method === 'remindDone').pop().args, { y: 2026, row: 2, done: true });
      await card.locator('[data-remind="2026:3"]').check();
      await p5.waitForFunction(() => /2／4 完成/.test(document.getElementById('remindCard').innerText));
      assert.match(await card.innerText(), /12\/18｜甲收入入帳\s*✓ 完成/);
      await card.screenshot({ path: join(OUT, '50-資金提醒.png') });
      // 改實際金額 → 寫回 D 欄，舊值在備註
      await p5.fill('[data-remindamt="2026:4"]', '3500'); await p5.locator('[data-remindamt="2026:4"]').dispatchEvent('change');
      await p5.waitForFunction(() => /繳卡費\s*\$3,500/.test(document.getElementById('remindCard').innerText));
      assert.equal(sh.val(4, 4), 3500); assert.match(sh.notes.get('4,4'), /原本是 3300/);
      // 不合法金額：不送出
      const nAmt = calls.filter(c => c.method === 'remindAmt').length;
      await p5.fill('[data-remindamt="2026:4"]', 'abc'); await p5.locator('[data-remindamt="2026:4"]').dispatchEvent('change');
      assert.equal(calls.filter(c => c.method === 'remindAmt').length, nAmt); assert.equal(await p5.inputValue('[data-remindamt="2026:4"]'), '3500');
      // 重新整理：狀態來自試算表
      await p5.reload(); await p5.locator('#v-entry .submit').waitFor();
      await p5.click('nav [data-view="today"]'); await p5.locator('#remindCard').waitFor();
      assert.match(await card.innerText(), /2／4 完成/);
      // 取消打勾 → I 欄清空
      await card.locator('[data-remind="2026:2"]').uncheck();
      await p5.waitForFunction(() => /1／4 完成/.test(document.getElementById('remindCard').innerText));
      assert.equal(sh.val(2, 9), '');
      // 離線時打勾失敗：畫回原本狀態、試算表不變
      offline = true;
      await card.locator('[data-remind="2026:2"]').check();
      await p5.waitForFunction(() => !document.querySelector('[data-remind="2026:2"]').checked && !document.querySelector('[data-remind="2026:2"]').disabled);
      offline = false;
      assert.equal(sh.val(2, 9), '');
      // 全部勾完 → 收起成一行，可再查看
      for (const r of [2, 4]) { await card.locator('[data-remind="2026:' + r + '"]').check(); await p5.waitForFunction(r => document.querySelector('[data-remind="2026:' + r + '"]') && !document.querySelector('[data-remind="2026:' + r + '"]').disabled, r); }
      await card.locator('[data-remind="2026:5"]').click();   // 勾完最後一項卡片立刻收起，checkbox 會消失，所以用 click
      await p5.waitForFunction(() => /資金提醒都完成了/.test(document.getElementById('remindCard').innerText));
      await card.locator('[data-act="remindopen"]').click(); assert.match(await card.innerText(), /4／4 完成/);
      await card.locator('[data-act="remindclose"]').click(); assert.match(await card.innerText(), /都完成了/);
    } finally {
      await c5.close();
      g.book(2026).sheets.delete('App提醒');   // 不影響之後的步驟
      g.setNow('2026-11-18T10:00:00+08:00');
    }
  });

  await step('離線佇列：後端拒絕的那筆移到失敗清單、其他照常上傳；設定頁可重試／刪除；Google 端暫時錯誤會暫存', async () => {
    await page.click('nav [data-view="entry"]'); await page.locator('#v-entry .submit').waitFor();
    g.nextRequest(); const n0 = g.call('readLedgerRaw_', 2026, 11).length;
    await page.evaluate(() => {   // 兩筆離線暫存：第一筆科目不存在（後端會拒絕），第二筆正常
      S.queue.push({ method: 'add', args: { date: '2026-11-12', cat: '不存在的科目', item: '壞掉的', amount: 11, pay: '現金', rid: 'q-bad-1' }, t: Date.now() });
      S.queue.push({ method: 'add', args: { date: '2026-11-12', cat: '食物', item: '正常的', amount: 22, pay: '現金', rid: 'q-ok-1' }, t: Date.now() });
      lsSet('kakeiboQueue', S.queue); flushQueue(true);
    });
    await page.waitForFunction(() => S.queue.length === 0 && S.queueFailed.length === 1 && !S.flushing);
    g.nextRequest(); const rows = g.call('readLedgerRaw_', 2026, 11);
    assert.equal(rows.length, n0 + 1, '正常那筆照常上傳，不被前面失敗的卡住');
    assert.ok(rows.some(r => r.item === '正常的') && !rows.some(r => r.item === '壞掉的'));
    assert.match(await page.locator('#v-entry .qbar').innerText(), /1 筆暫存上傳失敗/);
    await page.click('#v-entry [data-act="qfailed"]'); await page.locator('#modalBox [data-cfg="fretry"]').waitFor();
    assert.match(await page.locator('#modalBox').innerText(), /上傳失敗：科目錯誤/, '寫出後端拒絕的原因');
    await shot('49-離線暫存失敗清單');
    await page.click('#modalBox [data-cfg="fretry"]');                       // 重試：還是被拒絕，回到失敗清單
    await page.waitForFunction(() => S.queueFailed.length === 1 && S.queue.length === 0 && !S.flushing);
    await page.evaluate(() => openSettings()); await page.click('#modalBox [data-cfg="fdel"]');
    await page.waitForFunction(() => S.queueFailed.length === 0);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('kakeiboQueueFailed')).length), 0, '刪除後本機也清掉');
    await page.evaluate(() => closeModal());
    // Google 端暫時錯誤（回應不是資料）：當成連線問題暫存，不是直接報錯
    htmlOnce = 'add'; htmlLeft = 1;
    for (const k of ['4', '4']) await page.click('#v-entry .keys [data-v="' + k + '"]');
    await page.click('#v-entry .submit');
    await toastHas(/目前離線，已暫存/);
    assert.equal(await page.evaluate(() => S.queue.length), 1);
    await page.evaluate(() => flushQueue(true)); await page.waitForFunction(() => S.queue.length === 0 && !S.flushing);
    // 後端拒絕的錯誤不暫存：直接顯示原因
    assert.equal(await page.evaluate(() => isNetErr(Object.assign(new Error('連線失敗 Failed timeout'), { kind: 'backend' }))), false, '後端回的錯誤就算文字有 Failed、timeout 也不暫存');
    assert.equal(await page.evaluate(() => isNetErr(Object.assign(new Error('x'), { kind: 'transient' }))), true);
  });

  await step('背景更新不清掉正在打的備註；彈出視窗有對話框角色、Esc 關閉、焦點回到原按鈕', async () => {
    await page.click('nav [data-view="entry"]'); await page.locator('#v-entry .submit').waitFor();
    let release, done; const gate = new Promise(r => { release = r; }), finished = new Promise(r => { done = r; });
    holdNext = { method: 'dashboard', gate, done };                         // 記完一筆後的背景更新先擋住
    for (const k of ['5']) await page.click('#v-entry .keys [data-v="' + k + '"]');
    await page.click('#v-entry .submit'); await toastHas(/已記錄/);
    if (await page.locator('#v-entry [data-act="noteopen"]').count()) await page.click('#v-entry [data-act="noteopen"]');
    await page.fill('#note', '正在打的字');                                  // 背景更新還沒回來時，接著打下一筆的備註
    release(); await finished; await page.evaluate(() => new Promise(r => setTimeout(r, 0)));
    await page.waitForFunction(() => !S.dashStale);
    assert.equal(await page.inputValue('#note'), '正在打的字', '背景更新回來後，正在打的字還在');
    await page.fill('#note', '');
    // 彈出視窗
    await page.click('nav [data-view="today"]'); await page.locator('#v-today [data-act="cfg"]').waitFor();
    await page.click('#v-today [data-act="cfg"]'); await page.locator('#modalBox [data-cfg="close"]').waitFor();
    assert.equal(await page.getAttribute('#modalBox', 'role'), 'dialog'); assert.equal(await page.getAttribute('#modalBox', 'aria-modal'), 'true');
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'modalBox', '打開時焦點移進視窗');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.getElementById('modal').style.display === 'none');
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.dataset.act), 'cfg', '關閉後焦點回到原本的按鈕');
    await page.click('nav [data-view="entry"]');
  });

  await step('紀錄頁搜尋：注音選字中不重畫（不打斷選字）、英文不分大小寫', async () => {
    g.nextRequest(); g.call('addEntry_', { date: '2026-11-09', cat: '其他', item: 'Claude 訂閱', amount: 690, pay: '信用卡' });
    await page.evaluate(() => { S.recCache = {}; S.recLogs = {}; });
    await page.click('nav [data-view="records"]'); await page.locator('#recSearch').waitFor();
    await page.evaluate(() => { S.recCache = {}; }); await page.click('#v-records [data-act="rc-prev"]'); await page.click('#v-records [data-act="rc-next"]');
    await page.locator('#recSearch').waitFor();
    const before = await page.evaluate(() => { const s = document.getElementById('recSearch'); s.dataset.mark = 'same'; s.dispatchEvent(new CompositionEvent('compositionstart')); s.value = 'ㄓ'; s.dispatchEvent(new Event('input')); return !!s._t; });
    assert.equal(before, false, '選字中不排重畫');
    assert.equal(await page.evaluate(() => document.getElementById('recSearch').dataset.mark), 'same', '輸入框沒有被換掉');
    await page.evaluate(() => { const s = document.getElementById('recSearch'); s.value = 'claude'; s.dispatchEvent(new CompositionEvent('compositionend')); });
    await page.waitForFunction(() => !document.getElementById('recSearch').dataset.mark && /Claude 訂閱/.test(document.getElementById('v-records').innerText));
    assert.match(await page.locator('#v-records .rsum').innerText(), /符合 \d+ 筆/, '打小寫 claude 也找得到 Claude');
    await page.click('#v-records [data-act="rclear"]'); await page.click('nav [data-view="entry"]');
  });

  await step('固定訂閱：儲存失敗時保留已輸入的名稱和金額', async () => {
    await page.evaluate(() => openSubs({ y: 2026, m: 12 }));
    await page.waitForFunction(() => !!S.subs && S.subs.m === 12 && !document.getElementById('v-subs').classList.contains('dim'));
    await page.click('#v-subs [data-sb="add"]'); await page.locator('#sbName').waitFor();
    await page.fill('#sbName', '測試保留'); await page.fill('#sbAmt', '321');
    htmlOnce = 'saveSub'; htmlLeft = 1;                                    // 這次儲存失敗（Google 暫時錯誤）
    await page.click('[data-se="save"]');
    await page.waitForFunction(() => /後端回應的不是資料/.test(document.getElementById('modalBox').innerText));
    assert.equal(await page.inputValue('#sbName'), '測試保留'); assert.equal(await page.inputValue('#sbAmt'), '321');
    await page.evaluate(() => closeModal()); await page.click('nav [data-view="entry"]');
  });

  await step('離線也能從桌面打開（Service Worker）：開過一次後切成離線，重新整理仍然打得開；清除暫存會移除它', async () => {
    const c2 = await browser.newContext({ viewport: { width: 402, height: 874 }, serviceWorkers: 'allow' });
    await c2.addInitScript(u => { try { localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'test-token' })); } catch (e) {} }, GAS_URL);
    await c2.route('**/*', handler);
    const p2 = await c2.newPage();
    try {
      await p2.goto(BASE + '/index.html'); await p2.locator('#v-entry .submit').waitFor();
      await p2.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller || false, null, { timeout: 15000 }).catch(async () => { await p2.reload(); await p2.waitForFunction(() => !!navigator.serviceWorker.controller); });
      await c2.setOffline(true);
      await p2.reload(); await p2.locator('#v-entry .keys').waitFor();          // 沒網路也載得進 App 畫面
      assert.equal(await p2.evaluate(() => navigator.onLine), false);
      // 沒快取到的 car.html：顯示離線說明，不能拿記帳頁充數
      await p2.evaluate(() => caches.keys().then(ks => Promise.all(ks.map(k => caches.open(k).then(c => c.delete(new URL('./car.html', location.href).pathname))))));
      await p2.goto(BASE + '/car.html');
      assert.match(await p2.locator('body').innerText(), /目前離線/); assert.equal(await p2.locator('#v-entry').count(), 0);
      await p2.goto(BASE + '/index.html'); await p2.locator('#v-entry .keys').waitFor();
      await c2.setOffline(false);
      await p2.evaluate(() => clearOfflineShell());
      assert.equal(await p2.evaluate(() => navigator.serviceWorker.getRegistrations().then(r => r.length)), 0, '清除暫存後沒有 Service Worker');
      assert.equal(await p2.evaluate(() => caches.keys().then(k => k.length)), 0, '快取也清掉');
    } finally { await c2.close(); }
  });

  await step('小修正：金額 2.3.4 不合法、每週提醒用 App 的日期（不看手機時區）', async () => {
    const r = await page.evaluate(() => {
      const bad = evalExpr('2.3.4'), ok = evalExpr('1.5+2'), dot = evalExpr('.5*4');
      const keep = S.form.today; localStorage.removeItem('kakeiboTipWeek');
      S.form.today = '2026-12-24';   // 星期四 → 這週一是 12/21
      weeklyTips([{ weekly: 'x', text: 't' }]);
      const wk = JSON.parse(localStorage.getItem('kakeiboTipWeek')).x;
      S.form.today = keep; localStorage.removeItem('kakeiboTipWeek');
      return { bad, ok, dot, wk };
    });
    assert.ok(Number.isNaN(r.bad), '2.3.4 不是數字'); assert.equal(r.ok, 3.5); assert.equal(r.dot, 2);
    assert.deepEqual(r.wk, { wk: '2026-12-21', day: '2026-12-24' }, '每週提醒照 App 的日期算週一');
  });

  await step('沒有任何對外連線、console 沒有錯誤', async () => {
    assert.deepEqual(external, []);
    assert.deepEqual(consoleErrors, []);
  });
} finally {
  await browser.close();
  server.kill();
}
console.log(results.join('\n'));
console.log('\n截圖：' + OUT);
console.log(failed ? '\n' + failed + ' 項未通過' : '\n全部通過');
process.exit(failed ? 1 : 0);
