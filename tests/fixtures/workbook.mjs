// 假的 2026 年家計簿試算表（金額全部虛構）。
// 只布置 App 會讀到的儲存格；月表上方摘要用簡化的「重算」模擬試算表公式：
//   各科目 現金＝支付方式為「現金」、刷卡＝其他（信用卡、一卡通）；
//   「一卡通儲值」不屬於任何科目，所以不進科目合計（依記帳規則：儲值只算轉帳）。
// 這是假設，不是試算表真正的公式；真實公式的行為只能請使用者在手機上確認。
import { rng } from '../helpers/gas.mjs';

export const CATS = ['奉獻', '食物', '教育', '油料', '娛樂', '其他'];
export const TRAVEL_FULL = '國旅專款(不扣日常預算)';
const FIRST = 16, LAST = 515;

// 模擬試算表的「預算≤可支配現金」自動刪減（簡化版，不是真正的公式）：
// 可支配現金＝基本額＋台銀第 37 列（信封調用）當月的值；計畫（第 7 列）超過時依序刪減：
// 教育 → 娛樂、其他刪到下限 → 食物刪到下限 → 食物、油料、娛樂、其他按比例再縮。奉獻不動。
function cutBudgets(plan, cash, floors) {
  const b = plan.slice(), total = () => b.reduce((s, x) => s + x, 0);
  let over = total() - cash;
  const take = (i, floor) => { if (over <= 0) return; const t = Math.min(over, Math.max(0, b[i] - floor)); b[i] -= t; over -= t; };
  take(2, 0); take(4, floors.娛樂); take(5, floors.其他); take(1, floors.食物);
  if (over > 0) {
    const idx = [1, 3, 4, 5], base = idx.reduce((s, i) => s + b[i], 0);
    if (base > 0) { const k = Math.min(1, over / base); idx.forEach(i => { b[i] = Math.round(b[i] * (1 - k)); }); }
  }
  return b;
}

function recalcMonth(sh) {
  const sum = (pred) => { let s = 0; for (let r = FIRST; r <= LAST; r++) { const amt = sh.val(r, 14); if (amt === '' || amt === null) continue; if (pred(sh.val(r, 12), sh.val(r, 16))) s += Number(amt) || 0; } return s; };
  let cash = 0, card = 0;
  CATS.forEach((c, i) => {
    const a = sum((cat, pay) => cat === c && pay === '現金'), b = sum((cat, pay) => cat === c && pay !== '現金');
    sh.set(9, 2 + i, a).set(10, 2 + i, b).set(11, 2 + i, a + b); cash += a; card += b;
  });
  const budget = CATS.reduce((s, c, i) => s + (Number(sh.val(8, 2 + i)) || 0), 0);
  sh.set(8, 8, budget).set(9, 8, cash).set(10, 8, card).set(11, 8, cash + card).set(12, 8, budget - cash - card);
  const tc = sum((cat, pay) => cat === TRAVEL_FULL && pay === '現金'), tk = sum((cat, pay) => cat === TRAVEL_FULL && pay !== '現金');
  sh.set(13, 14, tc).set(13, 15, tk).set(13, 13, tc + tk);
  const cardBill = sum((cat, pay) => pay !== '現金' && pay !== '一卡通');
  // N2＝1～22 日刷卡（入次月 6 日帳單）、P2＝23 日後刷卡（入下下月帳單）
  let early = 0, late = 0;
  for (let r = FIRST; r <= LAST; r++) { const amt = sh.val(r, 14), pay = sh.val(r, 16); if (amt === '' || pay === '現金' || pay === '一卡通' || !pay) continue; (+String(sh.val(r, 11)).slice(8, 10) <= 22 ? (early += Number(amt) || 0) : (late += Number(amt) || 0)); }
  sh.set(2, 14, early).set(2, 16, late);
  sh.set(2, 12, cardBill).set(3, 16, Math.max(0, cardBill - (Number(sh.val(4, 14)) || 0))).set(3, 18, 0);
}

/** 布置 2026 年假試算表。回傳方便測試用的資訊。 */
export function buildWorkbook2026(g, opt = {}) {
  const R = rng(opt.seed || 20261118);
  const book = g.book(2026);
  // 月表
  const months = opt.months || [9, 10, 11, 12];
  for (const m of months) {
    const sh = book.sheet('2026年' + m + '月');
    const budgets = opt.budgets || [3000, 12000, 2000, 3000, 2500, 3500];
    budgets.forEach((b, i) => sh.set(8, 2 + i, b));
    sh.set(4, 2, 30000).set(2, 5, 8000).set(4, 14, 0);
    if (opt.cut) {   // 開啟自動刪減模擬：第 7 列＝計畫，第 8 列由可支配現金算出
      budgets.forEach((b, i) => sh.set(7, 2 + i, b));
      sh.set(7, 8, budgets.reduce((s, x) => s + x, 0));
      book.readHooks.push((s, rg) => {
        if (s !== sh || rg.r > 14) return;
        const tw = book.getSheetByName('台銀帳戶(預扣及攤平)'), inc = book.getSheetByName('收入');
        // 收入表「其他收入」那格（第 9 列）也算進可支配現金；假試算表不算公式，這裡只認 App 寫的「=數字+數字」
        const incCell = inc ? inc.cell(9, 1 + m) : { v: '', f: '' }, incAdd = incCell.f ? incCell.f.slice(1).split('+').reduce((a, x) => a + (Number(x) || 0), 0) - (Number(incCell.v) || 0) : 0;
        const cash = opt.cut.base + (Number(tw && tw.val(37, 1 + m)) || 0) + incAdd;
        sh.set(4, 2, cash);
        cutBudgets(budgets, cash, opt.cut.floors || { 食物: 0, 娛樂: 0, 其他: 0 }).forEach((b, i) => sh.set(8, 2 + i, b));
      });
    }
    if (opt.ledger !== false && m <= 11) {
      const n = m === 11 ? 6 : 12, lastDay = m === 11 ? 17 : 28;
      for (let i = 0; i < n; i++) {
        const r = FIRST + i, d = R.int(1, lastDay);
        sh.set(r, 11, '2026-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0'))
          .set(r, 12, R.pick(['食物', '食物', '油料', '娛樂', '其他'])).set(r, 13, R.pick(['午餐', '全聯', '加油', '早餐', '停車']))
          .set(r, 14, R.int(30, 900)).set(r, 16, R.pick(['現金', '現金', '聯邦信用卡'])).set(r, 17, '');
      }
    }
    book.readHooks.push((s, rg) => { if (s === sh && rg.r <= 14) recalcMonth(sh); });
  }
  // 選單
  const menu = book.sheet('選單');
  [['午餐', '食物'], ['全聯', '食物'], ['早餐', '食物'], ['加油', '油料'], ['電影', '娛樂'], ['停車', '其他'], ['主日奉獻', '奉獻'], ['書', '教育']]
    .forEach((x, i) => menu.set(2 + i, 1, x[0]).set(2 + i, 2, x[1]));
  ['現金', '聯邦信用卡'].forEach((p, i) => menu.set(2 + i, 3, p));
  // 台銀預扣表：計畫（付款）在 B:M，預存分配在 Q:AB（列號 −6）
  const tw = book.sheet('台銀帳戶(預扣及攤平)');
  const PREPAID = g.get('PREPAID')[2026][0];
  PREPAID.items.forEach(([row, , months, ]) => {
    const amt = R.int(5, 60) * 100;
    for (let m = 1; m <= 12; m++) {
      if (months.indexOf(m) >= 0) tw.set(row, 1 + m, amt);
      tw.set(row - 6, 16 + m, Math.ceil(amt * months.length / 12 / 100) * 100 + 200);   // 每月多存一點，信封才有可調用的餘額
    }
    tw.set(row, 1, PREPAID.items.find(x => x[0] === row)[1]);
    tw.set(row - 6, 16, PREPAID.items.find(x => x[0] === row)[1]);   // 右側預留表的標題（P 欄）
  });
  for (let m = 1; m <= 12; m++) { tw.set(4, 16 + m, m + '月'); tw.set(37, 1 + m, 0); }   // Q4:AB4 是月份標題
  // 版面照真實試算表：B4:M4「本月預扣存入」＝右側預留合計（twExtra：多存、沒分配到信封的錢），B7:M7 累計結餘＝存入 − 支出（第 11～37 列）
  const twExtra = [];
  const recalcTw = () => {
    let bal = 0;
    for (let m = 1; m <= 12; m++) {
      let dep = Number(twExtra[m - 1]) || 0, out = 0;
      for (let r = 5; r <= 29; r++) dep += Number(tw.val(r, 16 + m)) || 0;
      for (let r = 11; r <= 37; r++) out += Number(tw.val(r, 1 + m)) || 0;
      bal += dep - out; tw.set(4, 1 + m, dep); tw.set(7, 1 + m, bal);
    }
  };
  book.readHooks.push((s, rg) => { if (s === tw && rg.r <= 7) recalcTw(); });
  book.afterWrite = s => { if (s === tw) recalcTw(); };   // App 寫入後立刻重算，和真的試算表一樣（直接比對格子時不會拿到舊值）
  recalcTw();
  buildCardSheets(g);
  // 其他會被讀到的表
  // 收入表：版面照 2026 真實試算表（A 欄標題、第 2 列總計、B:M＝1～12 月），金額虛構
  const inc = book.sheet('收入');
  [[3, '月份'], [4, '薪資'], [5, '年終獎金'], [6, '考績獎金'], [7, '不休假獎金'], [8, '股息收入'], [9, '其他收入（獎金、補助等）'], [10, '上年度結餘']].forEach(([r, t]) => inc.set(r, 1, t));
  for (let m = 1; m <= 12; m++) inc.set(4, 1 + m, 50000);
  inc.put(9, 11, { v: 900, f: '=400+500' }); inc.put(9, 12, { v: 300, f: '=300' });   // 10 月、11 月已有使用者手動輸入的公式
  inc.notes.set('9,12', '代墊款 300');
  book.sheet('總表'); book.sheet('滿月記帳'); book.sheet('永豐銀行準備金定期定額'); book.sheet('郵局優存帳戶');
  // 一卡通、試算表升級旗標（ensureSchema2_ 只跑一次；測試裡視為已升級）
  g.props.set('SCHEMA2_2026', '2026-11-01 00:00');
  if (opt.ecard !== false) g.props.set('ECARD', JSON.stringify({ bal: 320, date: '2026-11-01', seen: [] }));
  return { book, tw, twExtra, month: m => book.getSheetByName('2026年' + m + '月') };
}

// 「卡費」表：版面（標題文字、列的相對位置）照真實試算表；訂閱名稱與金額都是編的，扣款月份配合測試需要排，斷言要從這裡算
export const SUBS_2026 = [['影音A', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 100]], ['影音B', Array(12).fill(500)], ['雲端C', Array(12).fill(200)],
  ['停用D', Array(12).fill(0)], ['工具E', [0, 0, 0, 0, 700, 0, 0, 0, 0, 0, 0, 0]], ['AI F', Array(12).fill(800)]];
export const SUBS_2027 = [['影音B', Array(12).fill(500)], ['雲端C', Array(12).fill(200)], ['AI F', Array(12).fill(800)],
  ['電視G', [0, 0, 0, 900, 0, 0, 0, 900, 0, 0, 0, 0]], ['購物 分期（3期）', [1500, 1500, 1500, 0, 0, 0, 0, 0, 0, 0, 0, 0]]];
export function buildCardSheets(g) {
  const a = g.book(2026).sheet('卡費');
  a.set(1, 1, '注意事項').set(4, 1, '前期帳單金額').set(5, 1, '聯邦預留繳款').set(6, 1, '月份');
  for (let m = 1; m <= 12; m++) { a.set(6, 1 + m, m + '月'); a.put(5, 1 + m, { v: 0, f: '=SUM(' + 'BCDEFGHIJKLM'[m - 1] + '7:' + 'BCDEFGHIJKLM'[m - 1] + String(8 + SUBS_2026.length) + ')' }); }
  SUBS_2026.forEach(([n, v], i) => { const r = 7 + i; a.set(r, 1, n); v.forEach((x, k) => { if (x) a.set(r, 2 + k, x); }); a.put(r, 14, { v: 0, f: '=SUM(B' + r + ':M' + r + ')' }); });
  const r0 = 7 + SUBS_2026.length;
  a.set(r0, 1, '非固定消費').set(r0 + 1, 1, '還款').set(r0 + 3, 1, '剩餘欠款');
  const b = g.book(2027).sheet('卡費');
  b.set(1, 1, '【聯邦信用卡帳單與各月刷卡自動連動總表】').set(3, 1, '項目 / 月份').set(4, 1, '① 聯邦固定數位訂閱小計(月初預扣)');
  SUBS_2027.forEach(([n, v], i) => { const r = 5 + i; b.set(r, 1, (i === SUBS_2027.length - 1 ? '   └─ ' : '   ├─ ') + n); v.forEach((x, k) => b.set(r, 2 + k, x)); b.put(r, 14, { v: 0, f: '=SUM(B' + r + ':M' + r + ')' }); });
  const r1 = 5 + SUBS_2027.length;
  b.set(r1, 1, '【自動連動：各月非固定刷卡與22日結帳分流】').set(r1 + 1, 1, '② 本月6日實際出帳應繳之非固定刷卡').set(r1 + 2, 1, '★ 本月6日聯邦卡應繳帳單總額 (①+②)');
  for (let m = 1; m <= 12; m++) b.set(r1 + 2, 1 + m, 10000 + m);   // 帳單總額：用來確認插入列後仍讀得到
  return { a, b };
}

// 2027 年假試算表用到的固定金額：全部是編的整千數。測試的斷言要從這裡算，不要另外寫死數字
// （repo 是公開的；事故：這裡和測試曾經沿用真實試算表的數字）。
export const FAKE_2027 = {
  salary: 60000,                              // 月表 B1 薪資合計
  twTotal: 22000,                             // 月表 D2 轉台銀的合計（含房貸）
  loan: 18000,                                // 台銀表的房貸
  travelPayout: 24000,                        // 國旅專款 8 月撥出（＝1～8 月攤提的合計）
  travelAlloc: m => (m <= 8 ? 3000 : 1000),   // 國旅專款每月攤提（9～12 月是預存明年的）
  efDeposit: 40000,                           // 2 月存入緊急備用金
};

// 2027 年假試算表（生活備用信封用）：版面照真實試算表（永豐表第 10～32 列支出、+25 列預存、
// 第 5 列支出公式、第 66 列調用；收入第 8 列、總表第 7 列、各月表 G7「其他」預算），金額全部虛構。
// 「其他」預算一半月份是數字、一半是公式（真實的 2 月是公式）。月表摘要只放 App 會讀的格子，不模擬公式計算。
export function buildWorkbook2027(g, R) {
  const book = g.book(2027), COLS = 'BCDEFGHIJKLM', TOPC = 'CDEFGHIJKLMN';
  const yf = book.sheet('永豐銀行準備金定期定額'), inc = book.sheet('收入'), top = book.sheet('總表');
  const P = g.get('PREPAID')[2027][1];
  P.items.forEach(([row, name, months]) => {
    const amt = R.int(5, 60) * 100;
    yf.set(row, 1, name);
    for (let m = 1; m <= 12; m++) {
      if (months.indexOf(m) >= 0) yf.set(row, 1 + m, amt);
      yf.set(row + 25, 1 + m, Math.ceil(amt * months.length / 12 / 100) * 100 + 200);
    }
  });
  yf.set(66, 1, '【調用】信封臨時調用到日常戶');
  // 國旅專款：第 61 列 8 月撥出；第 70 列每月攤提（1～8 月存今年的、9～12 月預存明年的）
  yf.set(61, 1, '【專款】旅遊專款撥出（8月國旅，與0050分開）').set(70, 1, '【專款】國旅專款攤提');
  for (let m = 1; m <= 12; m++) { yf.set(61, 1 + m, m === 8 ? FAKE_2027.travelPayout : 0); yf.set(70, 1 + m, FAKE_2027.travelAlloc(m)); }
  for (let i = 0; i < 12; i++) {
    const c = COLS[i], tc = TOPC[i];
    yf.set(66, 2 + i, 0).set(65, 2 + i, 50000).set(6, 2 + i, 80000);
    yf.put(5, 2 + i, { v: 0, f: '=SUM(' + c + '10:' + c + '33)+' + c + '59+' + c + '61+' + c + '66' });
    inc.put(8, 2 + i, { v: 0, f: "='2027年" + (i + 1) + "月'!B3+'永豐銀行準備金定期定額'!" + c + "66+'台銀帳戶_預扣及攤平'!" + c + '14' });
    if (R.bool()) top.set(7, 3 + i, R.int(150, 250) * 100); else top.put(7, 3 + i, { v: 0, f: '=500+MAX(0,50000-' + "'選單'!H12)" });
    const sh = book.sheet('2027年' + (i + 1) + '月');
    const budgets = [R.int(70, 95) * 100, R.int(90, 130) * 100, R.int(0, 8) * 100, R.int(20, 40) * 100, R.int(10, 40) * 100, R.int(50, 90) * 100];
    budgets.forEach((b, k) => sh.set(7, 2 + k, b).set(8, 2 + k, b));
    if (R.bool()) sh.put(7, 7, { v: budgets[5], f: "=2000+'過年花費'!G11" });
    sh.set(8, 8, budgets.reduce((a, b) => a + b, 0)).set(12, 8, 1000).set(4, 2, 30000);
    top.set(1, 1, '總表');
  }
  // 總表第 10 列（2 月存緊急備用金）、第 18 列（累計＝上月＋存入－永豐第 69 列動用；假實作不算公式，讀取時用 hook 模擬）
  const efRow = () => { let c = 0; return Array.from({ length: 12 }, (_, i) => (c += (Number(top.val(10, 3 + i)) || 0) - (Number(yf.val(69, 2 + i)) || 0))); };
  for (let i = 0; i < 12; i++) {
    if (i === 1) top.put(10, 3 + i, { v: FAKE_2027.efDeposit, f: "=100000-'選單'!H9" }); else top.set(10, 3 + i, 0);
    top.put(18, 3 + i, { v: 0, f: i === 0 ? '=C10' : '=' + TOPC[i - 1] + '18+' + TOPC[i] + '10' });
  }
  efRow().forEach((v, i) => top.put(18, 3 + i, { v, f: top.cell(18, 3 + i).f }));
  book.readHooks.push(s => { if (s === top) efRow().forEach((v, i) => top.put(18, 3 + i, { v, f: top.cell(18, 3 + i).f })); });
  const tw = book.sheet('台銀帳戶_預扣及攤平');
  for (let m = 1; m <= 12; m++) { tw.set(7, 1 + m, FAKE_2027.loan); tw.set(11, 1 + m, FAKE_2027.loan); tw.set(5, 1 + m, 3000); tw.set(14, 1 + m, 0); }
  tw.set(6, 1, '【實際支出明細】').set(7, 1, '房貸').set(10, 1, '【每月標準預扣平攤表】').set(11, 1, '房貸');
  g.props.set('SCHEMA2_2027', '2026-11-01 00:00');
  // 郵局優存帳戶：版面照真實試算表（第 3 列月份、第 4～7 列結餘與存入），金額虛構
  const post = book.sheet('郵局優存帳戶');
  post.set(1, 1, '【某說明】').set(3, 1, '月份').set(4, 1, '上期結餘').set(5, 1, '(+) 本期存入').set(6, 1, '(-) 本期支出').set(7, 1, '(=) 期末累計結餘');
  for (let m = 1; m <= 12; m++) post.set(3, 1 + m, m + '月').set(4, 1 + m, 1000 * m).set(5, 1 + m, 1000).set(6, 1 + m, 0).set(7, 1 + m, 1000 * (m + 1));
  return { book, yf, inc, top, month: m => book.getSheetByName('2027年' + m + '月') };
}
