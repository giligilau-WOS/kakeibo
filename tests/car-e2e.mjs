// 購車評估 car.html 流程測試（Playwright）：假後端攔截 POST，資料全是虛構數字，不連正式網址。
// 用法：node tests/car-e2e.mjs
// 涵蓋：沒連線設定→輸入網址（含 ?k=）連線；正常讀取；沒有個人參數；後端舊版；密碼錯但有快取；手機深色。
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
const require = createRequire(import.meta.url);
const path = { join };
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = require('playwright');
// 分四段平行跑（每段各開瀏覽器，內容互不相干）：不帶 CAR_PART 時自己開四個子行程，全部跑完才算數；CAR_PART=1～4 只跑那一段
const PART = +process.env.CAR_PART || 0, on = n => PART === n;
if (!PART) {
  const { spawn } = await import('node:child_process');
  const res = await Promise.all([1, 2, 3, 4].map(n => new Promise(done => {
    const c = spawn(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, CAR_PART: String(n) } }); let out = '';
    c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; });
    c.on('close', code => done({ n, code, out }));
  })));
  for (const x of res) console.log(`── 第 ${x.n} 段（結束碼 ${x.code}）\n${x.out.trim()}`);
  const bad = res.filter(x => x.code !== 0 || !/✔/.test(x.out));   // 整段沒跑到也算失敗
  console.log(bad.length ? `第 ${bad.map(x => x.n).join('、')} 段失敗` : '全部通過');
  process.exit(bad.length ? 1 : 0);
}
let failed = 0;
const expect = (ok, what) => { if (!ok) { failed++; console.log('✘ ' + what); } else console.log('✔ ' + what); };
// 假試算表：數字全部虛構（repo 是公開的，絕對不能用家裡真實的收入、預算、餘額）。
// 日常平衡金、永豐回補由下面的虛構收入與預算推算，和試算表的機制一致：
// 2 月獎金結餘扣掉緊急備用金與元大存入後轉進日常平衡金，其他月份的不足額由日常平衡金回補。
const f = n => typeof n === 'number' ? Math.round(n).toLocaleString('en-US') : n;
const R12 = v => Array(12).fill(v);
const GEMINI = 650;   // 和下面 PROFILE.gemini 一致（試算表的訂閱列已扣掉 2027 年 1～11 月的月費）
const B = {
  pay: 60000, yearEnd: 110000, merit: 130000, travel: 10000, init: 50,
  budget27: [25000, 50000, 25000, 25500, 25000, 25000, 28000, 28000, 25000, 25000, 25000, 25000],
  march: { 奉獻: 6000, 食物: 9000, 教育: 500, 油料: 3000, 娛樂: 1500, 其他: 5000 },
  tw: 20000, tax: [18500, 18000, 18000, 18000, 18000, 18000, 30000, 18000, 18000, 18000, 18000, 18000],
  subs: [3000, 3000, 3000, 3000, 3000, 3000, 3000, 3000, 3000, 3000, 3000, 3500],
  post: 2000, dca: 2000, ef: 40000, etf: 20000, carMaint: 9600,
  envOpen: 30000, envDeposit: 22000, bills: [6000, 20000, 6000, 30000, 25000, 15000, 12000, 22000, 8000, 16000, 18000, 7000],
  float27: [44000, 40000, 50000, 35000, 25000, 20000, 35000, 25000, 30000, 30000, 25000, 41000]   // 12 月比期初多 11,000：扣掉 2028 起不再存的國旅攤提（9,600）後，信封每年仍略增，不會逐年變負（真實試算表也是）
};
function fixtures(mut = {}) {
  const ye = R12(0), mr = R12(0), tr = R12(0), init = R12(0), ef = R12(0), etf = R12(0);
  ye[1] = B.yearEnd; mr[1] = B.merit; tr[6] = B.travel; init[0] = B.init; ef[1] = B.ef; etf[1] = B.etf;
  const pay = R12(B.pay);
  const fixed = B.tax.map((t, i) => B.tw + t + B.subs[i] + B.post + B.dca);
  const net = pay.map((p, i) => p + ye[i] + mr[i] + tr[i] + init[i] - B.budget27[i] - fixed[i]);
  const refill = net.map((n, i) => i === 1 ? 0 : -n);
  const pool = []; net.reduce((bal, n, i) => (pool[i] = bal + (i === 1 ? n - ef[i] - etf[i] : 0) - refill[i]), 0);
  if (net.some((n, i) => i !== 1 && n >= 0) || pool.slice(1).some(v => v < 0)) throw new Error('假資料設計錯誤：非 2 月要是赤字、日常平衡金 2 月起不能為負');
  const res = fixed.map((x, i) => x + ef[i]);
  const row = (a, b, arr, tot) => [a, b, ...arr.map(f), f(tot == null ? arr.reduce((x, y) => x + y, 0) : tot)];
  let total = [
    ['標題'], ['類別', '項目', '1月'],
    row('支出', '每月日常支出（…）', B.budget27), row('支出', '【剛性預留】台銀_房貸', R12(B.tw)), row('支出', '【平滑中心】永豐_稅保', B.tax),
    row('支出', '聯邦卡費(固定數位訂閱)', B.subs), row('分配帳戶', '【定海神針】郵局公教優存', R12(B.post)), row('分配帳戶', '【緊急備用金】永豐_緊急備用金定存鎖入', ef), row('① 緊急備用金', '★ 永豐緊急備用金_線上定存鎖定 (目標 100,000)', ef),
    row('分配帳戶', '【定期定額】永豐_0050定期定額', R12(B.dca)), row('分配帳戶', '【資產增值】元大_ETF投資存入', etf), row('　其中', '永豐回補日常戶（自動）', refill),
    row('②', '預扣預留合計（…）', res), row('明細頁對帳', '永豐稅保專款餘額（…）', B.float27), ['總驗算', '★ 本月驗算結果（…）', ...R12('✅ 通過'), '✅ 全年通過']
  ];
  const inc12 = (a, arr) => [a, ...arr.map(f), f(arr.reduce((x, y) => x + y, 0))];
  const tot = pay.map((p, i) => p + ye[i] + mr[i] + tr[i] + init[i] + refill[i]);
  let income = [['項目', '1月'], inc12('總計', tot), inc12('薪資', pay), inc12('年終獎金', ye), inc12('考績獎金', mr), inc12('不休假獎金/國旅卡核銷', tr), inc12('其他(永豐回補：…)', refill), inc12('上年度結餘轉入', init)];
  const yf = [['標題'], inc12('【A. 活存清算區】期初（…）', [B.envOpen, ...Array(11).fill(0)]), inc12('(+) 本月平滑中心與0050存入(…)', [B.envDeposit, ...Array(11).fill(20000)]),
    ['【實際支出明細 (…)】', '1月'], inc12('某保險', B.bills), inc12('0050定期定額扣款（…）', R12(B.dca)), inc12('(=) 日常平衡金餘額（…）', pool),
    // 車子的稅與車險（虛構金額；放在支出明細區外，不影響信封核對）
    inc12('大白牌照稅', [0, 0, 0, 3000, ...Array(8).fill(0)]), inc12('大白汽車燃料費', [...Array(6).fill(0), 3000, ...Array(5).fill(0)]),
    inc12('小白牌照稅', [0, 0, 0, 2000, ...Array(8).fill(0)]), inc12('小白汽車燃料費', [...Array(6).fill(0), 2000, ...Array(5).fill(0)]),
    inc12('車險(年繳)', [0, 0, 0, 12000, ...Array(8).fill(0)]), inc12('雙車定期保養維修(4月/10月)', [0, 0, 0, B.carMaint / 2, 0, 0, 0, 0, 0, B.carMaint / 2, 0, 0]),
    // 國旅專款（虛構）：第一年 1～8 月補存、9～12 月預存明年；每年撥出一次
    inc12('【專款】旅遊專款撥出（…）', [...Array(7).fill(0), 7200, ...Array(4).fill(0)]), inc12('【專款】國旅專款攤提（…）', [...Array(8).fill(900), ...Array(4).fill(600)])];
  if (B.envOpen + B.envDeposit - B.dca - B.bills[0] !== B.float27[0]) throw new Error('假資料設計錯誤：信封 1 月對不上');
  const cats = Object.keys(B.march);
  const march = [['支出項目', ...cats, '總計'], ['預算', ...cats.map(k => f(B.march[k])), f(cats.reduce((t, k) => t + B.march[k], 0))]];
  const led = m => [
    [`2026-${String(m).padStart(2, '0')}-01`, '食物', '舊帳轉入', '12,000', '現金', '現金'],
    [`2026-${String(m).padStart(2, '0')}-02`, '奉獻', '舊帳轉入', '6,000', '現金', '現金'],
    [`2026-${String(m).padStart(2, '0')}-03`, '油料', '加油', '4,400', '卡', '聯邦信用卡'],
    [`2026-${String(m).padStart(2, '0')}-04`, '其他', '某大筆', '5,000', '卡', '聯邦信用卡'],
    [`2026-${String(m).padStart(2, '0')}-05`, '其他', '日用', '6,500', '現金', '現金'],
    [`2026-${String(m).padStart(2, '0')}-06`, '娛樂', 'YouTube Premium', '630', '卡', '聯邦信用卡'],
    [`2026-${String(m).padStart(2, '0')}-07`, '其他', '重複', '700', '卡', '聯邦信用卡'],
    [`2026-${String(m).padStart(2, '0')}-07`, '其他', '重複：', '700', '卡', '聯邦信用卡'],
    [`2026-${String(m).padStart(2, '0')}-08`, '國旅專款(不扣日常預算)', '民宿', '9,000', '卡', '聯邦信用卡']
  ];
  const subs = [['【聯邦信用卡帳單…】'], ['項目 / 月份', '1月'], ['① 聯邦固定數位訂閱小計(月初預扣)', ...R12('0')],
    ['   ├─ 影音訂閱甲', ...R12('300')], ['   ├─ 雲端空間乙', ...R12('100')], ['   ├─ Gemini 某方案', ...Array(11).fill('0'), String(GEMINI)],
    ['   ├─ 年繳服務丙', ...Array(9).fill('0'), '1,200', '0', '0'], ['   └─ PCHOME 分期（某期）', '1,500', '1,500', '1,500', ...Array(9).fill('0')],
    ['【自動連動：各月非固定刷卡】']];
  const POST0 = 5000;   // 虛構的郵局優存期初
  const postT = [['【某說明】'], [], ['月份', ...Array.from({ length: 12 }, (_, i) => `${i + 1}月`), '全年總計'],
    ['上期結餘', ...Array.from({ length: 12 }, (_, i) => f(POST0 + B.post * i))], ['(+) 本期存入', ...R12(f(B.post))], ['(-) 本期支出', ...R12('0')],
    ['(=) 期末累計結餘', ...Array.from({ length: 12 }, (_, i) => f(POST0 + B.post * (i + 1)))]];
  const map = { '郵局優存帳戶!A1:O12': postT, '卡費!A1:N20': subs, '總表!A1:O60': total, '收入!A1:O15': income, '永豐銀行準備金定期定額!A1:O70': yf, '2027年3月!A6:H8': march };
  for (let m = 7; m <= 11; m++) map[`2026年${m}月!K16:P515`] = led(m);
  if (mut.fn) mut.fn(map);
  return map;
}
const URL0 = 'https://script.google.com/macros/s/FAKE/exec';
const PROFILE = { gross1: 0, net1: 0, gross2: 72000, net2: 64000, backpay: 15000, yetiSale: 70000, efTarget: 100000, efLock: 50000, pchome: 1200, gemini: GEMINI, subsCutAmt: 500, subsCutText: '假訂閱',
  carDisc: 8000, ins1: 20000, ins2: 15000, whiteMonthly: 1200, maint: 6000, yetiEnv: 4000, yetiRefund: 1000, savedAt: '2026-12-03T00:00:00Z' };   // 車價欄位也是虛構
function carData(profile) {
  const fx = fixtures();
  return { backend: 'x', at: '2026-12-03T01:00:00Z', profile, total: fx['總表!A1:O60'], income: fx['收入!A1:O15'], yongfeng: fx['永豐銀行準備金定期定額!A1:O70'], march: fx['2027年3月!A6:H8'],
    months: [7, 8, 9, 10, 11].map(m => ({ m, values: fx[`2026年${m}月!K16:P515`] })), subs: fx['卡費!A1:N20'], post: fx['郵局優存帳戶!A1:O12'],
    plan27: B.budget27.slice() };   // 真的後端一定會給各月計畫（月表 H8）；測「讀不到」時再拿掉
}
// 談價小卡的底線要按住才看得到：真的用滑鼠按住再讀文字
const holdText = async pg => { await pg.hover('#ngHold'); await pg.mouse.down(); const t = await pg.evaluate(() => document.getElementById('ngCard').innerText); await pg.mouse.up(); return t; };
// 頁面的「今天」一律固定：交車時程、資料幾天前都看今天的日期，不固定的話過幾週測試會自己變紅（計時器照常跑）
const TODAY = Date.parse('2026-12-10T04:00:00Z');
async function page(b, { cfg = true, handler, w = 1300, scheme = 'light', cache, cash = 9000000, base = 'file://' + root } = {}) {   // cash：看板外能付頭期的錢（預設夠付；null＝沒填）
  const ctx = await b.newContext({ viewport: { width: w, height: 900 }, colorScheme: scheme });
  const pg = await ctx.newPage(); const errs = []; const calls = []; await pg.clock.setFixedTime(TODAY);
  pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => { if (m.type() === 'error' && !/chart\.umd\.js|ERR_FAILED/.test(m.text() + (m.location().url || ''))) errs.push(m.text()); });
  await pg.route('**/chart.umd.js', r => r.abort());   // 測試不連 CDN；頁面在沒有 Chart.js 時會略過圖表
  await pg.route('https://fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
  await pg.route(URL0, async r => { const body = JSON.parse(r.request().postData()); calls.push(body); const out = await handler(body); await r.fulfill({ contentType: 'application/json', body: JSON.stringify(out), headers: { 'access-control-allow-origin': '*' } }); });
  await pg.addInitScript(([cfg, url, cache]) => { if (cfg) localStorage.setItem('kakeiboCfg', JSON.stringify({ url, k: 'pw' })); if (cache) localStorage.setItem('kakeiboCarCache', JSON.stringify(cache)); }, [cfg, URL0, cache || null]);
  if (cash != null) await pg.addInitScript(v => { if (localStorage.getItem('kakeiboCarCash') === null && !sessionStorage.getItem('cashSet')) { localStorage.setItem('kakeiboCarCash', v); sessionStorage.setItem('cashSet', 1); } }, String(cash));
  await pg.goto(base + '/car.html'); await pg.waitForTimeout(1500);
  return { pg, errs, calls };
}
// 三類計數全數相符時的文字：試算表比對 a/a・重算 b/b（提醒另外列，不算通過）
const VF_ALL = /^試算表比對 ([1-9]\d*)\/\1・重算 ([1-9]\d*)\/\2(?!\d)/;
const st = pg => pg.evaluate(() => ({ gate: document.getElementById('gate').hidden ? '' : document.getElementById('gateT').textContent + '｜' + document.getElementById('gateS').textContent,
  src: document.getElementById('srcText').innerText.replace(/\s+/g, ' '), badge: document.getElementById('verifyBadge').textContent, head: document.getElementById('cHead').textContent, inc: document.getElementById('incMode').value }));
(async () => {
  const b = await chromium.launch();
  { const nc = b.newContext.bind(b); b.newContext = (o = {}) => nc(Object.assign({ serviceWorkers: 'block' }, o)); }   // 預設擋 Service Worker：避免它接手請求、繞過假後端（只有專門測離線開啟的步驟會打開）
  const ok = p => async body => body.method === 'carData' ? { ok: true, data: carData(p) } : body.method === 'version' ? { ok: true, data: { backend: 'x' } } : body.method === 'carProfile' ? { ok: true, data: Object.assign({}, body.args, { savedAt: 'now' }) } : { ok: false, error: '未知的功能：' + body.method };

  let r;
  if (on(1)) {
  r = await page(b, { cfg: false, handler: ok(PROFILE) });
  { const s = await st(r.pg); expect(/還沒連線/.test(s.gate) && !r.errs.length, '沒連線設定：顯示連線畫面、沒有錯誤'); }
  await r.pg.click('#gateB button'); await r.pg.fill('#cfgUrl', URL0 + '?k=pw'); await r.pg.fill('#cfgKey', ''); await r.pg.click('#cfgSave'); await r.pg.waitForTimeout(1200);
  { const s = await st(r.pg), cfg = JSON.parse(await r.pg.evaluate(() => localStorage.getItem('kakeiboCfg'))); expect(!s.gate && cfg.k === 'pw' && !/\?k=/.test(cfg.url) && r.calls.map(c => c.method).join() === 'version,carData', '貼上含 ?k= 的網址：拆出密碼、存進 kakeiboCfg、讀到資料'); }
  await r.pg.context().close();

  r = await page(b, { handler: ok(PROFILE) });
  { const s = await st(r.pg); expect(!s.gate && /家計簿試算表/.test(s.src) && VF_ALL.test(s.badge) && /^買 CQ373/.test(s.head) && s.inc === 's1' && !r.errs.length, '正常讀取：有結論、帳目核對通過、保守用試算表收入'); }
    for (const t of ['cars', 'trend', 'ledger']) { await r.pg.click('#tabbtn-' + t); await r.pg.waitForTimeout(300); }
  { // 逐月明細的緊急預備金區塊：存入、動用、水位放在一起，水位＝上月＋本月進出
    await r.pg.click('#ledgerSubTabs [data-sub="monthly"]'); await r.pg.waitForTimeout(200);
    const t = await r.pg.evaluate(() => {
      const rows = [...document.querySelectorAll('#detailTable tr')].map(tr => [...tr.cells].map(c => c.textContent.trim()));
      const n = v => v === '—' || v === '' ? 0 : Number(v.replace(/[,%]/g, ''));
      const head = rows.findIndex(x => /^永豐緊急備用金（第一層/.test(x[0]));
      const get = name => rows.slice(head).find(x => x[0].startsWith(name));
      const lv = get('月底水位'), flows = ['年終存入', '退稅／賣車款補備用金', '多的錢補入', '動用補日常'].map(get).filter(Boolean);
      let ok = head >= 0 && !!lv && !!get('達成率');
      const ef = state.lastR.rows.filter(x => x.y === 2027);
      for (let m = 0; m < 12 && ok; m++) {
        const prev = m ? n(lv[m]) : 0;   // 永豐 2027 年從 0 開始
        const move = flows.reduce((t, f) => t + n(f[m + 1]), 0);
        ok = n(lv[m + 1]) === Math.round(prev + move) && n(lv[m + 1]) === Math.round(ef[m].ef) && n(get('郵局公教優存累計')[m + 1]) === Math.round(ef[m].postBal) && n(get('廣義緊急預備金')[m + 1]) === Math.round(ef[m].ef + ef[m].postBal);
      }
      const dup = rows.filter(x => /存入緊急備用金|退稅／賣車款補進備用金|動用備用金補日常|緊急預備金（永豐定存）/.test(x[0])).length;
      return { ok, dup };
    });
    expect(t.ok && t.dup === 0, '逐月明細：緊急預備金獨立一區、月底水位＝上月＋本月進出、舊的三列沒有重複');
    { // 退稅補備用金那一列：寫出這次入帳共多少、其餘去哪裡，各部分加起來＝入帳總額
      const chk = [];
      for (const d of ['cash', 'paydown', 'etf']) {
        chk.push(await r.pg.evaluate(d => {
          document.querySelector(`#dest [data-v="${d}"]`).click();
          const tr = [...document.querySelectorAll('#detailTable tr')].find(x => x.cells[0] && x.cells[0].textContent.startsWith('退稅／賣車款補備用金（補到目標為止）'));
          const u = state.lastR.lumpUse, tot = state.lastR.lump.total, note = tr ? tr.cells[0].textContent : '';
          const nums = [...note.matchAll(/(提前還本|買 009816|留在日常) ([\d,]+)/g)].reduce((s, m) => s + Number(m[2].replace(/,/g, '')), 0);
          return { d, has: !!tr, total: note.includes(`這次入帳共 ${fmt(tot)}`), sum: Math.round(u.toEF + nums) === Math.round(tot), toEF: u.toEF };
        }, d));
      }
      await r.pg.evaluate(() => document.querySelector('#dest [data-v="cash"]').click());
      expect(chk.every(x => x.has && x.total && x.sum && x.toEF > 0), '逐月明細：退稅補備用金那列寫出入帳總額與其餘去向（留現金／提前還本／買 009816），補備用金＋其餘＝總額' + (chk.every(x => x.has && x.total && x.sum) ? '' : JSON.stringify(chk)));
    }
    const lbl = async on => { await r.pg.evaluate(v => { const m = document.getElementById('incMode'); m.value = 's2'; const c = document.getElementById('meritRetro'); c.checked = v; c.dispatchEvent(new Event('change')); m.dispatchEvent(new Event('change')); }, on); await r.pg.waitForTimeout(150); return r.pg.evaluate(() => [...document.querySelectorAll('#detailTable tr')].map(tr => tr.cells[0].textContent).find(t => t.startsWith('4% 補發')) || ''); };
    const off = await lbl(false), on = await lbl(true);
    await r.pg.evaluate(() => { const c = document.getElementById('meritRetro'); c.checked = false; c.dispatchEvent(new Event('change')); const m = document.getElementById('incMode'); m.value = 's1'; m.dispatchEvent(new Event('change')); });
    expect(/1 月起薪資差額/.test(off) && !/考績/.test(off) && /考績差額/.test(on), '逐月明細：4% 補發的列名跟著「含考績差額」開關');
  }
  {
    const sim = mode => r.pg.evaluate(m => { const p = Object.assign(read(), { incMode: m }); const x = simulate(p, 'CQ373'); return { feb: x.rows[1].toEtf, retroM: x.rows.findIndex(z => z.retro), retro: x.rows.reduce((t, z) => t + z.retro, 0), pay: x.rows.map(z => z.pay), etf33: x.rows.at(-1).etf, bad: runVerify().filter(v => v.level === 'bad').map(v => v.name) }; }, mode);
    await r.pg.evaluate(() => { const e = document.getElementById('etfYearly'); e.checked = false; e.dispatchEvent(new Event('change')); const m = document.getElementById('incMode'); m.value = 's2'; m.dispatchEvent(new Event('change')); });
    const a = await sim('s2');
    expect(a.feb === 20000 && a.retroM === 2 && a.retro > 0 && a.pay[1] === B.pay && a.pay[2] === PROFILE.net2 && !a.bad.length, '樂觀：2 月照試算表轉元大 20,000、3 月起第二階段並補發、核對全過' + (a.bad.length ? '（' + a.bad.join('、') + '）' : ''));
    await r.pg.evaluate(() => { const e = document.getElementById('etfYearly'); e.checked = true; e.dispatchEvent(new Event('change')); });
    const b = await sim('s2');
    const yearly = await r.pg.evaluate(() => { const p = Object.assign(read(), { regular: 20000, irregular: 0, lifeEnv: 0, optIrr: 0, fillEF: false, lockEF: false }); /* 優存算進目標後年終鎖入就夠了，關掉鎖入才會走到「多的錢補備用金」 */ const x = simulate(p, 'CQ373'), x0 = simulate(Object.assign({}, p, { etfYearly: false }), 'CQ373'); const fill = x.rows.findIndex(z => z.ef >= D.efTarget - 0.5), fill0 = x0.rows.findIndex(z => z.ef >= D.efTarget - 0.5);
      const firstEtf = x.rows.findIndex(z => z.i >= 12 && z.toEtf > 0);
      return { t: x.rows.filter(z => z.i >= 12).reduce((t, z) => t + z.toEtf + z.extraEF, 0), minBal: Math.min(...x.rows.filter(z => z.i >= 13).map(z => z.bal)),
        more: x.rows.at(-1).etf > x0.rows.at(-1).etf, same: JSON.stringify(x.rows.map(z => z.net)) === JSON.stringify(x0.rows.map(z => z.net)),
        efOk: x.rows.every(z => !(z.lock + z.extraEF + z.lumpEF > 0.5) || z.ef <= D.efTarget + 0.5) && fill >= 0 && (fill0 < 0 || fill <= fill0),
        order: firstEtf < 0 || x.rows[firstEtf].ef >= D.efTarget - 0.5, used: x.rows.some(z => z.extraEF > 0) }; });
    expect(yearly.t > 0 && yearly.minBal >= 0 && yearly.more && yearly.same && yearly.efOk && yearly.order && yearly.used && !b.bad.length, '2028 起多的錢（生活費低、有結餘時）：先補備用金到目標（不超過、不比不補慢），滿了才轉 009816、日常平衡金不為負、每月收支不變、核對全過' + (b.bad.length ? '（' + b.bad.join('、') + '）' : ''));
    await r.pg.evaluate(() => { const e = document.getElementById('etfYearly'); e.checked = false; e.dispatchEvent(new Event('change')); const m = document.getElementById('incMode'); m.value = 's1'; m.dispatchEvent(new Event('change')); });
  }
  { // 指標定義（事故：最低水位把稅保信封算進去、報告寫死「已補滿」「1 月年終」、考績差額預設補發）
    const d = await r.pg.evaluate(() => {
      const p = Object.assign(read(), { incMode: 's2', regular: 26000, irregular: 0, lifeEnv: 0, optIrr: 0, fillEF: false, etfYearly: false });
      const x = simulate(p, 'CQ373');
      let mn = Infinity; x.rows.forEach(z => { if (z.i > 0) mn = Math.min(mn, z.bal + z.ef); });
      const sm = x.rows.findIndex(z => z.retro);
      const drift = D.float27[11] - D.envJan.open;
      return { minOk: Math.abs(x.minBal - mn) < 0.5, retroOk: sm > 0 && x.rows[sm].retro === (p.net2 - D.pay) * sm,
        floatOk: Math.abs(x.rows[12].float - (D.float27[0] + drift + x.rows[12].carFloat - D.travelAdj[0])) < 0.5,
        cyc: efCycle(x), draws: x.rows.filter(z => z.draw > 0.5).length };
    });
    { // 試算表自己年底變負：核對項目要指出月份與金額、用警告（事故：只寫 1 月的最低點，看不出 12 月出問題）
      const v = await r.pg.evaluate(() => { const old = D.budget27Sheet[11]; D.budget27Sheet[11] += 60000; const it = runVerify().find(x => x.name === '原試算表設定下不會動用緊急備用金'); const ok0 = (D.budget27Sheet[11] = old, runVerify().find(x => x.name === '原試算表設定下不會動用緊急備用金')); return [it.level, it.how, ok0.level, ok0.how]; });
      expect(v[0] === 'warn' && /12 月日常平衡金 -/.test(v[1]) && /動用緊急備用金共/.test(v[1]) && v[2] === 'ok' && /年終入帳前最低/.test(v[3]), '核對：試算表年終後日常平衡金變負時，警告寫出月份與要動用的金額');
    }
    expect(d.minOk && d.retroOk && d.floatOk, '指標：最低水位只算日常平衡金＋備用金、考績差額預設不補發、稅保信封跨年承接');
    // 報告：時程與財務檢核由試算結果產生，和逐月明細一致
    await r.pg.evaluate(() => { const m = document.getElementById('incMode'); m.value = 's2'; m.dispatchEvent(new Event('change')); });
    await r.pg.click('#tabbtn-buy'); await r.pg.click('#cReportBtn'); await r.pg.waitForTimeout(300);
    const rp = await r.pg.evaluate(() => {
      const html = document.getElementById('rpBody').innerText, x = state.report.r, f = n => Math.round(n).toLocaleString('zh-TW');
      // 7 年滾動總表：每列都和試算一致，合計＝各年加總
      const cellN = (tr, k) => +tr.cells[k].childNodes[0].textContent.replace(/[^\d-]/g, '') || 0;
      const trs = [...document.querySelectorAll('#rpYears tr[data-y]')];
      const yearsOk = trs.length === 8 && trs.every((tr, y) => { const yr = x.rows.slice(y * 12, y * 12 + 12), sm = g => Math.round(yr.reduce((t, z) => t + g(z), 0));
        return cellN(tr, 1) === sm(z => z.lock + (z.extraEF || 0)) && cellN(tr, 2) === sm(z => z.draw) && cellN(tr, 3) === sm(z => z.postEtf) && cellN(tr, 4) === sm(z => z.toEtf || 0) && cellN(tr, 5) === Math.round(yr[11].ef); })
        && +document.querySelector('#rpYears tr.tot').cells[3].textContent.replace(/[^\d-]/g, '') === Math.round(x.rows.reduce((t, z) => t + z.postEtf, 0));
      const lv = livingOf(x, 2028);
      // 模擬延到 2034 年底：84 期都在模擬期間內，完整利息＝模擬期間利息，最後車貸餘額是 0
      let lb = Math.max(0, x.rows.at(-1).loanBal), rest = 0, k = 0; while (lb > 0.5 && k < 12) { const it = lb * read().rate / 12; rest += it; lb -= Math.min(lb, x.paymentNow - it); k++; }
      // 2027 動用備用金：付了頭期可能就不用動用，所以用全額貸款的那一份看有沒有寫進時程
      const keep = state.report, full = planSnapshot(); state.report = full; renderReport(); const fullTxt = document.getElementById('rpBody').innerText, d27 = full.r.rows.filter(z => z.y === 2027 && z.draw > 0.5); state.report = keep; renderReport();
      return { bad: /已補滿|1 月年終/.test(html), yearsOk, intOk: Math.abs(x.interestAll - x.interestTotal - rest) < 1 && html.includes(f(x.interestAll)) && rest === 0 && x.rows.at(-1).loanBal < 0.5,
        livOk: html.includes(`2028 年一般月份 ${f(livingOf(x, 2028).normal)} 元（約 ${f(livingOf(x, 2028).normal / 30)} 元/天`) && html.includes(`生活費用 2028 年一般月份 ${f(livingOf(x, 2028).normal)}`),
        janOk: true,
        d27Ok: d27.length > 0 && fullTxt.includes(f(d27.reduce((t, z) => t + z.draw, 0))), etfNote: /ETF 以年化/.test(html) && (() => { const el = document.getElementById('rpNet'), n = t => +t.replace(/[^\d-]/g, ''); return [...el.querySelectorAll('[data-n]')].reduce((t, e) => t + (e.hasAttribute('data-neg') ? -1 : 1) * n(e.textContent), 0) === n(el.querySelector('[data-total]').textContent) && n(el.querySelector('[data-total]').textContent) === x.netEnd - state.report.down && /郵局公教優存/.test(el.textContent) && /0050/.test(el.textContent); })(), titheS2: /含加薪奉獻/.test(html), cyc: (() => { const ys = [...new Set(x.rows.filter(z => z.draw > 0.5).map(z => z.y))], m = html.match(/緊急備用金：(\d{4})(?:～(\d{4}))? 年會動用(?:，(\d{4}) 年起不再動用)?/);
          return ys.length ? !!m && +m[1] === ys[0] && +(m[2] || m[1]) === ys[ys.length - 1] && (ys[ys.length - 1] === 2034 ? !m[3] : +m[3] === ys[ys.length - 1] + 1) : /到 2034 年不會動用/.test(html); })(), liv: html.includes(f(lv.normal)) && html.includes(f(lv.avg)), minTxt: html.includes(f(x.minBal)) && /不含稅保信封/.test(html), stress: [...document.querySelectorAll('#cStress th')].some(th => /4% 沒通過/.test(th.textContent)) };
    });
    await r.pg.click('#rpClose');
    expect(!rp.bad && rp.yearsOk && rp.cyc && rp.liv && rp.minTxt, '報告：沒有寫死的「已補滿」「1 月年終」；7 年滾動總表各欄與試算一致、備用金一句提醒、生活費實際與平均、可動用最低點');
    expect(rp.stress, '樂觀時壓力測試多一欄「4% 沒通過」');
    expect(rp.intOk && rp.d27Ok && rp.etfNote && rp.titheS2, '報告：84 期完整利息、2027 秋冬動用寫進時程、009816 估算方式、樂觀時註明加薪奉獻');
    expect(rp.livOk && rp.janOk, '報告：可貸額度與每天可用都用含加薪奉獻的一般月份，合併成一行');
    await r.pg.evaluate(() => { const m = document.getElementById('incMode'); m.value = 's1'; m.dispatchEvent(new Event('change')); });
    await r.pg.click('#cReportBtn'); await r.pg.waitForTimeout(300);
    const s1 = await r.pg.evaluate(() => document.getElementById('rpBody').innerText);
    await r.pg.click('#rpClose');
    expect(!/含加薪奉獻/.test(s1) && /年的全年平均，是 2028～2034 最差的一年/.test(s1), '報告（保守）：沒有加薪奉獻就不寫「含加薪奉獻」；月剩寫明是 2028～2034 最差的一年');
    await r.pg.evaluate(() => { const m = document.getElementById('incMode'); m.value = 's1'; m.dispatchEvent(new Event('change')); });
  }
  { // 極端情境：備用金被領光、開始借稅保信封（事故：寫成「不再動用」、結論少判斷詞、見底月份用錯定義、時程沒寫借信封）
    await r.pg.click('#tabbtn-cars');
    await r.pg.evaluate(() => { const set = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('input')); }; set('regular', 34000); set('lifeEnv', 0); set('optIrr', 0); });
    await r.pg.waitForTimeout(200);
    await r.pg.click('#reportBtn'); await r.pg.waitForTimeout(300);
    const x = await r.pg.evaluate(() => {
      const R = state.report.r, html = document.getElementById('rpBody').innerText, f = n => Math.round(n).toLocaleString('zh-TW'), az = availZero(R), cy = efCycle(R);
      const borrowYears = [1, 2, 3, 4, 5, 6].filter(y => R.rows.some(z => z.y === 2027 + y && z.bal < -0.5));
      const bl = html.split('\n').find(l => l.startsWith('借用稅保信封：')) || '';
      const tlOk = borrowYears.every(y => bl.includes(`${2027 + y} 年`));
      return { level: state.report.h.level, exhausted: !!cy.exhausted, noStop: !/不再動用/.test(cy.text) && /見底歸零/.test(cy.text) && /侵蝕稅保信封/.test(cy.text),
        lead: /太吃緊，不建議選/.test(html), az: !!az && html.includes(`最快 ${az.y} 年 ${az.m} 月歸零`), tlOk, years: borrowYears.length };
    });
    await r.pg.click('#rpClose');
    expect(x.level === 'red' && x.exhausted && x.noStop && x.lead && x.az && x.tlOk && x.years > 0, '備用金領光時：不寫「不再動用」改寫見底與侵蝕信封、結論寫「太吃緊，不建議選」、用可動用的錢歸零的月份、時程寫借用稅保信封');
    await r.pg.click('#livPreset button:nth-child(2)'); await r.pg.waitForTimeout(150);
  }
  { // 平常月份現金流、目前設定、大白未填警告、恢復預設、最後一年預留 2034/1、備用金提醒依試算
    const q = await r.pg.evaluate(() => {
      const p = Object.assign(read(), { regular: 20000, irregular: 0, lifeEnv: 0, optIrr: 0, fillEF: false, etfYearly: true });
      const x = simulate(p, 'CQ373'), m = x.rows.find(z => z.y === 2028 && z.m === 3), mf = monthFlow(x, 0);
      return { flowOk: mf.net === m.net && mf.out === m.living + m.fixed + m.car && mf.inc === m.inc,
        lastOk: x.rows.at(-1).bal + Math.min(0, x.rows[84].net) >= -0.5 && x.rows[85].toEtf >= 0 };
    });
    expect(q.flowOk && q.lastOk, '平常月份現金流＝2028/3 收入－支出；最後一年轉 009816 後仍留隔年 1 月的赤字');
    await r.pg.click('#tabbtn-cars');
    await r.pg.evaluate(() => { document.querySelector('#yetiMode [data-v="sell"]').click(); const e = document.getElementById('yetiSale'); e.value = 0; e.dispatchEvent(new Event('input')); });
    await r.pg.waitForTimeout(200);
    const w = await r.pg.evaluate(() => ({ cars: !document.getElementById('yetiWarnCars').hidden, flow: /平常月份：收入/.test(document.getElementById('t3m').textContent) }));
    await r.pg.click('#reportBtn'); await r.pg.waitForTimeout(300);
    const rp = await r.pg.evaluate(() => { const t = document.getElementById('rpBody').innerText; return { set: (tags => tags.length === settingsList(read()).length && tags.some(x => /^生活費 /.test(x)) && tags.some(x => /^\d+ 月交車$/.test(x)) && tags.includes('大白賣車商 0') && tags.some(x => /^退稅與賣車款/.test(x)))([...document.querySelectorAll('#rpBody .rp-tag')].map(e => e.textContent)), warn: /大白選「賣車商」但賣出價是 0/.test(t), flow: /每個月的真實現金流/.test(t), ef: /緊急備用金：(\d{4}(～\d{4})? 年會動用|7 年內不會動用|會被領光)/.test(t), stale: /每年秋冬都會動用/.test(t) }; });
    await r.pg.click('#rpClose');
    await r.pg.click('#resetSet'); await r.pg.waitForTimeout(200);
    const rs = await r.pg.evaluate(() => { const p = read(); return { liv: p.regular + p.irregular === D.baseMonth, sm: p.startMonth === 3, yeti: p.yetiMode === 'trade', dest: p.dest === 'cash', warn: document.getElementById('yetiWarnCars').hidden, src: livSource(p) }; });
    expect(w.cars && w.flow && rp.set && rp.warn && rp.flow && rp.ef && !rp.stale, '大白賣車商 0 元時挑車頁與報告都警告；報告列出目前設定、真實現金流、依試算的備用金提醒');
    expect(rs.liv && rs.sm && rs.yeti && rs.dest && rs.warn && rs.src === '照 2027 預算', '恢復預設：2027 預算、3 月交車、大白報廢、留現金');
  }
  {
    // 一次投入 009816：日常平衡金來源扣現金、看板外只加市值；大跌情境；淨值含 0050；建議上限不會讓動用備用金提早
    const e = await r.pg.evaluate(() => {
      const base = Object.assign(read(), { etfYearly: false, etfLumps: [] }), i = 12 + D.bonusM, A = 30000, Ag = A * Math.pow(1 + base.etfRate, 1 / 12);   // 投入當月就照月報酬成長
      const x0 = simulate(base, 'CQ373'), xb = simulate(Object.assign({}, base, { etfLumps: [{ y: 2028, m: D.bonusM + 1, amt: A, src: 'bal' }] }), 'CQ373');
      const xe = simulate(Object.assign({}, base, { etfLumps: [{ y: 2028, m: D.bonusM + 1, amt: A, src: 'ext' }] }), 'CQ373');
      const xc = simulate(Object.assign({}, base, { etfCrash: true }), 'CQ373');
      const L = x0.rows.at(-1);
      const fd = rr => { const z = rr.rows.find(q => q.draw > 0.5); return z ? z.i : 999; };
      const adv = lumpAdvice(base, 'CQ373'), a1 = adv[1];
      const xa = simulate(Object.assign({}, base, { etfLumps: [{ y: a1.y, m: a1.m, amt: a1.max, src: 'bal' }] }), 'CQ373');
      const xo = simulate(Object.assign({}, base, { etfLumps: [{ y: a1.y, m: a1.m, amt: a1.max + 200000, src: 'bal' }] }), 'CQ373');
      return {
        bal: Math.abs(xb.rows[i].bal - (x0.rows[i].bal - A)) < 0.5 && Math.abs(xb.rows[i].etf - x0.rows[i].etf - Ag) < 0.5 && xb.rows[i].toEtf - x0.rows[i].toEtf === A && xb.rows[i].lumpEtf === A,
        ext: Math.abs(xe.rows[i].bal - x0.rows[i].bal) < 0.5 && Math.abs(xe.rows[i].etf - x0.rows[i].etf - Ag) < 0.5 && xe.rows[i].extEtf === A && !xe.rows[i].toEtf === !x0.rows[i].toEtf,
        crash: x0.rows[36].etf > 0 ? Math.abs(xc.rows[36].etf - x0.rows[36].etf * 0.7) < 1 && Math.abs(xc.rows[36].e0050 - x0.rows[36].e0050 * 0.7) < 1 : Math.abs(xc.rows[36].e0050 - x0.rows[36].e0050 * 0.7) < 1,
        net: x0.netEnd === [L.bal, L.ef, L.postBal, L.etf, L.e0050, x0.residual, -Math.max(0, L.loanBal)].reduce((t, v) => t + Math.round(v), 0),
        adv: adv.length === 8 && fd(xa) >= fd(x0) && (a1.max === 0 || fd(xo) < fd(x0) || fd(x0) === 999 && fd(xo) < 999)
      };
    });
    expect(e.bal && e.ext, '一次投入 009816：日常平衡金來源扣現金、看板外存款只加市值');
    expect(e.crash && e.net, 'ETF 大跌情境 2030 年市值 ×0.7；2034 年底淨值含 009816 與 0050');
    expect(e.adv, '一次投入建議上限：投入上限不會讓動用備用金提早，超過很多就會');
    // 介面：新增一筆、存在這台裝置、年表與報告都出現 ETF 市值與三種情境
    await r.pg.click('#openAdvBtn'); await r.pg.waitForTimeout(200);
    await r.pg.click('#etfLumpAdd');
    await r.pg.fill('#etfLumpList [data-k="amt"]', '20000'); await r.pg.dispatchEvent('#etfLumpList [data-k="amt"]', 'change');
    await r.pg.selectOption('#etfLumpList [data-k="src"]', 'ext');
    const u = await r.pg.evaluate(() => ({ ls: JSON.parse(localStorage.getItem('kakeiboCarLumps') || '[]'), p: read().etfLumps, hint: document.getElementById('etfLumpHint').textContent,
      yt: document.getElementById('yearTable').innerText }));
    expect(u.ls.length === 1 && u.ls[0].amt === 20000 && u.ls[0].src === 'ext' && u.p.length === 1 && /建議|上限/.test(u.hint) && /2034\/\d+/.test(u.hint), '一次投入：新增一筆存在這台裝置、帶進試算、顯示每年建議上限');
    expect(/009816 市值/.test(u.yt) && /0050 累積市值/.test(u.yt) && /總資產/.test(u.yt), '年底結算表列出 009816、0050 市值與總資產');
    const adv = await r.pg.$('#advDlg, dialog[open]'); if (adv) await r.pg.keyboard.press('Escape');
    await r.pg.evaluate(() => { const b = document.getElementById('reportBtn') || document.getElementById('cReportBtn'); b.click(); }); await r.pg.waitForTimeout(300);
    const rt = await r.pg.evaluate(() => document.getElementById('rpBody').innerText); const bmY = await r.pg.evaluate(() => `2028/${D.bonusM + 1}`);
    expect(/ETF 市值/.test(rt) && /保守 3%/.test(rt) && /基準 7%/.test(rt) && /大跌 30%/.test(rt) && /最急時可以賣/.test(rt) && /看板外存款/.test(rt) && rt.includes(`一次投入 009816：${bmY} 20,000（看板外存款）`), '報告：ETF 三種情境、最吃緊月份可賣的市值、列出一次投入的年月與來源');
    await r.pg.click('#rpClose');
    await r.pg.evaluate(() => { localStorage.removeItem('kakeiboCarLumps'); loadLumps(); renderLumps(); render(); });
  }
  { // 郵局優存：做法 A 是定海神針（只進不出）；做法 B 超過目標的部分轉 009816 或補日常、合併上限
    const q = await r.pg.evaluate(() => {
      // 生活費壓低到每年都不缺錢：會缺錢的年度整年不轉，要看轉出機制就得用不缺錢的情境
      const base = Object.assign(read(), { regular: 18000, lifeEnv: 0, optIrr: 0, irregular: 0, etfYearly: false, etfLumps: [], efMerge: false, postToEtf: true });
      const sim = o => simulate(Object.assign({}, base, o), 'CQ373').rows;
      // 做法 A：郵局只進不出（不轉、不補）；轉出與補日常的機制用做法 B 檢查
      const xA = sim({}), hiA = sim({ regular: base.regular + 30000 });
      const x = sim({ efMerge: true }), hi = sim({ regular: base.regular + 30000, efMerge: true }), off = sim({ postToEtf: false, efMerge: true });
      const step = rows => rows.every((z, i) => Math.abs(z.postBal - ((i ? rows[i - 1].postBal : D.postOpen) + D.post - z.postEtf - (z.postDraw || 0))) < 0.5);
      // 做法 B：目標調低到郵局很快就超過，才看得到「補到目標－郵局」與郵局轉出
      const T0 = D.efTarget; D.efTarget = 60000;
      // 做法 B 每年補多少：要有動用備用金的年度才看得到「只補一部分」，用原本（較高）的生活費另算
      const hiB = Object.assign({}, base, { regular: 23100, lifeEnv: 4000, optIrr: 7500, irregular: 11500 }), bAh = simulate(Object.assign({}, hiB, { efMerge: false }), 'CQ373').rows, bBh = simulate(Object.assign({}, hiB, { efMerge: true }), 'CQ373').rows;
      const bA = sim({}), bB = sim({ efMerge: true }), bAoff = sim({ postToEtf: false }), bBlump = simulate(Object.assign({}, base, { efMerge: true, fillEF: true }), 'CQ373');
      D.efTarget = T0;
      const li = bBlump.rows.findIndex(z => z.lumpEF > 0);
      return {
        // 郵局目標以內只進不出；超過目標的部分只在永豐用完時補日常，補完不低於目標；還在借稅保信封時郵局已經沒有超過目標的錢
        anchorA: [xA, hiA, bA].every(rows => rows.every((z, i) => z.postEtf === 0 && !(z.postDraw > 0) && z.postBal === D.postOpen + D.post * (i + 1))) && hiA.some(z => z.bal < -0.5 && z.i > 0),
        noDraw: step(x) && step(hi) && hi.some(z => z.draw > 0.5) && hi.some(z => z.bal < -0.5 && z.i > 0) && hi.every(z => !(z.bal < -0.5 && z.i > 0) || z.ef < 0.5)
          && hi.some(z => z.postDraw > 0.5) && hi.every(z => !(z.postDraw > 0.5) || (z.ef < 0.5 && z.ef + z.postBal >= D.efTarget - 0.5))
          && hi.every(z => !(z.bal < -0.5 && z.i > 0) || z.ef + z.postBal <= D.efTarget + 0.5) && x.every(z => !(z.postDraw > 0.5)),
        y27: x[11].postBal + x.slice(0, 12).reduce((t, z) => t + z.postEtf, 0) === D.postEnd27[11],
        under: x.every(z => z.postEtf === 0 || z.ef + z.postBal + z.postEtf > T0) && off.every(z => z.postEtf === 0) && off.every((z, i) => z.postBal === D.postOpen + D.post * (i + 1)),
        over: [x, bB].every(rows => rows.every(z => z.postEtf % 1000 === 0 && (z.postEtf === 0 || z.ef + z.postBal >= (rows === x ? T0 : 60000) - 0.5))) && bB.some(z => z.postEtf > 0) && bA.every((z, i) => z.ef === bAoff[i].ef && z.bal === bAoff[i].bal),
        etfUp: bB.some(z => z.postEtf > 0) && x.at(-1).etf >= off.at(-1).etf,
        mergeCap: bBh.filter(z => z.i >= 12 && z.m === D.bonusM + 1).every(z => Math.abs(z.lock - Math.min(D.efLock, Math.max(0, 60000 - (z.postBal + z.postEtf) - bBh[z.i - 1].ef))) < 0.5) && bBh.some(z => z.i >= 12 && z.lock > 0.5 && z.lock < D.efLock) && bBh.reduce((t, z) => t + z.lock, 0) < bAh.reduce((t, z) => t + z.lock, 0),
        lumpCap: li > 0 && Math.abs(bBlump.rows[li].lumpEF - Math.min(bBlump.lump.total, Math.max(0, 60000 - (bBlump.rows[li].postBal + bBlump.rows[li].postEtf) - bBlump.rows[li - 1].ef))) < 0.5,
        verify: runVerify().filter(v => /郵局優存/.test(v.name)).map(v => v.level)
      };
    });
    expect(q.anchorA, '郵局優存（做法 A 定海神針）：只進不出，不轉 009816、也不補日常，就算在借稅保信封');
    expect(q.noDraw, '郵局優存（做法 B）：日常赤字先動用永豐，再用郵局超過目標的部分（補完不低於目標），都用完才借信封；不缺錢時郵局只加每月存入');
    expect(q.under && q.y27, '郵局優存：合計沒超過目標時不轉 009816；關掉開關就一直累積；2027 年底和試算表一致');
    expect(q.over && q.etfUp, '郵局優存（做法 B）：合計超過目標時郵局多的整千轉 009816，轉完合計不低於目標、永豐不被清空；做法 A 不轉');
    expect(q.mergeCap && q.lumpCap, '做法 B：年終與退稅只把永豐補到「目標－郵局優存」');
    expect(q.verify.length === 2 && q.verify.every(l => l === 'ok'), '帳目核對：郵局優存只進不出、2027 年底餘額都通過');
    await r.pg.click('#tabbtn-trend');
    const yt = await r.pg.evaluate(() => ({ t: document.getElementById('yearTable').innerText, cal: document.querySelector('#cal .mcell').innerText }));
    expect(/永豐緊急備用金/.test(yt.t) && /郵局公教優存累計/.test(yt.t) && /廣義緊急預備金（永豐＋郵局）/.test(yt.t) && /永豐 .*含郵局/.test(yt.cal), '年底結算表與月曆：永豐、郵局累計、廣義緊急預備金分開列');
    // 做法 B 開關：目前設定與報告標註、報告提醒永豐變薄
    await r.pg.evaluate(() => { document.getElementById('efMerge').checked = true; document.getElementById('efMerge').dispatchEvent(new Event('change', { bubbles: true })); });
    await r.pg.click('#tabbtn-buy'); await r.pg.click('#cReportBtn'); await r.pg.waitForTimeout(300);
    const rb = await r.pg.evaluate(() => ({ t: document.getElementById('rpBody').innerText, merge: read().efMerge }));
    await r.pg.click('#rpClose');
    await r.pg.evaluate(() => { document.getElementById('efMerge').checked = false; document.getElementById('efMerge').dispatchEvent(new Event('change', { bubbles: true })); });
    expect(rb.merge && /備用金做法 B（合併郵局優存）/.test(rb.t) && /做法 B：永豐單戶比做法 A 薄/.test(rb.t) && /廣義（再加郵局優存）/.test(rb.t), '做法 B：目前設定與報告標註開關、提醒永豐單戶變薄；報告列出第一層與廣義安全墊');
  }
  { // 車價拆解：總價逐項加總、稅險分第 1 年／第 2 年起、太太接手小白、大白過渡金抵貸款與信封
    const c = await r.pg.evaluate(() => {
      const p = read(), car = CARS.find(x => x.id === 'CQ373'), cc = carCost(p);
      const acc = (pj, fk, kl) => (pj ? CARX.proj9 - CARX.accFund : CARX.ext10) + (fk ? 0 : CARX.fsk) + CARX.small + (kl ? CARX.keyless : 0);
      const whiteIns = p.whiteMonthly * 12 - D.whiteTax, yetiIns = D.carInsAll - whiteIns;
      const x = simulate(p, 'CQ373'), s0 = p.startMonth - 1, off = simulate(Object.assign({}, p, { wifeWhite: false }), 'CQ373'), noB = simulate(Object.assign({}, p, { yetiEnv: 0 }), 'CQ373');
      return {
        read: D.yetiTax === 6000 && D.whiteTax === 4000 && D.carInsAll === 12000 && D.carMaintAll === 9600,
        sum: x.principal0 === car.price - p.carDisc + CARX.plateFee + p.ins1 + acc(p.proj9, p.fskFree, p.keyless) - p.yetiEnv - p.yetiRefund && cc.acc === acc(p.proj9, p.fskFree, p.keyless),
        combos: [[1, 1, 1], [1, 0, 1], [0, 1, 0], [0, 0, 0]].every(([a, b, k]) => accOf({ proj9: !!a, fskFree: !!b, keyless: !!k }) === acc(a, b, k)),
        // 雙車保養 9,600／年，大白一半＝每月 400 換車後不用再存。丙式從交車月起每月預存，續保月（每 12 個月）把 12 個月一次繳出；2028～2033 每年稅險相同
        tax: p.taxIns === Math.round((CARX.carTax - D.yetiTax - yetiIns + p.ins2) / 12) + Math.round(p.maint / 12) - 400 && p.maint > 0 && x.rows[s0].taxIns === p.taxIns && x.rows[s0 + 11].taxIns === p.taxIns && x.rows[s0 + 12].taxIns === p.taxIns && x.rows[s0 - 1].taxIns === 0
          && [12, 24, 36].every(k => x.rows[s0 + k].carFloat === x.rows[s0 + k - 1].carFloat + p.taxIns - p.taxIns * 12)
          && new Set([1, 2, 3, 4, 5, 6].map(y => x.rows.slice(y * 12, y * 12 + 12).reduce((t, z) => t + z.taxIns, 0))).size === 1,
        white: p.wifeWhite && x.rows[s0].white === p.whiteMonthly && x.rows[s0 - 1].white === 0 && off.rows[s0].white === 0 && Math.abs((x.rows[s0 + 3].bal - off.rows[s0 + 3].bal) - p.whiteMonthly * 4) < 0.5,
        env: Math.abs((x.rows[s0].float - noB.rows[s0].float) + p.yetiEnv) < 0.5 && noB.principal0 - x.principal0 === p.yetiEnv,
        ok: runVerify().filter(v => v.level === 'bad').map(v => v.name), sumTxt: document.getElementById('carCostSum').textContent
      };
    });
    expect(c.read && c.sum && c.combos, '車價拆解：從永豐表讀大白、小白稅與車險；實貸＝牌價－折讓＋領牌＋首年保費＋選配－大白過渡金；四種選配組合金額正確');
    expect(c.tax && c.white && c.env && !c.ok.length, '稅險從交車月起含預存隔年丙式、每年續保月繳出、2028 起每年一致；太太接手小白從交車月起家用少這筆；大白信封份額抵貸款也從信封扣；核對全過' + (c.ok.length ? '（' + c.ok.join('、') + '）' : ''));
    expect(/辦到好/.test(c.sumTxt) && !/還沒填/.test(c.sumTxt), '進階設定顯示辦到好拆解；都填了就不提醒');
    // 報告：總價拆解表各項加總＝實貸、附太太直付備註；談價攻略四種情境與防坑規則
    await r.pg.click('#tabbtn-buy'); await r.pg.click('#cReportBtn'); await r.pg.waitForTimeout(300);
    const rq = await r.pg.evaluate(() => {
      const el = document.getElementById('rpCost'), n = t => +t.replace(/[^\d-]/g, ''), S = state.report, L = negoLines(S);
      const tot = [...el.querySelectorAll('[data-n]')].reduce((t, e) => t + (e.hasAttribute('data-neg') ? -1 : 1) * n(e.textContent), 0);
      const rows = [...document.querySelectorAll('#ngScen tr')].slice(1).map(tr => [...tr.cells].map(c => c.textContent));
      const want = [[true, true], [true, false], [false, true], [false, false]].map(([a, b]) => S.car.price + 0 + quoteOf(S.car, Object.assign({}, S.p, { proj9: a, fskFree: b })) - S.car.price);
      const ng = document.getElementById('ngBody').innerText;
      return { cost: tot === n(el.querySelector('[data-total]').textContent) && tot === S.need && L.list === S.quote && S.down > 0 && tot - S.down === S.r.principal0 && document.getElementById('rpDown').textContent.includes(`${fmt(S.need)} − 頭期 ${fmt(S.down)} ＝ 實貸 ${fmt(S.r.principal0)}`) && /太太年終直付/.test(el.textContent),
        scen: rows.length === 4 && rows.every((c, i) => n(c[4].split('＋')[0]) === want[i] && c[5] && (i > 0 || /^(達開口目標|可成交)$/.test(c[5]) === L.fit)),
        rules: /車機三選一/.test(ng) && /保險禮包公式/.test(ng) && /撞單/.test(ng) && !/丙式險 2\.2 萬/.test(ng) };
    });
    await r.pg.click('#rpClose');
    expect(rq.cost && rq.scen && rq.rules, '報告總價拆解表加總＝辦到好總價、減頭期＝實貸，談價用總價；註明太太直付；談價攻略四種配件情境的實貸與落點正確、有防坑規則');
  }
  { // 國旅專款：2027 補存＋預存明年；2028 起每月只存「每年撥出 ÷ 12」，家用與信封都不再每年多 5,000 的那種外推
    const t = await r.pg.evaluate(() => {
      const p = read(), x = simulate(p, 'CQ373'), adj = D.travelAdj, sumAdj = adj.reduce((a, b) => a + b, 0);
      const y27 = x.rows.slice(0, 12), y28 = x.rows.slice(12, 24), y29 = x.rows.slice(24, 36);
      const env = (a, b) => a[11].float - a[11].carFloat - (b[11].float - b[11].carFloat);
      return { adj: adj.join() === [900, 900, 900, 900, 900, 900, 900, 900, 600, 600, 600, 600].join() && x.rows.slice(12).every(z => z.travel === 0) && y27[6].travel === D.travel,
        tax: y27.every((z, m) => z.tax === D.tax[m]) && y28.every((z, m) => z.tax === D.tax[m] - adj[m]),
        env: Math.abs(env(y29, y28) - (D.float27[11] - D.envJan.open - sumAdj)) < 0.5,
        steady: steady(p).parts.稅保學費 === D.tax.reduce((a, b) => a + b, 0) - sumAdj };
    });
    expect(t.adj && t.tax && t.env && t.steady, '國旅專款（周轉金）：2028 起不再攤提、也不算國旅補助收入（家用、信封、穩定年度一致），2027 照試算表');
  }
  { // 購車菜單：依誰付錢分區、進貸款加總＝實貸、太太項目不影響貸款、已簽約切換狀態、勾選存後端
    await r.pg.click('#tabbtn-cars'); await r.pg.waitForTimeout(150);
    const m = await r.pg.evaluate(() => {
      const n = t => +t.replace(/[^\d-]/g, ''), el = document.getElementById('menuTbl'), P0 = simulate(read(), state.car).principal0;
      const sum = [...el.querySelectorAll('[data-n]')].reduce((t, e) => t + (e.hasAttribute('data-neg') ? -1 : 1) * n(e.textContent), 0);
      const heads = [...el.querySelectorAll('.mhead')].map(e => e.textContent);
      const wifeTot = () => { const tr = [...document.querySelectorAll('#menuTbl tr.tot')].find(t => /太太小計/.test(t.textContent)); return tr ? n(tr.cells[1].textContent) : null; };
      const set = (id, v) => { const e = document.getElementById(id); e.checked = v; e.dispatchEvent(new Event('change', { bubbles: true })); };
      const w0 = wifeTot(); set('wifeSlide', false); const w1 = wifeTot(), P1 = simulate(read(), state.car).principal0; set('wifeStep', false); const w2 = wifeTot(); set('wifeSlide', true); set('wifeStep', true);
      const t0 = document.getElementById('menuTbl').textContent; set('signed', true); const t1 = document.getElementById('menuTbl').textContent; set('signed', false);
      return { visible: !document.getElementById('menuCard').hidden, sum: sum === P0 && n(el.querySelector('[data-total]').textContent) === P0,
        heads: /進貸款/.test(heads[0]) && heads.some(h => /車價已含/.test(h)) && heads.some(h => /太太年終直付/.test(h)) && heads.some(h => /交車後再自己補/.test(h)),
        wife: w0 === CARX.slide + CARX.step && w1 === CARX.step && w2 === null && P1 === P0,
        signed: /1 月待確認/.test(t0) && !/1 月待確認/.test(t1) && /已談定/.test(t1) && /還在比價/.test(t0) && /已簽約/.test(t1) };
    });
    expect(m.visible && m.sum && m.heads, '購車菜單：挑車頁顯示、依誰付錢分區、進貸款那區加總＝實貸');
    expect(m.wife && m.signed, '購車菜單：太太的滑門／側踏勾掉只改太太小計、不影響貸款；勾「已簽約」後待確認改成已談定');
    // 勾選存到後端（carFlags）再套回來；沒存過用預設（已簽約以外都打開）
    await r.pg.evaluate(() => { const set = (id, v) => { document.getElementById(id).checked = v; }; set('proj9', false); set('keyless', false); set('signed', true); });
    await r.pg.evaluate(() => document.getElementById('pfSave').click()); await r.pg.waitForTimeout(400);
    const fl = await r.pg.evaluate(c => { const v = c.filter(x => x.method === 'carProfile').pop().args.carFlags;
      applyFlags(0); const dft = FLAG_IDS.map(id => document.getElementById(id).checked);
      applyFlags(v); const got = FLAG_IDS.map(id => document.getElementById(id).checked);
      applyFlags(0); const old = profile; profile = Object.assign({}, old, { carFlags: v }); fillProfileInputs(); const loaded = FLAG_IDS.map(id => document.getElementById(id).checked);
      profile = old; fillProfileInputs(); render(); return { v, dft, got, loaded }; }, r.calls);
    r.calls.splice(r.calls.findIndex(c => c.method === 'carProfile'), 1);   // 這是本段測試自己送的，不影響後面「儲存個人參數」的檢查
    expect((fl.v & 1) === 1 && fl.dft.join() === 'true,true,true,true,true,true,false' && fl.got.join() === 'false,true,false,true,true,true,true' && fl.loaded.join() === fl.got.join(), '菜單勾選存到後端、讀回來一樣；沒存過用預設');
  }
  { // 報告版面：標籤、4 格 KPI、可貸三格只標一格、退稅兩行、預算不跨頁、ETF 三卡、7 年表
    await r.pg.click('#tabbtn-buy'); await r.pg.click('#cReportBtn'); await r.pg.waitForTimeout(300);
    const L = await r.pg.evaluate(() => {
      const B = document.getElementById('rpBody'), S = state.report, x = S.r, f = n => Math.round(n).toLocaleString('zh-TW'), t = x.rows[x.minBalIdx];
      const k = [...B.querySelectorAll('.rp-kpis:not(.c3) .rp-kpi')].map(e => e.innerText);
      const hits = B.querySelectorAll('.rp-tiers td.hit').length, over = /超過極限/.test(B.innerText);
      const flow = [...B.querySelectorAll('.rp-flow li')].map(e => e.innerText);
      const keepBudget = [...B.querySelectorAll('.rp-keep')].some(e => /三、預算怎麼調/.test(e.innerText) && e.querySelector('table.detail') && /2028 年一般月份/.test(e.innerText));
      return { tags: B.querySelectorAll('.rp-tag').length === settingsList(S.p).length,
        kpi: k.length === 4 && /實貸總額/.test(k[0]) && k[0].includes(wan(x.principal0)) && k[1].includes(f(x.carMonthly)) && k[1].includes(f(x.paymentNow)) && /貸款月付/.test(k[1]) && k[2].includes(f(S.h.spare)) && k[3].includes(f(x.minBal)) && k[3].includes(f(t.bal + t.efWide)),
        tiers: (() => { const T = S.tiers, P = x.principal0, want = T.comfort != null && P <= T.comfort ? 0 : T.opt != null && P <= T.opt ? 1 : T.max != null && P <= T.max ? 2 : 3;
          const tds = [...B.querySelectorAll('.rp-tiers td')]; return tds.length === 3 && (want === 3 ? hits === 0 && over : hits === 1 && tds[want].classList.contains('hit') && !over); })(),
        flow: flow.length === 2 && /^來源/.test(flow[0]) && flow[0].includes(f(x.lump.total)) && /^去向/.test(flow[1]),
        keepBudget, etf3: B.querySelectorAll('.rp-kpis.c3 .rp-kpi').length === 3 && /應變/.test(B.innerText),
        noLong: !/2027～2032 年，每年/.test(B.innerText) && (B.innerText.match(/建議放在隨時能動用的高利活存/g) || []).length <= 1 };
    });
    await r.pg.click('#rpClose');
    expect(L.tags && L.kpi, '報告：目前設定是一顆顆標籤；結論 4 格 KPI（實貸、養車、月剩、最吃緊含郵局）和試算一致');
    expect(L.tiers && L.flow && L.keepBudget, '報告：能貸多少三格只標目前那格、退稅與舊車拆成來源／去向兩行、預算表與說明包成不跨頁區塊');
    expect(L.etf3 && L.noLong, '報告：ETF 三種情境卡＋應變一行；不再重複貼備用金長段敘述');
    // 不同生活費讓貸款落在不同格：標出來的格子都要對
    const tierRuns = await r.pg.evaluate(() => {
      const el = document.getElementById('regular'), old = el.value, out = [], ids = ['lifeEnv', 'optIrr'], olds = ids.map(i => document.getElementById(i).value);
      const inf = document.getElementById('inflate'), infOld = inf.value; inf.value = 0;   // 這裡測標格子，通膨設 0 才湊得出寬裕／建議／極限各種情況（生活費滑桿最低 18,000）
      ids.forEach(i => { const e = document.getElementById(i); e.value = 0; e.dispatchEvent(new Event('input')); });
      for (const reg of [18000, 19000, 20000, 21000, 22000, 24000, 27000, 30000]) {
        el.value = reg; el.dispatchEvent(new Event('input'));
        state.report = snapshot(); renderReport();
        const T = state.report.tiers, P = state.report.r.principal0, want = T.comfort != null && P <= T.comfort ? 0 : T.opt != null && P <= T.opt ? 1 : T.max != null && P <= T.max ? 2 : 3;
        const tds = [...document.querySelectorAll('#rpBody .rp-tiers td')], hit = tds.findIndex(td => td.classList.contains('hit'));
        out.push([want, hit]);
      }
      inf.value = infOld; el.value = old; el.dispatchEvent(new Event('input'));
      ids.forEach((i, k) => { const e = document.getElementById(i); e.value = olds[k]; e.dispatchEvent(new Event('input')); });
      return out;
    });
    expect(tierRuns.every(([w, h]) => h === (w === 3 ? -1 : w)) && new Set(tierRuns.map(x => x[0])).size >= 3, '報告：能貸多少在寬裕／建議／極限／超過各種情況都標對格子' + ' ' + JSON.stringify(tierRuns));
  }
  await r.pg.click('#tabbtn-buy'); await r.pg.click('#cNegoBtn'); await r.pg.waitForTimeout(300); expect(await r.pg.$eval('#ngDlg', e => e.open), '談價小卡打得開'); await r.pg.click('#ngClose');
  await r.pg.click('#cReportBtn'); await r.pg.waitForTimeout(300); expect(VF_ALL.test((await r.pg.$eval('#rpMeta', e => e.textContent)).split('帳目核對 ')[1] || ''), '報告打得開、核對沒有不符'); await r.pg.click('#rpClose');
  { // 列印／存成 PDF：內容放進 #printArea、切淺色、檔名帶車型日期；印完還原
    await r.pg.evaluate(() => { document.documentElement.setAttribute('data-theme', 'dark'); window.print = () => { const a = document.getElementById('printArea'); window.__p = { title: document.title, theme: document.documentElement.getAttribute('data-theme'), html: a.innerHTML, land: a.className, page: (document.getElementById('printPage') || {}).textContent || '' }; }; });
    const run = async (open, btn) => { await open(); await r.pg.click(btn); await r.pg.waitForTimeout(200); const x = await r.pg.evaluate(() => window.__p); await r.pg.evaluate(() => window.dispatchEvent(new Event('afterprint'))); const after = await r.pg.evaluate(() => [document.title, document.documentElement.getAttribute('data-theme'), getComputedStyle(document.getElementById('printArea')).display]); return { x, after }; };
    const rp = await run(async () => { await r.pg.click('#tabbtn-buy'); await r.pg.click('#cReportBtn'); await r.pg.waitForTimeout(200); await r.pg.check('#rpWithNego'); }, '#rpPrint');
    const dt = await run(async () => { await r.pg.click('#tabbtn-ledger'); await r.pg.click('#ledgerSubTabs [data-sub="monthly"]'); await r.pg.check('#dtAll'); }, '#dtPrint');
    const tr = await run(async () => { await r.pg.click('#tabbtn-trend'); }, '#trPrint');
    const restored = o => o.after[0] === 'J Space 購車評估' && o.after[1] === 'dark' && o.after[2] === 'none';   // 內容保留但畫面上隱藏
    expect(/J Space 購車方案報告｜CQ373｜\d{4}\/\d+\/\d+<\/b><\/div>/.test(rp.x.html) && !/pa-head[^]*?退稅與賣車款[^]*?<\/div>\s*<div class="report">/.test(rp.x.html) && /class="report nego-page"/.test(rp.x.html), '列印報告：頁首單行（車型＋日期）、談價攻略獨立一頁');
    expect(/^購車方案報告_CQ373_\d{8}$/.test(rp.x.title) && rp.x.theme === 'light' && /購車方案報告：/.test(rp.x.html) && /車商談價攻略/.test(rp.x.html) && /portrait/.test(rp.x.page) && restored(rp), '列印報告：含談價攻略、淺色、直式、檔名帶車型日期、印完還原');
    expect(/^逐月明細_/.test(dt.x.title) && (dt.x.html.match(/年逐月收支與水位/g) || []).length === 8 && dt.x.land === 'landscape' && /landscape/.test(dt.x.page) && restored(dt), '列印逐月明細：全部年度、橫式、印完還原');
    expect(/^壓力與走勢_/.test(tr.x.title) && /2027 年每個月的現金壓力/.test(tr.x.html) && /年底結算/.test(tr.x.html) && restored(tr), '列印壓力與走勢：月曆與年度結算、印完還原');
    { // iPhone Safari 只接受點擊當下同步呼叫 print()（事故：手機按了完全沒反應）；深色主題下列印仍是淺色
      await r.pg.click('#tabbtn-buy'); await r.pg.click('#cReportBtn'); await r.pg.waitForTimeout(200);
      const sync = await r.pg.evaluate(() => { let n = 0; window.print = () => { n++; }; document.getElementById('rpPrint').click(); const a = n; document.getElementById('dtPrint').click(); document.getElementById('trPrint').click(); return [a, n]; });
      await r.pg.evaluate(() => { window.dispatchEvent(new Event('afterprint')); document.documentElement.setAttribute('data-theme', 'dark'); });
      await r.pg.emulateMedia({ media: 'print' });
      const pc = await r.pg.evaluate(() => [getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(), getComputedStyle(document.documentElement).getPropertyValue('--ink').trim(), getComputedStyle(document.getElementById('printArea')).display, document.getElementById('printArea').innerText.length]);
      await r.pg.emulateMedia({ media: null }); await r.pg.evaluate(() => document.documentElement.removeAttribute('data-theme'));
      expect(sync[0] === 1 && sync[1] === 3, '列印：三個列印按鈕都在點擊當下同步呼叫 print()');
      expect(pc[0].toUpperCase() === '#F5F7FA' && pc[1].toUpperCase() === '#0F172A' && pc[2] === 'block' && pc[3] > 100, '列印：afterprint 提早觸發、主題已切回深色時，列印仍是淺色且內容還在');
    }
    { // 安裝成 App 的視窗會默默忽略 print()：要還原主題、留著列印內容、提示 ⌘P／Ctrl+P（事故：桌面安裝版只變淺色）
      await r.pg.clock.install();
      await r.pg.click('#tabbtn-buy'); await r.pg.click('#cReportBtn'); await r.pg.clock.runFor(300);
      await r.pg.evaluate(() => { document.documentElement.setAttribute('data-theme', 'dark'); window.print = () => {}; document.execCommand = () => false; });
      await r.pg.click('#rpPrint');
      const mid = await r.pg.evaluate(() => [document.getElementById('printHelp').hidden, document.documentElement.getAttribute('data-theme')]);
      await r.pg.clock.runFor(1600);
      const ign = await r.pg.evaluate(() => [document.getElementById('printHelp').hidden, document.documentElement.getAttribute('data-theme'), document.getElementById('printArea').innerText.length, document.title]);
      await r.pg.emulateMedia({ media: 'print' });
      const pm = await r.pg.evaluate(() => [getComputedStyle(document.getElementById('printArea')).display, getComputedStyle(document.getElementById('printHelp')).display]);
      await r.pg.emulateMedia({ media: null });
      await r.pg.click('#printHelpClose');
      // 列印畫面有出來（觸發 beforeprint）就不提示
      await r.pg.evaluate(() => { window.print = () => window.dispatchEvent(new Event('beforeprint')); });
      await r.pg.click('#tabbtn-buy'); await r.pg.click('#cReportBtn'); await r.pg.clock.runFor(300); await r.pg.click('#rpPrint'); await r.pg.clock.runFor(1600);
      const ok2 = await r.pg.evaluate(() => [document.getElementById('printHelp').hidden, document.documentElement.getAttribute('data-theme')]);
      await r.pg.evaluate(() => { window.dispatchEvent(new Event('afterprint')); document.documentElement.removeAttribute('data-theme'); });
      expect(mid[0] === true && mid[1] === 'light' && ign[0] === false && ign[1] === 'dark' && ign[2] > 100 && ign[3] === 'J Space 購車評估' && pm[0] === 'block' && pm[1] === 'none', '列印被忽略時：1.5 秒後還原深色與標題、跳出 ⌘P／Ctrl+P 提示，列印內容還在（按 ⌘P 會印報告）');
      expect(ok2[0] === true && ok2[1] === 'light', '列印畫面有出來時：不跳提示');
      // 連按兩次：第一次被忽略、1.5 秒內再按且成功 → 不跳提示，印完標題回到原本的
      await r.pg.evaluate(() => { window.print = () => {}; });
      await r.pg.click('#tabbtn-buy'); await r.pg.click('#cReportBtn'); await r.pg.clock.runFor(300); await r.pg.click('#rpPrint'); await r.pg.clock.runFor(500);
      await r.pg.evaluate(() => { window.print = () => window.dispatchEvent(new Event('beforeprint')); });
      await r.pg.click('#tabbtn-ledger'); await r.pg.click('#dtPrint'); await r.pg.clock.runFor(1600);
      await r.pg.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      const tw = await r.pg.evaluate(() => [document.getElementById('printHelp').hidden, document.title, document.documentElement.getAttribute('data-theme')]);
      expect(tw[0] === true && tw[1] === 'J Space 購車評估' && tw[2] === null, '連按兩次列印：不誤跳提示，標題與主題還原成原本的');
    }
    { // 列印媒體下：談價清單每一題都有方框（事故：第 5 題漏印）
      await r.pg.click('#tabbtn-buy'); await r.pg.click('#cReportBtn'); await r.pg.waitForTimeout(200); await r.pg.check('#rpWithNego');
      await r.pg.evaluate(() => { window.print = () => {}; }); await r.pg.click('#rpPrint'); await r.pg.waitForTimeout(200);
      await r.pg.emulateMedia({ media: 'print' });
      const bx = await r.pg.evaluate(() => { const ls = [...document.querySelectorAll('#printArea .check label')]; return { n: ls.length, want: negoQs(state.report).length, box: ls.every(l => getComputedStyle(l, '::before').content === '"□"'), inp: [...document.querySelectorAll('#printArea .check input')].every(i => getComputedStyle(i).display === 'none') }; });
      await r.pg.emulateMedia({ media: null }); await r.pg.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      expect(bx.n === bx.want && bx.n >= 5 && bx.box && bx.inp, '列印談價攻略：每一題（含第 5 題）都印出方框');
    }
    await r.pg.evaluate(() => document.documentElement.removeAttribute('data-theme'));
  }
  { // 壓力月曆：年度可切換、和逐月明細的年度連動、全部年度、點月份看明細、列印照選擇
    await r.pg.click('#tabbtn-trend');
    await r.pg.selectOption('#calYear', '2029'); await r.pg.waitForTimeout(100);
    const one = await r.pg.evaluate(() => ({ ids: [...document.querySelectorAll('#cal [data-cal-m]')].map(e => +e.dataset.calM), det: document.getElementById('detailYear').value, t: document.getElementById('calTitle').textContent,
      bal: document.querySelector('#cal [data-cal-m="28"] .mcell-bal').textContent === fmt(state.lastR.rows[28].bal) }));
    await r.pg.click('#cal [data-cal-m="28"]'); await r.pg.waitForTimeout(100);
    const ins = await r.pg.evaluate(() => ({ t: document.getElementById('monthInspector').innerText, bal: fmt(state.lastR.rows[28].bal), act: document.querySelector('#cal .mcell.active').dataset.calM }));
    await r.pg.click('#tabbtn-ledger'); await r.pg.click('#ledgerSubTabs [data-sub="monthly"]');
    await r.pg.selectOption('#detailYear', '2031'); await r.pg.waitForTimeout(100); await r.pg.click('#tabbtn-trend');
    const sync = await r.pg.evaluate(() => ({ cy: document.getElementById('calYear').value, act: (document.querySelector('#cal .mcell.active') || {}).dataset?.calM, t: document.getElementById('monthInspector').innerText }));
    await r.pg.check('#calAll'); await r.pg.waitForTimeout(100);
    const all = await r.pg.evaluate(() => ({ n: document.querySelectorAll('#cal [data-cal-m]').length, h: [...document.querySelectorAll('#cal .cal-yr')].map(e => e.textContent).join(), t: document.getElementById('calTitle').textContent }));
    await r.pg.evaluate(() => { window.print = () => { window.__p = document.getElementById('printArea').innerHTML; }; });
    await r.pg.click('#trPrint'); await r.pg.waitForTimeout(200);
    const pr = await r.pg.evaluate(() => window.__p); await r.pg.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    expect(one.ids.join() === Array.from({ length: 12 }, (_, i) => 24 + i).join() && one.det === '2029' && /^2029 年每個月的現金壓力/.test(one.t) && one.bal, '壓力月曆：選 2029 顯示那年 12 個月、逐月明細年度跟著變');
    expect(/2029 年 5 月明細/.test(ins.t) && ins.t.includes(ins.bal) && ins.act === '28', '壓力月曆：點 2029 年 5 月，明細顯示那個月');
    expect(sync.cy === '2031' && sync.act === '52' && /2031 年 5 月明細/.test(sync.t), '逐月明細改年度時，壓力月曆跟著換年、停在同一個月');
    expect(all.n === 96 && all.h === '2027 年,2028 年,2029 年,2030 年,2031 年,2032 年,2033 年,2034 年' && /^2027～2034 年/.test(all.t), '壓力月曆：全部年度顯示 96 個月（到 2034 年）、每年有標題');
    expect((pr.match(/class="cal-grid"/g) || []).length === 8 && /2027～2034 年每個月的現金壓力/.test(pr) && !/點擊月份/.test(pr), '列印壓力與走勢：照畫面印全部年度月曆');
    await r.pg.uncheck('#calAll'); await r.pg.selectOption('#calYear', '2027'); await r.pg.waitForTimeout(100);
  }
  await r.pg.click('#openAdvBtn'); await r.pg.fill('#net2', '65000'); await r.pg.click('#pfSave'); await r.pg.waitForTimeout(1000);
  expect(/已儲存/.test(await r.pg.$eval('#pfMsg', e => e.textContent)) && r.calls.filter(c => c.method === 'carProfile').map(c => c.args.net2).join() === '65000', '儲存個人參數：送出改過的值');
  if (r.errs.length) console.log('    errs:', r.errs.slice(0, 3));
  expect(!r.errs.length, '正常流程沒有 console 錯誤');
  await r.pg.context().close();

  r = await page(b, { handler: ok(null) });
  { const s = await st(r.pg); expect(s.inc === 's1' && VF_ALL.test(s.badge) && !/不準/.test(s.src), '沒有個人參數：保守直接用試算表收入、核對通過'); }
  { const u = await r.pg.evaluate(() => { document.getElementById('reportBtn').click(); const t = document.getElementById('carCostSum').textContent, rp = document.getElementById('rpBody').innerText; document.getElementById('rpClose').click(); return [t, rp]; });
    expect(/還沒填：空車折讓、首年保費、第 2 年起保費、小白每月稅險保/.test(u[0]) && /還沒填：空車折讓/.test(u[1]), '沒存過車價欄位：進階設定與報告都提醒還沒填哪些'); }
  { // 沒存過的欄位顯示使用中的值與來源；樂觀用估算值
    const v = await r.pg.evaluate(() => { const g = id => document.getElementById(id).value, tag = id => document.querySelector(`.pf-src[data-for="${id}"]`).textContent;
      return { g2: +g('gross2'), n2: +g('net2'), t2: tag('gross2'), ef: +g('pfEfTarget'), tef: tag('pfEfTarget'), pch: +g('pfPchome'), gem: +g('pfGemini'), tgem: tag('pfGemini'), hint: !document.getElementById('s2Hint').hidden,
        items: [...document.querySelectorAll('#pfSubsList label')].map(l => l.textContent.replace(/\s+/g, ' ').trim()), D: [D.efTarget, D.pchome, D.gemini] }; });
    const wh = 0.95, g1 = Math.round(B.merit / (2 * wh) / 10) * 10, g2 = Math.round(g1 * 1.04 / 10) * 10;
    expect(v.g2 === g2 && v.n2 === B.pay + Math.round((g2 - g1) * 0.93) && v.t2 === '估算' && v.hint, '沒存過：樂觀的應發、實發自動帶入估算值並標「估算」');
    expect(v.ef === 100000 && v.tef === '來自試算表' && v.pch === 1500 && v.gem === GEMINI && v.tgem === '來自卡費表' && v.D.join() === [100000, 1500, GEMINI].join(), '沒存過：備用金目標、PCHOME、Gemini 顯示使用中的值與來源');
    expect(v.items.length === 4 && !v.items.some(x => /PCHOME/.test(x)) && v.items.some(x => /年繳服務丙\s*100$/.test(x)), '可停訂閱：列出卡費表的訂閱（不含分期），年繳攤成每月平均');
    const none = await r.pg.evaluate(() => budgetPlan(read(), 'CQ373').steps.some(x => x.k === '訂閱'));
    await r.pg.evaluate(() => { [...document.querySelectorAll('#pfSubsList [data-sub]')].slice(0, 2).forEach(c => { c.checked = true; }); document.getElementById('pfSubsList').dispatchEvent(new Event('change')); });
    const two = await r.pg.evaluate(() => ({ amt: SUBS_CUT.amount, step: budgetPlan(Object.assign(read(), { regular: 40000 }), 'CQ373').steps.find(x => x.k === '訂閱') }));
    expect(!none && two.amt === 400 && two.step && two.step.cut === 400, '可停訂閱：沒勾就不停；勾兩項時一鍵配預算可停 400');
  }
  { // 事故：沒填收入時按「收入」切到保守／樂觀，計算沒變、奉獻核對卻判成不符
    expect(/保守/.test(await r.pg.$eval('#incBadge', e => e.textContent)), '沒有個人參數：收入按鈕顯示「保守」');
    await r.pg.click('#tabbtn-cars'); await r.pg.click('#incBadge'); await r.pg.waitForTimeout(300);
    const bad = await r.pg.evaluate(() => runVerify().filter(x => x.level === 'bad').map(x => x.name));
    expect(await r.pg.$eval('#incMode', e => e.value) === 's2' && /樂觀/.test(await r.pg.$eval('#incBadge', e => e.textContent)) && !bad.length, '沒存過第二階段時按收入：用估算值切到樂觀、核對沒有不符' + (bad.length ? '（' + bad.join('、') + '）' : ''));
    await r.pg.evaluate(() => { const e = document.getElementById('incMode'); e.value = 's2'; e.dispatchEvent(new Event('change')); }); await r.pg.waitForTimeout(200);
    const bad2 = await r.pg.evaluate(() => runVerify().filter(x => x.level === 'bad').map(x => x.name));
    expect(!bad2.length, '沒有個人參數但手動選樂觀：核對沒有不符' + (bad2.length ? '（' + bad2.join('、') + '）' : ''));
  }
  await r.pg.context().close();

  r = await page(b, { handler: async body => body.method === 'carData' ? { ok: true, data: Object.assign(carData(PROFILE), { post: undefined }) } : { ok: true, data: { backend: 'x' } } });
  { const s = await st(r.pg); expect(/郵局優存/.test(s.gate + s.src) && /後端需要更新/.test(s.gate + s.src), '後端沒回傳郵局優存：提示更新後端'); }
  await r.pg.context().close();

  r = await page(b, { handler: async () => ({ ok: false, error: '未知的功能：carData' }) });
  { const s = await st(r.pg); expect(/立即更新/.test(s.gate) && /未知的功能：carData/.test(s.gate), '後端舊版：提示立即更新並附原始訊息'); }
  await r.pg.context().close();

  r = await page(b, { handler: async () => ({ ok: false, error: '密碼錯誤或尚未執行 setup()' }), cache: carData(PROFILE) });
  { const s = await st(r.pg); expect(!s.gate && /上次讀到/.test(s.src) && /密碼不對/.test(s.src), '密碼錯但有快取：顯示上次資料並說明原因'); }
  await r.pg.context().close();

  }
  if (on(2)) {
  { // 審計收尾：燈號分級、行動清單排序、負零、新支出文案
    r = await page(b, { handler: ok(PROFILE) });
    const lv = await r.pg.evaluate(() => {
      const p0 = read(), out = [], T0 = D.efTarget;
      for (const T of [T0, T0 * 6]) {   // 目標放大 → 達成率變低
        D.efTarget = T;
        for (const reg of [9000, 15000, 18000, 21000, 24000, 27000, 30000, 34000]) {
          const p = Object.assign({}, p0, { regular: reg, irregular: 0, lifeEnv: 0, optIrr: 0 }), h = health(p, 'CQ373'), x = h.r;
          const rate = x.rows[x.minBalIdx].ef / D.efTarget, zero = x.firstBreak !== null || !!availZero(x) || h.spare < 1000;
          const want = zero ? 'red' : (h.spare >= 2000 && rate >= 0.3 ? 'green' : 'amber');
          out.push([h.level, want, h.spare >= 2000 && rate < 0.3 && !zero]);
        }
      }
      D.efTarget = T0;
      return out;
    });
    expect(lv.every(([a, b]) => a === b) && new Set(lv.map(x => x[0])).size >= 2 && lv.some(x => x[2] && x[0] === 'amber'),
      '燈號：紅＝第一層歸零或月剩 < 1,000；綠＝月剩 ≥ 2,000 且最吃緊時永豐達成率 ≥ 30%；月剩夠但達成率低也是黃燈 ' + JSON.stringify(lv.map(x => x[0])));
    // 報告與看板同一個燈號文字
    await r.pg.click('#tabbtn-buy'); await r.pg.click('#cReportBtn'); await r.pg.waitForTimeout(200);
    const same = await r.pg.evaluate(() => { const lvl = state.report.h.level; return document.querySelector('#rpBody .rp-banner b').textContent === LV[lvl] && document.getElementById('vPill').textContent === LV[health(read(), state.car).level]; });
    await r.pg.click('#rpClose');
    expect(same, '燈號：報告橫幅和看板顯示同一套文字');
    // 行動清單：交車月 1～6 都依時間遞增；1 月交車時下訂在 2026/12。時程會看今天的日期（TODAY）
    const steps = await r.pg.evaluate(() => {
      const el = document.getElementById('startMonth'), old = el.value, res = [];
      for (let sm = 1; sm <= 6; sm++) {
        el.value = sm; el.dispatchEvent(new Event('change', { bubbles: true }));
        state.report = snapshot(); renderReport();
        const lis = [...document.querySelectorAll('#rpBody .rp-steps li')], li = lis.map(x => x.innerText), keys = lis.map(x => x.querySelector('b').textContent.split('/').map(Number));
        res.push({ sm, asc: keys.every((k, i) => !i || k[0] > keys[i - 1][0] || (k[0] === keys[i - 1][0] && k[1] >= keys[i - 1][1])), order1226: /下訂/.test(li.find(t => t.startsWith('2026/12')) || ''), jan: li.find(t => t.startsWith('2027/1')) || '' });
      }
      el.value = old; el.dispatchEvent(new Event('change', { bubbles: true }));
      return res;
    });
    expect(steps.every(x => x.asc) && steps[0].order1226 && !/下訂/.test(steps[0].jan) && steps.slice(1).every(x => !x.order1226 && /下訂/.test(x.jan)),
      '行動清單：交車月 1～6 都照時間排序；1 月交車時下訂提前到 2026/12');
    // 負零
    const nz = await r.pg.evaluate(() => {
      const t = [fmt(-0.3), fmt(-0), fmt(-0.49), wan(-1), wan(-40), fmt(-0.6)];
      showTab('ledger'); document.getElementById('dtAll').checked = false; render();
      const txt = document.getElementById('detailTable').innerText + document.getElementById('yearTable').innerText + document.getElementById('cal').innerText;
      return { t, any: /(^|[^\d])-0(?![\d,.])/.test(txt) };
    });
    expect(nz.t.join('|') === '0|0|0|0.0 萬|0.0 萬|-1' && !nz.any, '負零：格式化不再印出 -0；明細、年底結算、月曆都沒有 -0');
    // 新支出文案：2028 起有沒有動用備用金
    const ab = await r.pg.evaluate(() => {
      const ids = ['regular', 'lifeEnv', 'optIrr'], old = ids.map(i => document.getElementById(i).value), res = [];
      const set = vs => ids.forEach((i, k) => { const e = document.getElementById(i); e.value = vs[k]; e.dispatchEvent(new Event('input', { bubbles: true })); });
      // 明確設定退稅先補備用金、剩下提前還本（不依賴別的步驟留下的設定）
      const oldFill = document.getElementById('fillEF').checked, oldDest = state.dest;
      document.getElementById('fillEF').checked = true; state.dest = 'paydown';
      const inf = document.getElementById('inflate'), infOld = inf.value; inf.value = 0;   // 測文案切換；通膨 0 才找得到兩種情況
      // 找一個「2028 起還會動用備用金，但還有吸收空間」的生活費，和一個完全不動用的
      const pick = [[18000, 0, 0]];
      for (let v = 20000; v <= 40000 && pick.length < 2; v += 1000) { set([v, 0, 0]); const pp = read(), xx = simulate(pp, state.car); if (xx.rows.slice(12).some(z => z.draw > 0.5) && absorb(pp, state.car) != null) pick.push([v, 0, 0]); }
      for (const v of pick) {
        set(v); const x = simulate(read(), state.car), d28 = x.rows.slice(12).some(z => z.draw > 0.5);
        state.report = snapshot(); renderReport();
        const rp = [...document.querySelectorAll('#rpBody dt')].find(d => /還能吸收的新支出/.test(d.textContent)).nextElementSibling.textContent;
        res.push({ d28, trend: document.getElementById('absorb').textContent, rp });
      }
      document.getElementById('fillEF').checked = oldFill; state.dest = oldDest; inf.value = infOld;
      set(old); return res;
    });
    expect(ab.length === 2 && !ab[0].d28 && ab[1].d28 && ab.every(x => x.d28 ? /逐年淨縮水/.test(x.trend) && /逐年淨縮水/.test(x.rp) : !/逐年淨縮水/.test(x.trend + x.rp)),
      '新支出文案：2028 起還會動用備用金時寫「逐年淨縮水」，不會動用時維持原句（壓力與走勢、報告同步）');    expect(!r.errs.length, '審計收尾：沒有錯誤');
    await r.pg.context().close();
  }
  { // 使用者走查修正：報告／談價小卡不改設定、開口目標說明、橫幅燈號、安全線文字、刻度條顏色、手機折行、郵局轉 ETF
    r = await page(b, { handler: ok(PROFILE) });
    const pg = r.pg, conclNow = () => pg.evaluate(() => [...document.querySelectorAll('#tab-buy .cmp-col.now dd')].map(x => x.textContent).join('|'));
    // 1) 打開談價小卡、決策報告前後：表單設定與「照現在的花法」都不變；報告本身用調整後的花法
    await pg.click('#tabbtn-buy');
    const before = await pg.evaluate(() => JSON.stringify(captureScenario())), n0 = await conclNow();
    await pg.click('#cNegoBtn'); await pg.waitForTimeout(200);
    const ngTxt = await holdText(pg);
    await pg.click('#ngClose');
    const mid = await pg.evaluate(() => JSON.stringify(captureScenario())), n1 = await conclNow();
    await pg.click('#cReportBtn'); await pg.waitForTimeout(200);
    const rep = await pg.evaluate(() => ({ adj: state.report.p.regular, plan: budgetPlan(read(), state.car).regular, cur: read().regular }));
    await pg.click('#rpClose');
    const after = await pg.evaluate(() => JSON.stringify(captureScenario())), n2 = await conclNow();
    expect(before === mid && mid === after && n0 === n1 && n1 === n2 && n0.length > 0, '談價小卡、決策報告不再偷改設定，「照現在的花法」不變');
    expect(rep.adj === rep.plan && rep.cur !== rep.plan, '報告仍用調整後的花法計算（生活費＝一鍵配預算的值，但表單維持原值）');
    // 2) 開口目標的說明：報價超過可以成交時不寫「比報價少 2 萬」；超過放棄線有紅字提醒
    const ng = await pg.evaluate(() => { const S = planSnapshot(), L = negoLines(S); return { L, opt: S.tiers.opt + L.d, list: S.need }; });
    expect(ng.L.fit === (ng.opt >= ng.list) && (ng.L.fit ? /比報價/.test(ngTxt) : /比可以成交再少 2 萬/.test(ngTxt) && !/比報價 [\d.]+ 萬 少 2 萬/.test(ngTxt)) &&
      (ng.L.overWalk === /已超過放棄線/.test(ngTxt)), '談價小卡：開口目標說明和數字一致，超過放棄線有提醒');
    const fitCase = await pg.evaluate(() => { const L = negoLines({ need: 758800, quote: 758800, nDown: 0, tiers: { opt: 758800, max: 800000 } }); return L.fit && !L.overWalk; });
    expect(fitCase, '談價：報價剛好等於建議額度時算「在建議內」（不被取整誤判）');
    // 3) 結論橫幅：要付頭期的分支，燈號＝付頭期後重算的燈號
    const bn = await pg.evaluate(() => {
      const ids = ['regular', 'lifeEnv', 'optIrr'], old = ids.map(i => document.getElementById(i).value), out = [];
      for (const v of [15000, 20000, 25000, 30000, 34000]) {
        document.getElementById('regular').value = v; document.getElementById('regular').dispatchEvent(new Event('input', { bubbles: true })); showTab('buy'); render();
        const { bp, A } = state.concl, pill = document.getElementById('cPill').textContent;
        if (A.down > 0) out.push(pill === '付頭期後：' + LVS[health(bp.plan, state.car, { loanOverride: A.need - A.down }).level]);
      }
      ids.forEach((i, k) => { document.getElementById(i).value = old[k]; }); render();
      return out;
    });
    expect(bn.length > 0 && bn.every(Boolean), '結論橫幅：要付頭期時，燈號是付頭期後重算的結果（不再固定黃燈）');
    // 4) 安全線文字與刻度條顏色
    const g = await pg.evaluate(() => {
      const txt0 = (showTab('cars'), render(), document.body.innerText);
      // 生活費夠低，寬裕／建議額度都存在，才分得出綠、黃兩段
      const ids = ['regular', 'lifeEnv', 'optIrr'], old = ids.map(i => document.getElementById(i).value);
      const setv = vs => { ids.forEach((i, k) => { document.getElementById(i).value = vs[k]; }); document.getElementById('regular').dispatchEvent(new Event('input', { bubbles: true })); render(); };
      setv([18000, 0, 0]);
      const p = read(), t = loanTiers(p, state.car), r = simulate(p, state.car), cur = r.principal0;
      const sm = Math.max(900000, (t.max || 0) * 1.25, cur * 1.15), pct = v => Math.max(0, Math.min(100, (v / sm) * 100));
      const out = { txt: txt0, both: t.comfort != null && t.opt > t.comfort, gw: parseFloat(document.getElementById('gzGreen').style.width), ga: parseFloat(document.getElementById('gzAmber').style.width),
        eg: +pct(t.comfort || 0).toFixed(1), ea: +Math.max(0, pct(t.opt || 0) - pct(t.comfort || 0)).toFixed(1) };
      setv(old);
      return out;
    });
    expect(!/才算寬裕|安全緩衝/.test(g.txt) && /最低安全線/.test(g.txt), '文字：1,000 是最低安全線，不再說成寬裕或安全緩衝');
    expect(g.both && g.gw === g.eg && g.ga === g.ea, '刻度條：綠色到寬裕金額、黃色到建議金額，和燈號一致');
    // 4b) 最多可花、建議少花、車型卡片上限都用「每月留 1,000」；照最多可花的生活費算，燈號不是紅燈
    const mx = await pg.evaluate(() => {
      const ids = ['regular', 'lifeEnv', 'optIrr'], old = ids.map(i => document.getElementById(i).value);
      const setv = vs => { ids.forEach((i, k) => { document.getElementById(i).value = vs[k]; }); document.getElementById('regular').dispatchEvent(new Event('input', { bubbles: true })); render(); };
      const out = [];
      for (const vs of [[30000, 4000, 7500], [22000, 4000, 0], [19000, 0, 0]]) {
        setv(vs); showTab('cars'); render();
        const p = read(), now = p.regular + p.irregular, m = maxLiving(p, state.car, 1000), num = t => +String(t).replace(/[^\d]/g, '');
        const lMax = document.getElementById('lMax').textContent, head = document.getElementById('vHead') ? document.getElementById('vHead').textContent : document.getElementById('tab-cars').innerText;
        const cut = /建議每月少花 ([\d,]+) 元/.exec(head);
        const atMax = m == null ? null : health(p, state.car, { regular: m, irregular: 0 }).level;
        const verdict = document.getElementById('loanVerdict').innerText, need = /生活費降到 ([\d,]+) 元以下/.exec(verdict);
        out.push({ vs, m, lMax: num(lMax), cut: cut ? num(cut[1]) : null, expCut: m == null ? null : Math.ceil(Math.max(0, now - m) / 100) * 100, atMax, need: need ? num(need[1]) : null,
          cardOk: CARS.every(c => { const x = maxLiving(p, c.id, 1000); return document.getElementById('carCards').innerText.includes(x == null ? '—' : fmt(x) + ' 元'); }) });
      }
      setv(old); return out;
    });
    expect(mx.every(o => o.m == null || (o.lMax === o.m && o.atMax !== 'red' && (o.cut == null || o.cut === o.expCut) && (o.need == null || o.need === o.m))) && mx.every(o => o.cardOk) && mx.some(o => o.cut != null),
      '生活費上限：最多可花、建議少花、降到 X 以下、車型卡片都用每月留 1,000；照上限花不會是紅燈');
    // 4c) 說明文字：穩定年度 2028 起；結論欄只有一列「全額貸款時」
    const tx = await pg.evaluate(() => { showTab('buy'); render(); return { hint: document.getElementById('loanHint').textContent, cols: [...document.querySelectorAll('#cCompare .cmp-col')].map(c => [...c.querySelectorAll('dt')].filter(d => d.textContent.startsWith('全額貸款時')).length) }; });
    expect(/最差的一年（車貸期間、含通膨）/.test(tx.hint) && !/2029 年起/.test(tx.hint) && tx.cols.length === 2 && tx.cols.every(n => n === 1), '文字：貸款說明寫明用最差的一年；結論每欄只有一列「全額貸款時」');
    // 5) 郵局轉 009816：會缺錢的年度（當年 1～12 月有動用備用金或平衡金為負）整年不轉；不缺錢的年度照樣會轉
    const pe = await pg.evaluate(() => {
      const p0 = read(); let bad = 0, moved = 0;
      for (const reg of [12000, 16000, 20000, 24000, 28000, 34000]) for (const efMerge of [false, true]) {
        const x = simulate(Object.assign({}, p0, { regular: reg, efMerge, postToEtf: true }), state.car);
        const sc = shortCycles(x.rows);
        x.rows.forEach(z => { if (z.postEtf > 0 && sc.has(cycOf(z.i))) bad++; if (z.postEtf > 0) moved++; });
        // 年度：1～12 月日曆年
        if (cycOf(0) !== 0 || cycOf(11) !== 0 || cycOf(12) !== 1 || cycOf(95) !== 7) bad += 1000;
      }
      return { bad, moved };
    });
    // 做法 B：擋掉轉出後郵局變多、永豐補得少，可能讓「下一年」也變成缺錢年度 → 要再算一輪（用假的單次模擬直接構造）
    const it = await pg.evaluate(() => {
      const real = simulateOnce, calls = [], row = (i, o) => Object.assign({ i, draw: 0, bal: 100, postEtf: 0 }, o);
      const C = c => D.bonusM + c * 12 + 3;   // 第 c 年度裡的一個月
      simulateOnce = (q, carId, block) => {
        calls.push([...block].sort().join(','));
        const rows = [row(C(1), { draw: 100 })];
        if (!block.has(1)) rows.push(row(C(1) + 1, { postEtf: 1000 }));
        if (block.has(1)) rows.push(row(C(2), { bal: -100 }));      // 第 1 年擋掉之後，第 2 年才變成缺錢
        if (!block.has(2)) rows.push(row(C(2) + 1, { postEtf: 1000 }));
        return { rows, tag: block.size };
      };
      try { const x = simulate({ postToEtf: true }, 'CQ373'); return { calls, tag: x.tag }; } finally { simulateOnce = real; }
    });
    expect(it.calls.join('|') === '|1|1,2' && it.tag === 2, '郵局轉 009816：擋掉之後又多出缺錢年度時會再算一輪，直到穩定');
    expect(pe.bad === 0 && pe.moved > 0, '郵局轉 009816：會缺錢的年度整年不轉（做法 A、B 都算到穩定），不缺錢的年度照樣轉');
    expect(!r.errs.length, '走查修正：沒有錯誤');
    await pg.context().close();
    // 6) 手機 390 寬：燈號不折行、四個分頁都看得到
    const m = await page(b, { handler: ok(PROFILE), w: 390 });
    await m.pg.click('#tabbtn-buy');
    const mob = await m.pg.evaluate(() => {
      const dd = [...document.querySelectorAll('#tab-buy .cmp-col dd.lv')], lh = dd.map(d => d.getBoundingClientRect().height / parseFloat(getComputedStyle(d).lineHeight || 20));
      const tabs = [...document.querySelectorAll('.main-tabs button')].map(b => b.getBoundingClientRect().right);
      return { n: dd.length, single: dd.every(d => d.getClientRects().length === 1 && d.getBoundingClientRect().height < 30), tabs, vw: innerWidth };
    });
    expect(mob.n === 2 && mob.single && mob.tabs.length === 4 && mob.tabs.every(x => x <= mob.vw), '手機：燈號一行顯示、四個分頁不用滑就看得到');
    await m.pg.screenshot({ path: path.join(tmpdir(), 'car-walk-phone.png') }); console.log('  截圖 ' + path.join(tmpdir(), 'car-walk-phone.png'));
    await m.pg.context().close();
  }
  { // 多的錢盡快買 009816：只留到下次年終、2027 也算、不夠時先備用金再賣 009816、資產累積卡片
    r = await page(b, { handler: ok(PROFILE) });
    const pg = r.pg;
    const E = await pg.evaluate(() => {
      const p0 = read(), out = {};
      const mk = vs => Object.assign({}, p0, { regular: vs[0], lifeEnv: vs[1], optIrr: vs[2], irregular: vs[1] + vs[2], etfYearly: true, etfBuffer: 0 });
      const runs = [[18000, 0, 0], [20000, 2000, 0], [23100, 4000, 7500]].map(vs => ({ vs, q: mk(vs), x: simulate(mk(vs), 'CQ373') }));
      // 1) 年終買完：到下次年終前（同一期）不會動用備用金、不會賣，日常平衡金不低於安全墊；2028 起買到「再多 1,000 就會低於安全墊」為止
      let win = true, maximal = true, bought = 0;
      runs.forEach(({ x }) => x.rows.forEach(z => {
        if (z.m !== D.bonusM + 1) return;
        const W = x.rows.slice(z.i, Math.min(96, z.i + 12));
        // 每年 2 月（2028 起、整期在模擬期間內）：買到最多，同一期的最低點一定不到 1,000（有買沒買都檢查）
        if (z.i >= 12 && z.i + 11 <= 95 && Math.min(...W.map(w => w.bal)) >= 1000) maximal = false;
        if (!((z.etfBuy || 0) + (z.extraEF || 0) > 0.5)) return;
        bought++;
        if (W.some(w => w.draw > 0.5 || w.etfSell > 0.5 || w.bal < -0.5)) win = false;
      }));
      out.win = win; out.maximal = maximal; out.bought = bought;
      // 2) 2027 年 2 月也算：有多的錢的情境 2027 年 2 月有自動買進
      out.y27 = runs[0].x.rows[D.bonusM].etfBuy > 0.5;
      // 3) 賣出順序：只在備用金用完的月份賣；賣完日常平衡金 ≥ 0（009816 全賣光還不夠時才會是負的，賣光時剛好歸零、不留零頭）；手上還有 009816 時不借稅保信封
      const sellRun = runs.find(o => o.x.rows.some(z => z.etfSell > 0.5));
      out.hasSell = !!sellRun;
      out.order = runs.every(({ x }) => x.rows.every(z => (!(z.etfSell > 0.5) || (z.ef < 0.5 && (z.bal > -0.5 || z.etf === 0))) && (!(z.i > 0 && z.bal < -0.5) || z.etf < 0.5)));
      // 4) 燈號：第一次賣出時已經算「第一層歸零」；賣出的年度算缺錢年度
      if (sellRun) { const fs = sellRun.x.rows.find(z => z.etfSell > 0.5), az = availZero(sellRun.x), sc = shortCycles(sellRun.x.rows);
        out.light = !!az && az.i <= fs.i && sellRun.x.rows.filter(z => z.etfSell > 0.5).every(z => sc.has(cycOf(z.i))) && health(sellRun.q, 'CQ373').level === 'red'; }
      // 郵局超過目標的部分（做法 B）要先用完才賣 009816；用到郵局的年度算缺錢年度、那個月燈號算第一層歸零
      const runsB = runs.map(o => { const q = Object.assign({}, o.q, { efMerge: true }); return { vs: o.vs, q, x: simulate(q, 'CQ373') }; });
      out.postFirst = runsB.every(({ x }) => x.rows.every(z => !(z.etfSell > 0.5) || z.ef + z.postBal <= D.efTarget + 0.5));
      // 做法 A：郵局是定海神針，賣 009816、借稅保信封時都不動郵局
      out.anchorA = runs.every(({ x }) => x.rows.every(z => !(z.postDraw > 0) && z.postEtf === 0));
      { // 目標調低：郵局很早就超過目標，和賣 009816 會在同一段時間發生，才看得出先後
        const T0 = D.efTarget; D.efTarget = 20000;
        try { const x = simulate(Object.assign(mk([23100, 4000, 7500]), { efMerge: true }), 'CQ373');
          out.postFirstLow = x.rows.some(z => z.postDraw > 0.5) && x.rows.some(z => z.etfSell > 0.5) && x.rows.every(z => !(z.etfSell > 0.5) || z.ef + z.postBal <= D.efTarget + 0.5);
        } finally { D.efTarget = T0; } }
      const pdRun = runsB.find(o => o.x.rows.some(z => z.postDraw > 0.5));
      out.pd = !!pdRun && pdRun.x.rows.filter(z => z.postDraw > 0.5).every(z => shortCycles(pdRun.x.rows).has(cycOf(z.i)) && z.bal + z.ef < 0.5);
      // 截圖的問題：每年都缺錢時，最吃緊那個月的「永豐＋郵局」達成率不會超過 100%（郵局多的錢已經拿來補日常）
      out.tight = runsB.filter(o => shortCycles(o.x.rows).size === 8).map(({ x }) => x.rows[x.minBalIdx].efWide / D.efTarget);
      // 關掉時不賣
      out.offNoSell = runs.every(({ q }) => simulate(Object.assign({}, q, { etfYearly: false }), 'CQ373').rows.every(z => !(z.etfSell > 0.5)));
      return out;
    });
    expect(E.bought > 0 && E.win && E.maximal, '多的錢買 009816：年終買完到下次年終前不動用、不賣、不低於安全墊；只留到下次年終（2028 起買到再多 1,000 就不夠）');
    expect(E.y27, '多的錢買 009816：2027 年 2 月也算');
    expect(E.hasSell && E.order && E.offNoSell, '多的錢買 009816：不夠時先動用備用金、再賣 009816、最後才借稅保信封；沒勾時不賣');
    expect(E.light, '多的錢買 009816：靠賣 009816 撐的月份燈號照樣算第一層歸零（紅燈），那一年算缺錢年度');
    expect(E.anchorA, '做法 A：郵局定海神針，賣 009816、借稅保信封時都不動郵局');
    expect(E.postFirst && E.postFirstLow && E.pd && E.tight.length > 0 && E.tight.every(v => v <= 1 + 1e-9), '郵局超過目標的部分：先於賣 009816 補日常、算缺錢年度；每年都缺錢時最吃緊月的達成率不超過 100%');
    // 5) 帳目核對：有賣、有買兩種設定下，公式項目都通過
    const vf = await pg.evaluate(() => {
      const ids = ['regular', 'lifeEnv', 'optIrr'], old = ids.map(i => document.getElementById(i).value), res = [];
      const setv = vs => { ids.forEach((i, k) => { document.getElementById(i).value = vs[k]; }); document.getElementById('regular').dispatchEvent(new Event('input', { bubbles: true })); render(); };
      document.getElementById('etfYearly').checked = true;
      for (const vs of [[18000, 0, 0], [23100, 4000, 7500]]) { setv(vs); res.push(runVerify().filter(v => v.group === '公式' && v.level === 'bad').map(v => v.name)); }
      setv(old); return res;
    });
    expect(vf.every(x => !x.length), '多的錢買 009816：帳目核對的公式項目全部通過（含賣 009816）' + (vf.flat().length ? '：' + vf.flat().join('、') : ''));
    // 6) 資產累積卡片：數字等於開／關兩次模擬；沒勾時有開啟按鈕；手機不橫向捲動
    const card = await pg.evaluate(() => {
      const res = [];
      for (const on of [true, false]) {
        document.getElementById('etfYearly').checked = on; showTab('buy'); render();
        const p = read(), a = accumOf(p, state.car), rows = [...document.querySelectorAll('#accTable tr[data-y]')];
        const ok = rows.length === 8 && a.yrs.every((y, k) => { const t = rows[k].innerText; return t.includes(fmt(y.etf)) && (y.sell < 0.5 || t.includes(fmt(y.sell))); });
        res.push({ on, ok, note: document.getElementById('accNote').innerText, btn: !!document.getElementById('accOn'),
          match: Math.abs(a.on.rows.at(-1).etf - simulate(Object.assign({}, p, { etfYearly: true }), state.car).rows.at(-1).etf) < 0.5 && Math.abs(a.dNet - (a.on.netEnd - a.off.netEnd)) < 0.5 });
      }
      document.getElementById('etfYearly').checked = true; render();
      return res;
    });
    expect(card.every(c => c.ok && c.match) && !card[0].btn && card[1].btn && /沒有勾/.test(card[1].note), '資產累積卡片：逐年買、賣、年底市值等於模擬；沒勾時提示並有「開啟」按鈕');
    // 7) 勾了淨值比較少時：不勾會多借稅保信封 → 說明取捨、不建議不勾；不勾也不會多借 → 才建議不勾；買了不到 12 個月就賣 → 提醒（卡片＋報告）
    const adv = await pg.evaluate(() => {
      const ids = ['regular', 'lifeEnv', 'optIrr'], old = ids.map(i => document.getElementById(i).value), res = {};
      const setv = vs => { ids.forEach((i, k) => { document.getElementById(i).value = vs[k]; }); document.getElementById('regular').dispatchEvent(new Event('input', { bubbles: true })); showTab('buy'); render(); };
      document.getElementById('etfYearly').checked = true;
      const look = vs => { setv(vs); const p = read(), A = accumOf(p, state.car); return { A, note: document.getElementById('accNote').innerText, mb: A.bOff.n > A.bOn.n || A.bOff.max > A.bOn.max + 0.5 }; };
      const t = look([25000, 0, 0]); res.trade = { less: t.A.dNet < -0.5, mb: t.mb, txt: /不勾的話要多借稅保信封/.test(t.note) && t.note.includes(`最多 ${fmt(t.A.bOff.max)}`), rec: /建議不勾/.test(t.note) };
      { // 「勾了比較少、不勾也不會多借稅保信封」在假資料裡沒有自然出現的情境：直接構造 accumOf 的結果，檢查分支判斷
        const real = accumOf;
        accumOf = (p, c) => { const A = real(p, c); return Object.assign({}, A, { dNet: -5000, bOff: Object.assign({}, A.bOn) }); };
        try { const n = look([25000, 0, 0]); res.noMore = { less: n.A.dNet < -0.5, mb: n.mb, rec: /建議不勾/.test(n.note), trade: /不勾的話要多借/.test(n.note) }; }
        finally { accumOf = real; } }
      const c = look([30000, 4000, 0]), ch = churnOf(c.A.on);
      res.churn = { has: !!ch, card: !!ch && c.note.includes(ch.text), quick: !!ch && ch.sell.i - ch.buy.i <= 12 && ch.sell.i > ch.buy.i };
      state.report = snapshot(); renderReport();
      const rp = document.getElementById('rpBody').innerText, R = state.report.r, cy = efCycle(R), tight = R.rows[R.minBalIdx], s1 = R.rows.find(x => x.etfSell > 0.5 && x.i <= tight.i);
      const respLine = ([...document.querySelectorAll('#rpBody .rp-line')].find(e => e.textContent.includes('應變：')) || { textContent: '' }).textContent;
      res.rep = { churn: !!ch && rp.includes(ch.text), sell7: !!cy.sell && rp.includes(cy.sell.text), resp: s1 ? (respLine.includes(`009816 已在 ${ym(s1)}起賣掉補日常`) && !/009816 0＋0050/.test(respLine)) : null };
      res.chip = settingsTxt(read()).includes('多的錢買 009816');
      document.getElementById('etfYearly').checked = false; res.chipOff = !settingsTxt(read()).includes('多的錢買 009816'); document.getElementById('etfYearly').checked = true;
      { const mg = document.getElementById('efMerge'), was = mg.checked, txt = () => (showTab('ledger'), render(), document.getElementById('tab-ledger').textContent);
        mg.checked = true; const tB = txt(); mg.checked = false; const tA = txt(); mg.checked = was; render();
        res.note6 = /廣義達成率在缺錢年度的年中可能超過 100%/.test(tB) && /定海神針：只進不出/.test(tA) && !/廣義達成率\s*\d/.test(tA); }
      setv(old); return res;
    });
    expect(adv.trade.less && adv.trade.mb && adv.trade.txt && !adv.trade.rec, '資產累積卡片：勾了比較少但不勾要多借稅保信封時，說明取捨與多借的金額，不寫「建議不勾」');
    expect(adv.noMore.less && !adv.noMore.mb && adv.noMore.rec && !adv.noMore.trade, '資產累積卡片：勾了比較少、不勾也不會多借稅保信封時，才建議不勾');
    expect(adv.churn.has && adv.churn.quick && adv.churn.card && adv.rep.churn, '買了 009816 不到 12 個月就要賣：卡片和報告第七節都提醒（年月照實際）');
    expect(adv.rep.sell7 && adv.rep.resp === true, '報告：第七節寫出會賣 009816；「應變」改寫成 009816 已賣掉、剩 0050');
    expect(adv.chip && adv.chipOff, '報告標籤：有勾才出現「多的錢買 009816」');
    expect(adv.note6, '逐月明細：做法 B 說明缺錢年度年中廣義達成率可能超過 100% 的原因；做法 A 寫明郵局是定海神針、不顯示廣義達成率');
    await pg.click('#tabbtn-buy'); await pg.setViewportSize({ width: 390, height: 844 }); await pg.waitForTimeout(300);
    const mob = await pg.evaluate(() => { const t = document.querySelector('#accTable').closest('.tbl'); return { sw: t.scrollWidth, cw: t.clientWidth, page: document.documentElement.scrollWidth }; });
    expect(mob.sw <= mob.cw + 1 && mob.page === 390 && !r.errs.length, '資產累積卡片（手機）：表格不用橫向滑、沒有錯誤');
    await pg.context().close();
  }
  { // 第 2 批 A：試算表已建立生活備用信封時不重複計算；年終現金 1 月入帳；做法 A 郵局只進不出
    // 「已建立」的假資料：每月日常支出與 3 月「其他」各少 4,000，總表第 7 列多 4,000，信封餘額逐月多 4,000，永豐表多「【生活備用】每月存入」
    const L = 4000, num = v => +String(v).replace(/,/g, '');
    const lifeMut = map => {
      const T = map['總表!A1:O60'], Y = map['永豐銀行準備金定期定額!A1:O70'], M = map['2027年3月!A6:H8'];
      const adj = (row, c0, fn) => { let t = 0; for (let i = 0; i < 12; i++) { row[c0 + i] = f(num(row[c0 + i]) + fn(i)); t += num(row[c0 + i]); } row[c0 + 12] = f(t); };
      const tr = p => T.find(r => String(r[1] || '').startsWith(p)), yr = p => Y.find(r => String(r[0] || '').startsWith(p));
      adj(tr('每月日常支出'), 2, () => -L); adj(tr('【平滑中心】永豐'), 2, () => L); adj(tr('預扣預留合計'), 2, () => L); adj(tr('永豐稅保專款餘額'), 2, i => L * (i + 1));
      adj(yr('(+) 本月平滑中心與0050存入'), 1, () => L);
      Y.push(['【生活備用】每月存入（虛構）', ...Array(12).fill(f(L)), f(L * 12)]);
      const c = M[0].indexOf('其他'); M[1][c] = f(num(M[1][c]) - L); M[1][M[1].length - 1] = f(num(M[1][M[1].length - 1]) - L);
    };
    const dataOf = mut => { const fx = fixtures(mut); return { backend: 'x', at: '2026-12-03T01:00:00Z', profile: PROFILE, total: fx['總表!A1:O60'], income: fx['收入!A1:O15'], yongfeng: fx['永豐銀行準備金定期定額!A1:O70'], march: fx['2027年3月!A6:H8'],
      months: [7, 8, 9, 10, 11].map(m => ({ m, values: fx[`2026年${m}月!K16:P515`] })), subs: fx['卡費!A1:N20'], post: fx['郵局優存帳戶!A1:O12'] }; };
    const hd = d => async body => body.method === 'carData' ? { ok: true, data: d } : { ok: true, data: { backend: 'x' } };
    const probe = () => {
      const out = { ready: D.lifeReady, runs: [] };
      for (const vs of [[20000, 4000, 0], [24000, 4000, 2000], [17000, 5000, 0]]) for (const efMerge of [false, true]) for (const etfYearly of [false, true]) {
        const q = Object.assign(read(), { regular: vs[0], lifeEnv: vs[1], optIrr: vs[2], irregular: vs[1] + vs[2], efMerge, etfYearly }), h = health(q, 'CQ373'), x = h.r;
        out.runs.push({ bal: x.rows.map(z => Math.round(z.bal)), float: x.rows.map(z => Math.round(z.float)), ef: x.rows.map(z => Math.round(z.ef)), etf: x.rows.map(z => Math.round(z.etf)), level: h.level, spare: Math.round(h.spare), maxLiv: maxLiving(q, 'CQ373', 1000) });
      }
      { // 預留突發雜支比信封每月存入少：試算表照樣存 4,000，多存的留在信封（日常平衡金少、信封多，合計一樣）
        const q = Object.assign(read(), { regular: 17000, lifeEnv: 2500, optIrr: 0, irregular: 2500, etfYearly: false, inflate: 0 }), x = simulate(q, 'CQ373').rows;   // 不算通膨：只看信封機制
        out.under = { bal: x.map(z => Math.round(z.bal)), tot: x.map(z => Math.round(z.bal + z.float)) }; }
      const bp = budgetPlan(read(), 'CQ373');
      out.plan = { cats: bp.cats, regular: bp.regular, life: bp.life, total: bp.total, preset: budReg() + LIFE_DEF() };
      out.verifyBad = runVerify().filter(v => v.level === 'bad').map(v => v.name);
      // 一鍵配預算的橫幅：「原本一般月份」要和表格合計一致（已建立時含生活備用）
      { const tw0 = D.tw;   // 假資料暫時調低房貸預留，找一個「要砍一點、而且砍得夠」的情況（才會出現「從 X 調整為」）
        for (let d = 0; d <= 12000; d += 500) { D.tw = tw0 - d; const t = budgetPlan(read(), state.car); if (t.steps.length && !t.short && !t.impossible) break; }
        showTab('cars'); applyPlan(); render(); const t = document.getElementById('recCard').innerText.replace(/\s+/g, ' '); D.tw = tw0; render();
        const from = (/一般月份從 ([\d,]+)/.exec(t) || [])[1], tot = (/一般月份合計 ([\d,]+)/.exec(t) || [])[1];
        out.rec = { from, tot, ok: !!from && from === tot }; }
      // 報告第三節：其他不會變負數，生活備用原本就有
      state.plan = bp; state.report = snapshot(); renderReport();
      const rp = [...document.querySelectorAll('#rpBody table tr')].map(tr => tr.innerText.replace(/\s+/g, ' '));
      out.otherRow = rp.find(t => t.startsWith('其他')) || ''; out.lifeRow = rp.find(t => t.startsWith('生活備用信封')) || '';
      return out;
    };
    const pA = await page(b, { handler: hd(dataOf()) }), A = await pA.pg.evaluate(probe);
    const pB = await page(b, { handler: hd(dataOf({ fn: lifeMut })) }), B2 = await pB.pg.evaluate(probe);
    const same = A.runs.length === B2.runs.length && A.runs.every((a, k) => ['bal', 'float', 'ef', 'etf'].every(key => a[key].every((v, i) => Math.abs(v - B2.runs[k][key][i]) <= 1)) && a.level === B2.runs[k].level && Math.abs(a.spare - B2.runs[k].spare) <= 1 && a.maxLiv === B2.runs[k].maxLiv);
    expect(!A.ready && B2.ready && same, '生活備用：試算表已建立信封後，看板的每月日常平衡金、信封、備用金、ETF、燈號、最多可花都和建立前一樣（不再重複扣、信封不憑空累積）');
    expect(A.under.tot.every((v, i) => Math.abs(v - B2.under.tot[i]) <= 1) && A.under.bal.every((v, i) => Math.abs((v - B2.under.bal[i]) - 1500 * (i + 1)) <= 1),
      '生活備用：預留突發雜支比信封每月存入少時，多存的錢留在信封（日常平衡金每月少 1,500、信封多 1,500，合計不變）');
    expect(JSON.stringify(A.plan) === JSON.stringify(B2.plan) && !/-\d/.test(B2.otherRow) && /^生活備用信封\s*4,000/.test(B2.lifeRow), '生活備用：一鍵配預算與「照 2027 預算」不因建立信封而改變；報告「其他」不會變負數，生活備用原本就有 4,000');
    expect(A.rec.ok && B2.rec.ok && A.rec.from === B2.rec.from, '一鍵配預算：橫幅寫的「原本一般月份」和表格合計一致，建立生活備用信封前後是同一個數字（已建立時含生活備用）' + ` ${A.rec.from}/${A.rec.tot} vs ${B2.rec.from}/${B2.rec.tot}`);
    expect(!A.verifyBad.length && !B2.verifyBad.length, '生活備用：建立前後帳目核對都通過' + (B2.verifyBad.length ? '：' + B2.verifyBad.join('、') : ''));
    // 年終現金 1 月入帳（考績照月份）、備用金 2 月存；和試算表對帳時照試算表 2 月
    const bn = await pA.pg.evaluate(() => {
      const p = Object.assign(read(), { incMode: 'sheet' }), I0 = incomeOf(p, 0), x = simulate(p, 'CQ373').rows, xs = simulate(Object.assign({}, p, { sheetTiming: true }), 'CQ373').rows;
      const cm = Math.max(0, D.bonusM - 1);
      return { jan: [0, 1, 2, 3, 4, 5, 6, 7].every(y => Math.abs(x[y * 12 + cm].bonus - (incomeOf(p, y).yearEnd + (incomeOf(p, y).meritM === cm ? incomeOf(p, y).merit : 0))) < 0.5),
        lock: x.every(z => !(z.lock > 0) || z.m === D.bonusM + 1), sheet: xs[D.bonusM].bonus === I0.yearEnd + I0.merit && xs[cm].bonus === 0,
        janNoDraw: x.filter(z => z.m === cm + 1 && z.i >= 12).every(z => !(z.draw > 0.5)) };
    });
    expect(bn.jan && bn.lock && bn.sheet, '年終：現金在 1 月入帳（實際 1/27），考績照月份，備用金仍在 2 月存；和試算表對帳時照試算表的月份');
    // 做法 A 郵局只進不出
    const an = await pA.pg.evaluate(() => { const q = Object.assign(read(), { efMerge: false, postToEtf: true, regular: 30000, lifeEnv: 4000, optIrr: 4000, irregular: 8000 }), x = simulate(q, 'CQ373').rows;
      return x.every((z, i) => z.postEtf === 0 && !(z.postDraw > 0) && z.postBal === D.postOpen + D.post * (i + 1)) && x.some(z => z.bal < -0.5 && z.i > 0) && !settingsTxt(q).includes('郵局多的轉'); });
    expect(an, '做法 A：郵局定海神針只進不出（缺錢借稅保信封時也不動），報告標籤不寫「郵局多的轉 009816」');
    expect(!pA.errs.length && !pB.errs.length, '第 2 批 A：沒有錯誤');
    await pA.pg.context().close(); await pB.pg.context().close();
  }
  { // 第 2 批 B／C：模擬延到 2034 年底、生活類通膨、燈號用最差的一年、新車定保耗材
    r = await page(b, { handler: ok(PROFILE) });
    const B3 = await r.pg.evaluate(() => {
      const p0 = Object.assign(read(), { etfYearly: false }), out = {};
      // 延長：96 個月、交車月 1～6 月的車貸都在 2034 年內還完
      out.len = [1, 2, 3, 4, 5, 6].every(sm => { const x = simulate(Object.assign({}, p0, { startMonth: sm }), 'CQ373'); return x.rows.length === 96 && x.rows.at(-1).y === 2034 && x.rows.at(-1).loanBal < 0.5 && Math.abs(x.interestAll - x.interestTotal) < 0.5; });
      // 通膨：只漲生活類（日常、生活備用、偶爾大筆），固定支出與車子不漲；漲幅越高月剩越低
      const at = inf => { const q = Object.assign({}, p0, { inflate: inf }); return { q, x: simulate(q, 'CQ373'), h: health(q, 'CQ373') }; };
      const r0 = at(0), r2 = at(0.02), r4 = at(0.04);
      out.only = r2.x.rows.every((z, i) => Math.abs(z.fixed - r0.x.rows[i].fixed) < 0.5 && Math.abs(z.car - r0.x.rows[i].car) < 0.5 && Math.abs(z.inc - r0.x.rows[i].inc) < 0.5);
      out.y27 = r2.x.rows.slice(0, 12).every((z, i) => Math.abs(z.living - r0.x.rows[i].living) < 0.5);
      out.grow = [1, 2, 3, 4, 5, 6, 7].every(k => { const a = r0.x.rows[k * 12 + 2], c = r2.x.rows[k * 12 + 2];   // 每年 3 月（平常月份）
        return Math.abs((c.daily - c.titheX) - (a.daily - a.titheX) * Math.pow(1.02, k)) < 0.5; });
      out.mono = r0.h.spare > r2.h.spare && r2.h.spare > r4.h.spare;
      // 燈號月剩＝最差一年的全年平均；沒有通膨時等於 2028 年（舊的「穩定年度」公式）
      out.worst = [r0, r2, r4].every(({ h }) => Math.abs(h.spare - Math.min(...h.yearSpare.map(y => y.v))) < 1e-6 && h.yearSpare.find(y => y.y === h.worstYear).v === h.spare);
      { const s = steady(r0.q), y28 = r0.x.rows.filter(z => z.y === 2028).reduce((t, z) => t + z.net, 0) / 12;
        out.flat = Math.abs(r0.h.spare - y28) < 1 && Math.abs(s.monthly - r0.x.carMonthly - y28) < 1; }
      out.late = r4.h.worstYear >= 2032;   // 通膨下最差的是後面的年份
      // 定保耗材：每月預存進新車信封、每年續保月一次付；信封每年歸零。新車每月 1,000，填了之後大白那一半（9,600÷24＝400）不用再存，月剩淨少 600
      const m0 = Object.assign({}, p0, { maint: 0, inflate: 0 }), m12 = Object.assign({}, p0, { maint: 12000, inflate: 0 });
      const x0 = simulate(m0, 'CQ373'), x1 = simulate(m12, 'CQ373'), s0 = p0.startMonth - 1;
      out.maintMonthly = x1.rows.every((z, i) => Math.abs((x0.rows[i].net - z.net) - (i >= s0 ? 600 : 0)) < 0.5);
      out.maintEnv = x1.rows.every((z, i) => { if (i < s0) return Math.abs(z.carFloat - x0.rows[i].carFloat) < 0.5; const k = i - s0, d = z.carFloat - x0.rows[i].carFloat;
        return Math.abs(d - 600 * ((k % 12) + 1)) < 0.5; });   // 每月淨存 600；滿 12 個月的續保月先存當月、再付一年份，信封回到 600
      out.maintSpare = Math.abs((health(m0, 'CQ373').spare - health(m12, 'CQ373').spare) - 600) < 0.5;
      out.verify = runVerify().filter(v => v.level === 'bad').map(v => v.name);
      return out;
    });
    expect(B3.len, '延長：模擬 96 個月到 2034 年底；交車月 1～6 月的 84 期車貸都還完、利息全部在模擬期間內');
    expect(B3.only && B3.y27 && B3.grow, '通膨：只漲生活類（2027 照試算表、2028 起每年乘 1.02），房貸、稅保、訂閱、車子、收入都不漲');
    expect(B3.mono && B3.late, '通膨：漲幅越高月剩越低，最差的一年在後面幾年');
    expect(B3.worst && B3.flat, '燈號月剩＝車貸期間最差一年的全年平均；沒有通膨時等於 2028 年（和舊公式一致）');
    expect(B3.maintMonthly && B3.maintEnv && B3.maintSpare, '定保耗材：交車月起每月預存 1/12 進新車信封、每年續保月一次付（信封每年歸零），月剩少 1/12，扣掉大白不用再存的保養');
    expect(!B3.verify.length, '第 2 批：帳目核對全部通過' + (B3.verify.length ? '：' + B3.verify.join('、') : ''));
    // 定保耗材沒填：進階設定與報告都提醒
    const pr = await page(b, { handler: ok(Object.assign({}, PROFILE, { maint: 0 })) });
    const un = await pr.pg.evaluate(() => { renderCarCost && renderCarCost(); state.report = snapshot(); renderReport(); return { cost: document.getElementById('carCostSum').textContent, rp: document.getElementById('rpBody').textContent }; });
    expect(/新車定保與耗材/.test(un.cost) && /定保耗材還沒填/.test(un.rp) && /新車定保與耗材（還沒填）尚未估入/.test(un.rp), '定保耗材沒填：進階設定列在「還沒填」，報告也提醒');
    expect(!r.errs.length && !pr.errs.length, '第 2 批 B／C：沒有錯誤');
    await r.pg.context().close(); await pr.pg.context().close();
  }
  { // 第 3 批：手機首屏（390 寬直接載入）：頂端收成一行、結論＋3 個數字在第一個畫面、卡片預設收起；桌機全部展開
    const m = await page(b, { handler: ok(PROFILE), w: 390 });
    await m.pg.setViewportSize({ width: 390, height: 844 }); await m.pg.waitForTimeout(300);
    const vis = sel => m.pg.evaluate(s => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }, sel);
    const first = await m.pg.evaluate(() => {
      const inView = id => { const r = document.getElementById(id).getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight; };
      const k = [...document.querySelectorAll('#cKpi .hkpi')];
      return { pill: inView('cPill'), head: inView('cHead'), kpi: inView('cKpi') && k.length === 3, sum: document.getElementById('topSum').textContent, vf: inView('verifyBadge') && document.getElementById('verifyBadge').textContent,
        folds: [...document.querySelectorAll('details.fold')].map(d => d.open), scroll: document.documentElement.scrollWidth };
    });
    const hiddenTop = !(await vis('#incBadge')) && !(await vis('#scnBar')) && !(await vis('#srcBar'));
    expect(first.pill && first.head && first.kpi && first.scroll === 390, '手機首屏：燈號、一句話結論、3 個數字都在第一個畫面內，不橫向捲動');
    expect(hiddenTop && /收入：保守/.test(first.sum) && !/試算表比對/.test(first.sum) && first.vf && VF_ALL.test(first.vf), '手機頂端：收入、情境、資料來源收成一行摘要；核對結果改在常駐狀態列、不重複');
    expect(first.folds.length === 10 && first.folds.every(o => o === false), '手機：兩欄比較、情境比較、交車月、頭期、資產累積、壓力表、怎麼省、購車菜單、買車對大白、下訂前清單預設收起');
    await m.pg.click('#topToggle'); await m.pg.waitForTimeout(100);
    const opened = (await vis('#incBadge')) && (await vis('#scnBar')) && (await vis('#srcBar')) && await m.pg.evaluate(() => document.getElementById('topToggle').getAttribute('aria-expanded') === 'true');
    await m.pg.click('#topToggle'); await m.pg.waitForTimeout(100);
    const closed = !(await vis('#incBadge'));
    expect(opened && closed, '手機頂端：點摘要展開收入、核對、情境、資料來源，再點收起');
    // 資料讀取有問題時（warn／bad），收起狀態也要看得到資料來源列
    const warnShown = await m.pg.evaluate(() => { const s = document.getElementById('srcBar'), old = s.className; s.classList.add('warn'); const r = s.getBoundingClientRect().height > 0; s.className = old; return r; });
    expect(warnShown, '手機頂端：資料讀取有警告時，收起狀態照樣顯示資料來源列');
    // 帳目核對不符時，摘要用紅字
    await m.pg.evaluate(() => { SHEET27.income += 1000; renderVerify(); }); await m.pg.waitForFunction(() => document.getElementById('verifyBadge').getAnimations().length === 0);
    const badSum = await m.pg.evaluate(() => {
      const v = document.getElementById('verifyBadge'), c = verifyCount(state.verify), r = v.getBoundingClientRect(), red = document.createElement('i'); red.style.color = 'var(--red-ink)'; document.body.appendChild(red);
      const o = { bad: c.bad > 0, txt: v.textContent.includes(`${c.bad} 項不符`), color: getComputedStyle(v).color === getComputedStyle(red).color, seen: r.height > 0 && r.bottom <= innerHeight }; red.remove(); SHEET27.income -= 1000; renderVerify(); return o; });
    expect(badSum.bad && badSum.txt && badSum.color && badSum.seen, '手機頂端：帳目核對有不符時，收起狀態也看得到紅字「n 項不符」' + JSON.stringify(badSum));
    // 點開卡片看得到內容
    await m.pg.click('#foldCmp > summary'); await m.pg.waitForTimeout(100);
    expect(await vis('#cCompare .cmp-col'), '手機：點「兩種花法的比較」展開兩欄');
    // 3 個數字和橫幅走同一條路（照現在綠燈→照現在；要付頭期→調整後＋頭期；其他→調整後）
    const kp = await m.pg.evaluate(() => {
      const ids = ['regular', 'lifeEnv', 'optIrr'], old = ids.map(i => document.getElementById(i).value), out = [], paths = new Set();
      const setv = vs => { ids.forEach((i, k) => { document.getElementById(i).value = vs[k]; }); document.getElementById('regular').dispatchEvent(new Event('input', { bubbles: true })); showTab('buy'); render(); };
      const ar = D.actualRegular, ai = D.actualIrregular, tw0 = D.tw, car0 = state.car, inc = document.getElementById('incMode'), inc0 = inc.value;
      // 結論兩欄看的是「2026 實際」和「一鍵配預算」，跟滑桿無關：換車型、收入情境，並把「2026 實際花費」暫時調低，造出三條路
      for (const [vs, act, car, im, twd] of [[[18000, 0, 0], null, 'CQ373', 'sheet'], [[22000, 4000, 0], null, 'CQ335', 's2'], [[30000, 4000, 4000], null, 'CQ373', 's2'], [[18000, 0, 0], [9000, 0], 'CQ335', 's2'], [[18000, 0, 0], null, 'YETI', 's2'], [[18000, 0, 0], null, 'CQ335', 's2', -12000], [[18000, 0, 0], null, 'CQ3C3', 's1', 30000]]) {
        // 第 5 個值：暫時調整假資料的房貸預留，造出「調整後就能全額貸款」與「頭期再多也不夠」
        D.tw = tw0 + (twd || 0);
        D.actualRegular = act ? act[0] : ar; D.actualIrregular = act ? act[1] : ai; state.car = car; document.getElementById('car').value = car; inc.value = im;
        setv(vs);
        const { N, A, bp } = state.concl;
        let h = A.h, down = A.down;
        if (car === 'YETI') { paths.add('yeti'); out.push(document.getElementById('cKpi').textContent.includes('不用貸款')); continue; }
        if (N.down === 0 && N.h.level === 'green') { h = N.h; down = 0; paths.add('now'); } else if (A.down > 0) { h = health(bp.plan, car, { loanOverride: A.need - A.down }); paths.add('down'); } else paths.add('adj');
        const t = [...document.querySelectorAll('#cKpi .hkpi .v')].map(e => e.textContent);
        out.push(t[0] === (h.spare >= 0 ? '' : '缺 ') + fmt(Math.abs(h.spare)) && t[2] === fmt(h.r.minBal) && t[1] === (down == null ? '再多也不夠' : down === 0 ? '不用' : wan(down))
          && document.getElementById('cKpi').textContent.includes(`最差的 ${h.worstYear} 年`));
      }
      D.actualRegular = ar; D.actualIrregular = ai; D.tw = tw0; state.car = car0; document.getElementById('car').value = car0; inc.value = inc0; setv(old);
      out.push(['now', 'down', 'adj', 'yeti'].every(k => paths.has(k)) || [...paths].join()); return out;
    });
    expect(kp.length === 8 && kp.every(x => x === true), '結論 3 個數字：每月剩（最差年度）、要付頭期、最吃緊時還剩，和橫幅用同一條路算');
    await m.pg.screenshot({ path: join(tmpdir(), 'car-mobile-first.png') }); console.log('  截圖', join(tmpdir(), 'car-mobile-first.png'));
    expect(!m.errs.length, '第 3 批（手機）：沒有錯誤');
    await m.pg.context().close();
    const d = await page(b, { handler: ok(PROFILE), w: 1300 });
    const desk = await d.pg.evaluate(() => ({ folds: [...document.querySelectorAll('details.fold')].map(x => x.open), top: getComputedStyle(document.querySelector('.top-sum-wrap')).display, inc: document.getElementById('incBadge').getBoundingClientRect().height > 0 }));
    expect(desk.folds.every(Boolean) && desk.top === 'none' && desk.inc, '桌機：卡片預設展開、頂端照舊全部顯示（沒有手機摘要列）');
    await d.pg.context().close();
  }
  { // 閱讀動線（C 節）一：分段標題、狀態列、養車口徑、每月剩顏色、按基準先確認
    const D8 = n => new Date(TODAY - n * 864e5).toISOString();
    let at = D8(0), fail = false, active = '', actual27 = [];
    const presets = [{ id: 'p1', name: '計畫甲', savedAt: 'now', s: { regular: 24000 } }];
    const handler = async body => body.method !== 'carData' ? { ok: true, data: { backend: 'x' } } : fail ? { ok: false, error: '密碼不對' } : { ok: true, data: Object.assign(carData(PROFILE), { at, presets, presetActive: active, actual27 }) };
    const r = await page(b, { handler }), pg = r.pg, dlg = [];
    let answer = false; pg.on('dialog', d => { dlg.push(d.message()); return answer ? d.accept() : d.dismiss(); });
    // C1：改「目前設定」的生活費 → 第一段（結論、壓力、怎麼省）一個字都不變，第二段（挑車、交車月、頭期、009816）都跟著變；情境比較自成一段
    const snap = () => pg.evaluate(() => { showTab('buy'); renderScnCompare(); const T = e => e.textContent, out = {}; let sec = '';
      for (const e of document.getElementById('tab-buy').children) { if (e.classList.contains('basis')) { sec = e.id; out[sec] = { title: T(e), hidden: e.hidden, cards: [] }; } else if (!e.hidden) out[sec].cards.push([(e.querySelector('table[id], #cPick, #cKpi, #mustList') || e).id, T(e)]); }
      return out; });
    const s0 = await snap(); await pg.evaluate(() => { const e = document.getElementById('regular'); e.value = +e.value - 3000; e.dispatchEvent(new Event('input', { bubbles: true })); }); const s1 = await snap();
    const ids = s => [...s.secPlan.cards, ...s.secStress.cards].map(c => c[0]).join() + '｜' + s.secNow.cards.map(c => c[0]).join() + '｜' + s.secScn.cards.map(c => c[0]).join();
    const same = k => s0[k].cards.map((c, i) => c[1] === s1[k].cards[i][1]);
    expect(ids(s0) === 'cKpi,cVs,cStress,mustList,cSave｜cPick,monthTable,downTable,accTable｜scnTable' && [...same('secPlan'), ...same('secStress')].every(Boolean) && same('secNow').every(x => !x) && /^照目前設定/.test(s0.secNow.title) && s0.secNow.title !== s1.secNow.title,
      '結論頁分段：改目前設定時，第一段不變、「照目前設定」那段每張卡都變' + JSON.stringify([ids(s0), same('secPlan'), same('secStress'), same('secNow')]));
    const basis = await pg.evaluate(() => {
      const out = [], seen = new Set(), ar = D.actualRegular, ai = D.actualIrregular, tw0 = D.tw, car0 = state.car, inc = document.getElementById('incMode'), inc0 = inc.value, $ = id => document.getElementById(id);
      for (const [act, car, im, twd] of [[null, 'CQ373', 's1', 0], [[9000, 0], 'CQ335', 's2', 0], [null, 'YETI', 's2', 0], [null, 'CQ335', 's2', -12000]]) {
        D.tw = tw0 + twd; [D.actualRegular, D.actualIrregular] = act || [ar, ai]; state.car = car; $('car').value = car; inc.value = im; render();
        const p = read(), bp = planOf(p, car), nq = nowQ(p), title = $('secPlan').textContent, shown = $('cKpi').querySelector('.v').textContent, stress = health(bp.plan, car).spare, txt = v => (v < 0 ? '缺 ' : '') + fmt(Math.abs(v));
        const m = title.match(/頭期 ([\d.]+) 萬/), want = title === '照現在的花法' ? health(nq, car).spare : title === '照 2027 預算' && car === 'YETI' || title === '照調整後的花法' ? stress
          : m && title.startsWith('照調整後的花法＋頭期') ? health(bp.plan, car, { loanOverride: state.concl.A.need - Math.round(m[1] * 10000) }).spare : NaN;
        seen.add(m ? 'down' : title); const st = [...$('cStress').rows].find(t => /每月剩/.test(t.textContent)).cells[1].textContent;
        out.push(shown === txt(want) && st === shown && $('secStress').hidden === (title !== '照現在的花法') && ($('secStress').hidden || $('secStress').textContent === '照調整後的花法'));
      }
      D.actualRegular = ar; D.actualIrregular = ai; D.tw = tw0; state.car = car0; $('car').value = car0; inc.value = inc0; render();
      return { ok: out, seen: [...seen] };
    });
    expect(basis.ok.every(Boolean) && basis.seen.length === 4, '結論頁標題＝數字真正用的花法（現在／調整後／加頭期／大白），壓力測試第一欄＝結論那一套，「怎麼省」不同套時另外標' + JSON.stringify(basis));
    // C8：每月養車每一處同一個值；副標加得起來；顏色門檻一致
    const car = await pg.evaluate(() => {
      const $ = id => document.getElementById(id), n = t => +t.replace(/[^\d-]/g, ''), out = [], num = e => n(e.textContent); showTab('cars');
      for (const [dest, white] of [['cash', true], ['paydown', true], ['paydown', false], ['etf', true]]) {
        state.dest = dest; $('fillEF').checked = false; $('wifeWhite').checked = white; render();
        const p = read(), x = simulate(p, state.car), v = Math.round(x.paymentNow + p.taxIns - (white ? p.whiteMonthly : 0));
        const parts = $('t1s').textContent.match(/^貸款月付(?:（還本後）)? ([\d,]+) ＋ 稅險 ([\d,]+)(?: − 太太接手小白 ([\d,]+))?/).slice(1).map(t => t ? n(t) : 0);
        presets = [{ id: 'x', name: '同', s: captureScenario() }]; renderScnCompare(); state.report = snapshot(); renderReport();
        const rp = [...$('rpBody').querySelectorAll('.rp-kpi')].find(e => /^每月養車/.test(e.textContent)), rpP = rp.querySelector('.s').innerHTML.match(/^貸款月付(?:（還本後）)? ([\d,]+) ＋ 稅險 ([\d,]+)(?: − 太太接手小白 ([\d,]+))?/).slice(1).map(t => t ? n(t) : 0);
        const got = { t1: num($('t1')), sum: parts[0] + parts[1] - parts[2], card: n([...document.querySelector('.car-card.selected').querySelectorAll('.cc-nums > div')].find(e => /每月養車/.test(e.textContent)).querySelector('.nv').textContent),
          lump: num($('lumpTable').querySelector('tr.sel').cells[2]), scn: num($('scnTable').querySelector('tr[data-scn]').cells[4]), rp: num(rp.querySelector('.v')), rpSum: rpP[0] + rpP[1] - rpP[2], why: Math.round(whyOf('carMonthly').value) };
        out.push(Object.values(got).every(g => Math.abs(g - v) <= (0)) && (dest !== 'paydown' || x.payment0 - x.paymentNow > 100) ? true : { v, got });
      }
      state.dest = 'cash'; $('fillEF').checked = true; $('wifeWhite').checked = true; render();
      const cls = [[-5, 'neg'], [999, 'neg'], [1000, 'mid'], [1999, 'mid'], [2000, 'pos']].every(([v, c]) => spareCls(v) === c), H = { h: health(read(), state.car) };
      const cards = CARS.every((c, i) => { const v = health(read(), c.id).spare, e = [...document.querySelectorAll('#carCards .cc-meta div')].filter(d => /每月剩（最差年）/.test(d.textContent))[i].querySelector('b'); return e.classList.contains(spareCls(v)); });
      showTab('buy');
      return { out, cls, cards, t3: $('t3').classList.contains(spareCls(H.h.spare)) && $('t3k').textContent === `每月剩（最差年 ${H.h.worstYear}）`, k: $('cKpi').querySelector('.v').classList.contains(spareCls(state.concl.kpi.h.spare)) };
    });
    expect(car.out.every(x => x === true), '每月養車：挑車頁、車卡、退稅表、情境比較、報告、算式同一個值（還本後月付＋稅險−小白），副標三項加得起來' + (car.out.every(x => x === true) ? '' : JSON.stringify(car.out)));
    expect(car.cls && car.cards && car.t3 && car.k, '每月剩：標「最差年」，不到 1,000 紅、1,000～1,999 黃、2,000 以上綠，各處同一個門檻' + JSON.stringify([car.cls, car.cards, car.t3, car.k]));
    // C9：備用金目標不寫死、走勢圖每年都有最低點（到 2034）、基準先確認
    const c9 = await pg.evaluate(() => { const $ = id => document.getElementById(id), keep = D.efTarget; let cfg = null;
      window.Chart = class { constructor(el, c) { if (el.id === 'chart') cfg = c; this.data = c.data; } destroy() {} resize() {} static register() {} }; window.Chart.defaults = { font: {} };
      D.efTarget = 80000; render(); const t = $('fillEFAmt').textContent + $('lumpQ').textContent; D.efTarget = keep; render(); delete window.Chart;
      const rows = state.lastR.rows, mins = cfg.data.datasets.find(d => d.isMin).data, hit = mins.map((v, i) => v == null ? -1 : i).filter(i => i >= 0);
      return { ef: t, n: hit.length, last: hit.at(-1), low: hit.every((i, y) => Math.floor(i / 12) === y && rows.slice(y * 12, y * 12 + 12).filter(z => z.i > 0).every(z => z.bal + z.ef >= rows[i].bal + rows[i].ef - 1e-6)) }; });
    expect(/^8萬/.test(c9.ef) && /先補備用金到 8\.0 萬/.test(c9.ef) && !/15/.test(c9.ef.replace(/[\d,]{6,}/g, '')), '補備用金的目標讀設定，不寫死 15 萬（' + c9.ef + '）');
    expect(c9.n === 8 && c9.last >= 84 && c9.low, '走勢圖：2027～2034 每年都標最低點' + JSON.stringify([c9.n, c9.last, c9.low]));
    const set = () => pg.evaluate(() => JSON.stringify([state.car, captureScenario()]));
    await pg.click('#tabbtn-ledger'); const b0 = await set(); await pg.click('#asSheet'); const b1 = await set(); answer = true; await pg.click('#asSheet'); const b2 = await set();
    expect(b0 === b1 && b1 !== b2 && /YETI/.test(b2) && dlg.length === 2 && ['續開大白', '試算表原值', '做法 A', '2027'].every(t => dlg[0].includes(t)), '套用 2027 原試算表基準：先說明會改什麼，取消就一項都不動');
    const words = await pg.evaluate(() => { renderActual(); return document.getElementById('sub-actual').textContent + runVerify().map(x => x.name).join() + document.body.textContent; });
    const ev = await pg.evaluate(() => [0, 1, 2].map(i => (document.querySelector(`#cal [data-cal-m="${i}"] .mcell-event`) || { textContent: '' }).textContent));
    expect(ev[0] === '年終入帳' && ev[1] === '考績入帳' && !/年終|考績/.test(ev[2]), '壓力月曆：1 月標年終、2 月標考績' + JSON.stringify(ev));
    expect(!/第 1[18] 列）|看板照試算表。|每年 2 月年終入帳|年終和考績的月份照試算表/.test(words), '文字：沒有寫死的列號，年終月份的說法一致');
    // C2：狀態列
    const stat = async () => { await pg.click('#stData'); await pg.waitForFunction(() => src.mode !== 'loading'); return pg.evaluate(() => { const e = id => document.getElementById(id); return { t: e('stData').textContent, warn: e('stData').classList.contains('warn'), plan: e('stPlan').hidden ? '' : e('stPlan').textContent, cls: e('stPlan').className, src: e('srcText').textContent, bar: e('srcBar').className, vf: e('verifyBadge').textContent, sum: e('vfSum').textContent }; }); };
    at = D8(6); const q6 = await stat(); at = D8(8); const q8 = await stat();
    expect(!q6.warn && / 讀取/.test(q6.t) && q8.warn && /8 天前，請更新/.test(q8.t) && !q6.plan, '狀態列：讀取時間；7 天以上沒更新變黃提醒；沒有執行中的計畫就不顯示進度' + JSON.stringify([q6.t, q8.t, q6.plan]));
    at = D8(0); active = 'p1'; const a0 = await stat(); actual27 = [{ m: 1, spent: 60000, ef: 0 }]; const a1 = await stat();
    await pg.click('#tabbtn-buy'); await pg.click('#stPlan');
    const goA = await pg.evaluate(() => !document.getElementById('sub-actual').hidden && !document.getElementById('tab-ledger').hidden && document.getElementById('stPlan').title === actHeadline(actualVsPlan()));
    await pg.setViewportSize({ width: 390, height: 844 }); await pg.waitForFunction(() => innerWidth === 390 && [...document.querySelectorAll('.st-line .pill-btn')].every(e => !e.getAnimations().length)); const one = await pg.evaluate(() => { window.scrollTo(0, 0); const t = ['stData', 'verifyBadge', 'stPlan'].map(i => document.getElementById(i).getBoundingClientRect()); return { ok: t.every(x => x.height >= 40 && Math.abs(x.top - t[0].top) < 1 && x.right <= 390), t: t.map(x => [x.top, x.right, x.height]), s: document.getElementById('stLine').innerText }; }); await pg.setViewportSize({ width: 1300, height: 900 });
    expect(one.ok, '狀態列（手機）：讀取時間、核對、計畫進度排成一行，每顆至少 40px 高' + JSON.stringify(one));
    expect(/還沒開始/.test(a0.plan) && /計畫落後/.test(a1.plan) && /bad/.test(a1.cls) && goA, '狀態列：有執行中的計畫就顯示進度，點了到「實際 vs 計畫」' + JSON.stringify([a0.plan, a1.plan, goA]));
    fail = true; const f1 = await stat(), f2 = await stat();
    await pg.evaluate(() => { const d = JSON.parse(localStorage.getItem('kakeiboCarCache')); d.total = d.total.map(x => String(x[1] || '').startsWith('永豐稅保專款餘額') ? x.map((v, i) => i > 1 && i < 14 ? String(+String(v).replace(/,/g, '') + 5000) : v) : x); useData(d, 'live'); });
    const f3 = await stat();
    expect(f1.warn && /沒更新到/.test(f1.t) && /warn/.test(f1.bar) && /密碼不對/.test(f1.src) && f1.src === f2.src, '連不上時：狀態列與資料來源列都看得出用的是上次的資料，重試不會越疊越長');
    expect(/bad/.test(f3.bar) && /對不上/.test(f3.src) && /密碼不對/.test(f3.src), '連不上又對不上試算表：兩個警告都留著，維持紅字' + JSON.stringify([f3.bar, f3.src.slice(0, 80)]));
    expect(!r.errs.length, '閱讀動線一：沒有錯誤' + r.errs.join('；'));
    await pg.context().close();
  }
  { // 閱讀動線（C 節）二：可動用、逐月明細收合、月曆明細插入、分頁黏頂與還原、手機核對表
    const r = await page(b, { handler: ok(PROFILE) }), pg = r.pg;
    await pg.click('#tabbtn-trend'); await pg.check('#calAll');
    const av = await pg.evaluate(() => { const $ = id => document.getElementById(id), n = t => +t.replace(/[^\d-]/g, ''), R = state.lastR.rows, want = R.map(x => Math.round(x.bal + x.ef)), mi = R.slice(1).reduce((k, x, i) => x.bal + x.ef < R[k].bal + R[k].ef ? i + 1 : k, 1), o = {};
      const cells = [...document.querySelectorAll('#cal .mcell-av')]; o.cal = cells.length === 96 && cells.every((c, i) => n(c.querySelector('b').textContent) === want[i]);
      const tight = [...document.querySelectorAll('#cal .tight')]; o.calT = tight.length === 1 && +tight[0].closest('[data-cal-m]').dataset.calM === mi;
      state.calOpen = true; state.selectedCalMonth = mi; render(); const s = [...$('monthInspector').querySelectorAll('span')].find(e => e.textContent.startsWith('可動用')); o.ins = n(s.querySelector('b').textContent) === want[mi] && !!s.querySelector('.tight'); state.calOpen = false; render();
      let marks = 0; o.det = YRS.every(y => { $('detailYear').value = 2027 + y; renderDetail(state.lastR, read()); const tr = [...$('detailTable').rows].find(t => t.cells[0].textContent.startsWith('可動用')); const tg = tr.querySelectorAll('.tight'); marks += tg.length; return [...tr.cells].slice(1, 13).every((c, m) => n(c.firstChild.textContent) === want[y * 12 + m]) && (!tg.length || tg[0].closest('td').cellIndex === mi % 12 + 1 && y === Math.floor(mi / 12)); }) && marks === 1;
      const row = t => [...$('yearTable').rows].find(x => x.cells[0].textContent.startsWith(t)); o.yr = [...row('可動用').cells].slice(1).every((c, y) => n(c.textContent) === want[y * 12 + 11]) && row('可動用').cells.length === 9;
      const low = row('年內最低可動用'); o.low = [...low.cells].slice(1).every((c, y) => n(c.firstChild.textContent) === Math.min(...want.slice(Math.max(1, y * 12), y * 12 + 12))) && low.querySelectorAll('.tight').length === 1 && low.querySelector('.tight').closest('td').cellIndex === Math.floor(mi / 12) + 1;
      $('detailYear').value = $('calYear').value = 2027; render(); return o; });
    expect(Object.values(av).every(Boolean), '可動用＝日常平衡金＋永豐：月曆 96 個月、月份明細、逐月明細 8 年、年表都相同，最吃緊的月份只標一個 ' + JSON.stringify(av));
    await pg.uncheck('#calAll');
    // 逐月明細：水位在最上面、分組可收合、重畫不跑掉、跳過來全部展開、列印不少列
    await pg.click('#tabbtn-ledger');
    const top = await pg.evaluate(() => [...document.querySelectorAll('#detailTable tr.grp')].map(t => t.cells[0].textContent)[0]);
    const vis = () => pg.evaluate(() => { const T = document.getElementById('detailTable'), inc = [...T.querySelectorAll('tr[data-g="inc"]')]; return { all: T.rows.length, hid: [...T.rows].filter(x => x.hidden).length, inc: inc.map(x => x.hidden).join(), tot: inc.filter(x => x.classList.contains('tot')).map(x => x.getBoundingClientRect().height > 0).join(), exp: T.querySelector('[data-grp="inc"]').getAttribute('aria-expanded'), foc: document.activeElement.dataset.grp || '' }; });
    const v0 = await vis(); await pg.focus('[data-grp="inc"]'); await pg.keyboard.press('Enter'); const v1 = await vis(); await pg.evaluate(() => render()); const v2 = await vis();
    expect(top === '月底水位' && v0.hid === 0 && /true/.test(v1.inc) && v1.tot === 'true' && v1.exp === 'false' && v1.foc === 'inc' && v2.inc === v1.inc && v2.exp === 'false' && v2.all === v0.all, '逐月明細：月底水位在最上面；收合只留合計、焦點不掉、重畫後維持收合' + JSON.stringify([top, v1, v2]));
    await pg.click('#dtFold'); await pg.click('#dtFold');
    const pr = await pg.evaluate(() => { const T = document.getElementById('detailTable'), folded = [...T.rows].filter(x => x.hidden).length; window.print = () => window.dispatchEvent(new Event('beforeprint')); document.getElementById('dtPrint').click(); const A = document.querySelector('#printArea table'); return { folded, rows: A.rows.length === T.rows.length, hid: A.querySelectorAll('[hidden], button').length, same: [...A.rows].every((x, i) => x.textContent === T.rows[i].textContent) }; });
    await pg.evaluate(() => window.dispatchEvent(new Event('afterprint'))); await pg.click('#tabbtn-buy'); await pg.click('[data-why="kTight"]'); await pg.click('#whyJump');
    const j = await vis();
    expect(pr.folded > 10 && pr.rows && pr.same && !pr.hid && j.hid === 0, '逐月明細：全部收合時列印照樣印每一列；從算式跳過來自動全部展開' + JSON.stringify([pr, j.hid]));
    // 月曆：明細插在同一列下方（桌機 4 格、平板 3 格、手機 2 格），再點收起，Enter 不丟焦點
    await pg.click('#tabbtn-trend'); await pg.selectOption('#calYear', '2027');
    const place = () => pg.evaluate(() => { const B = document.getElementById('monthInspector'), c = document.querySelector('#cal .mcell.active'); if (B.hidden || !c) return null; const bx = B.getBoundingClientRect(), T = e => e.offsetTop, E = e => e.offsetTop + e.offsetHeight, tops = [...document.querySelectorAll('#cal .mcell')].map(T), my = T(c);   // 用版面位置比：滑鼠停在格子上會上浮 1px，不算換列
      return { col: tops.filter(x => x === my).length, below: B.offsetParent === c.offsetParent && T(B) >= E(c), next: tops.filter(x => x > my).every(x => x >= E(B) - 1), between: !tops.some(x => x > my && x < T(B)), wide: Math.abs(bx.width - B.parentNode.getBoundingClientRect().width) < 2, w: document.documentElement.scrollWidth <= innerWidth }; });
    const P = {}, why = []; for (const [w, c] of [[1280, 4], [800, 3], [390, 2]]) { await pg.setViewportSize({ width: w, height: 844 }); const at = [];
      for (const i of [0, 5, 11]) { if (w === 1280 || i !== 11) await pg.click(`#cal [data-cal-m="${i}"]`); else await pg.focus(`#cal [data-cal-m="${i}"]`).then(() => pg.keyboard.press('Enter')); const x = await place(), good = !!x && x.col === c && x.below && x.next && x.between && x.wide && x.w; at.push(good); if (!good) why.push([w, i, x]); }
      P[w] = at; await pg.click('#cal [data-cal-m="11"]'); at.push(await place() === null); }
    expect(Object.values(P).flat().every(Boolean), '壓力月曆：明細插在點的那一列下方（一列 4／3／2 格都對），再點同一月收起' + JSON.stringify([P, why]));
    // 各種寬度：四個分頁都不能橫向捲動，上方控制列的按鈕不能超出自己那一格，選車那格不能被擠扁（事故：平板直拿時「省一點生活」超出畫面，912px 時選車只剩 44px）
    const lay = []; for (const t of ['buy', 'cars', 'trend', 'ledger']) { await pg.click('#tabbtn-' + t); for (const w of [340, 390, 560, 561, 720, 721, 744, 768, 800, 820, 834, 900, 901, 912, 960, 1024, 1079, 1080, 1180, 1300]) { await pg.setViewportSize({ width: w, height: 844 });
      const o = await pg.evaluate(() => ({ sw: document.documentElement.scrollWidth - innerWidth, out: [...document.querySelectorAll('.control-grid .ctrl-cell')].filter(c => c.offsetWidth).flatMap(c => [...c.querySelectorAll('button, input, select')].filter(e => e.offsetWidth && e.getBoundingClientRect().right > c.getBoundingClientRect().right + 0.5).map(e => e.textContent.trim().slice(0, 6) || e.id)), car: Math.round(document.getElementById('car').getBoundingClientRect().width) }));
      if (o.sw > 0 || o.out.length || o.car < 140) lay.push([t, w, o]); } }
    expect(!lay.length, '版面：340～1300px 四個分頁都不橫向捲動，控制列的按鈕不超出格子、選車那格看得到車名' + JSON.stringify(lay).slice(0, 600));
    await pg.click('#tabbtn-trend'); await pg.setViewportSize({ width: 390, height: 844 });
    await pg.focus('#cal [data-cal-m="4"]'); await pg.keyboard.press('Enter');
    const foc = await pg.evaluate(() => [document.activeElement.dataset.calM, document.activeElement.getAttribute('aria-expanded'), document.getElementById('monthInspector').textContent.includes('2027 年 5 月')]);
    await pg.setViewportSize({ width: 1280, height: 900 }); await pg.waitForFunction(() => document.getElementById('monthInspector').previousElementSibling.dataset.calM === '7');
    const pt = await pg.evaluate(() => { document.getElementById('trPrint').click(); const A = document.getElementById('printArea'), o = { n: A.querySelectorAll('.cal-grid > *').length, ins: A.querySelectorAll('.month-inspector').length }; window.dispatchEvent(new Event('afterprint')); return o; });
    expect(foc[0] === '4' && foc[1] === 'true' && foc[2] && (await place()).col === 4 && pt.n === 12 && !pt.ins, '壓力月曆：Enter 展開後焦點留在那一格；改變寬度會重排；列印只印 12 個月' + JSON.stringify([foc, pt]));
    // C5：車卡緊接試算橫幅
    const ord = await pg.evaluate(() => ({ next: document.getElementById('heroBanner').nextElementSibling.contains(document.getElementById('carCards')), folds: ['menuBox', 'frMenu'].every(i => document.getElementById(i).closest('details.fold')) && !!document.getElementById('mustList').closest('details.fold'), sum: document.getElementById('frMenu').textContent.includes(wan(state.lastR.principal0)) }));
    expect(ord.next && ord.folds && ord.sum, '挑車頁：車型卡緊接在試算橫幅下面；菜單與下訂前清單可收合，收合時看得到實貸' + JSON.stringify(ord));
    // C6：網址記住分頁與子頁，重新整理回到原處，不增加上一頁紀錄
    const len = await pg.evaluate(() => history.length); await pg.click('#tabbtn-ledger'); await pg.click('#ledgerSubTabs [data-sub="verify"]'); const h1 = await pg.evaluate(() => location.hash);
    const where = () => pg.evaluate(() => [...document.querySelectorAll('.main-tabs [aria-selected="true"]')].map(e => e.id).join() + ['monthly', 'verify', 'actual'].filter(s => document.getElementById('sub-' + s).getBoundingClientRect().height > 0).join());
    const re = async () => { await pg.reload(); await pg.waitForFunction(() => document.getElementById('gate').hidden && src.mode === 'live'); };
    await re(); const w1 = await where(); await pg.click('#tabbtn-trend'); await re(); const w2 = await where(); await pg.click('#tabbtn-buy'); const h2 = await pg.evaluate(() => [location.hash, history.length]);
    await pg.evaluate(() => { location.hash = '#nego'; }); await re(); await pg.waitForFunction(() => document.getElementById('ngDlg').open); const ng = await pg.evaluate(() => { const g = () => [...document.querySelectorAll('#ngCard .ng-line .v')].map(e => e.textContent).join(), a = g(); openNego(); return [document.getElementById('ngDlg').open, location.hash, a !== '' && a === g()]; }); await pg.click('#ngClose'); const ng2 = await pg.evaluate(() => [document.getElementById('ngDlg').open, location.hash]);
    expect(h1 === '#ledger-verify' && w1 === 'tabbtn-ledgerverify' && w2 === 'tabbtn-trend' && h2[0] === '' && h2[1] === len && ng[0] && ng[1] === '#nego' && ng[2] && !ng2[0] && ng2[1] === '', '分頁：重新整理留在原分頁與子頁，不增加上一頁紀錄；#nego 照樣開談價小卡，而且用讀到的資料算' + JSON.stringify([h1, w1, w2, h2, len, ng, ng2]));
    // 手機：分頁列黏頂、不和車型列互相遮，跳到核對項目不被蓋住；核對表直排
    const m = await page(b, { handler: ok(PROFILE), w: 390 }); await m.pg.setViewportSize({ width: 390, height: 844 });
    const name = await m.pg.evaluate(() => document.getElementById('tabbtn-ledger').innerText.replace(/\s/g, ''));
    await m.pg.click('#tabbtn-ledger'); await m.pg.click('#ledgerSubTabs [data-sub="verify"]');
    const st = []; for (const id of await m.pg.evaluate(() => { const a = state.verify.map(x => x.id); return [a[1], a[Math.floor(a.length / 2)], a.at(-1)]; })) {
      await m.pg.evaluate(id => whyGo('verify', id), id);
      st.push(await m.pg.evaluate(id => { const R = e => e.getBoundingClientRect(), nav = R(document.querySelector('.main-tabs')), car = R(document.getElementById('car')), row = R(document.querySelector(`#vfTable tr[data-vf="${id}"]`)), bar = R(document.getElementById('stickyBar')); return scrollY > 200 && bar.top === 0 && car.bottom <= nav.top && nav.bottom <= bar.bottom && bar.height <= 110 && row.top >= bar.bottom && row.bottom <= innerHeight && document.elementFromPoint(nav.left + 30, (nav.top + nav.bottom) / 2).closest('.main-tabs') !== null; }, id)); }
    const back = await m.pg.evaluate(() => { document.getElementById('tabbtn-trend').click(); return Math.abs(document.getElementById('main').getBoundingClientRect().top - document.getElementById('stickyBar').getBoundingClientRect().bottom); });
    expect(name === '4.明細' && st.every(Boolean) && back < 2, '手機：第 4 頁叫「明細」；分頁列黏頂且不被車型列遮住，跳到的核對項目沒被蓋住；換頁從頭看' + JSON.stringify([name, st, back]));
    await m.pg.click('#tabbtn-ledger'); await m.pg.click('#ledgerSubTabs [data-sub="verify"]');
    const vf = await m.pg.evaluate(() => { const T = document.getElementById('vfTable'), W = T.getBoundingClientRect().width, R = e => e.getBoundingClientRect(), rows = [...T.querySelectorAll('tr[data-vf]')]; return { n: rows.length > 10, ok: rows.every(t => { const [k, a, s, h] = [...t.cells].map(R); return k.width === 0 && a.width >= W * 0.6 && Math.abs(s.top - a.top) < 4 && s.right <= a.left && h.top >= a.bottom - 1 && h.width >= W * 0.85; }), sw: document.documentElement.scrollWidth, tw: T.closest('.tbl').scrollWidth <= T.closest('.tbl').clientWidth }; });
    expect(vf.n && vf.ok && vf.sw === 390 && vf.tw, '手機核對表：每項直排，「結果＋檢查項目」一行、算式滿版一行，不橫向捲動' + JSON.stringify(vf));
    // 手機逐月明細：預設只列水位與合計；第一欄 130px，1 月的數字看得到
    await m.pg.click('#ledgerSubTabs [data-sub="monthly"]');
    const md = await m.pg.evaluate(() => { document.querySelector('#detailTable').scrollIntoView(); const T = document.getElementById('detailTable'), rows = [...T.rows].filter(t => t.getBoundingClientRect().height > 0 && t.cells.length > 12), w = rows.map(t => t.cells[0].getBoundingClientRect().width), tr = [...T.rows].find(t => t.cells[0].textContent.startsWith('可動用')), c = tr.cells[1].getBoundingClientRect();
      const small = T.rows.length > rows.length + 10; document.getElementById('dtFold').click(); const src = [...T.querySelectorAll('.src')].filter(e => e.offsetParent); return { small, w: w.every(x => x <= 131), seen: document.elementFromPoint(c.left + c.width / 2, (c.top + c.bottom) / 2) === tr.cells[1], src: src.length > 5 && src.every(e => getComputedStyle(e).display === 'block' && e.getBoundingClientRect().width <= 131), page: document.documentElement.scrollWidth }; });
    expect(md.small && md.w && md.seen && md.src && md.page === 390, '手機逐月明細：預設收合、項目欄 130px 來源換行、第一個月的數字看得到' + JSON.stringify(md));
    expect(!r.errs.length && !m.errs.length, '閱讀動線二：沒有錯誤' + r.errs.concat(m.errs).join('；'));
    await m.pg.context().close(); await pg.context().close();
  }
  }
  if (on(3)) {
  { // 第 4 批：決策輔助（自動挑車、幾月交車最穩、頭期付多少、情境差在哪裡）
    r = await page(b, { handler: ok(PROFILE) });
    const pg = r.pg;
    await pg.click('#tabbtn-buy'); await pg.waitForTimeout(400);
    const dec = await pg.evaluate(() => {
      const out = {}, tw0 = D.tw, R = { green: 2, amber: 1, red: 0 };
      // 1) 自動挑車：只比 J Space；先排除紅燈再比淨值，最穩＝月剩最多；全部紅燈時給月剩最接近的；文字和計算一致
      const pickCheck = () => {
        const p = read(), rows = CARS.filter(c => c.id !== 'YETI').map(c => { const h = health(p, c.id); return { id: c.id, level: h.level, spare: h.spare, net: h.r.netEnd }; });
        const ok = rows.filter(x => x.level !== 'red'), cp = carPick(p);
        const best = ok.length ? ok.reduce((a, b) => b.net > a.net ? b : a) : null, stable = (ok.length ? ok : rows).reduce((a, b) => b.spare > a.spare ? b : a);
        renderDecide(); const t = document.getElementById('cPick').textContent;
        return { allRed: !ok.length, same: cp.allRed === !ok.length && (best ? cp.best.id === best.id : cp.best === null) && cp.stable.id === stable.id && cp.rows.every(x => x.id !== 'YETI'),
          txt: (ok.length ? t.includes(`最划算 ${best.id}`) : /沒有一台 J Space 買得起/.test(t) && t.includes(`差最少的是 ${stable.id}`)) && /對照：續開大白/.test(t) };
      };
      out.pickRed = pickCheck();
      // 假資料暫時調低房貸預留，找一個「有的車型買得起、有的不行」的情況
      for (let d = 5000; d <= 60000; d += 2500) { D.tw = tw0 - d; const lv = CARS.filter(c => c.id !== 'YETI').map(c => health(read(), c.id).level); if (lv.includes('red') && lv.some(x => x !== 'red')) break; }
      render(); out.pickOk = pickCheck(); D.tw = tw0; render();
      // 2) 幾月交車最穩：6 列各自等於改交車月後的 health；★ 在燈號最好→最吃緊最多→月剩最多的那一列
      { // 排序規則先看燈號（假資料裡不同交車月燈號都一樣，直接構造）：2 月黃燈但最吃緊少、5 月紅燈但最吃緊多 → 要選 2 月
        const real = health, fake = sm => ({ level: sm === 2 ? 'amber' : 'red', spare: 0, r: { minBal: sm === 5 ? 90000 : sm === 2 ? -5000 : -10000, firstDraw: null, rows: [] } });
        health = (q, c, o) => fake(Object.assign({}, q, o || {}).startMonth);
        try { out.monthMix = monthPick(read(), state.car).best.sm === 2; } finally { health = real; } }
      const p = read(), car = state.car;
      document.getElementById('foldMonth').open = true; renderDecide();
      const mrows = [...document.querySelectorAll('#monthTable tr[data-sm]')];
      const hs = [1, 2, 3, 4, 5, 6].map(sm => health(Object.assign({}, p, { startMonth: sm }), car));
      const bi = hs.reduce((bi, h, i) => (R[h.level] - R[hs[bi].level] || h.r.minBal - hs[bi].r.minBal || h.spare - hs[bi].spare) > 0 ? i : bi, 0);
      out.month = mrows.length === 6 && mrows.every((tr, i) => tr.innerText.includes(fmt(hs[i].spare)) && tr.innerText.includes(fmt(hs[i].r.minBal)) && tr.classList.contains('best') === (i === bi))
        && document.getElementById('monthNote').textContent.includes(`${bi + 1} 月`);
      D.tw = tw0; render();
      // 3) 頭期：每 5 萬一列到全額；看板外存款只減貸款（燈號只會越來越好），淨值扣掉頭期；家用現金交車月從日常平衡金扣；門檻＝第一列達到的頭期
      // 找一個「不付頭期是紅燈、付了會變黃燈或綠燈」的情況
      for (let d = 2000; d <= 60000; d += 1000) { D.tw = tw0 - d; const lv = downPick(read(), car).rows.map(x => x.ext.level); if (lv[0] === 'red' && lv.at(-1) !== 'red') break; }
      render();
      const q = read(), dp = downPick(q, car), need = health(q, car).r.principal0;
      out.downSteps = dp.rows.length === Math.ceil(need / 50000) + 1 && dp.rows.at(-1).d === need && dp.rows.every((x, i) => i === dp.rows.length - 1 || x.d === i * 50000);
      out.downExt = dp.rows.every(x => { const h = health(q, car, { loanOverride: need - x.d }); return h.level === x.ext.level && Math.abs(x.ext.net - (h.r.netEnd - x.d)) < 0.5; })
        && dp.rows.every((x, i) => !i || R[x.ext.level] >= R[dp.rows[i - 1].ext.level]);
      out.downCash = dp.rows.every(x => { const h = health(q, car, { loanOverride: need - x.d, downCash: x.d }); return h.level === x.cash.level && Math.abs(x.cash.net - h.r.netEnd) < 0.5; });
      { const x0 = simulate(Object.assign({}, q, { loanOverride: need - 100000 }), car), x1 = simulate(Object.assign({}, q, { loanOverride: need - 100000, downCash: 100000 }), car), s0 = q.startMonth - 1;
        // 只在交車月扣一次 10 萬。「多的錢買 009816」會先算到要付頭期而少買，所以比「日常平衡金＋已轉去買 ETF／補備用金的錢－動用」：到交車月剛好差 10 萬
        const liq = (x, k) => x.rows.slice(0, k + 1).reduce((t, z) => t + (z.toEtf || 0) + (z.extraEF || 0) - z.draw - (z.postDraw || 0) - (z.etfSell || 0), 0) + x.rows[k].bal;
        out.cashFlow = x1.rows[s0].downPaid === 100000 && x1.rows.every((z, i) => (i === s0) === (z.downPaid > 0))
          && x1.rows.slice(0, s0).every((z, i) => Math.abs(liq(x1, i) - liq(x0, i)) < 0.5) && Math.abs(liq(x0, s0) - liq(x1, s0) - 100000) < 0.5;
        let b = 0; out.cashLedger = x1.rows.every(z => { b += z.net - z.lock + z.lumpCash + z.draw + (z.postDraw || 0) + (z.etfSell || 0) - z.penalty - (z.toEtf || 0) - (z.extraEF || 0) - (z.downPaid || 0); return Math.abs(b - z.bal) < 0.5; }); }
      const firstAt = (k, lv) => { const x = dp.rows.find(r => R[r[k].level] >= R[lv]); return x ? x.d : null; };
      out.thresh = ['ext', 'cash'].every(k => dp[k].amber === firstAt(k, 'amber') && dp[k].green === firstAt(k, 'green')) && dp.ext.amber > 0 && dp.rows[0].ext.level === 'red'
        && document.getElementById('downNote') && true;
      document.getElementById('foldDown').open = true; renderDecide();
      out.downTable = document.querySelectorAll('#downTable tr[data-d]').length === dp.rows.length && document.getElementById('downNote').textContent.includes('看板外的存款');
      D.tw = tw0; render();
      return out;
    });
    expect(dec.pickRed.same && dec.pickRed.txt && dec.pickRed.allRed, '自動挑車（全部紅燈）：寫「沒有一台 J Space 買得起」、差最少的車型，並附續開大白對照');
    expect(dec.pickOk.same && dec.pickOk.txt && !dec.pickOk.allRed, '自動挑車：只比 J Space，先排除紅燈再比淨值（最划算），最穩＝月剩最多');
    expect(dec.month && dec.monthMix, '幾月交車最穩：1～6 月各自重算，★ 標在燈號最好、再比最吃緊與月剩的那個月，說明寫出原因');
    expect(dec.downSteps && dec.downExt && dec.downCash && dec.thresh && dec.downTable, '頭期：每 5 萬一列到全額；看板外存款燈號只會越來越好、淨值扣掉頭期；家用現金交車月從日常平衡金扣；黃燈／綠燈門檻正確');
    expect(dec.cashFlow && dec.cashLedger, '頭期從家用現金付：只在交車月扣一次，日常平衡金逐月累加照樣對得上');
    // 收合時不算（手機預設收起），展開才算
    const lazy = await page(b, { handler: ok(PROFILE), w: 390 });
    const lz = await lazy.pg.evaluate(async () => { const before = document.getElementById('monthTable').innerHTML === ''; document.querySelector('#foldMonth > summary').click(); await new Promise(r => setTimeout(r, 50));
      const r = document.getElementById('monthTable').getBoundingClientRect(), wrap = document.querySelector('#monthTable').closest('.tbl');
      return { before, after: document.querySelectorAll('#monthTable tr[data-sm]').length === 6, fit: wrap.scrollWidth <= wrap.clientWidth + 1, page: document.documentElement.scrollWidth }; });
    expect(lz.before && lz.after && lz.fit && lz.page === 390, '決策輔助（手機）：收起時不算，點開才算；表格不用橫向滑');
    await lazy.pg.context().close();
    // 4) 情境比較「差在哪裡」：和目前設定相同就說相同；改了的欄位都列出來
    const df = await pg.evaluate(() => {
      const cur = captureScenario(), a = scnDiff(Object.assign({}, cur), cur);
      const s = Object.assign({}, cur, { car: cur.car === 'CQ335' ? 'CQ373' : 'CQ335', regular: cur.regular - 2000, dest: cur.dest === 'paydown' ? 'cash' : 'paydown', efMerge: !cur.efMerge, startMonth: cur.startMonth === 6 ? 5 : 6 });
      const b = scnDiff(s, cur);
      return { same: a.length === 0, n: b.length, car: b.some(x => x.startsWith('車型 ')), reg: b.includes('固定生活費 −2,000'), dest: b.some(x => /留現金|提前還本/.test(x)), ef: b.some(x => /做法 B/.test(x)), sm: b.some(x => /^交車 \d 月$/.test(x)) };
    });
    expect(df.same && df.n === 5 && df.car && df.reg && df.dest && df.ef && df.sm, '情境比較「差在哪裡」：相同時沒有差異；改了車型、生活費、去向、做法、交車月都列出來（金額帶正負）');
    expect(!r.errs.length && !lazy.errs.length, '第 4 批：沒有錯誤');
    await pg.context().close();
  }
  { // 情境：一鍵儲存多組、切換套用、比較表、刪除（假後端把情境存在記憶體）
    let store = [], seq = 0;
    const handler = async body => {
      if (body.method === 'carData') return { ok: true, data: Object.assign(carData(PROFILE), { presets: store }) };
      if (body.method === 'carPresetSave') { const a = body.args, i = store.findIndex(x => x.id === a.id); const rec = { id: i >= 0 ? a.id : 'p' + (++seq), name: a.name, savedAt: 'now', s: a.s }; if (i >= 0) store[i] = rec; else store.push(rec); return { ok: true, data: { presets: store, id: rec.id } }; }
      if (body.method === 'carPresetDelete') { store = store.filter(x => x.id !== body.args.id); return { ok: true, data: { presets: store } }; }
      return { ok: true, data: { backend: 'x' } };
    };
    r = await page(b, { handler });
    let names = ['甲案 5 月交車', '乙案'], confirmAns = true; const confirms = [];
    r.pg.on('dialog', d => { if (d.type() === 'prompt') return d.accept(names.shift()); if (d.type() === 'confirm') { confirms.push(d.message()); return confirmAns ? d.accept() : d.dismiss(); } d.accept(); });
    const st0 = await r.pg.evaluate(() => ({ bar: !document.getElementById('scnBar').hidden, card: document.getElementById('scnCard').hidden }));
    // 調一組設定後儲存
    await r.pg.evaluate(() => {
      const set = (id, v) => { const e = document.getElementById(id); if (e.type === 'checkbox') e.checked = v; else e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); };
      set('regular', 21000); set('startMonth', 5); set('proj9', false); set('incMode', 's2'); set('lifeEnv', 2500);
      document.querySelector('#dest [data-v="paydown"]').click(); document.querySelector('#yetiMode [data-v="trade"]').click();
    });
    await r.pg.click('#scnSave'); await r.pg.waitForFunction(() => /已存「甲案/.test(document.getElementById('scnMsg').textContent));
    const sentA = r.calls.filter(c => c.method === 'carPresetSave').pop().args.s, idA = store[0].id;
    const a1 = await r.pg.evaluate(() => ({ sel: document.getElementById('scnSel').value, state: document.getElementById('scnState').textContent, btn: document.getElementById('scnSave').disabled }));
    // 改一個值 → 已修改；另存乙案
    await r.pg.evaluate(() => { const e = document.getElementById('regular'); e.value = 26000; e.dispatchEvent(new Event('input', { bubbles: true })); });
    const dirty = await r.pg.evaluate(() => document.getElementById('scnState').textContent), msgDirty = await r.pg.evaluate(() => document.getElementById('scnMsg').textContent);
    await r.pg.click('#scnSaveAs'); await r.pg.waitForFunction(() => /已存「乙案/.test(document.getElementById('scnMsg').textContent));
    const sentB = r.calls.filter(c => c.method === 'carPresetSave').pop().args, nAfterB = store.length;
    // 亂改後選回甲案：畫面上的情境和存的時候完全一樣（往返）
    await r.pg.evaluate(() => { const e = document.getElementById('rate'); e.value = 3.5; e.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#dest [data-v="cash"]').click();
      ['proj9', 'wifeWhite', 'dca'].forEach(id => { const c = document.getElementById(id); c.checked = !c.checked; c.dispatchEvent(new Event('change', { bubbles: true })); }); });
    await r.pg.selectOption('#scnSel', idA);
    const back = await r.pg.evaluate(() => JSON.stringify(captureScenario())), msgApplied = await r.pg.evaluate(() => document.getElementById('scnMsg').textContent);
    // 比較表：每列等於直接用那一組跑 health()；算完不改目前畫面
    await r.pg.click('#tabbtn-buy');
    const cmp = await r.pg.evaluate(sA => {
      const before = JSON.stringify(captureScenario());   // 切到結論頁時已經算過一次比較表
      renderScnCompare();
      const rows = [...document.querySelectorAll('#scnTable tr[data-scn]')];
      const after = JSON.stringify(captureScenario());
      const ok = presets.every((x, i) => {
        const cur = captureScenario(); applyScenarioDom(x.s); const p = read(), h = health(p, state.car), rr = h.r; applyScenarioDom(cur);
        const t = rows[i].innerText; return t.includes(fmt(h.spare)) && t.includes(fmt(rr.minBal)) && t.includes(fmt(rr.netEnd)) && t.includes(x.name);
      });
      return { n: rows.length, ok, same: before === sA && after === sA, cur: rows[0].classList.contains('cur') };
    }, back);
    // 刪除甲案
    await r.pg.click('#scnDel'); await r.pg.waitForFunction(() => /已刪除/.test(document.getElementById('scnMsg').textContent));
    await r.pg.waitForFunction(() => document.querySelectorAll('#scnTable tr[data-scn]').length === presets.length, null, { timeout: 3000 }).catch(() => {});   // 比較表 0.25 秒後重算
    const del = await r.pg.evaluate(() => ({ n: presets.length, sel: document.getElementById('scnSel').value, rows: document.querySelectorAll('#scnTable tr[data-scn]').length }));
    const FACTS = ['gross2', 'net2', 'backpay', 'yetiSale', 'carDisc', 'ins1', 'ins2', 'whiteMonthly', 'yetiEnv', 'yetiRefund', 'signed', 'efTarget'];
    expect(st0.bar && st0.card, '情境：連上後出現情境列；還沒存過時比較表不顯示');
    expect(sentA.regular === 21000 && sentA.startMonth === 5 && sentA.proj9 === false && sentA.incMode === 's2' && sentA.dest === 'paydown' && sentA.yetiMode === 'trade' && !FACTS.some(k => k in sentA),
      '情境：儲存送出生活費、交車月、選配、收入情境、去向、大白處理；不含薪資、報價、保費等事實');
    expect(a1.sel === idA && a1.state === '' && a1.btn && dirty === '已修改' && sentB.id === '' && nAfterB === 2, '情境：存完選單停在這組；改了顯示「已修改」；另存新組不覆蓋原本的');
    expect(back === JSON.stringify(Object.assign({}, sentA)), '情境：亂改後選回甲案，畫面上的設定和存的時候完全一樣');
    expect(cmp.n === 2 && cmp.ok && cmp.same && cmp.cur, '情境比較表：每組的月剩、最吃緊、淨值等於直接用那組試算；算完不改目前畫面；標出目前那組');
    expect(del.n === 1 && del.sel === '' && del.rows === 1, '情境：刪除後選單與比較表都少一組');
    expect(msgDirty === '' && msgApplied === '已套用「甲案 5 月交車」', '情境：改了設定就清掉「已存」訊息；切換後顯示「已套用」');
    // 同名儲存：先問要不要覆蓋；確定 → 覆蓋那一組（組數不變）；取消 → 不送出
    const idB = store[0].id;
    await r.pg.evaluate(() => { const e = document.getElementById('regular'); e.value = 22000; e.dispatchEvent(new Event('input', { bubbles: true })); });
    names = ['乙案']; confirmAns = true; const nSave0 = r.calls.filter(c => c.method === 'carPresetSave').length;
    await r.pg.click('#scnSave'); await r.pg.waitForFunction(() => /已存「乙案/.test(document.getElementById('scnMsg').textContent));
    const dupOk = store.length === 1 && store[0].id === idB && store[0].s.regular === 22000 && confirms.some(m => /已經有「乙案」，要覆蓋它嗎/.test(m));
    await r.pg.evaluate(() => { document.getElementById('scnSel').value = ''; document.getElementById('scnSel').dispatchEvent(new Event('change', { bubbles: true })); });
    names = ['乙案']; confirmAns = false;
    await r.pg.click('#scnSave'); await r.pg.waitForTimeout(300);
    const nSave1 = r.calls.filter(c => c.method === 'carPresetSave').length;
    expect(dupOk && nSave1 === nSave0 + 1 && store.length === 1, '情境：同名儲存先問；確定就覆蓋那一組，取消就不送出');
    // 手機：比較表在結論下面，「套用」不用橫向滑就按得到
    await r.pg.setViewportSize({ width: 390, height: 844 }); await r.pg.click('#tabbtn-buy'); await r.pg.waitForTimeout(400);
    const mob = await r.pg.evaluate(() => {
      const card = document.getElementById('scnCard'), ban = document.getElementById('cBanner'), btn = document.querySelector('#scnTable [data-scn-apply]');
      return { below: !card.hidden && !!(ban.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING), right: btn ? btn.getBoundingClientRect().right : 9999, vw: btn ? btn.closest('.tbl').getBoundingClientRect().right : 0 };   // 要在表格外框內（不用橫向滑）
    });
    expect(mob.below && mob.right <= mob.vw, '情境（手機）：比較表在結論下面，「套用」不用橫向滑就看得到');
    await r.pg.waitForTimeout(100);
    expect(await r.pg.evaluate(() => document.documentElement.scrollWidth) === 390 && !r.errs.length, '情境：手機寬度不橫向捲動、沒有錯誤');
    await r.pg.screenshot({ path: join(tmpdir(), 'car-scn.png') }); console.log('  截圖', join(tmpdir(), 'car-scn.png'));
    await r.pg.context().close();
  }
  { // 第 6 批第一輪：淺色分隔線、結論句拆段、收合摘要、燈號色點與重點列、手機觸控
    const r6 = await page(b, { handler: async body => body.method === 'carData' ? { ok: true, data: Object.assign(carData(PROFILE), { presets: [{ id: 'p1', name: '計畫甲', savedAt: 'now', s: {} }], presetActive: 'p1' }) } : { ok: true, data: { backend: 'x' } } });
    const pg = r6.pg;
    const hair = await pg.evaluate(() => { const k = document.querySelector('#cKpi .hkpi'); const cs = getComputedStyle(k), kp = getComputedStyle(document.getElementById('cKpi'));
      return { style: cs.borderRightStyle, w: cs.borderRightWidth, top: kp.borderTopStyle, col: cs.borderRightColor }; });
    expect(hair.style === 'solid' && hair.w === '1px' && hair.top === 'solid' && !/rgba\(0, 0, 0, 0\)/.test(hair.col), '淺色模式：結論頁 3 個數字之間有分隔線（--hair 不再自我引用）');
    const hd = await pg.evaluate(() => { const h = document.getElementById('cHead'), w = h.querySelector('.hero-why'), v = document.getElementById('vHead');
      return { main: h.firstChild.textContent, why: w ? w.textContent : '', vMain: v.firstChild.textContent, vWhy: v.querySelector('.hero-why') ? v.querySelector('.hero-why').textContent : '' }; });
    expect(/^買 CQ373：/.test(hd.main) && hd.main.length <= 30 && hd.why.length > 0 && !hd.main.includes('條件'), `結論句拆成一句結論＋小字原因（「${hd.main}」／「${hd.why.slice(0, 20)}…」）`);
    expect(hd.vMain.length < 40 && !hd.vMain.includes('：') && hd.vWhy.length > 0, '挑車頁的結論句在第一個「：」拆開');
    // 收合摘要：和展開後的內容一致
    const fr = await pg.evaluate(() => {
      const p = read(), mp = monthPick(p, state.car), dp = downPick(p, state.car), t = id => document.getElementById(id).textContent;
      return { scn: t('frScn'), month: t('frMonth'), mBest: mp.best.sm, cur: p.startMonth, down: t('frDown'), ext: dp.ext, acc: t('frAcc'), stress: t('frStress'), sRed: [...[...document.getElementById('cStress').rows].find(r => r.cells[0].textContent === '結果').cells].slice(1).map(c => c.classList.contains('t-red')), save: t('frSave'),
        living: state.concl.A.living, act: presetNow().r + presetNow().i };
    });
    const dTxt = fr.ext.green !== null ? (fr.ext.green === 0 ? '不用頭期就是綠燈' : '變綠燈') : fr.ext.amber !== null ? (fr.ext.amber === 0 ? '不用頭期就是黃燈' : '變黃燈') : '付全額也還是紅燈';
    expect(fr.scn === '1 組・執行中：計畫甲' && fr.month.startsWith(fr.mBest === fr.cur ? `目前選的 ${fr.cur} 月最穩` : `${fr.mBest} 月交車最穩`) && fr.down.includes(dTxt) && fr.acc.length > 0 && (fr.sRed[0] ? fr.stress === '照預設就已經是紅燈' : fr.sRed.some(Boolean) ? fr.stress.startsWith(`${fr.sRed.length - 1} 種裡有 ${fr.sRed.filter(Boolean).length} 種會亮紅燈：`) : fr.stress === `${fr.sRed.length - 1} 種情況都不會亮紅燈`) &&
      (fr.act - fr.living > 50 ? fr.save.includes(`少花 ${(fr.act - fr.living).toLocaleString('en-US')}`) : fr.save === '照現在的花法就夠'),
      `收合摘要：情境、交車月、頭期、資產、壓力、生活費都寫出結果，和試算一致（${fr.month}｜${fr.down}｜${fr.stress}｜${fr.save}）`);
    const sameM = await pg.evaluate(() => { const e = document.getElementById('startMonth'), old = e.value, best = monthPick(read(), state.car).best.sm;
      e.value = best; renderDecide(); const t = document.getElementById('frMonth').textContent; e.value = old; renderDecide(); return { t, best }; });
    expect(sameM.t.startsWith(`目前選的 ${sameM.best} 月最穩`), `交車月摘要：目前選的就是最穩月份時直接說（${sameM.t}）`);
    // 頭期表：燈號沒變的列放色點、只列重點列；按「看全部」全部列出，重算後維持
    await pg.evaluate(() => { document.getElementById('foldDown').open = true; document.getElementById('foldMonth').open = true; renderDecide(); });
    const dt = async () => pg.evaluate(() => {
      const rows = [...document.querySelectorAll('#downTable tr[data-d]')], dp = downPick(read(), state.car);
      let badgeOk = true; rows.forEach((tr, i) => { [['ext', 1], ['cash', 3]].forEach(([k, c]) => { const same = i > 0 && dp.rows[i - 1][k].level === dp.rows[i][k].level, cell = tr.cells[c];
        if (same !== !!cell.querySelector('.lv-dot') || same === !!cell.querySelector('.status-badge')) badgeOk = false; }); });
      const vis = rows.filter(tr => getComputedStyle(tr).display !== 'none').map(tr => +tr.dataset.d);
      const keyOk = vis.includes(dp.rows[0].d) && vis.includes(dp.rows.at(-1).d) && dp.rows.every((x, i) => !i || (x.ext.level === dp.rows[i - 1].ext.level && x.cash.level === dp.rows[i - 1].cash.level) || vis.includes(x.d));
      const mRows = [...document.querySelectorAll('#monthTable tr[data-sm]')], mp = monthPick(read(), state.car);
      const mOk = mRows.every((tr, i) => (i > 0 && mp.rows[i - 1].level === mp.rows[i].level) === !!tr.cells[1].querySelector('.lv-dot'));
      const btn = document.getElementById('downAll');
      return { n: rows.length, vis: vis.length, badgeOk, keyOk, mOk, btn: btn.hidden ? '' : btn.textContent };
    });
    const d0 = await dt();
    await pg.click('#downAll'); const d1 = await dt();
    await pg.evaluate(() => render()); await pg.waitForTimeout(400); const d2 = await dt();
    await pg.click('#downAll'); const d3 = await dt();
    expect(d0.badgeOk && d0.mOk && d0.keyOk, '燈號欄：和上一列相同放小色點、不同才放徽章（頭期表與交車月表）；燈號改變的列和頭尾都列出');
    expect(d0.vis < d0.n && d0.btn.startsWith(`看全部 ${d0.n} 列`) && d1.vis === d1.n && d1.btn === '只看重點列' && d2.vis === d2.n && d3.vis === d0.vis, `頭期表：預設只列重點 ${d0.vis}/${d0.n} 列；「看全部」全部列出、重算後維持、再按收回`);
    // 替身試算：燈號紅→黃→綠逐步變化（假資料全是紅燈，看不出「燈號改變的列一定列出」）
    const chg = await pg.evaluate(() => {
      const real = downPick, lv = ['red', 'red', 'red', 'amber', 'amber', 'amber', 'amber', 'green', 'green', 'green'], cl = ['red', 'red', 'red', 'red', 'red', 'amber', 'amber', 'amber', 'amber', 'amber'];
      window.downPick = () => ({ need: 450000, rows: lv.map((l, i) => ({ d: i * 50000, ext: { level: l, net: i }, cash: { level: cl[i], net: -i } })), ext: { amber: 150000, green: 350000, best: { d: 450000 } }, cash: { amber: 250000, green: null, best: null } });
      try { state.downAll = false; renderDecide(); return { vis: [...document.querySelectorAll('#downTable tr[data-d]')].filter(tr => getComputedStyle(tr).display !== 'none').map(tr => +tr.dataset.d / 50000), sum: document.getElementById('frDown').textContent };
      } finally { window.downPick = real; renderDecide(); }
    });
    expect(JSON.stringify(chg.vis) === '[0,3,5,7,9]' && chg.sum === '看板外存款：付到 35.0 萬 變綠燈', `頭期表重點列＝頭、尾、燈號改變的列（得到 ${chg.vis}）；摘要寫出變綠燈的金額（${chg.sum}）`);
    // 手機：按鈕與收合標題的高度
    await pg.setViewportSize({ width: 390, height: 844 }); await pg.waitForTimeout(200);
    const tap = await pg.evaluate(() => { const hs = sel => [...document.querySelectorAll(sel)].filter(e => e.offsetParent).map(e => e.getBoundingClientRect().height);
      return { btn: Math.min(...hs('.btn.sm')), sum: Math.min(...hs('details.fold > summary')), w: document.documentElement.scrollWidth }; });
    expect(tap.btn >= 40 && tap.sum >= 44 && tap.w === 390, `手機：小按鈕至少 40px（${tap.btn}）、收合標題至少 44px（${tap.sum}）、不橫向捲動`);
    expect(!r6.errs.length, '第 6 批第一輪：沒有錯誤');
    await pg.context().close();
  }
  { // 第 6 批第二輪：工具列、SVG 圖示、字級 4 級、表格統一
    const r7 = await page(b, { handler: async body => body.method === 'carData' ? { ok: true, data: Object.assign(carData(PROFILE), { presets: [{ id: 'p1', name: '計畫甲', savedAt: 'now', s: {} }] }) } : { ok: true, data: { backend: 'x' } } });
    const pg = r7.pg;
    const scan = () => pg.evaluate(() => {
      const EMO = /(?!\u2605)[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u,   // ★（最穩那列的記號）是一般文字符號，不算 emoji
      vis = e => !!(e.offsetParent || e.getClientRects().length);
      const txt = [...document.querySelectorAll('body *')].filter(e => vis(e) && !e.closest('svg') && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()));
      const emoji = txt.filter(e => [...e.childNodes].some(n => n.nodeType === 3 && EMO.test(n.textContent))).map(e => e.textContent.trim().slice(0, 20));
      const sizes = new Set(txt.map(e => parseFloat(getComputedStyle(e).fontSize)));
      const small = [...sizes].filter(v => v < 12), odd = [...sizes].filter(v => v < 18 && ![12, 13.5, 15, 16].includes(v));
      const uses = [...document.querySelectorAll('svg.ic use')].map(u => u.getAttribute('href')), missing = uses.filter(h => !document.querySelector(h));
      return { emoji, small, odd, nIc: uses.length, missing };
    });
    const res = [];
    for (const t of ['buy', 'cars', 'trend', 'ledger']) { await pg.click('#tabbtn-' + t); await pg.waitForTimeout(300); await pg.evaluate(() => document.querySelectorAll('details.fold').forEach(d => { d.open = true; })); await pg.waitForTimeout(300); res.push(await scan()); }
    await pg.evaluate(() => { for (const s of ['verify', 'actual']) showLedgerSub(s); }); res.push(await scan());
    const all = k => [...new Set(res.flatMap(x => x[k]))];
    expect(!all('emoji').length && !all('missing').length && res[0].nIc > 5, '圖示：四個分頁畫面上沒有 emoji，每個線條圖示都找得到定義' + (all('emoji').length ? '（' + all('emoji').slice(0, 3).join('｜') + '）' : '') + (all('missing').length ? '（缺 ' + all('missing').join('、') + '）' : ''));
    expect(!all('small').length && !all('odd').length, '字級：沒有小於 12px 的字，18px 以下只用 12／13.5／15／16 四級' + (all('odd').length ? '（多出 ' + all('odd').join('、') + '）' : '') + (all('small').length ? '（太小 ' + all('small').join('、') + '）' : ''));
    // 燈號色點的顏色＝燈號色
    await pg.click('#tabbtn-buy'); await pg.waitForTimeout(200);
    const dot = await pg.evaluate(() => { const b = document.getElementById('cPill'), lv = ['green', 'amber', 'red'].find(c => b.classList.contains(c)), probe = document.createElement('span');
      probe.style.color = `var(--${lv})`; document.body.appendChild(probe); const want = getComputedStyle(probe).color; probe.remove();
      return { got: getComputedStyle(b, '::before').backgroundColor, want, w: getComputedStyle(b, '::before').width }; });
    expect(dot.got === dot.want && parseFloat(dot.w) > 4, `燈號：徽章前的色點是燈號色（${dot.got}）`);
    // 工具列：情境與資料來源同一行；只看車型時右邊有設定摘要，可以跳去挑車頁
    const bar = await pg.evaluate(() => { const a = document.getElementById('scnBar').getBoundingClientRect(), c = document.getElementById('srcBar').getBoundingClientRect(), pk = document.getElementById('ctrlPeek');
      return { same: Math.abs((a.top + a.bottom) / 2 - (c.top + c.bottom) / 2) < 8 && a.right <= c.left + 1, peek: getComputedStyle(pk).display !== 'none', sum: document.getElementById('peekSum').textContent === document.getElementById('ctrlSum').textContent && /^生活費/.test(document.getElementById('peekSum').textContent) }; });
    await pg.click('#peekGo'); await pg.waitForTimeout(200);
    const onCars = await pg.evaluate(() => !document.getElementById('tab-cars').hidden && getComputedStyle(document.getElementById('ctrlPeek')).display === 'none');
    expect(bar.same && bar.peek && bar.sum && onCars, '工具列（桌機）：情境和資料來源在同一行；只看車型時右邊顯示目前設定，按「調整」到挑車頁（那裡不再顯示）');
    // 表格：壓力表第一欄不斷行、表格數字等寬
    await pg.click('#tabbtn-buy'); await pg.waitForTimeout(200);
    const tb = await pg.evaluate(() => { const c = [...document.querySelectorAll('#cStress tr > :first-child')], lh = parseFloat(getComputedStyle(c[1]).lineHeight) || 20;
      const lines = x => { const r = document.createRange(); r.selectNodeContents(x); return new Set([...r.getClientRects()].map(q => Math.round(q.top))).size; };   // 文字本身占幾行（整列高度會被別格撐高）
      return { oneLine: c.slice(1).every(x => lines(x) === 1), tab: getComputedStyle(document.querySelector('#cStress td')).fontVariantNumeric.includes('tabular-nums') }; });
    expect(tb.oneLine && tb.tab, '表格：壓力表第一欄不斷行、數字等寬');
    await pg.setViewportSize({ width: 390, height: 844 }); await pg.waitForTimeout(200);
    const mScan = []; for (const t of ['buy', 'cars', 'ledger']) { await pg.click('#tabbtn-' + t); await pg.waitForTimeout(250); mScan.push(await scan()); }
    const mOdd = [...new Set(mScan.flatMap(x => [...x.odd, ...x.small]))], mEmo = [...new Set(mScan.flatMap(x => x.emoji))];
    expect(!mOdd.length && !mEmo.length, '手機寬度：字級同樣只用四級、沒有 emoji' + (mOdd.length ? '（多出 ' + mOdd.join('、') + '）' : ''));
    await pg.click('#tabbtn-buy'); await pg.waitForTimeout(200);
    const mob = await pg.evaluate(() => ({ peek: getComputedStyle(document.getElementById('ctrlPeek')).display, w: document.documentElement.scrollWidth }));
    expect(mob.peek === 'none' && mob.w === 390 && !r7.errs.length, '手機：不顯示設定摘要格、不橫向捲動、沒有錯誤');
    await pg.context().close();
  }
  { // 帳目核對分三類：試算表比對／重算／提醒分開算；每一項核對都要抓得到錯；缺列要提醒；四種誤報不能再出現
    const { pg, errs } = await page(b, { handler: ok(PROFILE) });
    await pg.evaluate(() => { document.getElementById('etfYearly').checked = false; render(); });
    // 1) 逐項注入一次錯誤 → 那一項要變「不符」，還原後恢復。清單要涵蓋所有 sheet／calc 項目（新增核對沒寫注入就會失敗）
    const inj = await pg.evaluate(() => {
      const wrapSim = (fn) => () => { const old = simulate; simulate = (p, c, o) => { const r = old(p, c, o); if (c === state.car) fn(r, p); return r; }; return () => { simulate = old; }; };
      const row = (i, k) => wrapSim(r => { r.rows[i][k] += 100; }), top = k => wrapSim(r => { r[k] += 100; });
      const wrap = (get, set, fn) => () => { const old = get(); set((...a) => fn(old(...a))); return () => set(old); };
      const cell = (arr, i) => () => { arr()[i] += 100; return () => { arr()[i] -= 100; }; };
      const val = (obj, k) => () => { obj[k] += 100; return () => { obj[k] -= 100; }; };
      const L = +document.getElementById('lumpMonth').value - 1;
      const T = [
        ['flow', row(40, 'net')], ['balRoll', row(40, 'bal')], ['efRoll', row(40, 'ef')], ['loanPay', top('payment0')], ['loanPrincipal', top('interestTotal')],
        ['menuTotal', wrap(() => carCost, f => { carCost = f; }, o => Object.assign({}, o, { addon: o.addon + 100 }))], ['menuTotal', top('principal0')],
        ['lumpFlow', row(L, 'lumpCash')], ['lumpFlow', row(L, 'lumpEF')], ['lumpFlow', row(L, 'loanBal')], ['lumpFlow', row(L, 'etf')], ['lumpFlow', wrapSim(r => { r.lump = Object.assign({}, r.lump, { total: r.lump.total + 100 }); })],
        ['netEnd', top('netEnd')], ['envRoll', row(40, 'total')],
        ['drawOrder', wrapSim(r => { const z = r.rows[40]; z.bal = -100; z.ef = 5000; })], ['postRoll', row(40, 'postBal')],
        ['spare28', wrap(() => steady, f => { steady = f; }, o => Object.assign({}, o, { monthly: o.monthly + 100 }))],
        ['worstSpare', wrap(() => health, f => { health = f; }, o => Object.assign({}, o, { spare: o.spare + 100 }))], ['worstSpare', wrap(() => health, f => { health = f; }, o => Object.assign({}, o, { worstYear: o.worstYear === 2028 ? 2034 : 2028 }))],
        ['loanTiers', wrap(() => loanTiers, f => { loanTiers = f; }, o => Object.assign({}, o, { max: (o.max || 0) + 5000 }))], ['loanTiers', wrap(() => loanTiers, f => { loanTiers = f; }, o => Object.assign({}, o, { max: null }))],
        ['downPay', wrap(() => colOf, f => { colOf = f; }, o => Object.assign({}, o, { down: (o.down || 0) + 10000 }))], ['downPay', wrap(() => colOf, f => { colOf = f; }, o => Object.assign({}, o, { down: Math.max(0, (o.down || 0) - 10000) }))],
        ['bonus28', row(12, 'bonus'), 's2'], ['retro', wrapSim(r => { r.rows.find(z => z.retro).retro += 100; }), 's2'], ['tithe', row(0, 'titheX')],
        ['post27', cell(() => D.postEnd27, 11)], ['envJan', val(D.envJan, 'pay')], ['income27', val(SHEET27, 'income')], ['reserved27', val(SHEET27, 'reserved')],
        ['budget27', cell(() => D.budget27, 6)], ['refill27', cell(() => SHEET27.refill, 5)], ['pool27', cell(() => SHEET27.pool, 5)],
        ['incAdd', row(90, 'pay')], ['incAdd', row(23, 'leave')], ['bonus28', wrap(() => incomeOf, f => { incomeOf = f; }, o => Object.assign({}, o, { merit: o.merit + 100 })), 's2'],
        ['actualCats', () => { D.actual27[0].spent += 100; return () => { D.actual27[0].spent -= 100; }; }]];
      const keep = D.actual27, inc = document.getElementById('incMode'), fail = [], seen = new Set(), cur = captureScenario();
      applyScenarioDom({ regular: 20000, lifeEnv: 0, optIrr: 0, raise: 1.5, leavePay: 11000 });   // 三段可貸金額都算得出來、也要付頭期的設定；兩個收入加項也打開
      D.actual27 = [{ m: 1, spent: 1100, cats: { 食物: 1000, 其他: 100 }, ef: 0 }];
      try {
        for (const mode of ['s1', 's2']) {
          inc.value = mode;
          const clean = runVerify(), c0 = verifyCount(clean);
          if (c0.bad) fail.push(mode + ' 注入前就不符：' + clean.filter(x => x.level === 'bad').map(x => x.id).join('、'));
          clean.filter(x => x.kind !== 'warn').forEach(x => seen.add(x.id));
          for (const [id, put, only] of T) {
            if ((only || 's1') !== mode) continue;
            const undo = put(); let out; try { out = runVerify(); } finally { undo(); }
            const it = out.find(x => x.id === id), c = verifyCount(out), k = it && it.kind + 'Ok';
            if (!it || it.level !== 'bad') fail.push(`${id} 注入錯誤後沒有變不符`);
            else if (!(c.bad >= 1 && c[k] < c0[k] && c.cls === 'bad' && c.text.startsWith(`${c.bad} 項不符・`) && out[0].level === 'bad')) fail.push(`${id} 不符時計數或排序不對：${c.text}`);
          }
          if (verifyCount(runVerify()).bad) fail.push(mode + ' 還原後仍有不符');
        }
      } finally { D.actual27 = keep; applyScenarioDom(cur); render(); }
      return { fail, uncovered: [...seen].filter(id => !T.some(t => t[0] === id)), n: seen.size };
    });
    expect(!inj.fail.length && !inj.uncovered.length && inj.n >= 24, `帳目核對：${inj.n} 項試算表比對與重算，各注入一次錯誤都變成「不符」、排最前面、不算通過` + [...inj.fail, ...inj.uncovered.map(x => '沒寫注入：' + x)].map(x => '\n    ' + x).join(''));
    // 2) 計數與畫面：提醒不算通過；徽章、核對區、報告、手機摘要是同一段文字；表格分段依序
    const cnt = await pg.evaluate(async () => {
      const mk = (kind, level) => ({ id: 'x', kind, level }), tx = a => verifyCount(a).text;
      const pure = [tx([mk('sheet', 'ok'), mk('calc', 'ok'), mk('calc', 'ok')]), tx([mk('sheet', 'ok'), mk('calc', 'bad'), mk('warn', 'warn'), mk('warn', 'ok')])];
      const c0 = verifyCount(runVerify());
      D.plan27Fallback = true;
      const out = renderVerify(), c = verifyCount(out); await null; await null;
      state.report = snapshot(); renderReport();
      const res = { pure, c0, c, item: out.find(x => x.id === 'budget27'), badge: document.getElementById('verifyBadge').textContent, cls: document.getElementById('verifyBadge').className, sum: document.getElementById('vfSum').textContent, top: document.getElementById('topSum').textContent, rp: document.getElementById('rpMeta').textContent,
        secs: [...document.querySelectorAll('#vfTable .vf-h')].map(t => t.textContent), rows: [...document.querySelectorAll('#vfTable [data-vf]')].map(t => t.dataset.vf).join() === out.map(x => x.id).join() };
      D.plan27Fallback = false; renderVerify(); return res;
    });
    expect(cnt.pure[0] === '試算表比對 1/1・重算 2/2' && cnt.pure[1] === '1 項不符・試算表比對 1/1・重算 0/1（1 提醒）', '核對計數：三類分開，提醒不算通過也不算不符' + JSON.stringify(cnt.pure));
    expect(cnt.item.kind === 'warn' && cnt.item.level === 'warn' && cnt.c.sheetAll === cnt.c0.sheetAll - 1 && cnt.c.sheetOk === cnt.c.sheetAll && cnt.c.warn === cnt.c0.warn + 1 && !cnt.c.bad && /warn/.test(cnt.cls),
      '讀不到月表預算時：那一項改成提醒，不再拿第 5 列比第 5 列當通過');
    expect([cnt.badge, cnt.sum, cnt.rp].every(t => t.includes(cnt.c.text)) && !cnt.top.includes(cnt.c.text), '核對結果：狀態列、核對區、報告是同一段文字（' + cnt.c.text + '）');
    expect(cnt.rows && /^提醒（/.test(cnt.secs[0]) && /^和試算表比對（/.test(cnt.secs[1]) && /^重算與規則（.*重算只能證明前後一致，不代表和試算表相同/.test(cnt.secs[2]), '核對表：依提醒→試算表比對→重算分段，並說明重算的限制');
    // 3) R-13：記帳後第 5 列變實支，不能變成不符；還沒開始的月份不同才算不符；全年都記帳後列提醒
    const r13 = await pg.evaluate(() => {
      const keep = [D.dataAt, D.actual27, D.budget27Sheet, D.budget27Sheet.slice()], get = () => { const x = runVerify().find(v => v.id === 'budget27'); return x.kind + '/' + x.level; };
      try {
        D.dataAt = '2027-03-15T01:00:00Z'; D.actual27 = [1, 2].map(m => ({ m, spent: 1000, cats: { 食物: 1000 }, ef: 0 }));
        [0, 1, 2].forEach(i => { D.budget27Sheet[i] += 3000; });
        const rec = get(); D.dataAt = '2027-02-28T16:30:00Z'; const tz = get();   // 台北時間已經是 3 月 1 日
        D.budget27Sheet[3] += 100; const fut = get(); D.budget27Sheet[3] -= 100;
        D.dataAt = '2028-01-05T01:00:00Z'; const all = get();
        return { rec, tz, fut, all };
      } finally { D.dataAt = keep[0]; D.actual27 = keep[1]; D.budget27Sheet = keep[3]; }
    });
    expect(r13.rec === 'sheet/ok' && r13.tz === 'sheet/ok' && r13.fut === 'sheet/bad' && r13.all === 'warn/warn', '每月日常預算：已過完與進行中的月份（台北時間）不比、未來月份不同才不符、全年都記帳後列提醒 ' + JSON.stringify(r13));
    // 4) 四種誤報
    const fp = await pg.evaluate(() => {
      const bad = () => runVerify().filter(x => x.level === 'bad').map(x => x.id), o = {};
      const lumps = state.etfLumps; state.etfLumps = [{ y: 2027, m: 4, amt: 3000, src: 'bal' }, { y: 2027, m: 9, amt: 2000, src: 'ext' }];
      o.lumps = bad(); state.etfLumps = lumps;
      document.getElementById('efMerge').checked = true; o.merge = bad(); document.getElementById('efMerge').checked = false;
      const rate = document.getElementById('rate'), r0 = rate.value; rate.value = 0;
      o.zero = bad(); o.zeroTxt = runVerify().find(x => x.id === 'loanPay').how; o.zeroPay = simulate(read(), state.car).payment0 * 84 - simulate(read(), state.car).principal0;
      const tw = D.tw; D.tw += 4000; const z = budgetPlan(read(), state.car); rate.value = 0.0001; const e = budgetPlan(read(), state.car); D.tw = tw; rate.value = r0;
      o.short = z.short; o.down = [colOf(z.plan, state.car).down, colOf(e.plan, state.car).down];
      const pay = D.pay; D.pay += 60000; const t = loanTiers(read(), state.car); o.cap = [t.max, runVerify().find(x => x.id === 'loanTiers').level, runVerify().find(x => x.id === 'loanTiers').how]; D.pay = pay;
      return o;
    });
    expect(!fp.lumps.length && !fp.merge.length, '誤報 1：設了一次投入 009816 或做法 B，和試算表比對不受影響 ' + [...fp.lumps, ...fp.merge].join('、'));
    expect(!fp.zero.length && /利率 0/.test(fp.zeroTxt) && !/—|NaN/.test(fp.zeroTxt) && Math.abs(fp.zeroPay) < 0.01, '誤報 2：利率 0 時月付＝本金÷84，核對沒有不符 ' + fp.zero.join('、'));
    expect(fp.short > 0 && fp.down[0] > 0 && fp.down[0] === fp.down[1], '利率 0 時一鍵配預算的頭期算得出來（舊寫法是 NaN）' + JSON.stringify(fp.down));
    expect(fp.cap[0] === 1500000 && fp.cap[1] === 'ok' && /搜尋上限/.test(fp.cap[2]), '誤報 3：可貸金額碰到搜尋上限不算不符，並寫明是上限');
    await pg.click('#tabbtn-buy'); await pg.click('#cReportBtn');
    const rep = await pg.evaluate(() => {
      const get = () => { const x = runVerify().find(v => v.id === 'reportFresh'); return [x.level, x.how]; }, el = document.getElementById('regular'), v0 = el.value, o = { differ: state.report.p.regular !== read().regular };
      o.fresh = get(); el.value = +v0 + 100; o.changed = get(); el.value = v0; o.back = get();
      state.etfLumps.push({ y: 2028, m: 3, amt: 1000, src: 'bal' }); o.lump = get(); state.etfLumps.pop();
      const at = D.dataAt; D.dataAt = 'x'; o.reload = get(); D.dataAt = at; D.efTarget += 1000; o.target = get(); D.efTarget -= 1000;
      state.report = snapshot(); o.now = get(); return o;
    });
    await pg.click('#rpClose');
    expect(rep.differ && rep.fresh[0] === 'ok' && /調整後的花法/.test(rep.fresh[1]) && rep.back[0] === 'ok' && rep.reload[0] === 'ok' && rep.now[0] === 'ok' && /當時的畫面設定/.test(rep.now[1]), '誤報 4：結論頁報告用調整後的花法產出，寫明用哪套設定，不說成「改過設定」');
    expect(rep.changed[0] === 'warn' && rep.lump[0] === 'warn' && rep.target[0] === 'warn', '報告產出後真的改了生活費、一次投入或備用金目標才提醒');
    // 5) 建議頭期是真的最小：需要的金額每 100 元掃一輪，都是「付了達標、少付 1 萬不達標」
    const dn = await pg.evaluate(() => {
      const el = document.getElementById('pfIns1'), v0 = el.value, tw = D.tw; let bad = 0, over = 0, n = 0;
      D.tw -= 2000;
      for (let k = 0; k < 100; k++) { el.value = +v0 + k * 100; const q = planOf(read(), state.car).plan, c = colOf(q, state.car); if (!c.down) continue; n++;
        const ok = L => { const h = health(q, state.car, { loanOverride: L }); return h.r.firstBreak === null && h.spare >= 1000; };
        if (!ok(c.need - c.down) || ok(c.need - c.down + 10000)) bad++;
        if (c.down < Math.ceil((c.need - c.opt) / 10000) * 10000) over++; }
      el.value = v0; D.tw = tw; render(); return { bad, over, n };
    });
    expect(dn.n > 50 && !dn.bad && dn.over > 0, `建議頭期：${dn.n} 種金額都是最小的整萬（其中 ${dn.over} 種舊算法會多報 1 萬）` + (dn.bad ? `，${dn.bad} 種不對` : ''));
    // 6) 亂數設定（固定種子）：核對都沒有不符
    const fz = await pg.evaluate(() => {
      let s = 7; const R = (a, b) => { s = (s * 1103515245 + 12345) % 2147483648; return a + Math.floor(s / 2147483648 * (b - a + 1)); }, el = id => document.getElementById(id);
      const cur = captureScenario(), res = [];
      for (let k = 0; k < 24; k++) {
        applyScenarioDom({ car: CARS[R(0, 5)].id, dest: ['cash', 'paydown', 'etf'][R(0, 2)], yetiMode: ['sell', 'trade'][R(0, 1)], incMode: ['s1', 's2', 'sheet'][R(0, 2)], startMonth: R(1, 6), lumpMonth: R(4, 8), regular: R(17000, 34000), lifeEnv: R(0, 5000), optIrr: R(0, 6000), edu: R(0, 3000), rate: R(0, 40) / 10, inflate: R(0, 3), prepayPct: R(0, 2), raise: R(0, 6) / 2, leavePay: R(0, 2) * 7000,
          fillEF: !!R(0, 1), efMerge: !!R(0, 1), postToEtf: !!R(0, 1), etfYearly: !!R(0, 1), lockEF: !!R(0, 1), dca: !!R(0, 1), wifeWhite: !!R(0, 1), keyless: !!R(0, 1), vanTradeIn: !!R(0, 1), etfLumps: R(0, 1) ? [{ y: R(2027, 2034), m: R(1, 12), amt: R(1, 30) * 1000, src: ['bal', 'ext'][R(0, 1)] }] : [] });
        const bad = runVerify().filter(x => x.level === 'bad'); if (bad.length) res.push(JSON.stringify(captureScenario()) + bad.map(x => x.id + '：' + x.how).join('；'));
      }
      applyScenarioDom(cur); render(); return res;
    });
    expect(!fz.length, '亂數 24 組設定：核對都沒有誤報不符' + fz.map(x => '\n    ' + x).join(''));
    // 7) 手機看核對表：不橫向捲動
    await pg.setViewportSize({ width: 390, height: 844 });
    await pg.click('#tabbtn-ledger'); await pg.click('#ledgerSubTabs [data-sub="verify"]');
    const mob = await pg.evaluate(() => ({ w: document.documentElement.scrollWidth, secs: document.querySelectorAll('#vfTable .vf-h').length }));
    await pg.screenshot({ path: join(tmpdir(), 'car-verify.png'), fullPage: true }); console.log('  截圖', join(tmpdir(), 'car-verify.png'));
    expect(mob.w === 390 && mob.secs >= 2 && !errs.length, '核對表（手機）：有分段標題、不橫向捲動、沒有錯誤' + errs.join('；'));
    await pg.context().close();
    // 8) 永豐表缺車稅或車險列：資料來源列與核對區都提醒，不擋整頁、不算通過
    const ROWS = ['大白牌照稅', '大白汽車燃料費', '小白牌照稅', '小白汽車燃料費', '車險', '【專款】國旅專款攤提', '雙車定期保養維修'], drop = names => { const d = carData(PROFILE); d.yongfeng = d.yongfeng.filter(x => !names.some(n => String(x[0]).startsWith(n))); return d; };
    const m = await page(b, { w: 390, handler: async body => ({ ok: true, data: body.method === 'carData' ? drop(['車險']) : { backend: 'x' } }) });
    const mt = await m.pg.evaluate(ds => {
      const look = () => { const it = runVerify().find(x => x.id === 'missingRows'); return { src: document.getElementById('srcText').textContent, cls: document.getElementById('srcBar').className, it: it ? it.kind + it.level + it.how : '' }; };
      const o = { gate: document.getElementById('gate').hidden, vis: document.getElementById('srcBar').getBoundingClientRect().height > 0, first: look(), each: [] };
      for (const d of ds) { useData(d, 'live'); renderSrc(); o.each.push(look()); }
      return o;
    }, [...ROWS.map(n => drop([n])), (() => { const d = carData(PROFILE); d.yongfeng.find(x => x[0].startsWith('車險'))[3] = '待確認'; return d; })(), (() => { const d = carData(PROFILE), x = d.yongfeng.find(x => x[0].startsWith('車險')); for (let k = 1; k <= 12; k++) x[k] = ''; return d; })(), carData(PROFILE)]);
    const hit = (x, n) => /warn/.test(x.cls) && x.src.includes(`永豐表讀不到 ${n}`) && x.it.startsWith('warnwarn') && x.it.includes(n);
    expect(mt.gate && mt.vis && hit(mt.first, '車險') && ROWS.every((n, i) => hit(mt.each[i], n)) && hit(mt.each[7], '車險') && /待確認/.test(mt.each[7].src) && hit(mt.each[8], '車險') && /整列空白/.test(mt.each[8].src), '永豐表缺大白稅、小白稅、車險、國旅攤提、雙車保養任一列（或內容不是數字、整列空白）：手機也看得到警告、核對區列提醒、不擋整頁');
    expect(!/讀不到/.test(mt.each[9].src) && !/warn/.test(mt.each[9].cls) && !mt.each[9].it && !m.errs.length, '七列都讀得到時不提醒');
    await m.pg.context().close();
  }
  { // 第 5 批-A：總表第 5 列在該月記帳後變實支 → 計畫用後端 plan27（月表 H8），和試算表對帳仍用第 5 列
    const orig = B.budget27.slice();
    B.budget27[2] += 3000;   // 3 月已記帳：第 5 列變成實支（和 3 月分科預算不同）
    const dActual = carData(PROFILE); delete dActual.plan27;   // 這一段要測「沒有 plan27」
    B.budget27 = orig;
    const recorded = [1, 2].map(m => ({ m, budget: 0, spent: orig[m - 1], cats: { 食物: orig[m - 1] }, ef: 0 }));   // 後端只回已過完的月份；3 月進行中
    const plan27 = orig.slice(); plan27[0] += 4000;   // 1 月計畫和第 5 列不同，用來確認模擬吃的是 plan27
    let r1 = await page(b, { handler: async body => body.method === 'carData' ? { ok: true, data: dActual } : { ok: true, data: { backend: 'x' } } });
    const g1 = await st(r1.pg);
    await r1.pg.context().close();
    let r2 = await page(b, { handler: async body => body.method === 'carData' ? { ok: true, data: Object.assign({}, dActual, { plan27, at: '2027-03-20T01:00:00Z', actual27: recorded }) } : { ok: true, data: { backend: 'x' } } });
    const g2 = await st(r2.pg), v2 = await r2.pg.evaluate(p27 => {
      const p = read(), x = simulate(p, 'YETI').rows[0], bad = runVerify().filter(q => q.group === '試算表' && q.level === 'bad');
      return { b0: D.budget27[0] === p27[0], s2: D.budget27Sheet[2] === p27[2] + 3000, daily: x.daily === p.regular + p27[0] - D.baseMonth + x.titheX, bad: bad.map(q => q.name).join('、') };
    }, plan27);
    expect(/分科預算合計/.test(g1.gate), '沒有 plan27 時：3 月記帳後第 5 列和分科預算不同 → 擋下（舊行為，證明假資料真的模擬到記帳後）');
    expect(!g2.gate && v2.b0 && v2.s2 && v2.daily && !v2.bad && !r2.errs.length, '有 plan27：計畫用月表分科預算，3 月記帳後也不擋；和試算表逐格對帳仍用第 5 列、全部對上' + (v2.bad ? '（' + v2.bad + '）' : ''));
    await r2.pg.context().close();
  }
  { // 第 5 批-B：執行中的計畫 vs 2027 已過完月份的實際
    let store = [{ id: 'p1', name: '計畫甲', savedAt: 'now', s: { regular: 24000 } }, { id: 'p2', name: '計畫乙', savedAt: 'now', s: { regular: 26000 } }], active = '', actual27 = [];
    const handler = async body => {
      if (body.method === 'carData') return { ok: true, data: Object.assign(carData(PROFILE), { presets: store, presetActive: active, actual27 }) };
      if (body.method === 'carPresetActive') { active = body.args.id || ''; return { ok: true, data: { presetActive: active } }; }
      if (body.method === 'carPresetDelete') { store = store.filter(x => x.id !== body.args.id); if (active === body.args.id) active = ''; return { ok: true, data: { presets: store, presetActive: active } }; }
      return { ok: true, data: { backend: 'x' } };
    };
    const { pg, errs, calls } = await page(b, { handler });
    pg.on('dialog', d => d.accept());
    const sub = async () => { await pg.click('#tabbtn-ledger'); await pg.click('#ledgerSubTabs [data-sub="actual"]'); await pg.waitForTimeout(150);
      return pg.evaluate(() => ({ sum: document.getElementById('actSum').textContent, cls: document.getElementById('actSum').className, rows: [...document.querySelectorAll('#actTable tr')].slice(1).map(tr => [...tr.cells].map(c => c.textContent.trim())),
        warn: document.getElementById('cAct').hidden ? '' : document.getElementById('cAct').textContent })); };
    const reload = async () => { await pg.click('#srcLoad'); await pg.waitForTimeout(900); };
    const s0 = await sub();
    await pg.selectOption('#scnSel', 'p1'); await pg.waitForTimeout(200);
    await pg.click('#scnActive'); await pg.waitForFunction(() => /執行中的計畫/.test(document.getElementById('scnMsg').textContent));
    const mk = await pg.evaluate(() => ({ opt: document.querySelector('#scnSel option[value="p1"]').textContent, btn: document.getElementById('scnActive').textContent, other: document.querySelector('#scnSel option[value="p2"]').textContent }));
    const s1 = await sub();
    // 照計畫甲直接算一次，當標準答案
    const plan = await pg.evaluate(() => { const cur = captureScenario(); try { applyScenarioDom({ regular: 24000 }); const p = read(), h = health(p, state.car);
      return { rows: h.r.rows.map(r => ({ plan: r.living + r.lifePaid, ef: r.ef, pre: r.bal - r.draw - r.postDraw - r.etfSell })), spare: h.spare, efT: D.efTarget }; } finally { applyScenarioDom(cur); } });
    const n = v => Number(String(v).replace(/[+,]/g, ''));
    // 小幅超支（每月 +300，累計低於門檻 1,000）、備用金照計畫 → 跟得上
    actual27 = [1, 2, 3].map(m => ({ m, budget: 0, spent: Math.round(plan.rows[m - 1].plan) + 300, cats: {}, ef: Math.round(plan.rows[m - 1].ef) }));
    await reload(); const s2 = await sub();
    const okRows = s2.rows.length === 3 && s2.rows.every((c, i) => c[0] === `2027/${i + 1}` && n(c[1]) === Math.round(plan.rows[i].plan) && n(c[2]) === actual27[i].spent && n(c[4]) === 300 * (i + 1) && n(c[3]) === 300);
    // 大幅超支、備用金低於計畫兩成 → 紅字、結論頁提醒、估算動用月份
    const over = 9000;
    actual27 = [1, 2, 3].map(m => ({ m, budget: 0, spent: Math.round(plan.rows[m - 1].plan) + over, cats: {}, ef: Math.round(plan.rows[m - 1].ef - plan.efT * 0.2) }));
    await reload(); await pg.click('#tabbtn-buy'); await pg.waitForTimeout(200);
    const warnBuy = await pg.evaluate(() => document.getElementById('cAct').hidden ? '' : document.getElementById('cAct').textContent);
    const s3 = await sub();
    const cum = actual27.reduce((t, a, i) => t + a.spent - plan.rows[i].plan, 0), avg = cum / 3;
    let hit = -1; for (let k = 3; k < plan.rows.length; k++) if (plan.rows[k].pre - cum - avg * (k - 2) < -0.5) { hit = k; break; }
    const planHit = plan.rows.findIndex((r, k) => k >= 3 && r.pre < -0.5);
    const hitTxt = hit >= 0 ? `${2027 + Math.floor(hit / 12)} 年 ${hit % 12 + 1} 月（${hit - 2} 個月後）就要動用備用金` + (planHit >= 0 ? `，比計畫早 ${planHit - hit} 個月` : '，計畫裡不用') : '';
    await pg.setViewportSize({ width: 390, height: 844 }); await pg.waitForTimeout(200);
    const mobW = await pg.evaluate(() => document.documentElement.scrollWidth);
    await pg.screenshot({ path: join(tmpdir(), 'car-actual.png'), fullPage: true }); console.log('  截圖', join(tmpdir(), 'car-actual.png'));
    await pg.click('#tabbtn-buy'); await pg.waitForTimeout(200);
    await pg.screenshot({ path: join(tmpdir(), 'car-actual-warn.png') }); console.log('  截圖', join(tmpdir(), 'car-actual-warn.png'));
    await pg.setViewportSize({ width: 1300, height: 900 });
    expect(mobW === 390, '實際 vs 計畫（手機）：不橫向捲動');
    // 按結論頁提醒的按鈕 → 跳到實際 vs 計畫
    await pg.click('#tabbtn-buy'); await pg.waitForTimeout(150); await pg.click('#cActGo'); await pg.waitForTimeout(300);
    const jumped = await pg.evaluate(() => !document.getElementById('tab-ledger').hidden && !document.getElementById('sub-actual').hidden);
    // 合成計畫：補之前的日常平衡金每月 1,000、累計多花 300（平均 100）→ 第 k 個月 1,000−300−100×(k−2) < 0 的第一個 k＝10（2027 年 11 月）
    const syn = await pg.evaluate(() => {
      const keep = [D.actual27, state.actPlan], row = { bal: 1000, draw: 0, postDraw: 0, etfSell: 0, living: 1000, lifePaid: 0, ef: 0 };
      try {
        D.actual27 = [1, 2, 3].map(m => ({ m, spent: 1100, ef: 0 }));
        state.actPlan = { id: scnActive, name: '合成', rows: Array.from({ length: MONTHS }, () => Object.assign({}, row)), spare: 0 };
        const v = actualVsPlan(); return { hit: v.hit, planHit: v.planHit, cum: v.cum };
      } finally { D.actual27 = keep[0]; state.actPlan = keep[1]; }
    });
    // 試算表已建立生活備用信封：計畫生活費要含信封付的那部分（lifePaid）
    const life = await pg.evaluate(() => {
      const keep = [D.lifeAlloc, D.lifeReady, state.actPlan];
      try {
        D.lifeAlloc = Array(12).fill(3000); D.lifeReady = true; state.actPlan = null;
        const v = actualVsPlan(), cur = captureScenario(); applyScenarioDom({ regular: 24000 }); const rows = health(read(), state.car).r.rows; applyScenarioDom(cur);
        return { paid: rows[0].lifePaid, ok: v.rows.every((r, i) => r.plan === rows[i].living + rows[i].lifePaid) };
      } finally { D.lifeAlloc = keep[0]; D.lifeReady = keep[1]; state.actPlan = keep[2]; }
    });
    expect(syn.hit === 10 && syn.planHit === -1 && syn.cum === 300, `照這個速度：合成資料第 10 個索引（2027 年 11 月）第一次不夠（得到 ${syn.hit}）`);
    expect(life.paid > 0 && life.ok, '生活備用信封已建立時：計畫生活費含信封付的部分');
    // 取消執行中；刪掉執行中的那組也一起取消
    await pg.click('#scnActive'); await pg.waitForFunction(() => /已取消/.test(document.getElementById('scnMsg').textContent));
    const unmark = calls.filter(c => c.method === 'carPresetActive').map(c => c.args.id).join(','), s4 = await sub();
    await pg.click('#scnActive'); await pg.waitForFunction(() => /執行中的計畫/.test(document.getElementById('scnMsg').textContent));
    await pg.click('#scnDel'); await pg.waitForFunction(() => /已刪除/.test(document.getElementById('scnMsg').textContent));
    const s5 = await sub(), act5 = await pg.evaluate(() => scnActive);
    expect(/還沒有「執行中的計畫」/.test(s0.sum) && !s0.rows.length && !s0.warn, '實際 vs 計畫：沒有執行中的計畫時提示怎麼設定，沒有表格、結論頁不提醒');
    expect(mk.opt === '計畫甲（執行中）' && mk.other === '計畫乙' && mk.btn === '取消執行中', '設為執行中：選單標「（執行中）」，按鈕變「取消執行中」');
    expect(/「計畫甲」。2027 年還沒有過完的月份/.test(s1.sum), '實際 vs 計畫：2027 年還沒有已過完的月份時說明');
    expect(okRows && /ok/.test(s2.cls) && /跟得上計畫（生活費累計多花 900）/.test(s2.sum) && !/照這個速度/.test(s2.sum) && !s2.warn, '小幅超支：逐月計畫＝那組情境直接試算、累計差正確、顯示跟得上、結論頁不提醒；計畫本來就會動用的月份不算成超支造成的');
    expect(/bad/.test(s3.cls) && s3.sum.includes(`多花 ${Math.round(cum).toLocaleString('en-US')}`) && /比計畫低/.test(s3.sum) && hit >= 0 && (planHit < 0 || hit < planHit) && s3.sum.includes(hitTxt),
      `大幅超支：紅字、累計多花與備用金落後都寫出來、估算動用月份（${hitTxt}）＝獨立重算`);
    expect(/落後/.test(warnBuy) && jumped, '結論頁：落後時提醒一行，按鈕跳到實際 vs 計畫');
    expect(unmark === 'p1,' && /還沒有「執行中的計畫」/.test(s4.sum), '取消執行中：送出空 id、比較頁回到提示');
    expect(act5 === '' && /還沒有「執行中的計畫」/.test(s5.sum) && !errs.length, '刪掉執行中的那組：一起取消、沒有錯誤');
    await pg.context().close();
  }
  { // 資料安全第 4 批：分期不列入可停訂閱、扣繳率 0、國旅入帳月從試算表找、讀不到 2027 計畫要提醒、錯誤附原文
    const dTr = carData(PROFILE), row = dTr.income.find(x => String(x[0]).startsWith('不休假獎金'));
    const v = row[1 + 6]; row[1 + 6] = 0; row[1 + 7] = v;   // 國旅卡核銷改成 8 月入帳
    let r3 = await page(b, { handler: async body => body.method === 'carData' ? { ok: true, data: dTr } : { ok: true, data: { backend: 'x' } } });
    const o = await r3.pg.evaluate(() => {
      const ps = parseSubs([['① 聯邦固定數位訂閱小計'], ['   ├─ 影音', ...Array(12).fill('300')], ['   ├─ 家電分期（3 期）', '1000', '1000', '1000', ...Array(9).fill('0')], ['   └─ PCHOME 分期', ...Array(12).fill('500')], ['【下一區】']]);
      $('bonusWH').value = '0'; const w0 = bonusWHPct(); $('bonusWH').value = ''; const wE = bonusWHPct(); $('bonusWH').value = '5';
      return { names: ps.list.map(x => x.name).join(), pchome: ps.pchome, w0, wE, travelM: D.travelM, src: document.getElementById('srcText').innerText };
    });
    expect(o.names === '影音' && o.pchome === 500, '分期（不只 PCHOME）都不列入可停訂閱：' + o.names);
    expect(o.w0 === 0 && o.wE === 5, '年終扣繳率填 0 就是 0、空白才用 5%');
    expect(o.travelM === 7, '國旅補助入帳月照試算表（8 月），不是寫死 7 月：' + o.travelM);
    expect(!/讀不到 2027 各月/.test(o.src), '有 plan27 時不提醒');
    // 後端回的不是資料（Google 擋下時的網頁）：錯誤要附原文
    const bad = 'https://script.google.com/macros/s/NOTJSON/exec';
    await r3.pg.route(bad, rr => rr.fulfill({ contentType: 'text/html', body: '<html><body><p>Sorry, unable to open the file</p></body></html>' }));
    const msg = await r3.pg.evaluate(async u => { try { await callApi({ url: u, k: 'x' }, 'version'); return ''; } catch (e) { return e.message; } }, bad);
    expect(/後端回應的不是資料.*原文：Sorry, unable to open the file/.test(msg), '後端回的不是資料時，錯誤附原文：' + msg.slice(0, 80));
    await r3.pg.context().close();
    const dNo = carData(PROFILE); delete dNo.plan27;
    r3 = await page(b, { handler: async body => body.method === 'carData' ? { ok: true, data: dNo } : { ok: true, data: { backend: 'x' } } });
    expect(/讀不到 2027 各月的日常支出計畫/.test(await r3.pg.evaluate(() => document.getElementById('srcText').innerText)), '讀不到 2027 計畫時，資料來源列提醒（不默默改用總表第 5 列）');
    await r3.pg.context().close();
  }
  }
  if (on(4)) {
  { // 結論頁按出來的報告：燈號、每月剩、最吃緊、實貸要和結論一樣（事故：結論說付頭期後可以買，報告卻用全額貸款說不建議）
    const x = await page(b, { handler: ok(PROFILE) }), pg = x.pg;
    const o = await pg.evaluate(() => {
      const bad = [], seen = {}, set = (k, v) => { document.getElementById(k).value = v; }, tw = D.tw, base = captureScenario();
      for (const car of ['CQ335', 'CQ375', 'CQ3C3']) for (const dTw of [-22000, -9000, -2000, 0, 6000]) for (const reg of [18000, 30000]) {
        state.car = car; document.getElementById('car').value = car; D.tw = tw + dTw; set('regular', reg); render();
        document.getElementById('cReportBtn').click();
        const S = state.report, k = state.concl.kpi, B = document.getElementById('rpBody'), t = B.innerText, pill = document.getElementById('cPill').className.split(' ').pop(), id = [car, dTw, reg].join();
        const why = whyOf('principalRp'), tag = B.querySelector('.rp-tag-h').textContent;
        seen[(S.basis === 'nowSpend' ? 'now' : S.down > 0 ? 'down' : 'full') + '/' + S.h.level] = 1;
        if (S.h !== k.h || !B.querySelector('.rp-banner').classList.contains(S.h.level) || (k.down != null && pill !== S.h.level)) bad.push(id + ' 燈號 ' + pill + '/' + S.h.level);
        if (S.r.principal0 !== S.need - S.down || S.need !== S.car.price + carCost(S.p).addon || why.value !== S.r.principal0 || why.bad) bad.push(id + ' 實貸');
        if (tag !== S.label || why.basis.label !== S.label || (S.down > 0) !== /付頭期/.test(tag) || (S.down > 0) !== !!document.getElementById('rpDown') || (S.down > 0) === /84 期全額貸款/.test(t)) bad.push(id + ' 標示 ' + tag);
        if (S.basis !== 'nowSpend' && S.p.regular !== budgetPlan(read(), car).regular) bad.push(id + ' 花法');
        if (negoLines(S).list !== S.quote || (S.nDown != null && (negoLines(S).overWalk || !negoLines(S).fit)) || !!negoLines(S).none !== (S.nDown == null)) bad.push(id + ' 談價');
        const lt = loanTiers(k.q, car), cells = [...B.querySelectorAll('.rp-tiers .v')].map(e => e.textContent).join(), now = S.basis === 'nowSpend';
        if (cells !== [lt.comfort, lt.opt, lt.max].map(v => v == null ? '—' : wan(v)).join()) bad.push(id + ' 能貸多少用錯花法');
        if (now === /新預算/.test(t)) bad.push(id + ' 預算表');
        if (!B.querySelector('.rp-tags').textContent.includes(`生活費 ${now ? '照現在的花法' : '一鍵配預算'}（${fmt(S.p.regular + S.p.irregular)}）`)) bad.push(id + ' 生活費標籤');
        if ((S.down > 0) !== t.includes(`交車前備好頭期 ${wan(S.down)}`) || B.querySelector('#rpCost [data-total]').closest('tr').cells[0].textContent !== (S.down > 0 ? '辦到好總價' : '實貸')) bad.push(id + ' 頭期文字');
        document.getElementById('rpClose').click();
      }
      D.tw = tw; applyScenarioDom(base); render(); return { bad, seen: Object.keys(seen).sort() };
    });
    expect(!o.bad.length && ['now/', 'down/', 'full/'].every(k => o.seen.some(s => s.startsWith(k))), '報告和結論頁同一份：燈號、頭期、實貸、標示都一致（' + o.seen.join('、') + '）' + o.bad.slice(0, 4).join('；'));
    // 最差年連年終、考績都不夠時，不能寫「由年終撐」；續開大白的養車標題不寫貸款
    const w = await pg.evaluate(() => { const tw = D.tw, f = () => { render(); const r = state.lastR, net = r.rows.filter(z => z.y === r.worstYear).reduce((t, z) => t + z.net, 0); return [net < 0, monthFlow(r).net < 0, monthFlow(r).text]; }, a = []; for (const d of [-60000, -30000, -25000, -20000, -15000, 0, 9000]) { D.tw = tw + d; a.push(f()); } D.tw = tw;
      const k = () => document.getElementById('t1k').textContent; render(); const n = k(); state.car = 'YETI'; render(); const y = k(); state.car = 'CQ373'; render(); return { a, n, y, back: k() }; });
    expect(w.a.every(([short, neg, t]) => /仍不夠/.test(t) === (short && neg) && /考績撐/.test(t) === (!short && neg)) && w.a.some(z => z[0]) && w.a.some(z => !z[0] && z[1]), '平常月份不夠時：加上年終夠不夠分開寫 ' + JSON.stringify(w.a.map(z => z.slice(0, 2))));
    expect(/貸款月付/.test(w.n) && w.n === w.back && /大白維修/.test(w.y) && !/貸款/.test(w.y), '挑車頁：續開大白時養車標題寫大白維修，不寫貸款');
    expect(!x.errs.length, '報告對結論：沒有錯誤 ' + x.errs.join('；')); await pg.context().close();
  }
  { // 第一批（五個視角的檢討）：頭期存款要確認、談價底線含頭期、淨值扣頭期、壓力測試用結論那一套
    // 要測「重整後還在」，改用本機網址：file:// 重整時 Chromium 會隨機丟掉 localStorage（實測 18 次丟 9 次，http 0 次）
    const srv = createServer((q, rs) => { rs.setHeader('content-type', 'text/html; charset=utf-8'); rs.end(q.url === '/car.html' ? readFileSync(join(root, 'car.html')) : ''); }); await new Promise(f => srv.listen(0, '127.0.0.1', f));
    const x = await page(b, { handler: ok(PROFILE), w: 390, cash: null, base: 'http://127.0.0.1:' + srv.address().port }), pg = x.pg;
    const see = () => pg.evaluate(() => { const c = id => document.getElementById(id); return { cls: c('cBanner').className.replace('hero-banner ', ''), pill: c('cPill').textContent, head: c('cHead').textContent, row: !c('cashRow').hidden, msg: c('cashMsg').textContent, down: state.concl.kpi.down, kpi: c('cKpi').innerText, ls: localStorage.getItem('kakeiboCarCash') }; });
    const put = async v => { await pg.fill('#haveCash', v); await pg.press('#haveCash', 'Tab'); };
    const rep = async () => { await pg.click('#cReportBtn'); const o = await pg.evaluate(() => { const B = document.getElementById('rpBody'); return { cls: B.querySelector('.rp-banner').className.replace('rp-banner ', ''), t: B.querySelector('.rp-banner b').textContent }; }); await pg.click('#rpClose'); return o; };
    const a = await see(), ra = await rep(); await put(String(a.down - 10000)); const c = await see(), rc = await rep(); await put(String(a.down - 300)); const near = await see(); await put('0'); const z = await see(); await put(String(a.down)); const d = await see(), rd = await rep(); await pg.reload(); await pg.waitForFunction(() => document.getElementById('gate').hidden && D.dataAt && state.concl && state.concl.kpi && state.concl.kpi.down > 0); const e = await see(); await put(''); const f = await see();
    expect(a.down > 0 && a.row && a.cls === 'unsure' && /待確認存款/.test(a.pill) && /先確認拿得出頭期/.test(a.head) && ra.cls === 'unsure' && /先確認/.test(ra.t), '頭期存款沒填：不亮綠燈或黃燈，結論與報告都寫先確認 ' + JSON.stringify([a.cls, a.pill, ra]));
    expect(c.cls === 'red' && /還差 1\.0 萬/.test(c.head) && rc.cls === 'red' && /還差 1\.0 萬/.test(rc.t) && z.cls === 'red' && z.ls === '0' && /還差 300 元/.test(near.head) && /還差 300 元/.test(near.msg) && /還差 300 元/.test(near.kpi), '存款少 1 萬或填 0：紅燈並寫還差多少 ' + JSON.stringify([c.head, rc, z.cls]));
    expect(d.cls === 'amber' && /付頭期後/.test(d.pill) && rd.cls === 'amber' && e.cls === d.cls && f.cls === 'unsure' && f.ls === null, '存款剛好夠：照原本的燈號；重整後還在；清空回到待確認 ' + JSON.stringify([d.cls, rd, e.cls, f]));
    expect(/全年平均每月剩/.test(d.kpi) && /平常月份(少|也剩) [\d,]+/.test(d.kpi), '每月剩寫明是全年平均，並寫平常月份差多少');
    const n = await pg.evaluate(() => {
      const bad = [], P0 = document.getElementById('pfIns1').value, tw = D.tw; let cut = 0, none = 0, ext = 0, over = 0;
      for (const have of [null, 0, 300000, 9000000]) for (const dT of [-22000, 0, 6000]) for (const pj of [true, false]) { state.haveCash = have; D.tw = tw + dT; document.getElementById('proj9').checked = pj; render();
        const S = planSnapshot(), L = negoLines(S), p = S.p, id = JSON.stringify([have, dT, pj]);
        const quote = S.car.price - (p.carDisc || 0) + CARX.plateFee + (pj ? CARX.proj9 - CARX.accFund : 0) + (p.fskFree ? 0 : CARX.fsk) + CARX.rain + CARX.arch + (p.keyless ? CARX.keyless : 0);
        if (L.list !== quote) bad.push(id + ' 報價單 ' + L.list + '≠' + quote); if (!pj) ext++;
        if (S.nDown == null) { none++; if (!L.none) bad.push(id + ' none'); continue; }
        // 簽在放棄線：總價＝放棄線＋不付給車商的，扣掉頭期後的貸款要負擔得起（不見底、每月不缺）；再多 2,000 就超過其中一個限制
        const d = S.nDown > 0 ? (have == null ? S.nDown : have) : 0, loan = v => Math.max(0, v + (S.need - quote) - d), okAt = (v, b) => { const h = health(p, state.car, { loanOverride: loan(v) }); return h.r.firstBreak === null && h.spare >= b; };
        if (!okAt(L.walk, 0) || (okAt(L.walk + 2000, 0) && L.walk + 2000 <= quote + 20000)) bad.push(id + ' 放棄線 ' + L.walk);
        if (!okAt(L.ok, 1000) || (okAt(L.ok + 2000, 1000) && L.ok + 2000 <= quote)) bad.push(id + ' 可以成交 ' + L.ok);
        if (L.goal > L.ok - 19000 || L.overWalk !== quote > L.walk + 999 && Math.abs(quote - L.walk) > 1000) bad.push(id + ' 開口');
        if (L.overWalk) over++; if (d > 0) cut++; }
      D.tw = tw; document.getElementById('proj9').checked = true; state.haveCash = null; render(); return { bad, cut, none, ext, over };
    });
    expect(!n.bad.length && n.cut && n.none && n.ext && n.over, '談價三條線：用業代報價單的總額、加上頭期；簽在放棄線負擔得起、再高就不行 ' + JSON.stringify(n).slice(0, 400));
    // 配件情境「落在」：和直接試算完全一致（太樂觀、太保守都算錯）。事故：沒有專案時漏算另外付的外廠主機，標「可成交」其實每月剩不到安全線
    const sn = await pg.evaluate(() => { const tw = D.tw, car0 = state.car, bad = [], seen = new Set(); let n = 0;
      for (const id of ['CQ373', 'CQ335']) for (const dT of [-22000, -13000, -12500, -12000, 0, 6000]) for (const less of [null, 0, 20000, 50000, 200000]) { state.car = id; D.tw = tw + dT; state.haveCash = null; render();
        const dn = planSnapshot().nDown; if (dn == null || (dn === 0 && less !== null)) continue;
        state.haveCash = less === null ? null : Math.max(0, dn - less); const S = state.report = planSnapshot(), L = negoLines(S); renderNego();
        [...document.getElementById('ngScen').rows].slice(1).forEach((tr, i) => { const q = Object.assign({}, S.p, { proj9: i < 2, fskFree: i % 2 === 0 }), cost = S.car.price + carCost(q).addon, h = health(q, id, { loanOverride: Math.max(0, cost - L.d) }), t = tr.cells[5].textContent, fine = h.r.firstBreak === null; n++; seen.add(t);
          const say = /^(達開口目標|可成交)$/.test(t) ? 2 : /放棄線內/.test(t) ? 1 : 0, real = fine && h.spare >= 1000 ? 2 : fine && h.spare >= 0 ? 1 : 0;
          // 比目前的報價還貴時，就算付得起也只算「在放棄線內」（可以成交不會高於報價）
          if (say > real || (say < real && cost <= S.need)) bad.push([id, dT, less, i, t, Math.round(h.spare)]); }); }
      D.tw = tw; state.car = car0; state.haveCash = null; state.report = null; render(); return { bad, n, seen: [...seen] }; });
    expect(!sn.bad.length && sn.n > 60 && sn.seen.length >= 3, '配件情境「落在」和直接試算一致 ' + JSON.stringify(sn).slice(0, 500));
    // 使用者走查：頭期兩頁同一個數、存款用萬填、下半段寫明差在哪、交車月提醒貸款期限
    const wk = await pg.evaluate(() => { const tw = D.tw, car0 = state.car, bad = []; let some = 0, none = 0; for (const id of ['CQ335', 'CQ373']) for (const dT of [0, 4000, 10000]) { state.car = id; D.tw = tw + dT; const keep = captureScenario(); applyPlan(); const bp = budgetPlan(read(), id), d = colOf(bp.plan, id).down, t = document.getElementById('recCard').textContent; if (d == null) none++; else some++;
          if (d == null ? !/頭期再多也不夠|各科下限也撐不住/.test(t) || /頭期款約/.test(t) : !t.includes(`頭期款約 ${wan(d)}`) || health(bp.plan, id, { loanOverride: CARS.find(c => c.id === id).price + carCost(bp.plan).addon - d }).level === 'red') bad.push([id, dT, d, t.slice(0, 80)]);
          applyScenarioDom(keep); state.plan = null; state.showRec = false; } D.tw = tw; state.car = car0; document.getElementById('recCard').hidden = true; render(); return { bad, some, none }; });
    expect(!wk.bad.length && wk.some && wk.none, '挑車頁建議的頭期＝結論頁的頭期，付了真的不是紅燈；付不起時不亂報 ' + JSON.stringify(wk).slice(0, 400));
    const cs = []; for (const v of ['30', '54.5', '600000', '0']) { await put(v); cs.push(await pg.evaluate(() => [state.haveCash, document.getElementById('haveCash').value].join('/'))); } await put('');
    expect(cs.join() === '300000/30,545000/54.5,600000/60,0/0', '存款用萬填；打整串元也認得 ' + cs);
    const sn2 = await pg.evaluate(() => { const e = document.getElementById('secNowSub'), a = e.textContent, keep = captureScenario(); applyPlan(); showTab('buy'); render(); const b = e.textContent, K = wan(state.concl.kpi.down); document.getElementById('foldMonth').open = true; renderDecide(); const best = monthPick(read(), state.car).best.sm, m = document.getElementById('monthNote').textContent, f = document.getElementById('frMonth').textContent;
      const mp = monthPick; monthPick = (p, c) => { const x = mp(p, c); return { rows: x.rows, best: x.rows[2] }; }; renderDecide(); const m3 = document.getElementById('monthNote').textContent, f3 = document.getElementById('frMonth').textContent; monthPick = mp;
      document.getElementById('foldMonth').open = false; applyScenarioDom(keep); state.plan = null; state.showRec = false; document.getElementById('recCard').hidden = true; render(); return { a, b, K, best, m, m3, f, f3 }; });
    expect(/花法沒有調整、沒算頭期/.test(sn2.a) && !/花法沒有調整/.test(sn2.b) && sn2.b.includes('沒算頭期 ' + sn2.K) && sn2.best >= 5 && /2027\/6\/30/.test(sn2.m) && !/2027\/6\/30/.test(sn2.m3) && /注意貸款期限/.test(sn2.f) && !/注意貸款期限/.test(sn2.f3), '下半段寫明和結論差在哪；最穩是 5、6 月時提醒貸款期限 ' + JSON.stringify(sn2));
    // 按完建議再改設定：卡片不能留舊頭期；標題的「多／少」要和試算一致（事故：驗收找到的兩個寫錯）
    const af = await pg.evaluate(() => { const keep = captureScenario(), D0 = { pay: D.pay, tw: D.tw }, bad = [], seen = {}, t = id => document.getElementById(id).textContent, el = id => document.getElementById(id);
      const chk = tag => { showTab('cars'); render(); const bp = budgetPlan(read(), state.car), d = colOf(bp.plan, state.car).down, c = t('recCard'); const st = /已經不適用/.test(c); seen[st ? 'stale' : 'fresh'] = 1; if (!st && d > 0 && !c.includes(`頭期款約 ${wan(d)}`)) bad.push([tag, '頭期', c.slice(0, 60)]);
        showTab('buy'); render(); const K = state.concl.kpi, p = read(), dv = health(p, state.car).spare - K.h.spare, s = t('secNowSub'), diff = K.down > 0 || Math.abs(p.regular + p.irregular - K.q.regular - K.q.irregular) >= 0.5;
        if (/結論(少|多)$/.test(s) !== (diff && Math.abs(dv) >= 1) || (/結論少$/.test(s) && dv >= 0) || (/結論多$/.test(s) && dv <= 0)) bad.push([tag, '標題', s, dv]); if (/結論少$/.test(s)) seen['少' + K.basis] = 1; if (/結論多$/.test(s)) seen['多' + K.basis] = 1; };
      applyPlan(); chk('剛按完'); const r0 = el('rate').value, m0 = el('startMonth') && el('startMonth').value;
      el('rate').value = 4; chk('利率'); el('rate').value = r0; D.pay += 2000; chk('薪資'); D.pay -= 4000; chk('薪資少'); D.pay = D0.pay; const g0 = +el('regular').value;
      el('regular').value = g0 + 3000; chk('多花'); if (!/已經不適用/.test(t('recCard'))) bad.push(['多花', '卡片沒收']); el('regular').value = Math.max(0, g0 - 6000); chk('更省'); el('regular').value = g0;
      for (const x of [4000, 7000, 10000]) { D.pay = D0.pay + x; el('regular').value = 18000; el('lifeEnv').value = 0; chk('最省＋' + x); }
      D.pay = D0.pay + 60000; for (const x of [0, 8000]) { applyScenarioDom(keep); el('regular').value = +el('regular').value + x; chk('買得起＋' + x); } Object.assign(D, D0);
      applyScenarioDom(keep); state.plan = null; state.showRec = false; el('recCard').hidden = true; render(); return { bad, seen: Object.keys(seen) }; });
    expect(!af.bad.length && ['fresh', 'stale', '少plan', '多plan', '少now'].every(k => af.seen.includes(k)), '按完建議再改設定：頭期跟著更新或請你重按；標題寫的多少和試算一致 ' + JSON.stringify(af).slice(0, 600));
    // 門檻與標示（驗收的破壞測試沒抓到的）
    const ed = await pg.evaluate(() => { const mp = monthPick, out = {}, t = id => document.getElementById(id).textContent; document.getElementById('foldMonth').open = true;
      for (const i of [3, 4]) { monthPick = (p, c) => { const x = mp(p, c); return { rows: x.rows, best: x.rows[i] }; }; renderDecide(); out[i + 1] = [/2027\/6\/30/.test(t('monthNote')), /注意貸款期限/.test(t('frMonth'))].join(); } monthPick = mp; document.getElementById('foldMonth').open = false; renderDecide();
      out.w = /已扣小白 [\d,]+/.test(t('cVs')); state.haveCash = 300000; renderConclusion(); render(); out.cash = document.getElementById('haveCash').value; state.haveCash = null; render(); return out; });
    expect(ed[4] === 'false,false' && ed[5] === 'true,true' && ed.w && ed.cash === '30', '5 月起才提醒貸款期限；小白標在那一列；重畫後存款仍是萬 ' + JSON.stringify(ed));
    await pg.click('#cNegoBtn'); const ngt = await holdText(pg); await pg.click('#ngClose');
    expect(/底線已加上頭期/.test(ngt) && /存款還沒確認/.test(ngt) && !/照這個價格不要簽/.test(ngt), '談價小卡：結論說付頭期可以買時，不再叫人不要簽，並寫明存款還沒確認');
    const st = await pg.evaluate(() => { const T = [...document.getElementById('cStress').rows], K = state.concl.kpi, hd = [...T[0].cells].map(c => c.textContent), ix = k => hd.findIndex(t => t.startsWith(k)), R = k => T.find(r => r.cells[0].textContent.startsWith(k)), out = {};
      const cut = { loanOverride: K.need - K.down }, tI = K.h.r.minBalIdx, sim = o => simulate(K.q, state.car, Object.assign({}, cut, o)), b0 = sim({});
      const pay = sim({ shock: { from: tI - 2, n: 3, pay: true } }), one = sim({ shock: { from: tI, n: 1, amt: 100000 } }), tot = r => r.rows.reduce((t, x) => t + x.net, 0);
      out.first = R('每月剩').cells[1].textContent === fmt(K.h.spare) && R('最吃緊').cells[1].textContent === fmt(K.h.r.minBal);
      out.amt = Math.abs(tot(b0) - tot(one) - 100000) < 0.01 && Math.abs(tot(b0) - tot(pay) - b0.rows.slice(tI - 2, tI + 1).reduce((t, x) => t + incomeOf(K.q, 1).payAt(x.m - 1), 0)) < 0.01;
      // 事前不知道：出事之前每個月的數字和沒出事時一模一樣（不能先多留現金）
      out.blind = [pay, one].every((r, k) => r.rows.slice(0, k ? tI : tI - 2).every((x, i) => Math.abs(x.bal - b0.rows[i].bal) < 1 && Math.abs(x.etf - b0.rows[i].etf) < 1));
      out.cell = [['停薪', pay], ['一次支出', one]].every(([k, r]) => { const c = ix(k); return c > 0 && R('最吃緊').cells[c].textContent === fmt(r.minBal) && R('結果').cells[c].textContent === (r.firstBreak !== null || availZero(r) ? '會見底' : r.minBal < 10000 ? '勉強撐住' : '撐得住') && R('每月剩').cells[c].textContent === '—' && R('動用緊急').cells[c].textContent === (r.firstDraw === null ? '不會' : ym(r.rows[r.firstDraw]) + '起'); });
      out.dbg = [ym(b0.rows[tI]), ...[b0, pay, one].map(r => [Math.round(r.minBal), r.firstDraw, r.rows.reduce((t, x) => t + x.etfSell, 0) > 1])];
      // 表格真正用的那兩份試算：少的薪水剛好 3 個月、支出剛好 10 萬
      const hit = r => r.rows.reduce((t, x) => t + x.hit, 0), sc = state.concl.stress.filter(c => c.one);
      out.used = Math.abs(hit(sc[0].r) - b0.rows.slice(tI - 2, tI + 1).reduce((t, x) => t + incomeOf(K.q, 1).payAt(x.m - 1), 0)) < 0.01 && hit(sc[1].r) === 100000;
      // 多組設定都不能事前先留現金：沒出事前逐月完全相同
      let cmp = 0, sells = 0; out.blindAll = [];
      for (const reg of [K.q.regular - 6000, K.q.regular, K.q.regular + 4000]) for (const m of [[true, false, false], [true, true, true], [false, true, true]]) for (const from of [13, 26, 40, tI - 2]) for (const o of [{ n: 3, pay: true }, { n: 1, amt: 100000 }]) {
        const q = Object.assign({}, K.q, { regular: reg, etfYearly: m[0], efMerge: m[1], postToEtf: m[2] }), c = simulate(q, state.car, cut), z = simulate(Object.assign({}, q, { shock: Object.assign({ from }, o) }), state.car, cut); cmp++;
        if (z.rows.some(x => x.etfSell > 1)) sells++;
        const j = z.rows.slice(0, from).findIndex((x, i) => ['bal', 'etf', 'ef', 'postBal'].some(f => Math.abs(x[f] - c.rows[i][f]) > 1)); if (j >= 0) out.blindAll.push([reg, m.join(), from, o.n, j]); }
      // 第一次估算就要扣掉突發狀況（不然會先多留幾萬現金）：實際抓得到的組合
      for (const reg of [15000, 18000, 20000]) for (const from of [93, 80]) { const q = Object.assign({}, read(), { dest: 'cash', etfYearly: true, efMerge: false, postToEtf: false, regular: reg }), ov = { loanOverride: simulate(q, 'CQ333').principal0 - 200000 };
        const c = simulate(q, 'CQ333', ov), z = simulate(Object.assign({}, q, { shock: { from, n: 3, pay: true } }), 'CQ333', ov), j = z.rows.slice(0, from).findIndex((x, i) => ['bal', 'etf', 'ef'].some(f => Math.abs(x[f] - c.rows[i][f]) > 1)); if (j >= 0) out.blindAll.push(['est', reg, from, j]); }
      out.cmp = [cmp, sells]; out.sum = document.getElementById('frStress').textContent; return out; });
    expect(st.first && st.amt && st.blind && st.used && !st.blindAll.length && st.cell && /種/.test(st.sum), '壓力測試：第一欄＝結論那一套；停薪 3 個月、一次支出 10 萬的金額正確、事前不會先多留現金 ' + JSON.stringify(st));
    await pg.click('#cReportBtn'); const wn = await pg.evaluate(() => { const S = state.report, w = whyOf('netRp'), want = S.r.netEnd - S.down; return S.down > 0 && w.value === want && w.terms.reduce((t, x) => t + x.sign * x.amt, 0) === want; }); await pg.click('#rpClose');
    expect(wn, '算式浮層的淨值也扣掉頭期');
    await pg.click('#tabbtn-cars'); const cb = await pg.textContent('#carsBasis'); await pg.click('#carsApply'); const ca = await pg.evaluate(() => [document.getElementById('carsBasis').textContent, read().regular === budgetPlan(read(), state.car).regular, document.getElementById('carsApply')]);
    expect(/如果花法不變/.test(cb) && /結論頁不同/.test(cb) && /目前的設定/.test(ca[0]) && /全額貸款，沒算頭期 [\d.]+ 萬/.test(ca[0]) && ca[1] && !ca[2], '挑車頁：寫明「如果花法不變」；按套用建議後兩頁花法一致 ' + ca[0]);
    const sb = await pg.evaluate(() => { const e = document.getElementById('subsCut'), old = +e.value; e.value = old > 0 ? 0 : 100; render(); const t = document.getElementById('carsBasis').textContent; e.value = old; render(); return [t, document.getElementById('carsBasis').textContent]; });
    expect(/如果花法不變/.test(sb[0]) && /目前的設定/.test(sb[1]), '挑車頁：只有停訂閱和建議不同時，提示也會出現');
    expect(await pg.evaluate(() => document.documentElement.scrollWidth) === 390 && !x.errs.length, '第一批：手機不橫向捲動、沒有錯誤 ' + x.errs.join('；')); await pg.context().close(); srv.close();
  }
  { // 第二批：買車對大白並排、下訂前必過清單、貸款資訊、展間模式
    const x = await page(b, { handler: ok(PROFILE), w: 390 }), pg = x.pg;
    const vs = await pg.evaluate(() => { const bad = [], tw = D.tw, car0 = state.car, W = document.getElementById('pfWhite'), w0 = W.value; let down = 0, none = 0, diff = 0, n = 0, more = 0;
      for (const id of ['CQ373', 'CQ335']) for (const dT of [-22000, 0, 6000, 15000]) for (const w of ['0', '1200']) { state.car = id; D.tw = tw + dT; W.value = w; render(); n++;
        const K = state.concl.kpi, d = K.down || 0, q = Object.assign({}, K.q, { wifeWhite: false }), car = CARS.find(c => c.id === id);
        const buy = simulate(q, id, d ? { loanOverride: car.price + carCost(q).addon - d } : {}), old = simulate(q, 'YETI'), yr = r => Math.min(...[2028, 2029, 2030, 2031, 2032, 2033, 2034].map(y => r.rows.filter(z => z.y === y).reduce((t, z) => t + z.net, 0) / 12));
        const c = [...document.getElementById('cVs').rows].map(r => [...r.cells].map(z => z.innerText || z.textContent)), m = v => v >= 0 ? fmt(v) : '缺 ' + fmt(-v), tag = JSON.stringify([id, dT, w]);
        if (d) down++; if (K.down == null) none++;
        if (c.length !== 5 || c[1][1] !== (K.down == null ? '再多也不夠' : d ? wan(d) : '0') || c[1][2] !== '0') bad.push(tag + '頭期');
        if (!c[2][1].startsWith(m(yr(buy))) || !c[2][2].startsWith(m(yr(old)))) bad.push(tag + '每月剩');
        if (!c[3][1].startsWith(fmt(buy.minBal)) || !c[3][2].startsWith(fmt(old.minBal))) bad.push(tag + '最吃緊');
        if (c[4][1] !== wan(buy.netEnd - d) || c[4][2] !== wan(old.netEnd)) bad.push(tag + '淨值');
        // 小白的錢沒有被當成買車省下的：兩邊逐月的 white 都是 0；有填小白時，比結論少，並寫明原因
        if (buy.rows.some(z => z.white) || old.rows.some(z => z.white)) bad.push(tag + '小白');
        const note = document.getElementById('cVsNote').textContent; if (/小白/.test(note) !== (w !== '0')) bad.push(tag + '說明');
        if (w !== '0' && yr(buy) < K.h.spare - 1) diff++;
        { const mm = note.match(/建議的花法多花約 ([\d,]+)/), lv = x => health(Object.assign({}, q, { regular: q.regular + x }), 'YETI').level !== 'red';   // 多花這個數還不是紅燈，再多 100 就是
          const v = mm ? +mm[1].replace(/,/g, '') : 0; if (K.basis === 'plan' ? (v ? !lv(v) || (v < 30000 && lv(v + 100)) : lv(100)) : !!mm) bad.push(tag + '大白可多花 ' + v); if (v) more++; }
        const less = old.netEnd - (buy.netEnd - d); if (document.getElementById('frVs').textContent !== `買車到 2034 年底，淨值${less >= 0 ? '少' : '多'} ${wanUp(Math.abs(less))}`) bad.push(tag + '摘要'); }
      state.car = 'YETI'; render(); const hid = ['vsCard', 'mustCard'].every(i => document.getElementById(i).hidden);
      D.tw = tw; state.car = car0; W.value = w0; render(); return { bad, n, down, none, diff, hid, more }; });
    expect(!vs.bad.length && vs.down && vs.none && vs.diff && vs.hid && vs.more, '買車對續開大白：四列和直接試算一致、扣頭期、小白兩邊都算；選大白時不顯示 ' + JSON.stringify(vs).slice(0, 400));
    const L = await pg.evaluate(() => { const h = () => document.getElementById('rateHint').textContent, e = document.getElementById('rate'), a = [read().rate, h()], old = e.value; e.value = 2.145; render(); const b = h(); e.value = old; render(); return { a, b }; });
    expect(Math.abs(L.a[0] - 0.0227) < 1e-9 && /＝ 2\.27%/.test(L.a[1]) && !/你現在填的是/.test(L.a[1]) && /你現在填的是 2\.145%/.test(L.b) && /機動/.test(L.b) && /2027\/6\/30/.test(L.b) && /以銀行答覆為準/.test(L.b), '貸款資訊：預設 2.27%、寫明機動與到期日；填別的利率會標出來');
    // 必過清單
    await pg.click('#tabbtn-buy'); await pg.click('#mustCard summary');
    const must = () => pg.evaluate(() => ({ t: document.getElementById('frMust').textContent, c: document.getElementById('frMust').className, n: document.querySelectorAll('#mustList [data-ck]').length, on: document.querySelectorAll('#mustList :checked').length, txt: document.getElementById('mustList').innerText }));
    const m0 = await must(); await pg.check('#mustList [data-ck="must-park"]'); const m1 = await must();
    // 清單還開著時去勾小卡的題目，再回來勾清單：兩邊的勾都要留著（事故：每份清單各拿一份舊資料，後存的蓋掉先存的）
    await pg.click('#cNegoBtn'); const left = await pg.textContent('#ngLeft'); await pg.check('#ngCard [data-ck="0"]'); await pg.click('#ngClose'); await pg.check('#mustList [data-ck="must-loan"]');
    const ls = await pg.evaluate(() => JSON.parse(localStorage.getItem('jspaceChecks')));
    expect(m0.n === 6 && /還有 6 項沒確認，先不要付訂金/.test(m0.t) && /還有 5 項/.test(m1.t) && /5 項/.test(left) && ls['CQ373:0'] && ls['CQ373:must-park'] && ls['CQ373:must-loan'], '下訂前清單：6 項、勾了會少一項、小卡提醒剩幾項；和小卡的勾選不會互相蓋掉 ' + JSON.stringify([m0.t, m1.t, left, ls]));
    for (const k of ['drive', 'tax', 'deposit', 'date']) await pg.check(`#mustList [data-ck="must-${k}"]`);
    const m2 = await must(); await pg.click('#cNegoBtn'); const noLeft = await pg.$('#ngLeft'); await pg.click('#ngClose');
    const m3 = await pg.evaluate(() => { const c = state.car, sm = document.getElementById('startMonth'), o = sm.value; state.car = 'CQ335'; sm.value = '6'; render(); const a = [document.getElementById('frMust').textContent, document.getElementById('mustList').textContent]; state.car = c; sm.value = o; render(); return [...a, document.getElementById('frMust').textContent, document.getElementById('mustList').textContent]; });
    const m5 = await pg.evaluate(() => [4, 5, 6].map(m => /延誤就可能錯過/.test(mustItems(Object.assign({}, read(), { startMonth: m }), CARS.find(c => c.id === 'CQ373')).find(z => z[0] === 'loan')[1])));
    const junk = await pg.evaluate(() => { const o = localStorage.getItem('jspaceChecks'), r = ['5', '"abc"', '[]', 'true', 'null', '{x'].map(v => { localStorage.setItem('jspaceChecks', v); render(); const e = document.querySelector('#mustList [data-ck="must-park"]'), n0 = mustLeft(state.car); e.checked = true; e.dispatchEvent(new Event('change')); return n0 === 6 && mustLeft(state.car) === 5; }); localStorage.setItem('jspaceChecks', o); render(); return r; });
    expect(junk.every(Boolean), '下訂前清單：本機紀錄壞掉時當成沒勾過，照樣能勾 ' + junk);
    expect(/6 項都確認了/.test(m2.t) && /green/.test(m2.c) && !noLeft && /還有 6 項/.test(m3[0]) && /選 6 月交車，延誤就可能錯過/.test(m3[1]) && /6 項都確認了/.test(m3[2]) && !/延誤就可能錯過/.test(m3[3]) && m5.join() === 'false,true,true', '下訂前清單：全勾才是綠；換車型要重新確認；6 月交車提醒可能錯過貸款方案 ' + JSON.stringify([m2.t, m3[0], m3[2]]));
    const tx = await pg.evaluate(() => { const out = {}, o = state.yetiMode; for (const id of ['CQ373', CARS.find(c => c.cert !== '小客車' && c.id !== 'YETI').id]) for (const m of ['sell', 'scrap']) out[id === 'CQ373' ? m : 'van-' + m] = mustItems(Object.assign({}, read(), { yetiMode: m, vanTradeIn: false }), CARS.find(c => c.id === id)).find(z => z[0] === 'tax')[1]; return out; });
    expect(/：新購小客車貨物稅退稅能不能領/.test(tx.sell) && /貨物稅退稅、大白報廢的舊換新退稅能不能領/.test(tx.scrap) && /：客貨車的退稅能不能領/.test(tx['van-sell']) && /不能再領舊換新/.test(tx.sell), '下訂前清單：退稅那項依車種與大白處理方式寫對 ' + JSON.stringify(tx));
    // 展間模式：沒按住時看不到任何金額；放開、離開、關掉、重開都會藏回去；鍵盤也能用
    await pg.click('#cNegoBtn');
    const vis = () => pg.evaluate(() => ({ t: document.getElementById('ngDlg').innerText, on: document.getElementById('ngSecret').getClientRects().length > 0 }));
    const s0 = await vis(); await pg.hover('#ngHold'); await pg.mouse.down(); const s1 = await vis(); await pg.mouse.move(5, 700); const s2 = await vis(); await pg.mouse.up(); const s3 = await vis();
    await pg.focus('#ngHold'); await pg.keyboard.down('Space'); const k1 = await vis(); await pg.keyboard.up('Space'); const k2 = await vis();
    await pg.keyboard.down('Enter'); await pg.evaluate(() => window.dispatchEvent(new Event('blur'))); const k3 = await vis(); await pg.keyboard.up('Enter');
    await pg.hover('#ngHold'); await pg.mouse.down(); await pg.evaluate(() => openNego()); const s4 = await vis(); await pg.mouse.up();
    const money = /底線|放棄線|開口目標|可以成交|月付少|頭期|萬\n|7\d\.\d 萬/;
    expect(!s0.on && !money.test(s0.t) && /要問業代的事/.test(s0.t) && s1.on && /放棄線/.test(s1.t) && !s2.on && !s3.on && !money.test(s3.t) && k1.on && !k2.on && !k3.on && !s4.on, '展間模式：底線、月付、頭期按住才出現，放開、切走、重開都藏回去；鍵盤可用 ' + JSON.stringify([s0.on, s1.on, s2.on, s3.on, k1.on, k2.on, k3.on, s4.on, (s0.t.match(money) || [''])[0]]));
    // 觸控：真的送觸控事件；被系統中斷（來電、手勢）或切到別的 App 都要藏
    const cdp = await pg.context().newCDPSession(pg), bx = await (await pg.$('#ngHold')).boundingBox(), touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x == null ? [] : [{ x, y }] }), cx = bx.x + bx.width / 2, cy = bx.y + bx.height / 2;
    const T = []; const look = async () => T.push((await vis()).on);
    await touch('touchStart', cx, cy); await look(); await pg.evaluate(() => { window.gotCancel = false; window.addEventListener('touchcancel', () => { window.gotCancel = true; }, { once: true }); }); await touch('touchCancel'); await pg.waitForFunction(() => window.gotCancel); await look();   // touchcancel 不等頁面處理完就回來：等頁面真的收到事件再看，收到了卻沒藏照樣算失敗
    await touch('touchStart', cx, cy); await look(); await touch('touchMove', cx, cy + 200); await look(); await touch('touchMove', cx, cy); await look(); await touch('touchEnd');
    await touch('touchStart', cx, cy); await look(); await touch('touchEnd'); await look();
    await touch('touchStart', cx, cy); await look(); await pg.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await look(); await touch('touchEnd');
    expect(T.join() === 'true,false,true,false,false,true,false,true,false', '展間模式（觸控）：中斷、滑出、放開、切走都藏起來，滑回來也不會自己出現 ' + T);
    await pg.setViewportSize({ width: 1280, height: 900 }); const by = async () => (await (await pg.$('#ngHold')).boundingBox()).y, y0 = await by(); await pg.hover('#ngHold'); await pg.mouse.down(); const y1 = await by(), on1 = (await vis()).on; await pg.mouse.up(); await pg.setViewportSize({ width: 390, height: 844 });
    expect(y0 === y1 && on1, '展間模式：桌面按住時按鈕不會跳走 ' + [y0, y1]);
    const cov = await pg.evaluate(() => ({ h: document.getElementById('ngDlg').getBoundingClientRect().height >= innerHeight - 1, w: document.getElementById('ngDlg').getBoundingClientRect().width >= innerWidth - 1, bg: getComputedStyle(document.getElementById('ngDlg'), '::backdrop').backgroundColor }));
    expect(cov.h && cov.w && cov.bg === 'rgb(15, 23, 42)', '展間模式：手機上小卡蓋滿畫面、背景不透明，看不到後面的結論 ' + JSON.stringify(cov));
    await pg.click('#ngClose'); expect(await pg.evaluate(() => document.documentElement.scrollWidth) === 390 && !x.errs.length, '第二批：手機不橫向捲動、沒有錯誤 ' + x.errs.join('；')); await pg.context().close();
  }
  { // 2026 年底重新審視：換月的舊平均、季節重複、大白保養、過期建議、回補歸類、做不做得到、兩個收入加項
    // 假帳：每個月換不同的「其他」與奉獻，才分得出是哪個月
    const mk = ns => Object.assign(carData(PROFILE), { months: ns.map(m => ({ m, values: [[`2026-${m}-01`, '食物', '伙食', String(14000 + m * 100), '現金', '現金'], [`2026-${m}-02`, '奉獻', '奉獻', String(5000 + m * 10), '現金', '現金'], [`2026-${m}-05`, '其他', '大筆', String(3000 + m * 200), '卡', '聯邦信用卡']] })) });
    const fee = m => 14000 + m * 100, big = m => 3000 + m * 200, avg = a => a.reduce((t, v) => t + v, 0) / a.length, plus = m => B.budget27[m - 1] - B.budget27[2];
    const want = ns => [Math.round(avg(ns.map(fee))) + B.march.奉獻 - Math.round(avg(ns.map(plus))), Math.round(avg(ns.map(big)))];   // 食物＋2027 預算的奉獻−同月份季節加碼；大筆＝不規則
    const N1 = [7, 8, 9, 10], N2 = [7, 8, 9, 10, 11, 12], A1 = want(N1), A2 = want(N2);
    // 1) 先顯示暫存（7～10 月）、再讀到新資料（7～12 月）：第一次打開就要用新平均，按鈕也要亮著
    const x = await page(b, { cache: mk(N1), handler: async body => body.method === 'carData' ? { ok: true, data: mk(N2) } : { ok: true, data: { backend: 'x' } } }), pg = x.pg;
    const liv = () => pg.evaluate(() => { const v = id => +document.getElementById(id).value; return { r: v('regular'), i: v('lifeEnv') + v('optIrr'), on: [...document.querySelectorAll('#livPreset button')].map(b => b.getAttribute('aria-pressed')).join(), src: livSource(read()), lbl: D.actualLabel, now: presetNow() }; });
    const f1 = await liv();
    expect(A1[0] !== A2[0] && f1.r === A2[0] && f1.i === A2[1] && f1.on === 'true,false,false' && f1.src === '照 2026 實際' && f1.lbl === '7～12 月', '換月後第一次打開：先顯示暫存再換新資料，生活費跟著用新的月份平均，不停在上次的數字' + JSON.stringify([f1, A1, A2]));
    // 自己調過的不動；照 2027 預算跟著新預算；套用情境的不動
    const keep = await pg.evaluate(([d1, d2]) => { const $ = id => document.getElementById(id), get = () => ['regular', 'lifeEnv', 'optIrr'].map(id => +$(id).value).join(), set = a => ['regular', 'lifeEnv', 'optIrr'].forEach((id, i) => { $(id).value = a[i]; }), out = {};
      set([23456, 1000, 0]); useData(d1, 'live'); out.hand = get();
      set(livPresets()[1]); const h = d2.march.findIndex(r => r[0] === '支出項目'), c = d2.march[h].indexOf('食物'), t = d2.march[h].indexOf('總計'); d2.march[h + 1][c] = '9,500'; d2.march[h + 1][t] = '25,500'; d2.plan27 = d2.plan27.map(v => v + 500); d2.total.find(r => /每月日常支出/.test(r[1])).splice(2, 12, ...d2.plan27.map(String));
      const b0 = budReg(); useData(d2, 'live'); out.bud = [get(), [budReg(), LIFE_DEF(), 0].join(), budReg() - b0];
      useData(d1, 'live'); d2.presets = [{ id: 'k', name: '甲', s: {} }]; d1.presets = d2.presets; presets = d1.presets; scnId = 'k'; set(livPresets()[0]); const g = get(); useData(d2, 'live'); out.scn = get() === g; presets = []; scnId = ''; return out; }, [mk(N1), mk(N2)]);
    expect(keep.hand === '23456,1000,0' && keep.bud[0] === keep.bud[1] && keep.bud[2] === 500 && keep.scn, '換資料時：自己調過的與套用情境的生活費不動，「照 2027 預算」跟著新預算' + JSON.stringify(keep));
    await pg.context().close();

    // 2) 季節不重複算：照 2026 實際過 2027 年 7～12 月，總花費＝2026 年同月份實際（奉獻換成 2027 預算）；3) 做不做得到
    const y = await page(b, { handler: async body => body.method === 'carData' ? { ok: true, data: mk(N2) } : { ok: true, data: { backend: 'x' } } }), q = y.pg;
    const se = await q.evaluate(() => { const r = simulate(nowQ(read()), 'YETI'), H = r.rows.slice(6, 12), T = document.getElementById('cSave'), num = t => +t.replace(/[^\d-]/g, ''), rows = [...T.rows].slice(1).map(z => [...z.cells].map(c => c.childNodes[0].textContent)), tot = rows.at(-1).map(num), add = k => rows.slice(0, -1).reduce((t, z) => t + (z[k] === '—' ? 0 : num(z[k])), 0), lo = Math.min(...D.actualMonths.map(m => m.v));
      return { spend: H.reduce((t, z) => t + z.daily - z.titheX + z.lifeEnv + z.optIrr, 0), sum: [add(1) - tot[1], add(3) - tot[3]], ms: D.actualMonths, now: presetNow(), fr: document.getElementById('frSave').textContent, note: document.getElementById('actNote').textContent, goal: [reachTxt(lo - 1), reachTxt(lo), reachTxt(1e6)], why: document.querySelector('#cHead .hero-why').textContent, liv: state.concl.A.living, col: state.concl.N.living }; });
    const real = N2.reduce((t, m) => t + fee(m) + big(m) + B.march.奉獻, 0), ms = N2.map(m => ({ m, v: fee(m) + big(m) + B.march.奉獻 - plus(m) })), lo = ms.reduce((a, z) => z.v < a.v ? z : a);
    expect(Math.abs(se.spend - real) <= 6 && se.now.r + se.now.i === se.col, `照 2026 實際：暑假、連假加碼不重複算，2027 年 7～12 月的花費＝2026 年同月份實際（${se.spend}／${real}）`);
    expect(se.sum.every(d => Math.abs(d) <= 4) && /扣掉暑假、連假加碼 1,000（/.test(se.note) && /奉獻照 2027 預算（\+905）/.test(se.note), '生活費怎麼省：各科目＋調整列＝一般月份合計；設定頁寫明扣掉多少' + JSON.stringify([se.sum, se.note]));
    expect(JSON.stringify(se.ms) === JSON.stringify(ms) && se.goal[0] === `近 6 個月沒有一個月做到，最低是 ${lo.m} 月的 ${lo.v.toLocaleString('en-US')}。` && se.goal[1] === `近 6 個月有 1 個月做到（${lo.m} 月）。` && /有 6 個月做到/.test(se.goal[2]), '目標做不做得到：每月換成同一個口徑再比，全沒做到時寫最低的月份 ' + se.goal[0]);
    const hit = ms.filter(z => z.v <= se.liv).length; expect(se.why.endsWith(hit ? `有 ${hit} 個月做到（${ms.filter(z => z.v <= se.liv).map(z => z.m).join('、')} 月）。` : `沒有一個月做到，最低是 ${lo.m} 月的 ${lo.v.toLocaleString('en-US')}。`), '結論：寫出近幾個月有沒有做到這個目標 ' + se.why);

    // 4) 回補跟著那筆大的：大筆與回補都算不規則；沒有大筆可對的小額回補照舊算固定日用
    const rf = await q.evaluate(() => { const f = v => parseActual([{ m: 9, values: v.map(([d, c, n, a]) => [`2026-09-${d}`, c, n, a, '現金', '現金']) }]), a = f([['01', '其他', '甲', '5,000'], ['01', '其他', '分攤回補', '-2,500'], ['02', '娛樂', '乙', '2,400'], ['02', '娛樂', '分攤回補', '-1,200'], ['03', '其他', '日用', '800'], ['04', '其他', '退貨', '-300'], ['02', '其他', '別科回補', '-700']]);
      return [a.actualIrregular, a.actualRegular, a.irregularItems.length, a.actualMonths[0].all]; });
    expect(rf.join() === '3700,-200,4,3500', '老婆分攤回補：和同一天同科目的大筆一起算不規則，其他小額退款照舊算固定日用 ' + rf.join());

    // 5) 大白保養：填了新車定保才扣掉大白那一半；沒填時不扣（避免變成保養 0 元）並寫明
    const mt = await q.evaluate(() => { const E = document.getElementById('pfMaint'), old = E.value, at = v => { E.value = v; applyInputs(); render(); return [read().taxIns, document.getElementById('carCostSum').textContent]; }, a = at('12000'), z = at('0'), ye = simulate(read(), 'YETI').rows[20].tax; E.value = old; applyInputs(); render(); return { a, z, w: whyTax(Object.assign({}, read(), { maint: 12000 }), -1).split.some(t => t.label === '大白的保養（不用再存）' && Math.abs(t.amt) === 400), ye }; });
    expect(mt.a[0] - mt.z[0] === 1000 - 400 && /大白保養不用再存 400\/月/.test(mt.a[1]) && /定保耗材還沒填，先用大白的保養預留 400\/月頂著/.test(mt.z[1]) && mt.w, '大白保養：填了新車定保，試算表裡大白那一半不再重複存；沒填先用它頂著 ' + JSON.stringify([mt.a[0], mt.z[0]]));

    // 6) 過期的建議：來不及的月份不推薦、報告不列過去的待辦（日期照台北時間；月底最後 7 天下訂算下個月）
    const tl = await q.evaluate(() => { const real = nowMonthAt, $ = id => document.getElementById(id), sm0 = $('startMonth').value, car0 = state.car, out = {}; state.car = 'CQ373'; $('foldMonth').open = true;
      const at = (iso, sm) => { nowMonthAt = d => monthNo(new Date(Date.parse(iso) + d * 864e5)); $('startMonth').value = sm; render(); renderDecide(); state.report = snapshot(); renderReport();
        const mp = monthPick(read(), 'CQ373'), li = [...document.querySelectorAll('#rpBody .rp-steps li')].map(e => e.textContent), body = $('rpBody').textContent + $('ngBody').textContent;
        return { late: mp.rows.filter(z => z.late).map(z => z.sm).join(), best: mp.best.sm, all: mp.allLate, fr: $('frMonth').textContent, note: $('monthNote').textContent, cells: [...$('monthTable').querySelectorAll('tr[data-sm]')].filter(t => /來不及下訂/.test(t.cells[0].textContent)).length, keys: [...document.querySelectorAll('#rpBody .rp-steps li b:first-child')].map(e => e.textContent), buy: li.filter(t => /下訂 CQ373/.test(t)), promo: /年底促銷/.test(body), debt: /借款/.test(body), q1: negoQs(state.report)[0] }; };
      try { out.dec = at('2026-12-10T04:00:00Z', 1); out.end = at('2026-12-31T04:00:00Z', 1); out.tz = at('2027-01-31T16:30:00Z', 3); out.mar = at('2027-03-05T04:00:00Z', 5); out.gone = at('2027-08-01T04:00:00Z', 3); } finally { nowMonthAt = real; $('startMonth').value = sm0; state.car = car0; state.report = null; $('rpBody').innerHTML = ''; render(); }
      return out; });
    expect(tl.dec.late === '' && tl.dec.keys[0] === '2026/12' && tl.dec.buy.length === 1 && tl.dec.promo && /？12 月下訂、1 月交車/.test(tl.dec.q1), '時程（12/10）：1 月交車還來得及，下訂列在 2026/12 ' + JSON.stringify(tl.dec));
    expect(tl.end.late === '1' && tl.end.best !== 1 && tl.end.cells === 1 && /・1 月來不及下訂$/.test(tl.end.fr) && /目前選的 1 月交車，還沒下訂的話已經來不及/.test(tl.end.note) && /已經下訂就不用管/.test(tl.end.buy[0]) && !/1 月交車/.test(tl.end.q1), '時程（12/31）：1 月來不及下訂，不再推薦，也寫出來 ' + JSON.stringify(tl.end));
    expect(tl.tz.late === '1,2' && tl.tz.keys.every(k => k !== '2026/12' && k !== '2027/1') && tl.tz.buy[0].startsWith('2027/2') && !tl.tz.promo, '時程：照台北時間換月（UTC 1/31 晚上已經是 2 月），過去的月份不列 ' + JSON.stringify(tl.tz));
    expect(tl.mar.late === '1,2,3' && tl.mar.best >= 4 && tl.mar.buy[0].startsWith('2027/3') && /？3 月下訂、5 月交車/.test(tl.mar.q1), '時程（3 月）：下訂月份跟著今天的日期 ' + JSON.stringify(tl.mar));
    expect(tl.gone.all && tl.gone.fr === '1～6 月都來不及下訂了' && /^還沒下訂的話，1～6 月交車都來不及了/.test(tl.gone.note) && !tl.gone.buy.length && !tl.gone.keys.length && Object.values(tl).every(z => !z.debt), '時程（8 月）：全部過了就照舊比較並說明，報告不再列舊待辦與已取消的借款 ' + JSON.stringify(tl.gone));

    // 7) 兩個收入加項：預設不算、數字欄鎖住；打開才算；記在這台裝置；情境只在打開時才多欄位
    const opt = await q.evaluate(() => { const $ = id => document.getElementById(id), tick = (id, v) => { $(id).checked = v; $(id).dispatchEvent(new Event('change', { bubbles: true })); }, put = (id, v) => { $(id).value = v; $(id).dispatchEvent(new Event('change', { bubbles: true })); }, H = () => health(read(), 'CQ373'), out = {};
      const p0 = read(), h0 = H(); out.off = [$('raiseOn').checked, $('leaveOn').checked, $('raise').disabled, $('leavePay').disabled, p0.raise, p0.leavePay, 'raise' in captureScenario() || 'leavePay' in captureScenario(), /加項/.test($('incBadge').textContent), h0.r.rows.every(z => z.leave === 0 && z.pay === D.pay)];
      put('leavePay', 12000); out.typed = H().spare === h0.spare;   // 只填數字、沒勾：不算
      tick('leaveOn', true); const h1 = H(); out.leave = [h1.spare - h0.spare, h1.r.rows.filter(z => z.leave === 12000).map(z => z.m).join(), h1.r.rows[11].titheX - h0.r.rows[11].titheX];
      tick('leaveOn', false); put('raise', 2); tick('raiseOn', true); const h2 = H(); out.raise = [h2.r.rows[11].pay, h2.r.rows[12].pay, h2.r.rows[95].pay, h2.r.rows[12].bonus - h0.r.rows[12].bonus, h2.r.rows[13].bonus - h0.r.rows[13].bonus, h2.spare > h0.spare];
      tick('leaveOn', true); const s = captureScenario(); out.s = [s.raise, s.leavePay]; out.badge = $('incBadge').textContent; out.list = settingsList(read())[0]; $('detailYear').value = '2028'; render(); out.dt = /不休假加班費/.test($('detailTable').textContent) && /每年調 2%/.test($('detailTable').textContent); out.vf = runVerify().filter(v => v.level === 'bad').map(v => v.id);
      out.diff = scnDiff(s, Object.assign({}, s, { raise: undefined, leavePay: undefined })).concat(scnDiff({}, s));
      tick('raiseOn', false); const n0 = JSON.stringify([read(), $('raise').value]); scnResult(Object.assign({}, s, { raise: 5, leavePay: 99000 })); out.back = JSON.stringify([read(), $('raise').value]) === n0;   // 比較別組情境不能弄丟沒勾的數字
      applyScenarioDom({ regular: 20000 }); out.oldScn = [$('raiseOn').checked, $('leaveOn').checked]; tick('raiseOn', true); tick('leaveOn', true); return out; });
    expect(opt.off.join() === 'false,false,true,true,0,0,false,false,true' && opt.typed, '收入加項：預設不算、數字欄鎖住、情境不多欄位；只填數字沒勾也不算 ' + opt.off.join());
    expect(Math.abs(opt.leave[0] - (12000 - 1200) / 12) < 0.01 && opt.leave[1] === '12,12,12,12,12,12,12,12' && opt.leave[2] === 1200, '不休假加班費：每年 12 月入帳、抽一成奉獻，每月剩多（金額−奉獻）÷12 ' + JSON.stringify(opt.leave));
    expect(opt.raise.slice(0, 5).join() === [B.pay, Math.round(B.pay * 1.02), Math.round(B.pay * 1.02 ** 7), 0, Math.round(B.merit * 1.02) - B.merit].join() && opt.raise[5], '薪資成長：2027 不變、2028 起每年一次；年終照前一年待遇、考績照當年 ' + opt.raise.join());
    expect(opt.s.join() === '2,12000' && /＋加項/.test(opt.badge) && /每年 \+2%/.test(opt.list) && /不休假加班費 12,000/.test(opt.list) && opt.dt && !opt.vf.length && opt.diff.join() === '薪資每年 +2%,不休假加班費 12,000,不算薪資成長,不算不休假加班費', '收入加項打開後：頂端、假設清單、逐月明細、情境比較都寫出來，核對沒有不符 ' + JSON.stringify([opt.s, opt.badge, opt.list, opt.vf, opt.diff]));
    expect(opt.back && opt.oldScn.join() === 'false,false', '情境：比較別組後設定原樣放回；套用沒有加項的舊情境＝關閉');
    // 重開：把這一頁真正存下來的字串放回再載入（瀏覽器剛寫進 localStorage 就重整，偶爾讀不到最後一次寫入，空白頁也會，和本頁程式無關）
    await q.addInitScript(v => localStorage.setItem('kakeiboCarOpts', v), await q.evaluate(() => localStorage.getItem('kakeiboCarOpts')));
    await q.reload(); await q.waitForFunction(() => document.getElementById('gate').hidden && src.mode === 'live');
    const rl = await q.evaluate(() => { const $ = id => document.getElementById(id), a = [read().raise, read().leavePay]; window.confirm = () => true; $('asSheet').click(); return [...a, read().raise, read().leavePay]; });
    expect(rl.join() === '0.02,12000,0,0', '收入加項：重開還在；「改成試算表基準」會關掉 ' + rl.join());
    // 舊後端不認得新欄位：原文之外要說怎麼辦
    await q.evaluate(() => { document.getElementById('raiseOn').checked = true; render(); window.prompt = () => '丙'; });
    await q.route(URL0, z => z.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ ok: false, error: '情境裡有不認得的欄位：raise' }) }));
    await q.evaluate(() => savePreset(true)); await q.waitForFunction(() => /失敗/.test(document.getElementById('scnMsg').textContent)); const em = await q.textContent('#scnMsg');
    expect(/不認得的欄位：raise/.test(em) && /立即更新/.test(em) && !x.errs.length && !y.errs.length, '存情境遇到舊後端：保留原始訊息，並說要按「立即更新」 ' + em + [...x.errs, ...y.errs].join('；'));
    await q.setViewportSize({ width: 390, height: 844 }); await q.evaluate(() => document.getElementById('advDlg').showModal());
    const adv = await q.evaluate(() => { const d = document.getElementById('advDlg'); document.getElementById('raiseOn').scrollIntoView({ block: 'center' }); return [d.scrollWidth <= d.clientWidth, document.documentElement.scrollWidth]; });
    await q.screenshot({ path: join(tmpdir(), 'car-income-opt.png') }); console.log('  截圖', join(tmpdir(), 'car-income-opt.png'));
    expect(adv[0] && adv[1] === 390, '手機：進階設定的收入加項不超出畫面'); await q.context().close();
  }
  { // 點數字看算式（#whyDlg）：算式取自畫面同一份結果，逐項加總＝畫面數字；來源列號、焦點、跳轉、列印核對單
    const why = await page(b, { handler: ok(PROFILE) }), pg = why.pg;
    // 1) 固定種子的亂數設定：每個可點的數字，畫出來的各項相加（含四捨五入那行）＝按鈕上的數字；拆細也要加得起來
    const fz = await pg.evaluate(() => {
      let seed = 20261225; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648, pick = a => a[Math.floor(rnd() * a.length)], int = (a, z, s) => a + Math.floor(rnd() * ((z - a) / s + 1)) * s;
      const num = t => { const v = Number(t.replace(/[^\d.-]/g, '')); return /缺/.test(t) ? -v : v; }, sumV = els => els.reduce((t, e) => t + Number(e.dataset.v), 0);
      const base = captureScenario(), tw0 = D.tw, bad = [], seen = {}, paths = new Set(); let differ = 0, rounds = 0, splits = 0, N = 0;
      const kids = (el, sel) => [...el.children].filter(e => e.matches(sel));
      const check = (tag, key, b) => {
        const before = JSON.stringify([read(), state.car, state.dest]), w = whyOf(key), fail = m => bad.push(`${tag} ${key}：${m}`);
        if (!w) return fail('沒有算式');
        renderWhy(key); seen[key] = (seen[key] || 0) + 1;
        if (document.getElementById('whyVal').textContent !== b.textContent) fail(`浮層 ${document.getElementById('whyVal').textContent}、按鈕 ${b.textContent}`);
        if (JSON.stringify([read(), state.car, state.dest]) !== before) fail('設定被改了');
        const body = document.getElementById('whyBody');
        if (body.querySelector('.why-err')) fail('顯示加總對不上');
        if (w.basis.diff.length) differ++;
        if (w.kind === 'down') { paths.add(isNaN(w.value) ? 'yeti' : w.value === null ? 'no' : w.value === 0 ? 'zero' : 'pay'); if (w.value > 0 && !(w.lines.length === 2 && w.lines[0].ok && !w.lines[1].ok)) fail('付／少付 1 萬的結果不對'); if (w.value === null && w.lines[0].ok) fail('不貸款應該不達標'); if (w.value === 0 && !w.lines[0].ok) fail('全額貸款應該達標'); return; }
        const sec = body.querySelector('.why-sec'), rows = kids(sec, '[data-v]'), r = kids(sec, '.round[data-v]');
        if (rows.length - r.length > 10) fail(`大項太多 ${rows.length}`);
        if (sumV(rows) !== num(b.textContent)) fail(`加總 ${sumV(rows)}、畫面 ${b.textContent}`);
        if (r.length) { rounds++; if (Math.abs(sumV(r)) > (rows.length + 1) / 2 || !sumV(r)) fail('四捨五入差太大或是 0'); }
        body.querySelectorAll('.why-split').forEach(s => { splits++; const own = Number(s.closest('[data-v]').dataset.v); if (sumV(kids(s, '[data-v]')) !== own) fail(`拆細加總 ${sumV(kids(s, '[data-v]'))} ≠ ${own}`); });
        // 項目的金額要放在對的名字下面：和逐月結果各自重加的數字比（加總對、但彼此放錯也要抓到）
        if (key === 'spareNow' || key === 'tightNow') {
          const R = state.lastR.rows, i = state.lastR.minBalIdx, S = key === 'tightNow' ? [R[i]] : R.filter(x => x.y === w.jump.y), av = f => S.reduce((t, x) => t + f(x), 0) / S.length, of = (l, a = w.terms) => { const t = a.find(x => x.label === l); return t ? t.sign * t.amt : 0; };
          const want = [['日常生活費', -av(x => x.living)], ['剛性預留', -av(x => x.fixed + x.white)]].concat(key === 'spareNow' ? [['薪資實領', av(x => x.pay)], ['年終＋考績', av(x => x.bonus)], ['不休假加班費', av(x => x.leave)], ['貸款月付', -av(x => x.loan)], ['太太接手小白省下', av(x => x.white)]] : [[`上個月底（${ym(R[i - 1])}）`, R[i - 1].bal + R[i - 1].ef], ['當月收入', S[0].inc]]);
          want.forEach(([l, v]) => { if (Math.abs(of(l) - v) > 0.01) fail(`${l} ${of(l)} ≠ ${v}`); });
        }
        // 每一個最末端的項目都要有來源
        const leaf = [...sec.querySelectorAll('[data-v]:not(.round)')].filter(e => !e.querySelector('.why-split') && !e.querySelector('.why-srcs li'));
        if (leaf.length) fail('沒有來源：' + leaf.map(e => e.textContent).join('、'));
      };
      for (let n = 0; n < 72; n++) {
        applyScenarioDom({ car: pick(['CQ335', 'CQ333', 'CQ375', 'CQ373', 'CQ3C3', 'CQ373', 'CQ333', 'YETI']), dest: pick(['cash', 'paydown', 'etf']), yetiMode: pick(['sell', 'trade']), incMode: pick(['s1', 's2', 's2', 'sheet']),
          etfLumps: rnd() < 0.3 ? [{ y: 2027 + int(1, 5, 1), m: int(1, 12, 1), amt: int(5000, 60000, 5000), src: pick(['bal', 'ext']) }] : [],
          startMonth: int(1, 6, 1), lumpMonth: int(1, 9, 1), regular: int(14000, 30000, 137), lifeEnv: int(0, 6000, 500), optIrr: int(0, 5000, 333), edu: pick([0, 0, 1500]), eduYear: int(2027, 2030, 1), subsCut: pick([0, 0, 300]), yetiRepair: int(0, 40000, 7000), rate: pick([0, 1.7, 2.145, 3]), loanFee: pick([0, 5600]), prepayPct: pick([0, 1]),
          merit: pick([2, 1.5]), etfRate: pick([0, 5, 7]), inflate: pick([0, 1, 2]), raise: pick([0, 0, 1, 2.5]), leavePay: pick([0, 0, 12000]), meritRetro: rnd() < 0.5, dca: rnd() < 0.7, lockEF: rnd() < 0.8, fillEF: rnd() < 0.7, efMerge: rnd() < 0.4, postToEtf: rnd() < 0.5, etfYearly: rnd() < 0.5, vanTradeIn: rnd() < 0.5, proj9: rnd() < 0.5, fskFree: rnd() < 0.5, keyless: rnd() < 0.5, wifeWhite: rnd() < 0.6 });
        D.tw = tw0 + pick([0, 0, -6000, -12000, 30000]);   // 假資料的房貸預留：造出寬裕到「不用頭期」與「頭期再多也不夠」
        render(); showTab('buy'); N++;
        const tag = `第 ${n + 1} 組 ${state.car}`;
        if (n % 4 === 0 && state.car !== 'YETI') { state.report = n % 8 ? snapshot() : planSnapshot(); renderReport(); } else document.getElementById('rpBody').innerHTML = '';
        const btns = [...document.querySelectorAll('[data-why]')], keys = btns.map(e => e.dataset.why);
        if (new Set(keys).size !== keys.length) bad.push(tag + ' 同一個 key 有兩顆按鈕：' + keys.join());
        const must = ['kSpare', 'kDown', 'kTight', 'carMonthly', 'spareNow', 'tightNow'].concat(state.car === 'YETI' ? [] : ['principal', 'lump', 'net']);
        if (must.some(k => !keys.includes(k))) bad.push(tag + ' 少了可點的數字：' + must.filter(k => !keys.includes(k)).join());
        btns.forEach(e => check(tag, e.dataset.why, e));
      }
      D.tw = tw0; state.report = null; document.getElementById('rpBody').innerHTML = ''; applyScenarioDom(base); state.etfLumps = []; render();
      return { N, bad: bad.slice(0, 6), nBad: bad.length, seen, paths: [...paths].sort().join(), differ, rounds, splits };
    });
    expect(fz.N >= 60 && !fz.nBad && Object.keys(fz.seen).length === 13 && fz.paths === 'no,pay,yeti,zero' && fz.differ > 50 && fz.rounds > 20 && fz.splits > 300,
      `算式浮層：${fz.N} 組亂數設定，13 種數字各項加總（含四捨五入）＝畫面數字、拆細也對、每項都有來源、不改設定` + (fz.nBad ? `（${fz.nBad} 個錯：${fz.bad.join('｜')}）` : `（結論與挑車頁共 ${Object.values(fz.seen).reduce((t, v) => t + v, 0)} 次）`));
    // 2) 加總真的對不上時要說出來，不能當成四捨五入吞掉
    const guard = await pg.evaluate(() => { const t = (label, v) => whyTerm(label, v, []), good = whyBal(301, 300.8, [t('a', 100.4), t('b', 200.4)]), off = whyBal(302, 302, [t('a', 100.4), t('b', 200.4)]), big = whyBal(310, 300.8, [t('a', 100.4), t('b', 200.4)]);
      return { good, off, big, txt: whyRows([t('a', 1)], off).includes('程式錯誤') }; });
    expect(guard.good.round === 1 && !guard.good.bad && guard.off.bad && guard.big.bad && guard.txt, '算式浮層：取整差列出來；真的差 1 元以上（或超過項數一半）要顯示程式錯誤');
    // 3) 滑鼠、鍵盤、Esc、背景、重畫後焦點；開關不改設定與 KPI
    const snap = () => pg.evaluate(() => JSON.stringify([read(), captureScenario(), [...document.querySelectorAll('#cKpi .v')].map(e => e.textContent)])), dlg = () => pg.evaluate(() => ({ open: document.getElementById('whyDlg').open, act: document.activeElement.dataset.why || document.activeElement.id || document.activeElement.tagName }));
    await pg.click('#tabbtn-buy');
    const s0 = await snap();
    await pg.focus('[data-why="kTight"]'); await pg.keyboard.press('Enter'); const o1 = await dlg();
    await pg.keyboard.press('Escape'); await pg.waitForFunction(() => document.activeElement.dataset.why === 'kTight'); const o2 = await dlg();
    await pg.click('[data-why="kDown"]'); await pg.mouse.click(4, 4); await pg.waitForFunction(() => document.activeElement.dataset.why === 'kDown'); const o3 = await dlg();
    await pg.click('[data-why="kSpare"]'); await pg.click('#whyClose'); await pg.waitForFunction(() => document.activeElement.dataset.why === 'kSpare');
    expect(o1.open && !o2.open && o2.act === 'kTight' && !o3.open && s0 === await snap(), '算式浮層：Enter 可開，Esc／點背景／關閉鈕都能關，焦點回到原數字，設定與 KPI 不變');
    // 開著時資料變了：浮層跟著換成新數字（不留舊值），關閉後焦點回到重畫後的新節點
    await pg.click('[data-why="kSpare"]');
    const live = await pg.evaluate(() => { const old = document.querySelector('[data-why="kSpare"]'), v0 = document.getElementById('whyVal').textContent; D.tw -= 19000; render(); const now = document.querySelector('[data-why="kSpare"]');
      return { gone: !old.isConnected, v0, v1: document.getElementById('whyVal').textContent, b1: now.textContent }; });
    await pg.keyboard.press('Escape'); await pg.waitForFunction(() => document.activeElement.dataset.why === 'kSpare');
    await pg.evaluate(() => { D.tw += 19000; render(); });
    await pg.click('[data-why="kSpare"]'); const back = await pg.textContent('#whyVal'); await pg.keyboard.press('Escape');
    expect(live.gone && live.v1 === live.b1 && live.v1 !== live.v0 && back === live.v0, `算式浮層：改設定後數字會更新（${live.v0} → ${live.v1}），重畫後焦點仍回得去`);
    await pg.click('#tabbtn-cars'); await pg.click('[data-why="lump"]');
    await pg.evaluate(() => { state.car = 'YETI'; document.getElementById('car').value = 'YETI'; render(); }); await pg.waitForFunction(() => document.activeElement.id === 'tabbtn-cars');
    expect(!(await dlg()).open, '算式浮層：換成續開大白後沒有這個數字，浮層關閉、焦點回到分頁鈕'); await pg.evaluate(() => { state.car = 'CQ373'; document.getElementById('car').value = 'CQ373'; render(); });
    // 4) 用的花法和畫面一致：「調整後」和「目前設定」差很多時，結論頁用前者、挑車頁用後者，並寫出差在哪裡
    const two = await pg.evaluate(() => { showTab('buy'); const p = read(), h = health(p, state.car), K = whyOf('kSpare'), C = whyOf('spareNow'), bp = budgetPlan(p, state.car), down = state.concl.A.down, live = K.terms.find(t => t.label === '日常生活費').amt, liveC = C.terms.find(t => t.label === '日常生活費').amt;
      const hp = health(bp.plan, state.car, { loanOverride: state.concl.A.need - down }), avg = r => r.rows.filter(x => x.y === K.jump.y).reduce((t, x) => t + x.living, 0) / 12;
      renderWhy('kSpare'); const t = document.getElementById('whyBody').innerText; renderWhy('spareNow'); const u = document.getElementById('whyBody').innerText;
      return { gap: liveC - live, k: Math.abs(live - avg(hp.r)) < 0.01 && Math.abs(K.value - hp.spare) < 1e-6, c: Math.abs(C.value - h.spare) < 1e-6, t: down > 0 && t.includes(`固定日用 ${fmt(p.regular)} → ${fmt(bp.regular)}`) && t.includes(`頭期 0 → ${wan(down)}`) && /核對用「目前設定」算/.test(t), u: /和目前設定相同/.test(u) && !/核對用「目前設定」算/.test(u) }; });
    expect(two.gap > 3000 && two.k && two.c && two.t && two.u, `算式浮層：結論頁用調整後的花法、挑車頁用目前設定（生活費差 ${Math.round(two.gap)}），並列出與目前設定的差異` + (two.k && two.c && two.t && two.u ? '' : JSON.stringify(two)));
    // 退稅去向不同要列出來；挑車建議的淨值用「目前設定」
    const wd = await pg.evaluate(() => { const d0 = state.dest, out = []; for (const d of ['cash', 'paydown', 'etf']) { state.dest = d; render(); const q = state.concl.kpi.q; const w = whyOf('kSpare'); out.push([q.dest !== d, w.basis.diff.some(x => x.startsWith('退稅去向 '))]); } state.dest = d0; D.tw -= 19000; render(); renderDecide();
      const n = whyOf('netPick'); D.tw += 19000; render(); renderDecide(); return { out, pick: n.basis.label === '目前設定' && !n.basis.diff.filter(x => !x.startsWith('車型')).length }; });
    expect(wd.out.every(([a, b]) => a === b) && wd.out.some(x => x[0]) && wd.pick, '算式浮層：去向和目前設定不同時列出來；挑車建議的淨值標「目前設定」' + JSON.stringify(wd));
    // 5) 看那個月的明細、跳到核對項目
    const y0 = await pg.evaluate(() => whyOf('kTight').jump); await pg.click('#tabbtn-buy'); await pg.click('[data-why="kTight"]'); await pg.click('#whyJump');
    const j = await pg.evaluate(() => { const m = [...document.querySelectorAll('#detailTable .mark')], r = m[0].getBoundingClientRect(); return { open: document.getElementById('whyDlg').open, tab: !document.getElementById('tab-ledger').hidden && !document.getElementById('sub-monthly').hidden, y: +document.getElementById('detailYear').value, head: m[0].textContent, n: m.length, rows: document.getElementById('detailTable').rows.length, seen: r.top >= 0 && r.bottom <= innerHeight, box: document.activeElement.contains(m[0]) }; });
    expect(!j.open && j.tab && j.y === y0.y && j.head === `${y0.m} 月` && j.n === j.rows && j.seen && j.box, `算式浮層：「看明細」跳到 ${y0.y} 年並標出 ${y0.m} 月`);
    // 結論用的花法和明細不同：跳過去後明細上方要說明；換頁或自己換年份就收掉。用目前設定的數字跳過去則不顯示
    const ds = () => pg.evaluate(() => { const e = document.getElementById('dtBasis'); return e.hidden ? '' : e.textContent; }), dA = await ds();
    await pg.click('#tabbtn-buy'); await pg.click('#tabbtn-ledger'); const dB = await ds(); await pg.click('#tabbtn-cars'); await pg.click('[data-why="tightNow"]'); await pg.click('#whyJump'); const dC = await ds();
    expect(/調整後的花法/.test(dA) && /目前設定/.test(dA) && !dB && !dC, '算式浮層：從結論數字跳到明細時，寫明兩邊設定不同；換頁就收掉 ' + JSON.stringify([dA, dB, dC]));
    await pg.click('#tabbtn-buy'); await pg.click('[data-why="kTight"]'); await pg.click('[data-goto-vf="pool27"]');
    const jv = await pg.evaluate(() => { const t = document.querySelector('#vfTable tr.hit'), r = t && t.getBoundingClientRect(); return !!t && t.dataset.vf === 'pool27' && r.top >= 0 && r.bottom <= innerHeight && !document.getElementById('sub-verify').hidden; });
    expect(jv, '算式浮層：點相關核對跳到核對區那一列');
    // 6) 從報告裡開：疊在報告上，關閉後報告還在、焦點回到報告裡的數字
    await pg.click('#tabbtn-buy'); await pg.click('#cReportBtn'); await pg.click('[data-why="lumpRp"]'); const rp1 = await dlg(); await pg.keyboard.press('Escape'); await pg.waitForFunction(() => document.activeElement.dataset.why === 'lumpRp');
    const rp2 = await pg.evaluate(() => [document.getElementById('whyDlg').open, document.getElementById('rpDlg').open]);
    expect(rp1.open && !rp2[0] && rp2[1], '算式浮層：報告裡的退稅與賣車款也能點，關閉後回到報告');
    // 報告列印出來是純數字，沒有按鈕
    const rpP = await pg.evaluate(() => { let html = ''; window.print = () => { html = document.getElementById('printArea').innerHTML; window.dispatchEvent(new Event('beforeprint')); }; document.getElementById('rpPrint').click(); window.dispatchEvent(new Event('afterprint')); return { why: /data-why/.test(html), net: html.includes(`<b data-total="">${fmt(state.report.r.netEnd - state.report.down)}</b>`) }; });
    expect(!rpP.why && rpP.net, '列印報告：可點的數字印成純文字');
    // 7) 列印核對單：點擊當下同步呼叫；在別的分頁改過設定，結論數字也要是新的
    const vp = await pg.evaluate(() => {
      document.getElementById('tabbtn-ledger').click(); document.querySelector('#ledgerSubTabs [data-sub="verify"]').click();
      document.getElementById('regular').value = 21000; document.getElementById('dest').querySelector('[data-v="paydown"]').click();
      let n = 0, t = ''; window.print = () => { n++; t = document.title; window.dispatchEvent(new Event('beforeprint')); };
      const title0 = document.title; document.getElementById('vfPrint').click(); const sync = n, A = document.getElementById('printArea'), txt = A.textContent; window.dispatchEvent(new Event('afterprint'));
      const vf = runVerify(), p = read(), c = colOf(budgetPlan(p, state.car).plan, state.car), h = c.down > 0 ? health(budgetPlan(p, state.car).plan, state.car, { loanOverride: c.need - c.down }) : c.h, key = k => A.querySelector(`.why-print[data-key="${k}"]`);
      return { sync, t, title: document.title === title0, rows: vf.every(x => { const tr = A.querySelector(`tr[data-vf="${x.id}"]`); return tr && tr.textContent.includes(x.name) && tr.textContent.includes(x.how); }) && A.querySelectorAll('tr[data-vf]').length === vf.length, cnt: txt.includes('核對結果：' + verifyCount(vf).text), secs: [...A.querySelectorAll('.vf-h')].length >= 3,
        keys: [...A.querySelectorAll('.why-print')].map(e => e.dataset.key).join(), spare: key('kSpare').querySelector('h3 .num').textContent === (h.spare >= 0 ? '' : '缺 ') + fmt(Math.abs(h.spare)) && key('spareNow').querySelector('h3 .num').textContent === document.querySelector('#t3').textContent, srcs: /試算表 收入表「薪資」第 3 列/.test(txt) && A.querySelectorAll('.why-split .why-srcs').length > 10,
        meta: /資料讀取：2026\/12\/3/.test(txt) && /列印：20\d\d\//.test(txt) && txt.includes('網頁版本 ' + CAR_VERSION) && txt.includes('後端 x（需要 ' + NEED_BACKEND) && txt.includes('車型：CQ373') && settingsList(p).every(s => txt.includes(s)), clean: !A.querySelector('button, details, dialog') };
    });
    expect(vp.sync === 1 && /^帳目核對單_CQ373_20\d{6}$/.test(vp.t) && vp.title && vp.rows && vp.cnt && vp.secs && vp.keys === 'kSpare,kDown,kTight,carMonthly,spareNow,tightNow,principal,lump,net' && vp.spare && vp.srcs && vp.meta && vp.clean, '列印核對單：點擊當下同步列印；全部核對項目、各數字算式與來源、讀取時間（含年份）、版本、設定都在' + (vp.rows && vp.spare && vp.meta ? '' : JSON.stringify(vp)));
    // 在別的分頁換車再印：結論那三個數字要是新車的
    const vc = await pg.evaluate(() => { const c0 = state.car, get = () => { let h = ''; window.print = () => { h = document.querySelector('#printArea .why-print[data-key="kDown"]').textContent; window.dispatchEvent(new Event('beforeprint')); }; document.getElementById('vfPrint').click(); window.dispatchEvent(new Event('afterprint')); return h; };
      const a = get(); state.car = c0 === 'CQ335' ? 'CQ3C3' : 'CQ335'; const b = get(), q = budgetPlan(read(), state.car).plan, down = colOf(q, state.car).down, want = state.concl.kpi.carId === state.car && b.includes(down === 0 ? '0' : wan(down)); state.car = c0; render(); return { diff: a !== b, want }; });
    expect(vc.diff && vc.want, '列印核對單：換車後直接列印，結論數字跟著換 ' + JSON.stringify(vc));
    expect(!why.errs.length, '算式浮層：沒有錯誤 ' + why.errs.join('；')); await pg.context().close();

    // 8) 來源列號：對照假資料的位置；每張表最前面插一列後，號碼都要＋1；讀不到的列要寫「找不到」
    const pos = d => { const at = (v, c, q) => v.findIndex(x => String(x[c] || '').startsWith(q)) + 1; return { tw: at(d.total, 1, '【剛性預留】台銀'), budget5: at(d.total, 1, '每月日常支出'), pay: at(d.income, 0, '薪資'), pool: at(d.yongfeng, 0, '(=) 日常平衡金餘額'), travelAdj: at(d.yongfeng, 0, '【專款】國旅專款攤提'), postOpen: at(d.post, 0, '上期結餘'), march: at(d.march, 0, '預算') + 5 }; };   // 3 月表從第 6 列開始讀
    const src = async d => { const x = await page(b, { handler: async body => body.method === 'carData' ? { ok: true, data: d } : { ok: true, data: { backend: 'x' } } });
      const o = await x.pg.evaluate(() => { const all = Object.fromEntries(Object.entries(D.srcRows).map(([k, v]) => [k, v.row])); renderWhy('spareNow'); const t = document.getElementById('whyBody').textContent; showTab('ledger'); return { all, pay: t.match(/收入表「薪資」第 (\d+) 列/), tw: t.match(/總表「【剛性預留】台銀_房貸」第 (\d+) 列/), miss: [...document.querySelectorAll('#whyBody .miss')].map(e => e.textContent).join(), detail: document.getElementById('detailTable').textContent.match(/台銀：房貸＋電費總表第 (\d+) 列/), vf: runVerify().find(v => v.id === 'pool27').name, gate: document.getElementById('gate').hidden }; });
      await x.pg.context().close(); return o; };
    const d1 = carData(PROFILE), d2 = carData(PROFILE), d3 = carData(PROFILE);
    ['total', 'income', 'yongfeng', 'post', 'march'].forEach(k => d2[k].unshift([''])); d3.yongfeng = d3.yongfeng.filter(x => !String(x[0]).startsWith('車險'));
    const [a1, a2, a3] = await Promise.all([src(d1), src(d2), src(d3)]), P1 = pos(d1);
    const okRows = o => Object.entries(pos(o === a1 ? d1 : d2)).every(([k, v]) => o.all[k] === v);
    expect(P1.march === 7 && okRows(a1) && okRows(a2) && Object.keys(a1.all).length > 25 && Object.keys(a1.all).filter(k => a1.all[k] === null).join() === 'lifeAlloc' && Object.keys(a1.all).every(k => k === 'lifeAlloc' ? a2.all[k] === null : k === 'plan27' ? a1.all[k] === 8 && a2.all[k] === 8 : a2.all[k] === a1.all[k] + 1), '來源列號：和試算表位置相同（3 月表從第 6 列起算），前面插一列後全部＋1');
    expect([a1, a2].every(o => +o.pay[1] === o.all.pay && +o.tw[1] === o.all.tw && +o.detail[1] === o.all.tw && o.vf.includes(`永豐表第 ${o.all.pool} 列`)) && !a1.miss, '來源列號：浮層、逐月明細、核對項目寫的都是讀到的列號，沒有寫死');
    expect(a3.gate && a3.all.carIns === null && /找不到「車險」，先當 0/.test(a3.miss), '來源：試算表讀不到的列在算式裡標「找不到」');

    // 9) 手機 390 寬、深色：不橫向捲動、整格點得到、跳到明細看得到標出的月份
    const m = await page(b, { handler: ok(PROFILE), w: 390, scheme: 'dark' }), res = [];
    for (const [tab, keys] of [['buy', ['kSpare', 'kDown', 'kTight']], ['cars', ['carMonthly', 'spareNow', 'tightNow', 'principal', 'lump', 'net']]]) {
      await m.pg.click('#tabbtn-' + tab);
      if (tab === 'cars') await m.pg.click('#menuCard summary');   // 購車菜單在手機預設收起，實貸總額在裡面
      for (const k of keys) {
        const hit = await m.pg.evaluate(k => { const e = document.querySelector(`[data-why="${k}"]`), cell = e.closest('.hkpi'); e.scrollIntoView({ block: 'center', inline: 'center' }); const r = (cell || e).getBoundingClientRect(), x = e.getBoundingClientRect(), cy = cell ? (r.top + r.bottom) / 2 : (x.top + x.bottom) / 2, ys = cell ? [r.top + 2, r.bottom - 2] : [cy - 19, cy + 19];
          return ys.every(y => document.elementFromPoint((x.left + x.right) / 2, y) === e) && ys[1] - ys[0] >= 38; }, k);
        await m.pg.click(`[data-why="${k}"]`);
        res.push(await m.pg.evaluate(([k, hit]) => { document.querySelectorAll('#whyDlg details').forEach(d => { d.open = true; }); const d = document.getElementById('whyDlg'), r = d.getBoundingClientRect(), fs = [...d.querySelectorAll('*')].filter(e => [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())).map(e => parseFloat(getComputedStyle(e).fontSize));
          return { k, hit, ok: d.open && document.documentElement.scrollWidth === 390 && d.scrollWidth <= d.clientWidth && r.left >= 0 && r.right <= 390 && fs.every(v => v >= 18 || [12, 13.5, 15, 16].includes(v)), dark: getComputedStyle(d).backgroundColor === 'rgb(11, 18, 32)' }; }, [k, hit]));
        await m.pg.keyboard.press('Escape'); await m.pg.waitForFunction(() => !document.getElementById('whyDlg').open);
      }
    }
    expect(res.length === 9 && res.every(x => x.hit && x.ok && x.dark), '手機深色：9 個數字整格點得到（至少 40px），浮層與拆細不橫向捲動、字級一致' + (res.every(x => x.hit && x.ok && x.dark) ? '' : JSON.stringify(res)));
    await m.pg.click('#tabbtn-buy'); await m.pg.click('[data-why="kTight"]'); await m.pg.click('#whyJump');
    const mk = await m.pg.evaluate(() => { const c = document.querySelector('#detailTable .mark'), r = c.getBoundingClientRect(); return [r.left + 3, r.right - 3].every(x => document.elementFromPoint(x, (r.top + r.bottom) / 2) === c) && document.documentElement.scrollWidth === 390; });
    expect(mk && !m.errs.length, '手機：跳到明細後，標出的月份沒有被固定的項目欄蓋住');
    await m.pg.context().close();
  }
  r = await page(b, { handler: ok(PROFILE), w: 390, scheme: 'dark' });
  expect(await r.pg.evaluate(() => document.documentElement.scrollWidth) === 390 && !r.errs.length, '手機 390 寬、深色：不橫向捲動、沒有錯誤');
  // 手機上可以左右捲的表格：固定的第一欄不能超過一半，右邊要看得到金額（事故：iPhone 自動放大字體，項目欄把金額整個蓋住）
  const wide = await r.pg.evaluate(() => { const bad = [], seen = []; for (const t of TABS) { showTab(t); document.querySelectorAll('#tab-' + t + ' details').forEach(d => { d.open = true; });
      for (const sub of t === 'ledger' ? document.querySelectorAll('#ledgerSubTabs [data-sub]') : [null]) { if (sub) sub.click();
        document.querySelectorAll('#tab-' + t + ' table').forEach(T => { const w = T.parentElement.clientWidth, c = T.rows[0] && [...T.rows].find(x => x.cells.length > 1 && x.offsetHeight); if (!c || !w || T.offsetWidth <= w + 1 || getComputedStyle(c.cells[0]).position !== 'sticky') return; seen.push(T.id); const f = c.cells[0].offsetWidth / w; if (f > 0.5) bad.push((T.id || T.className) + ' ' + f.toFixed(2)); }); } }
    showTab('buy'); return { bad, seen, adj: getComputedStyle(document.documentElement).textSizeAdjust || getComputedStyle(document.documentElement).webkitTextSizeAdjust }; });
  expect(!wide.bad.length && wide.seen.includes('detailTable') && wide.adj === '100%', '手機：可左右捲的表格，固定欄不超過一半，看得到金額；iPhone 不自動放大字體 ' + JSON.stringify(wide));
  await r.pg.screenshot({ path: join(tmpdir(), 'car-phone.png') }); console.log('  截圖', join(tmpdir(), 'car-phone.png'));
  await r.pg.context().close();
  }
  await b.close();
  console.log(failed ? failed + ' 項失敗' : '這一段通過');
  process.exit(failed ? 1 : 0);
})();
