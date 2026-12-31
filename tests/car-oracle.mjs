// 購車評估 car.html 的獨立驗算：用另一套自己寫的算式（只依規則說明，不引用頁面的計算函式）重算，再和頁面的 simulate／health 比對。
// 用法：node tests/car-oracle.mjs          （環境變數 CAR_HTML 可指定待測檔、ORACLE_N 組數、ORACLE_SEED 種子）
// 資料全是虛構數字，假後端攔截 POST，不連正式網址或試算表。
//
// 取自頁面、不算獨立的輸入：車款牌價與選配價（CARS、CARX）、讀進來的試算表欄位（D）、輸入欄位。
// 每年 2 月「多的錢補備用金、買 009816」（extraEF、etfBuy）與做法 B「郵局轉 009816」（postEtf）是頁面的決策，金額照頁面輸出，只驗上下限與流向；其餘流量都由這裡自己算。
//
// 容差：頁面逐月金額不取整（浮點數），兩套算法只差累加順序，EPS＝0.001 元；頁面有取整到元的欄位，這裡用同樣取整後要完全相等。
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const HTML = process.env.CAR_HTML ? resolve(process.env.CAR_HTML) : join(dirname(fileURLToPath(import.meta.url)), '..', 'car.html');
const COUNT = Number(process.env.ORACLE_N || 360), SEED = Number(process.env.ORACLE_SEED || 20270301), EPS = 1e-3, MONTHS = 96, TERM = 84;
// == 假資料開始 ==（全部虛構；結構照 carData 的回傳，數字自己編）
const N = v => typeof v === 'number' ? v.toLocaleString('en-US') : v;
const rep = v => Array(12).fill(v), at = (o, base = 0) => rep(base).map((v, i) => i + 1 in o ? o[i + 1] : v), sum = a => a.reduce((t, v) => t + v, 0);
const F = {
  pay: 71000, yearEnd: at({ 2: 101000 }), merit: at({ 2: 133000 }), travel: at({ 6: 9000, 12: 2300 }), init: at({ 1: 300 }),
  budget: at({ 1: 34000, 2: 52000, 5: 35500, 9: 38000, 10: 32000 }, 33000),
  march: { 奉獻: 7000, 食物: 13000, 教育: 1000, 油料: 4000, 娛樂: 2000, 其他: 6000 },
  tw: 17000, tax: at({ 1: 17500, 4: 16500, 7: 21000 }, 16000), gemini: 700, subs: at({ 12: 3300 }, 2600), post: 4000, dca: 2000, efTarget: 120000,
  ef: at({ 2: 60000 }), etf: at({ 2: 25000 }), travelAdj: at({ 9: 700, 10: 700, 11: 700, 12: 700 }, 1000),
  envOpen: 40000, envIn: 21500, bills: at({ 1: 7500, 2: 9000, 4: 30000, 7: 28000, 10: 24000 }, 11000), whiteTax: [2200, 2600], yetiTax: [3300, 3100], carIns: 13200, carMaint: [4300, 4700], leaveDec: 2300, postOpen: 12000
};
function fakeData() {
  const line = (a, arr) => [a, ...arr.map(N), N(sum(arr))], line2 = (a, b, arr) => [a, ...line(b, arr)];
  const fixed = F.tax.map((t, i) => F.tw + t + F.subs[i] + F.post + F.dca);
  const net = F.budget.map((b, i) => F.pay + F.yearEnd[i] + F.merit[i] + F.travel[i] + F.init[i] - b - fixed[i]);
  const refill = net.map((n, i) => i === 1 ? 0 : -n), pool = [];
  net.forEach((n, i) => { pool[i] = (pool[i - 1] || 0) + (i === 1 ? n - F.ef[i] - F.etf[i] : 0) - refill[i]; });
  const flt = []; let e = F.envOpen;
  F.bills.forEach((x, i) => { e += (i ? F.tax[i] + F.dca - 900 : F.envIn) - F.dca - x; flt.push(e); });
  const total = [['標題'], ['類別', '項目', '1月'], line2('支出', '每月日常支出（…）', F.budget), line2('支出', '【剛性預留】台銀_房貸', rep(F.tw)), line2('支出', '【平滑中心】永豐_稅保', F.tax),
    line2('支出', '聯邦卡費(固定數位訂閱)', F.subs), line2('分配帳戶', '【定海神針】郵局公教優存', rep(F.post)), line2('分配帳戶', '【緊急備用金】永豐_緊急備用金定存鎖入', F.ef), line2('① 緊急備用金', `★ 永豐緊急備用金_線上定存鎖定 (目標 ${N(F.efTarget)})`, F.ef),
    line2('分配帳戶', '【定期定額】永豐_0050定期定額', rep(F.dca)), line2('分配帳戶', '【資產增值】元大_ETF投資存入', F.etf), line2('　其中', '永豐回補日常戶（自動）', refill), line2('②', '預扣預留合計（…）', fixed.map((x, i) => x + F.ef[i])),
    line2('明細頁對帳', '永豐稅保專款餘額（…）', flt), ['總驗算', '★ 本月驗算結果（…）', ...rep('✅ 通過'), '✅ 全年通過']];
  const income = [['項目', '1月'], line('總計', net.map((n, i) => n + F.budget[i] + fixed[i] + refill[i])), line('薪資', rep(F.pay)), line('年終獎金', F.yearEnd), line('考績獎金', F.merit), line('不休假獎金/國旅卡核銷', F.travel), line('其他(永豐回補：…)', refill), line('上年度結餘轉入', F.init)];
  const yongfeng = [['標題'], line('【A. 活存清算區】期初（…）', at({ 1: F.envOpen })), line('(+) 本月平滑中心與0050存入(…)', F.tax.map((t, i) => i ? t + F.dca : F.envIn)), ['【實際支出明細 (…)】', '1月'], line('某保險', F.bills), line('0050定期定額扣款（…）', rep(F.dca)), line('(=) 日常平衡金餘額（…）', pool),
    line('大白牌照稅', at({ 4: F.yetiTax[0] })), line('大白汽車燃料費', at({ 7: F.yetiTax[1] })), line('小白牌照稅', at({ 4: F.whiteTax[0] })), line('小白汽車燃料費', at({ 7: F.whiteTax[1] })), line('車險(年繳)', at({ 4: F.carIns })), line('雙車定期保養維修(4月/10月)', at({ 4: F.carMaint[0], 10: F.carMaint[1] })),
    line('【專款】旅遊專款撥出（…）', at({ 8: 8000 })), line('【專款】國旅專款攤提（…）', F.travelAdj)];
  const cats = Object.keys(F.march), march = [['支出項目', ...cats, '總計'], line('預算', cats.map(k => F.march[k]))];
  const months = [7, 8, 9, 10, 11].map(m => ({ m, values: [[`2026-${m}-01`, '食物', '虛構伙食', '14,000', '現金', '現金'], [`2026-${m}-03`, '其他', '虛構雜項', '5,500', '現金', '現金']] }));
  const subs = [['【聯邦信用卡帳單…】'], ['項目 / 月份', '1月'], ['① 聯邦固定數位訂閱小計(月初預扣)', ...rep('0')], ['   ├─ 影音訂閱甲', ...rep('350')], ['   ├─ Gemini 某方案', ...at({ 12: String(F.gemini) }, '0')], ['   └─ PCHOME 分期（某期）', '900', '900', '900', ...Array(9).fill('0')], ['【自動連動：各月非固定刷卡】']];
  const post = [['【某說明】'], [], ['月份', ...rep(0).map((_, i) => `${i + 1}月`), '全年總計'], ['上期結餘', ...rep(0).map((_, i) => N(F.postOpen + F.post * i))], ['(+) 本期存入', ...rep(N(F.post))], ['(-) 本期支出', ...rep('0')], ['(=) 期末累計結餘', ...rep(0).map((_, i) => N(F.postOpen + F.post * (i + 1)))]];
  return { backend: 'x', at: '2026-12-03T01:00:00Z', total, income, yongfeng, march, months, subs, post, plan27: F.budget.slice(),
    profile: { gross1: 0, net1: 0, gross2: 79000, net2: 74500, backpay: 9000, yetiSale: 62000, efTarget: F.efTarget, efLock: 40000, pchome: 900, gemini: F.gemini, subsCutAmt: 0, subsCutText: '', carDisc: 9000, ins1: 21000, ins2: 16800, whiteMonthly: 1100, maint: 7200, yetiEnv: 3600, yetiRefund: 1400, savedAt: '2026-12-03T00:00:00Z' } };
}
// == 假資料結束 ==

// ---- 固定種子亂數與設定 ----
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const CAR_IDS = ['CQ335', 'CQ333', 'CQ375', 'CQ373', 'CQ3C3', 'YETI'], DESTS = ['cash', 'paydown', 'etf'], MODES = ['s1', 's2', 'sheet'];
function makeConfig(k) {
  const seed = SEED + k * 7919, r = rng(seed), pick = a => a[Math.floor(r() * a.length)], int = (a, b) => a + Math.floor(r() * (b - a + 1)), yes = q => r() < q;
  // 車型、去向、情境輪流排，保證每一種都有足夠組數；其他用亂數
  const c = { k, seed, car: CAR_IDS[k % 6], dest: DESTS[Math.floor(k / 6) % 3], yetiMode: yes(0.5) ? 'sell' : 'trade' };
  c.num = {
    rate: pick([0, 0.01, 1.5, 2.145, 2.88, 3.6, 7.25, int(100, 900) / 100]), startMonth: int(1, 6), lumpMonth: int(4, 8), lifeEnv: int(0, 8000), optIrr: int(0, 8000), edu: pick([0, 0, int(1, 20) * 500]), eduYear: int(2028, 2032),
    subsCut: pick([0, int(0, 2000)]), yetiRepair: pick([0, 18000, int(5, 60) * 1000]), loanFee: pick([0, 5600, int(10, 90) * 100]), prepayPct: pick([0, 0, 1, 2.5]), inflate: pick([0, 2, int(0, 10) / 2]),
    merit: pick([2, 1.5]), bonusWH: pick([0, 5, 6]), s2Month: int(2, 6), gross2: int(7300, 9000) * 10, net2: int(70500, 86000), backpay: pick([0, int(1, 400) * 100]), etfRate: pick([0, 4, 7, 9.5]), etfBuffer: pick([0, 0, int(0, 40) * 1000]), raise: pick([0.5, 1, 2, 3.5, int(0, 100) / 10]), leavePay: pick([0, 1500, int(3, 60) * 1000]),
    yetiSale: pick([0, 62000, int(0, 300) * 500, 900000 + int(0, 999)]), scrap: pick([0, 5000, int(0, 9000)]), tradeInRefund: pick([50000, 0, int(0, 50000)]), newRefund: pick([50000, int(0, 50000)]),
    pfCarDisc: int(0, 60) * 1000, pfIns1: int(12000, 32000), pfIns2: int(9000, 26000), pfWhite: int(60, 150) * 10, pfMaint: pick([0, int(10, 140) * 100]), pfYetiEnv: int(0, 90) * 100, pfYetiRefund: int(0, 40) * 100
  };
  c.chk = { meritRetro: yes(0.5), dca: yes(0.7), lockEF: yes(0.7), fillEF: yes(0.6), efMerge: yes(0.35), postToEtf: yes(0.6), etfYearly: yes(0.6), vanTradeIn: yes(0.5), proj9: yes(0.5), fskFree: yes(0.5), keyless: yes(0.5), wifeWhite: yes(0.6), wifeSlide: yes(0.5), wifeStep: yes(0.5), raiseOn: yes(0.4), leaveOn: yes(0.4) };
  c.incMode = MODES[Math.floor(k / 18) % 3];
  c.efTarget = pick([100000, F.efTarget, F.efTarget, 300000]); c.efLock = pick([0, 40000, 70000]);
  c.lumps = yes(0.25) ? [{ y: int(2028, 2033), m: int(1, 12), amt: int(1, 60) * 1000, src: 'bal' }, { y: int(2028, 2033), m: int(1, 12), amt: int(1, 60) * 1000, src: 'ext' }] : [];
  if (c.dest === 'paydown' && c.yetiMode === 'sell' && c.car !== 'YETI' && yes(0.4)) c.num.yetiSale = 900000 + int(0, 999);   // 一次還清
  // 直接覆寫參數（拉桿到不了的邊界：生活費 0；頭期與指定貸款額）
  c.over = { regular: k % 12 === 5 || k % 12 === 7 ? 0 : int(18000, 40000) };
  if (yes(0.2)) c.over.loanOverride = int(200, 900) * 1000;
  if (yes(0.2)) c.over.downCash = int(1, 20) * 10000;
  return c;
}

// ---- 在頁面裡執行：填欄位 → read() → simulate／health ----
const KEYS = ['y', 'm', 'inc', 'pay', 'bonus', 'backpay', 'retro', 'leave', 'travel', 'init', 'living', 'daily', 'titheX', 'lifeEnv', 'optIrr', 'extra', 'lifePaid', 'fixed', 'tw', 'tax', 'subs', 'post', 'dca', 'white', 'car', 'loan', 'taxIns', 'fee', 'penalty', 'net',
  'bal', 'ef', 'postBal', 'etf', 'e0050', 'loanBal', 'lock', 'extraEF', 'toEtf', 'etfBuy', 'lumpEtf', 'extEtf', 'etfSell', 'postDraw', 'postEtf', 'draw', 'downPaid', 'lumpCash', 'lumpEF', 'float', 'total', 'efWide'];
function runInPage([list, KEYS]) {
  return list.map(c => {
    for (const [id, v] of Object.entries(c.num)) { const e = document.getElementById(id); e.value = String(v); if (parseFloat(e.value) !== v) throw new Error(`欄位 ${id} 填不進 ${v}（變成 ${e.value}）`); }
    for (const [id, v] of Object.entries(c.chk)) document.getElementById(id).checked = v;
    document.getElementById('incMode').value = c.incMode; state.dest = c.dest; state.yetiMode = c.yetiMode; state.etfLumps = c.lumps; D.efTarget = c.efTarget; D.efLock = c.efLock;
    const p = Object.assign(read(), c.over), r = simulate(p, c.car), h = health(p, c.car);
    return { rows: r.rows.map(x => KEYS.map(k => x[k])), principal: r.principal0, payment: r.payment0, paymentNow: r.paymentNow, interest: r.interestTotal, lump: r.lump, use: r.lumpUse, carMonthly: r.carMonthly, netEnd: r.netEnd, residual: r.residual, spare: h.spare, yearSpare: h.yearSpare, shown: { addon: p.addon, taxIns: p.taxIns, whiteCut: p.whiteCut } };
  });
}

// ---- 獨立算式 ----
const near = (a, b) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= EPS;   // NaN、缺欄位一律不相等
const hundred = v => Math.round(v / 100) * 100;
const annuity = (P, r, n) => P <= 0 ? 0 : r === 0 ? P / n : P * r / -Math.expm1(-n * Math.log1p(r));   // 和 P×r÷(1−(1+r)^−n) 等價，另一種寫法
function verify(c, o, base, tally) {
  const { D, CARS, X } = base, n = c.num, q = c.chk, car = CARS.find(x => x.id === c.car), old = c.car === 'YETI', bad = [];
  const eq = (what, got, want) => { tally[what] = tally[what] || new Set(); tally[what].add(c.k); if (!near(got, want)) bad.push(`${what}：頁面 ${got}，獨立算 ${want}`); };
  const yes = (what, ok, info) => { tally[what] = tally[what] || new Set(); tally[what].add(c.k); if (!ok) bad.push(`${what}：${info}`); };
  const R = o.rows.map(a => Object.fromEntries(KEYS.map((k, i) => [k, a[i]])));
  yes('月數', R.length === MONTHS && R.every((x, i) => x.y === 2027 + Math.floor(i / 12) && x.m === i % 12 + 1), R.length);

  // 1. 實貸：牌價−折讓＋領牌＋首年保費＋選配−大白過渡金
  const accessories = (q.proj9 ? X.proj9 - X.accFund : X.ext10) + (q.fskFree ? 0 : X.fsk) + X.rain + X.arch + (q.keyless ? X.keyless : 0);
  const menu = car.price - n.pfCarDisc + X.plateFee + n.pfIns1 + accessories - n.pfYetiEnv - n.pfYetiRefund;
  const P0 = old ? 0 : c.over.loanOverride != null ? c.over.loanOverride : menu;
  eq('實貸總額', o.principal, P0);
  // 2. 稅險：第 2 年起保費＋定保＋（新車牌照燃料稅−大白稅−大白車險）；有填新車定保時，試算表雙車保養裡大白那一半不用再存
  const oldIns = D.carInsAll - (n.pfWhite * 12 - D.whiteTax), newTaxIns = Math.round((n.pfIns2 + X.carTax - D.yetiTax - oldIns) / 12) + (n.pfMaint > 0 ? Math.round(n.pfMaint / 12) - Math.round(D.carMaintAll / 24) : 0), taxIns = old ? 0 : newTaxIns;   // 每月取整到元，保養另外取整
  const white = !old && q.wifeWhite ? n.pfWhite : 0;
  // 畫面說明文字用的加項、稅險、小白省下的錢（和車型無關，要和試算用的同一個數字）
  eq('畫面加項', o.shown.addon, menu - car.price); eq('畫面稅險', o.shown.taxIns, newTaxIns); eq('畫面小白省下', o.shown.whiteCut, q.wifeWhite ? n.pfWhite : 0);
  // 3. 退稅／賣車款來源
  const passenger = car.cert === '小客車';
  const lump = old ? 0 : (c.yetiMode === 'sell' ? n.yetiSale : n.scrap + (passenger || q.vanTradeIn ? n.tradeInRefund : 0)) + (passenger ? n.newRefund : 0);
  eq('退稅賣車款來源', o.lump.total, lump); eq('退稅賣車款來源明細', o.lump.parts.reduce((t, x) => t + x[1], 0), lump);

  const r = n.rate / 100 / 12, start = n.startMonth - 1, lumpAt = Math.max(start, n.lumpMonth - 1), end = start + TERM, g = Math.pow(1 + n.etfRate / 100, 1 / 12);
  const s2 = c.incMode === 's2', wh = 1 - n.bonusWH / 100, s2At = n.s2Month - 1, raise = s2 ? n.net2 - D.pay : 0;
  const merit27 = c.incMode === 'sheet' ? D.merit27 : Math.round(D.merit27 * n.merit / 2), yearEndS = s2 ? Math.round(n.gross2 * 1.5 * wh) : D.yearEnd27, meritS = s2 ? Math.round(n.gross2 * n.merit * wh) : merit27;
  const backpay = c.incMode === 'sheet' ? 0 : n.backpay, retro = s2 ? raise * s2At + (q.meritRetro ? meritS - merit27 : 0) : 0;
  const tithe27 = hundred(backpay * 0.1) + hundred((merit27 - D.merit27) * 0.1), titheS = hundred((yearEndS + meritS - D.yearEnd27 - D.merit27) * 0.1), titheM = hundred(raise * 0.1);

  // 薪資成長（有勾才算）：2028 起每年一次；月薪、考績乘當年倍數，年終（1 月入帳）乘前一年倍數。加薪的奉獻扣掉「2027 預算的奉獻跟著通膨多出來的」，不重複算
  const up = q.raiseOn ? 1 + n.raise / 100 : 1, extraPay = q.leaveOn ? n.leavePay : 0, base2 = s2 ? n.net2 : D.pay, tith = (more, inside, f) => more > 0 ? Math.max(0, hundred(more * 0.1) - inside * (f - 1)) : 0;

  let bal = 0, ef = 0, post = D.postOpen, etf = 0, e50 = 0, debt = P0, pay = annuity(P0, r, TERM), interest = 0, moneyIn = 0, spent = 0, cost = 0, use = null;
  eq('車貸月付', o.payment, pay);
  for (let i = 0; i < MONTHS; i++) {
    const x = R[i], y = Math.floor(i / 12), m = i % 12, first = y === 0, at = `${x.y}-${x.m} `, E = (w, got, want) => { const b = bad.length; eq(w, got, want); if (bad.length > b) bad[b] = at + bad[b]; }, Y = (w, ok, info) => { const b = bad.length; yes(w, ok, info); if (bad.length > b) bad[b] = at + bad[b]; };
    // 收入
    const ye = first ? D.yearEnd27 : Math.round(yearEndS * up ** (y - 1)), mer = first ? merit27 : Math.round(meritS * up ** y), over27 = first ? 0 : Math.round(base2 * up ** y) - base2;
    const salary = D.pay + (s2 && i >= s2At ? raise : 0) + over27, bonus = m === 0 ? ye : m === 1 ? mer : 0;
    const lv = m === 11 ? Math.max(0, extraPay - (first ? D.leaveDec27 : 0)) : 0;   // 不休假加班費：12 月入帳、不跟著調薪；2027 年扣掉試算表 12 月已有的
    const back = i === 0 ? backpay : 0, ret = i === s2At ? retro : 0, trav = first && m === D.travelM ? D.travel : 0, init = i === 0 ? D.init : 0, inc = salary + bonus + back + ret + trav + init + lv;
    E('薪資', x.pay, salary); E('不休假加班費', x.leave, lv); E('獎金與補發', x.leave + x.bonus + x.backpay + x.retro + x.travel + x.init, inc - salary); E('收入合計', x.inc, inc);
    // 日常（2028 起依通膨；學費與大白維修另計）
    const cpi = Math.pow(1 + n.inflate / 100, y);
    const tithe = (i === 0 ? tithe27 : 0) + (i === s2At ? hundred(ret * 0.1) : 0) + (s2 && i >= s2At ? titheM : 0) + (!first && m === 0 ? titheS : 0) + hundred(lv * 0.1)
      + (first ? 0 : tith(over27, F.march.奉獻, cpi) + (m === 0 ? tith(ye + mer - yearEndS - meritS, hundred((D.yearEnd27 + D.merit27) * 0.1), cpi) : 0));
    const daily = (c.over.regular + D.budget27[m] - D.budget27[2]) * cpi + tithe, extra = (x.y >= n.eduYear ? n.edu : 0) + (old ? n.yetiRepair / 12 : 0), living = daily + (n.lifeEnv + n.optIrr) * cpi + extra;
    E('日常支出', x.daily, daily); E('日常合計', x.living, living);
    // 剛性預留
    const have = !old && i >= start, tax = D.tax[m] - (first ? 0 : D.travelAdj[m]), subs = Math.max(0, (first ? base.subsSheet[m] : base.subsSheet[m] + (m < 11 ? D.gemini : 0) - (m < 3 ? D.pchome : 0)) - n.subsCut), dca = q.dca ? D.dca : 0, w = have ? white : 0;
    E('台銀預留', x.tw, D.tw); E('稅保平攤', x.tax, tax); E('訂閱', x.subs, subs); E('郵局存入', x.post, D.post); E('0050 扣款', x.dca, dca); E('太太接手小白', x.white, w);
    const fixed = D.tw + tax + subs + D.post + dca - w; E('剛性預留合計', x.fixed, fixed);
    // 車貸與養車（剩餘本金不足半元，取整到元就是 0，視為已還清）
    const paying = have && i < end && debt > 0.5, due = paying ? pay : 0, itr = paying ? debt * r : 0, before = debt;
    if (paying) { debt += itr - due; interest += itr; }
    E('當月車貸', x.loan, due); E('當月稅險', x.taxIns, have ? taxIns : 0); E('開辦費', x.fee, !old && i === start ? n.loanFee : 0);
    // 退稅／賣車款去向：先補備用金、其餘依選項；提前還本不超過剩餘本金，還完後月付依剩餘期數重算
    let toEF = 0, toLoan = 0, toEtf = 0, toCash = 0;
    const gapEF = Math.max(0, c.efTarget - ef - (q.efMerge ? post + D.post - x.postEtf : 0));
    if (!old && i === lumpAt && lump > 0) {
      toEF = q.fillEF ? Math.min(lump, gapEF) : 0; const rest = lump - toEF;
      if (c.dest === 'paydown') toLoan = Math.min(rest, debt); else if (c.dest === 'etf') toEtf = rest;
      toCash = rest - toLoan - toEtf; use = { toEF, toLoan, toEtf, toCash };
      debt -= toLoan; if (toLoan > 0) pay = debt > EPS ? annuity(debt, r, end - 1 - i) : 0;
    }
    const penalty = Math.round(toLoan * n.prepayPct / 100);
    E('提前還本違約金', x.penalty, penalty); E('車貸餘額', x.loanBal, debt); E('退稅補備用金', x.lumpEF, toEF); E('退稅留日常', x.lumpCash, toCash);
    if (paying) Y('本金逐期遞減', x.loanBal < before, `${x.loanBal} ≥ ${before}`);
    const carOut = due + (have ? taxIns : 0) + (!old && i === start ? n.loanFee : 0); E('養車支出', x.car, carOut);
    const net = inc - living - fixed - carOut; E('當月結餘', x.net, net);
    // 帳戶流量
    const down = !old && i === start ? c.over.downCash || 0 : 0; E('頭期', x.downPaid, down);
    const sheetEF = m === D.bonusM && q.lockEF ? Math.min(first ? D.efLock27 : c.efLock, gapEF) : 0;
    E('年終存備用金', x.lock, sheetEF);
    const topUp = m === D.bonusM && q.etfYearly ? x.extraEF : 0; E('多的錢補備用金', x.extraEF, topUp);
    Y('補備用金不超過目標', topUp >= 0 && topUp <= Math.max(0, gapEF - sheetEF) + EPS, `${topUp}，缺口 ${gapEF - sheetEF}`);
    const mine = c.lumps.filter(L => L.y === x.y && L.m === x.m), fromBal = mine.filter(L => L.src === 'bal').reduce((t, L) => t + L.amt, 0), fromOut = mine.filter(L => L.src === 'ext').reduce((t, L) => t + L.amt, 0);
    E('外部買 009816', x.extEtf, fromOut); E('自排買 009816', x.lumpEtf, fromBal);
    const yearly = m === D.bonusM && q.etfYearly ? x.etfBuy : 0; E('年度買 009816 只在獎金月', x.etfBuy, yearly); Y('補備用金＋買 009816 合計整千', yearly >= 0 && topUp >= 0 && (topUp + yearly) % 1000 === 0 && (yearly === 0 || Math.abs(topUp - Math.max(0, gapEF - sheetEF)) <= EPS), `補 ${topUp}、買 ${yearly}`);
    const buy = (first ? D.yuanta27[m] : 0) + yearly + fromBal; E('買 009816 合計', x.toEtf, buy);
    Y('郵局轉 009816 只在做法 B', x.postEtf === 0 || (q.efMerge && q.postToEtf && x.postEtf > 0 && x.postEtf % 1000 === 0), x.postEtf);
    bal += net - penalty - sheetEF - topUp - buy - down + toCash; ef += sheetEF + topUp + toEF; post += D.post - x.postEtf;
    etf = (etf + buy + fromOut + toEtf) * g + x.postEtf; e50 = (e50 + dca) * g;
    // 不夠：先動用備用金，再賣 009816（整元）
    // 剛好差 0.5 元時，浮點誤差會讓兩邊進位方向不同：這種平手採用頁面的那一邊，其他一律自己四捨五入
    const rnd = (v, page) => Math.abs(Math.abs(v % 1) - 0.5) < 1e-6 && Math.abs(page - v) < 0.500001 ? page : Math.round(v);
    const need = Math.max(0, rnd(-bal, x.draw)), draw = Math.min(need, ef); bal += draw; ef -= draw; E('動用備用金', x.draw, draw);
    const over = q.efMerge ? Math.min(Math.max(0, Math.round(-bal)), Math.max(0, post - c.efTarget)) : 0; bal += over; post -= over; E('郵局提領', x.postDraw, over);
    const sell = q.etfYearly ? Math.min(Math.max(0, Math.round(-bal)), etf) : 0; bal += sell; etf -= sell; E('賣 009816', x.etfSell, sell);
    E('日常平衡金', x.bal, bal); E('永豐備用金', x.ef, ef); E('郵局餘額', x.postBal, post); E('009816 市值', x.etf, etf); E('0050 市值', x.e0050, e50); E('平衡金＋信封合計', x.total, x.bal + x.float); E('廣義備用金', x.efWide, x.ef + x.postBal);
    if (x.postEtf > 0) Y('郵局轉出後仍滿目標', x.ef + x.postBal >= c.efTarget - EPS, `${x.ef + x.postBal} < ${c.efTarget}`);
    // 守恆：現金帳戶＋投入成本−車貸＝期初＋收入＋退稅賣車款−花掉的錢（利息算花掉、本金不算）
    moneyIn += inc + toCash + toEF + toLoan + toEtf + fromOut; spent += living + (fixed - D.post - dca) + itr + (have ? taxIns : 0) + (!old && i === start ? n.loanFee : 0) + penalty + down;
    cost += x.toEtf + x.extEtf + x.postEtf + toEtf + x.dca - x.etfSell;
    E('全帳戶守恆', x.bal + x.ef + x.postBal + cost - x.loanBal, D.postOpen - P0 + moneyIn - spent);
  }
  eq('還本後月付', o.paymentNow, pay); eq('利息合計', o.interest, interest);
  yes('退稅賣車款去向', (use === null) === (o.use === null), JSON.stringify(o.use));
  if (use && o.use) { for (const k of Object.keys(use)) eq('退稅賣車款去向', o.use[k], use[k]); eq('去向合計＝來源合計', o.use.toEF + o.use.toLoan + o.use.toEtf + o.use.toCash, o.lump.total); }
  // 每年 2 月「多的錢」：買完到隔年 1 月，平衡金不能低於安全墊（硬性）；留下超過 1,000 元沒投入＝買少了。
  if (q.etfYearly) for (let i = 1; i < MONTHS; i += 12) {
    const part = R.slice(i, i + 12), put = R[i].extraEF + R[i].etfBuy, idle = Math.min(...part.filter(x => x.y === R[i].y || x.m === 1).map(x => x.bal)) - n.etfBuffer, short = part.some((x, j) => j < 11 && x.draw + x.etfSell + x.postDraw > 0);
    if (put > 0) yes('買完不低於安全墊', idle >= -EPS && !short, `${R[i].y} 年投入 ${put}，最低只剩安全墊＋${idle}`);
    if (short || idle < 1000 + EPS) continue;
    yes('多的錢全部投入', false, `${R[i].y} 年投入 ${put}，仍閒置 ${idle}`);
  }
  if (!old) yes('84 期還清', Math.abs(R[end - 1].loanBal) <= 0.5, R[end - 1].loanBal);
  // 每月養車（2028 年平均）與每月剩（最差年）
  const avg = (y, f) => { const a = R.filter(x => x.y === y); return a.reduce((t, x) => t + f(x), 0) / a.length; };
  eq('每月養車', o.carMonthly, old ? n.yetiRepair / 12 : avg(2028, x => x.loan + x.taxIns - x.white));
  const full = []; for (let y = 2028; y <= 2034; y++) full.push([y, avg(y, x => x.inc - x.living - x.fixed - x.car)]);
  yes('各年每月剩', o.yearSpare.length === full.length, `年數 ${o.yearSpare.length}`);
  full.forEach(([y, v], j) => { const z = o.yearSpare[j]; if (z) { eq('各年每月剩', z.y, y); eq('各年每月剩', z.v, v); } });
  eq('每月剩（最差年）', o.spare, Math.min(...full.map(t => t[1])));
  // 2034 年底淨值
  const residual = old ? base.oldResidual : Math.round(car.price * 0.35); eq('車子殘值', o.residual, residual);
  eq('2034 年底淨值', o.netEnd, [bal, ef, post, etf, e50, residual].reduce((t, v) => t + Math.round(v), 0) - Math.round(debt));
  return bad;
}

// ---- 執行 ----
const t0 = Date.now(), b = await chromium.launch();
let code = 0;
try {
  const ctx = await b.newContext({ serviceWorkers: 'block' }), pg = await ctx.newPage(), errs = [], URL0 = 'https://script.google.com/macros/s/FAKE/exec';
  pg.on('pageerror', e => errs.push(e.message));
  await pg.route(/^https?:/, rt => rt.abort());   // 其他連線一律擋掉
  await pg.route(URL0, rt => rt.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ ok: true, data: fakeData() }) }));
  await pg.addInitScript(u => localStorage.setItem('kakeiboCfg', JSON.stringify({ url: u, k: 'pw' })), URL0);
  await pg.goto(pathToFileURL(HTML).href);
  await pg.waitForFunction(() => document.getElementById('gate').hidden && state.lastR, null, { timeout: 15000 });
  const base = await pg.evaluate(() => ({ D: JSON.parse(JSON.stringify(D)), CARS, X: CARX })); base.subsSheet = F.subs; base.oldResidual = 10000;   // 續開大白的殘值是頁面寫死的假設
  // 讀進頁面的試算表欄位要等於假資料（這樣後面用 D 才不是相信頁面）
  const want = { pay: F.pay, travel: 9000 + F.leaveDec, travelM: 5, leaveDec27: F.leaveDec, carMaintAll: sum(F.carMaint), nowAdj: { season: 800, tithe: 7000 }, init: 300, budget27: F.budget, tw: F.tw, tax: F.tax, pchome: 900, gemini: F.gemini, post: F.post, dca: F.dca, efLock27: 60000, postOpen: F.postOpen, yetiTax: sum(F.yetiTax), whiteTax: sum(F.whiteTax), carInsAll: F.carIns, travelAdj: F.travelAdj, bonusM: 1, yearEnd27: 101000, merit27: 133000, yuanta27: F.etf };
  const wrong = Object.keys(want).filter(k => JSON.stringify(base.D[k]) !== JSON.stringify(want[k]));
  if (wrong.length) throw new Error('讀進頁面的資料和假資料不同：' + wrong.map(k => `${k}=${JSON.stringify(base.D[k])}`).join('；'));
  const list = Array.from({ length: COUNT }, (_, k) => makeConfig(k)), tally = {}, fails = [], seen = {}, hit = k => { seen[k] = (seen[k] || 0) + 1; };
  for (let s = 0; s < list.length; s += 60) {
    const part = list.slice(s, s + 60), out = await pg.evaluate(runInPage, [part, KEYS]);
    part.forEach((c, j) => {
      const o = out[j], bad = verify(c, o, base, tally); if (bad.length) fails.push([c, bad]);
      const col = k => o.rows.some(a => a[KEYS.indexOf(k)] > 0);
      hit('車型 ' + c.car); hit('收入情境 ' + c.incMode); if (c.car !== 'YETI') { hit('去向 ' + c.dest); hit('大白 ' + (c.yetiMode === 'sell' ? '賣出' : '報廢')); hit(c.car === 'CQ335' || c.car === 'CQ375' ? '客貨車' : '小客車'); }
      if (o.use) for (const k of ['toEF', 'toLoan', 'toEtf', 'toCash']) if (o.use[k] > 0) hit('實際流向 ' + k);
      if (c.over.regular === 0) hit('生活費 0'); if (c.chk.raiseOn && c.num.raise > 0) hit('薪資成長'); if (c.chk.leaveOn && c.num.leavePay > 0) hit('不休假加班費'); if (c.car !== 'YETI' && c.num.pfMaint > 0) hit('大白保養不用再存'); if (c.num.rate <= 0.01) hit('利率極低'); if (c.car !== 'YETI' && c.over.downCash) hit('有頭期'); if (c.car !== 'YETI' && c.over.loanOverride) hit('指定貸款額');
      if (o.use && o.use.toLoan > 0 && o.paymentNow === 0) hit('一次還清'); if (c.chk.efMerge) hit('做法 B'); if (col('postEtf')) hit('郵局轉 009816'); if (col('draw')) hit('動用備用金'); if (col('etfSell')) hit('賣 009816'); if (col('etfBuy')) hit('年度買 009816'); if (col('penalty')) hit('違約金');
      if (o.rows.some(a => a[KEYS.indexOf('bal')] < -1)) hit('錢不夠（平衡金為負）');
    });
  }
  // 畫面上菜單的「實貸」也要等於獨立算的
  const menuBad = [];
  for (const c of list.filter(c => c.car !== 'YETI').slice(0, 20)) {
    const c2 = { ...c, over: {} }, got = await pg.evaluate(([c, fn, K]) => { new Function('return ' + fn)()([[c], K]); state.car = c.car; render(); const t = document.getElementById('menuBox').innerText.match(/實貸\s*([\d,]+)/); return t && Number(t[1].replace(/,/g, '')); }, [c2, runInPage.toString(), KEYS]);
    const bad = []; const X = base.X, n = c.num, q = c.chk, w = base.CARS.find(x => x.id === c.car).price - n.pfCarDisc + X.plateFee + n.pfIns1 + (q.proj9 ? X.proj9 - X.accFund : X.ext10) + (q.fskFree ? 0 : X.fsk) + X.rain + X.arch + (q.keyless ? X.keyless : 0) - n.pfYetiEnv - n.pfYetiRefund;
    (tally['菜單顯示的實貸'] = tally['菜單顯示的實貸'] || new Set()).add(c.k); if (got !== w) bad.push(`菜單顯示的實貸：頁面 ${got}，獨立算 ${w}`); if (bad.length) menuBad.push([c, bad]);
  }
  fails.push(...menuBad);
  const NEED = [...CAR_IDS.map(x => '車型 ' + x), ...DESTS.map(x => '去向 ' + x), ...MODES.map(x => '收入情境 ' + x), '大白 賣出', '大白 報廢', '客貨車', '小客車', '實際流向 toEF', '實際流向 toLoan', '實際流向 toEtf', '實際流向 toCash', '生活費 0', '薪資成長', '不休假加班費', '大白保養不用再存', '利率極低', '有頭期', '指定貸款額', '一次還清', '做法 B', '郵局轉 009816', '動用備用金', '賣 009816', '年度買 009816', '違約金', '錢不夠（平衡金為負）'];
  console.log('分支取樣次數：' + NEED.map(k => `${k} ${seen[k] || 0}`).join('、'));
  const few = NEED.filter(k => !(seen[k] >= 10)); if (few.length) { code = 1; console.log('✘ 取樣不足 10 組：' + few.join('、')); }
  if (errs.length) { code = 1; console.log('✘ 頁面錯誤：' + errs.slice(0, 3).join('；')); }
  if (fails.length) {
    code = 1; const kinds = {}; fails.forEach(([, bad]) => new Set(bad.map(t => t.replace(/^\d+-\d+ /, '').split('：')[0])).forEach(k => { kinds[k] = (kinds[k] || 0) + 1; }));
    console.log(`✘ ${fails.length}/${COUNT} 組對不上。各項組數：` + Object.entries(kinds).map(([k, v]) => `${k} ${v}`).join('、'));
    for (const [c, bad] of fails.slice(0, Number(process.env.ORACLE_SHOW || 3))) { console.log(`\n種子 ${c.seed}（第 ${c.k} 組）設定 ${JSON.stringify(c)}`); bad.slice(0, 6).forEach(t => console.log('   ' + t)); }
  } else console.log('各項驗證組數：' + Object.entries(tally).map(([k, v]) => `${k} ${v.size}`).join('、'));
  console.log(`${code ? '✘ 失敗' : '✔ 全部相符'}：${COUNT} 組 × ${MONTHS} 個月，種子 ${SEED}，${((Date.now() - t0) / 1000).toFixed(1)} 秒`);
} catch (e) { code = 1; console.log('✘ 執行失敗：' + (e.stack || e.message)); } finally { await b.close(); }
process.exit(code);
