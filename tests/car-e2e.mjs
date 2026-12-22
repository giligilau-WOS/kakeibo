// 購車評估 car.html 流程測試（Playwright）：假後端攔截 POST，資料全是虛構數字，不連正式網址。
// 用法：node tests/car-e2e.mjs
// 涵蓋：沒連線設定→輸入網址（含 ?k=）連線；正常讀取；沒有個人參數；後端舊版；密碼錯但有快取；手機深色。
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
const require = createRequire(import.meta.url);
const path = { join };
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = require('playwright');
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
  post: 2000, dca: 2000, ef: 40000, etf: 20000,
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
    inc12('車險(年繳)', [0, 0, 0, 12000, ...Array(8).fill(0)]),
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
async function page(b, { cfg = true, handler, w = 1300, scheme = 'light', cache } = {}) {
  const ctx = await b.newContext({ viewport: { width: w, height: 900 }, colorScheme: scheme });
  const pg = await ctx.newPage(); const errs = []; const calls = [];
  pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => { if (m.type() === 'error' && !/chart\.umd\.js|ERR_FAILED/.test(m.text() + (m.location().url || ''))) errs.push(m.text()); });
  await pg.route('**/chart.umd.js', r => r.abort());   // 測試不連 CDN；頁面在沒有 Chart.js 時會略過圖表
  await pg.route('https://fonts.googleapis.com/**', r => r.fulfill({ body: '', contentType: 'text/css' }));
  await pg.route(URL0, async r => { const body = JSON.parse(r.request().postData()); calls.push(body); const out = await handler(body); await r.fulfill({ contentType: 'application/json', body: JSON.stringify(out), headers: { 'access-control-allow-origin': '*' } }); });
  await pg.addInitScript(([cfg, url, cache]) => { if (cfg) localStorage.setItem('kakeiboCfg', JSON.stringify({ url, k: 'pw' })); if (cache) localStorage.setItem('kakeiboCarCache', JSON.stringify(cache)); }, [cfg, URL0, cache || null]);
  await pg.goto('file://' + path.join(root, 'car.html')); await pg.waitForTimeout(1500);
  return { pg, errs, calls };
}
const st = pg => pg.evaluate(() => ({ gate: document.getElementById('gate').hidden ? '' : document.getElementById('gateT').textContent + '｜' + document.getElementById('gateS').textContent,
  src: document.getElementById('srcText').innerText.replace(/\s+/g, ' '), badge: document.getElementById('verifyBadge').textContent, head: document.getElementById('cHead').textContent, inc: document.getElementById('incMode').value }));
(async () => {
  const b = await chromium.launch();
  { const nc = b.newContext.bind(b); b.newContext = (o = {}) => nc(Object.assign({ serviceWorkers: 'block' }, o)); }   // 預設擋 Service Worker：避免它接手請求、繞過假後端（只有專門測離線開啟的步驟會打開）
  const ok = p => async body => body.method === 'carData' ? { ok: true, data: carData(p) } : body.method === 'version' ? { ok: true, data: { backend: 'x' } } : body.method === 'carProfile' ? { ok: true, data: Object.assign({}, body.args, { savedAt: 'now' }) } : { ok: false, error: '未知的功能：' + body.method };

  let r = await page(b, { cfg: false, handler: ok(PROFILE) });
  { const s = await st(r.pg); expect(/還沒連線/.test(s.gate) && !r.errs.length, '沒連線設定：顯示連線畫面、沒有錯誤'); }
  await r.pg.click('#gateB button'); await r.pg.fill('#cfgUrl', URL0 + '?k=pw'); await r.pg.fill('#cfgKey', ''); await r.pg.click('#cfgSave'); await r.pg.waitForTimeout(1200);
  { const s = await st(r.pg), cfg = JSON.parse(await r.pg.evaluate(() => localStorage.getItem('kakeiboCfg'))); expect(!s.gate && cfg.k === 'pw' && !/\?k=/.test(cfg.url) && r.calls.map(c => c.method).join() === 'version,carData', '貼上含 ?k= 的網址：拆出密碼、存進 kakeiboCfg、讀到資料'); }
  await r.pg.context().close();

  r = await page(b, { handler: ok(PROFILE) });
  { const s = await st(r.pg); expect(!s.gate && /家計簿試算表/.test(s.src) && /通過/.test(s.badge) && /^買 CQ373/.test(s.head) && s.inc === 's1' && !r.errs.length, '正常讀取：有結論、帳目核對通過、保守用試算表收入'); }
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
      const d27 = x.rows.filter(z => z.y === 2027 && z.draw > 0.5);
      return { bad: /已補滿|1 月年終/.test(html), yearsOk, intOk: Math.abs(x.interestAll - x.interestTotal - rest) < 1 && html.includes(f(x.interestAll)) && rest === 0 && x.rows.at(-1).loanBal < 0.5,
        livOk: html.includes(`一般月份實際 ${f(livingOf(x, 2028).normal)} 元（約 ${f(livingOf(x, 2028).normal / 30)} 元/天`) && html.includes(`生活費用一般月份實際 ${f(livingOf(x, 2028).normal)}`),
        janOk: true,
        d27Ok: d27.length > 0 && html.includes(f(d27.reduce((t, z) => t + z.draw, 0))), etfNote: /ETF 以年化/.test(html) && (() => { const el = document.getElementById('rpNet'), n = t => +t.replace(/[^\d-]/g, ''); return [...el.querySelectorAll('[data-n]')].reduce((t, e) => t + (e.hasAttribute('data-neg') ? -1 : 1) * n(e.textContent), 0) === n(el.querySelector('[data-total]').textContent) && n(el.querySelector('[data-total]').textContent) === x.netEnd && /郵局公教優存/.test(el.textContent) && /0050/.test(el.textContent); })(), titheS2: /含加薪奉獻/.test(html), cyc: (() => { const ys = [...new Set(x.rows.filter(z => z.draw > 0.5).map(z => z.y))], m = html.match(/緊急備用金：(\d{4})(?:～(\d{4}))? 年會動用(?:，(\d{4}) 年起不再動用)?/);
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
        read: D.yetiTax === 6000 && D.whiteTax === 4000 && D.carInsAll === 12000,
        sum: x.principal0 === car.price - p.carDisc + CARX.plateFee + p.ins1 + acc(p.proj9, p.fskFree, p.keyless) - p.yetiEnv - p.yetiRefund && cc.acc === acc(p.proj9, p.fskFree, p.keyless),
        combos: [[1, 1, 1], [1, 0, 1], [0, 1, 0], [0, 0, 0]].every(([a, b, k]) => accOf({ proj9: !!a, fskFree: !!b, keyless: !!k }) === acc(a, b, k)),
        // 丙式從交車月起每月預存，續保月（每 12 個月）把 12 個月一次繳出；2028～2033 每年稅險相同
        tax: p.taxIns === Math.round((CARX.carTax - D.yetiTax - yetiIns + p.ins2) / 12) + Math.round(p.maint / 12) && p.maint > 0 && x.rows[s0].taxIns === p.taxIns && x.rows[s0 + 11].taxIns === p.taxIns && x.rows[s0 + 12].taxIns === p.taxIns && x.rows[s0 - 1].taxIns === 0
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
      const want = [[true, true], [true, false], [false, true], [false, false]].map(([a, b]) => S.car.price + carCost(Object.assign({}, S.p, { proj9: a, fskFree: b })).addon);
      const ng = document.getElementById('ngBody').innerText;
      return { cost: tot === n(el.querySelector('[data-total]').textContent) && tot === S.r.principal0 && /太太年終直付/.test(el.textContent),
        scen: rows.length === 4 && rows.every((c, i) => n(c[4]) === want[i] && (want[i] <= L.ok ? /達開口目標|可成交/.test(c[5]) : /超過/.test(c[5]))),
        rules: /車機三選一/.test(ng) && /保險禮包公式/.test(ng) && /撞單/.test(ng) && !/丙式險 2\.2 萬/.test(ng) };
    });
    await r.pg.click('#rpClose');
    expect(rq.cost && rq.scen && rq.rules, '報告總價拆解表加總＝實貸並註明太太直付；談價攻略四種配件情境的實貸與落點正確、有防坑規則');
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
      const keepBudget = [...B.querySelectorAll('.rp-keep')].some(e => /三、預算怎麼調/.test(e.innerText) && e.querySelector('table.detail') && /一般月份實際/.test(e.innerText));
      return { tags: B.querySelectorAll('.rp-tag').length === settingsList(S.p).length,
        kpi: k.length === 4 && /實貸總額/.test(k[0]) && k[0].includes(wan(x.principal0)) && k[1].includes(f(x.payment0 + S.p.taxIns)) && /單車淨成本/.test(k[1]) && k[2].includes(f(S.h.spare)) && k[3].includes(f(x.minBal)) && k[3].includes(f(t.bal + t.efWide)),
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
  await r.pg.click('#cReportBtn'); await r.pg.waitForTimeout(300); expect(/通過/.test(await r.pg.$eval('#rpMeta', e => e.textContent)), '報告打得開、核對通過'); await r.pg.click('#rpClose');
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
  { const s = await st(r.pg); expect(s.inc === 's1' && /通過/.test(s.badge) && !/不準/.test(s.src), '沒有個人參數：保守直接用試算表收入、核對通過'); }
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
    // 行動清單：交車月 1～6 都依時間遞增；1 月交車時下訂在 2026/12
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
    const ngTxt = await pg.evaluate(() => document.getElementById('ngCard').innerText);
    await pg.click('#ngClose');
    const mid = await pg.evaluate(() => JSON.stringify(captureScenario())), n1 = await conclNow();
    await pg.click('#cReportBtn'); await pg.waitForTimeout(200);
    const rep = await pg.evaluate(() => ({ adj: state.report.p.regular, plan: budgetPlan(read(), state.car).regular, cur: read().regular }));
    await pg.click('#rpClose');
    const after = await pg.evaluate(() => JSON.stringify(captureScenario())), n2 = await conclNow();
    expect(before === mid && mid === after && n0 === n1 && n1 === n2 && n0.length > 0, '談價小卡、決策報告不再偷改設定，「照現在的花法」不變');
    expect(rep.adj === rep.plan && rep.cur !== rep.plan, '報告仍用調整後的花法計算（生活費＝一鍵配預算的值，但表單維持原值）');
    // 2) 開口目標的說明：報價超過可以成交時不寫「比報價少 2 萬」；超過放棄線有紅字提醒
    const ng = await pg.evaluate(() => { const S = planSnapshot(), L = negoLines(S); return { L, opt: S.tiers.opt, list: S.r.principal0 }; });
    expect(ng.L.fit === (ng.opt != null && ng.opt >= ng.list) && (ng.L.fit ? /比報價/.test(ngTxt) : /比可以成交再少 2 萬/.test(ngTxt) && !/比報價 [\d.]+ 萬 少 2 萬/.test(ngTxt)) &&
      (ng.L.overWalk === /已超過放棄線/.test(ngTxt)), '談價小卡：開口目標說明和數字一致，超過放棄線有提醒');
    const fitCase = await pg.evaluate(() => { const L = negoLines({ r: { principal0: 758800 }, tiers: { opt: 758800, max: 800000 } }); return L.fit && !L.overWalk; });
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
      // 定保耗材：每月預存進新車信封、每年續保月一次付；月剩少 maint/12；信封每年歸零
      const m0 = Object.assign({}, p0, { maint: 0, inflate: 0 }), m12 = Object.assign({}, p0, { maint: 12000, inflate: 0 });
      const x0 = simulate(m0, 'CQ373'), x1 = simulate(m12, 'CQ373'), s0 = p0.startMonth - 1;
      out.maintMonthly = x1.rows.every((z, i) => Math.abs((x0.rows[i].net - z.net) - (i >= s0 ? 1000 : 0)) < 0.5);
      out.maintEnv = x1.rows.every((z, i) => { if (i < s0) return Math.abs(z.carFloat - x0.rows[i].carFloat) < 0.5; const k = i - s0, d = z.carFloat - x0.rows[i].carFloat;
        return Math.abs(d - 1000 * ((k % 12) + 1)) < 0.5; });   // 每月存 1,000；滿 12 個月的續保月先存當月、再付 12,000，信封回到 1,000
      out.maintSpare = Math.abs((health(m0, 'CQ373').spare - health(m12, 'CQ373').spare) - 1000) < 0.5;
      out.verify = runVerify().filter(v => v.level === 'bad').map(v => v.name);
      return out;
    });
    expect(B3.len, '延長：模擬 96 個月到 2034 年底；交車月 1～6 月的 84 期車貸都還完、利息全部在模擬期間內');
    expect(B3.only && B3.y27 && B3.grow, '通膨：只漲生活類（2027 照試算表、2028 起每年乘 1.02），房貸、稅保、訂閱、車子、收入都不漲');
    expect(B3.mono && B3.late, '通膨：漲幅越高月剩越低，最差的一年在後面幾年');
    expect(B3.worst && B3.flat, '燈號月剩＝車貸期間最差一年的全年平均；沒有通膨時等於 2028 年（和舊公式一致）');
    expect(B3.maintMonthly && B3.maintEnv && B3.maintSpare, '定保耗材：交車月起每月預存 1/12 進新車信封、每年續保月一次付（信封每年歸零），月剩少 1/12');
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
      return { pill: inView('cPill'), head: inView('cHead'), kpi: inView('cKpi') && k.length === 3, sum: document.getElementById('topSum').textContent,
        folds: [...document.querySelectorAll('details.fold')].map(d => d.open), scroll: document.documentElement.scrollWidth };
    });
    const hiddenTop = !(await vis('#incBadge')) && !(await vis('#scnBar')) && !(await vis('#srcBar'));
    expect(first.pill && first.head && first.kpi && first.scroll === 390, '手機首屏：燈號、一句話結論、3 個數字都在第一個畫面內，不橫向捲動');
    expect(hiddenTop && /收入：保守/.test(first.sum) && /核對/.test(first.sum), '手機頂端：收入、核對、情境、資料來源收成一行摘要（寫出收入與核對結果）');
    expect(first.folds.length === 7 && first.folds.every(o => o === false), '手機：兩欄比較、情境比較、交車月、頭期、資產累積、壓力表、怎麼省預設收起');
    await m.pg.click('#topToggle'); await m.pg.waitForTimeout(100);
    const opened = (await vis('#incBadge')) && (await vis('#scnBar')) && (await vis('#srcBar')) && await m.pg.evaluate(() => document.getElementById('topToggle').getAttribute('aria-expanded') === 'true');
    await m.pg.click('#topToggle'); await m.pg.waitForTimeout(100);
    const closed = !(await vis('#incBadge'));
    expect(opened && closed, '手機頂端：點摘要展開收入、核對、情境、資料來源，再點收起');
    // 資料讀取有問題時（warn／bad），收起狀態也要看得到資料來源列
    const warnShown = await m.pg.evaluate(() => { const s = document.getElementById('srcBar'), old = s.className; s.classList.add('warn'); const r = s.getBoundingClientRect().height > 0; s.className = old; return r; });
    expect(warnShown, '手機頂端：資料讀取有警告時，收起狀態照樣顯示資料來源列');
    // 帳目核對不符時，摘要用紅字
    const badSum = await m.pg.evaluate(() => { const v = document.getElementById('verifyBadge'), oc = v.className, ot = v.textContent; v.className = 'pill-btn bad'; v.textContent = '❌ 帳目核對 1 項不符'; renderTopSum();
      const r = !!document.querySelector('#topSum .bad') && /1 項不符/.test(document.getElementById('topSum').textContent); v.className = oc; v.textContent = ot; renderTopSum(); return r; });
    expect(badSum, '手機頂端：帳目核對有不符時，摘要用紅字寫出來');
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
      return { scn: t('frScn'), month: t('frMonth'), mBest: mp.best.sm, cur: p.startMonth, down: t('frDown'), ext: dp.ext, acc: t('frAcc'), stress: t('frStress'), save: t('frSave'),
        living: state.concl.A.living, act: D.actualRegular + D.actualIrregular };
    });
    const dTxt = fr.ext.green !== null ? (fr.ext.green === 0 ? '不用頭期就是綠燈' : '變綠燈') : fr.ext.amber !== null ? (fr.ext.amber === 0 ? '不用頭期就是黃燈' : '變黃燈') : '付全額也還是紅燈';
    expect(fr.scn === '1 組・執行中：計畫甲' && fr.month.startsWith(fr.mBest === fr.cur ? `目前選的 ${fr.cur} 月最穩` : `${fr.mBest} 月交車最穩`) && fr.down.includes(dTxt) && fr.acc.length > 0 && /^(最差|每種情況都是)/.test(fr.stress) &&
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
  { // 第 5 批-A：總表第 5 列在該月記帳後變實支 → 計畫用後端 plan27（月表 H8），和試算表對帳仍用第 5 列
    const orig = B.budget27.slice();
    B.budget27[2] += 3000;   // 3 月已記帳：第 5 列變成實支（和 3 月分科預算不同）
    const dActual = carData(PROFILE); delete dActual.plan27;   // 這一段要測「沒有 plan27」
    B.budget27 = orig;
    const plan27 = orig.slice(); plan27[0] += 4000;   // 1 月計畫和第 5 列不同，用來確認模擬吃的是 plan27
    let r1 = await page(b, { handler: async body => body.method === 'carData' ? { ok: true, data: dActual } : { ok: true, data: { backend: 'x' } } });
    const g1 = await st(r1.pg);
    await r1.pg.context().close();
    let r2 = await page(b, { handler: async body => body.method === 'carData' ? { ok: true, data: Object.assign({}, dActual, { plan27 }) } : { ok: true, data: { backend: 'x' } } });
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
  r = await page(b, { handler: ok(PROFILE), w: 390, scheme: 'dark' });
  expect(await r.pg.evaluate(() => document.documentElement.scrollWidth) === 390 && !r.errs.length, '手機 390 寬、深色：不橫向捲動、沒有錯誤');
  await r.pg.screenshot({ path: join(tmpdir(), 'car-phone.png') }); console.log('  截圖', join(tmpdir(), 'car-phone.png'));
  await r.pg.context().close();
  await b.close();
  console.log(failed ? failed + ' 項失敗' : '全部通過');
  process.exit(failed ? 1 : 0);
})();
