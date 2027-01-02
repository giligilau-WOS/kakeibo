/******************************************************************
 * 家計簿 App — 單一檔案版
 * 只要這一個 .gs 檔，不需要另外建立 Index HTML 檔。
 * 資料來源：Google 雲端上的年度家計簿試算表
 * 功能：記帳、今日看板、圖表、紀錄、滿月盤點、iPhone 捷徑 API
 ******************************************************************/

// ===== 1. 設定（第一次使用請填這裡）=====
const CONFIG = {
  // 各年度試算表的 ID（網址 /d/ 和 /edit 中間那一長串）
  files: {
    2026: '1tWZZFbAPQFo4cLdhJERZOyo9YAb1WrDMTttPH3iof0Q',
    2027: '14xirGoqVaL3cJqS5XeLV4CAYODZJzoNPicZUKDdRnJE'
  },
  // （選填）舊格式的年度，只用來畫「去年同期」曲線。2025 年是每日表格式。
  oldGridFiles: {
    2025: '14Lm0d28aZ4NJL3jSswkTluh-H5n45jbCIWUGEoGhyRQ'
  },
  emergencyTarget: 150000,   // 緊急備用金目標
  flagRatio: 1.8,            // 高於同項目近 3 個月平均幾倍要標示檢討
  ledgerFirst: 16,
  ledgerLast: 515,           // 每月最多 500 筆
  cardLabel: '聯邦信用卡',   // 寫入試算表時「信用卡」使用的名稱
  // 發薪日分配的特殊調整：某個月的卡費已由台銀直接代繳一部分時，在這裡記代繳金額（例：{ "2026-11": { cardPaidByTW: 金額 } }）
  allocAdjust: {},
  timezone: 'Asia/Taipei'
};

// 後端版本：每次修改這個檔案都要更新（tools/check.mjs 會檢查）。
// 前端 index.html 的 NEED_BACKEND 若比這個新，App 會提醒「後端還沒部署新版本」。
const BACKEND_VERSION = '2027.01.02-1800';

// 各年度檔案的差異（儲存格位置）
const PROFILE = {
  2026: {
    emergency: null,
    pool: null,
    check: null,
    cardDue: { type: 'month', cell: 'E2' },
    monthly: {
      type: 'old', firstCol: 4, totalRow: 12, incomeRow: 19, expenseRow: 40, netRow: 60,
      accounts: [
        { key: 'post', label: '郵局日常戶', row: 4, kind: '活存' },
        { key: 'pp', label: '郵局公教優存', row: 5, kind: '定存' },
        { key: 'tw', label: '台灣銀行（B帳戶＋房貸帳戶）', row: 6, kind: '活存' },
        { key: 'sino', label: '永豐金', row: 7, kind: '活存' },
        { key: 'yuanta', label: '元大銀行交割戶', row: 8, kind: '活存' },
        { key: 'etf', label: '股票／ETF 市值', row: 9, kind: '投資' },
        { key: 'gold', label: '黃金（台灣銀行）', row: 10, kind: '投資' },
        { key: 'ins', label: '儲蓄險（解約金）', row: 11, kind: '保險' }
      ]
    }
  },
  2027: {
    emergency: { sheet: '總表', row: 18, firstCol: 3 },
    pool: { sheet: '永豐銀行準備金定期定額', row: 64, firstCol: 2 },
    check: { sheet: '總表', row: 50, firstCol: 3 },
    // label：用 A 欄標題找列（在上方插入訂閱列也不會讀錯）；找不到才用 row
    cardDue: { type: 'sheet', sheet: '卡費', label: '★ 本月6日聯邦卡應繳帳單總額', row: 16, firstCol: 2 },
    monthly: {
      type: 'new', firstCol: 6, totalRow: 14, changeRow: 15, incomeRow: 21, expenseRow: 33, netRow: 39,
      accounts: [
        { key: 'post', label: '郵局日常戶', row: 4, inputRow: 45, kind: '活存' },
        { key: 'pp', label: '郵局公教優存', row: 5, inputRow: 46, kind: '定存' },
        { key: 'tw', label: '台銀預扣戶', row: 6, inputRow: 47, kind: '活存' },
        { key: 'sino', label: '永豐活存（稅保＋日常平衡金）', row: 7, inputRow: 48, kind: '活存' },
        { key: 'fd', label: '永豐定存（緊急備用金）', row: 8, inputRow: 49, kind: '定存' },
        { key: 'yuanta', label: '元大交割戶', row: 9, inputRow: 50, kind: '活存' },
        { key: 'etf', label: '股票／ETF 市值', row: 10, kind: '投資' },
        { key: 'ins', label: '儲蓄險（解約金）', row: 11, kind: '保險' },
        { key: 'other', label: '其他資產', row: 12, kind: '其他' },
        { key: 'home', label: '自宅（頭期款＋已還本金）', row: 13, kind: '不動產' }
      ]
    }
  }
};

const CATS = ['奉獻', '食物', '教育', '油料', '娛樂', '其他'];
const TRAVEL_FULL = '國旅專款(不扣日常預算)';

// 財務經文（和合本）。可自行增減。
const VERSES = [
  ['你要詳細知道你羊群的景況，留心料理你的牛群。', '箴言 27:23'],
  ['智慧人家中積蓄寶物膏油；愚昧人隨得來隨吞下。', '箴言 21:20'],
  ['殷勤籌劃的，足致豐裕；行事急躁的，都必缺乏。', '箴言 21:5'],
  ['不勞而得之財必然消耗；勤勞積蓄的，必見加增。', '箴言 13:11'],
  ['富戶管轄窮人；欠債的是債主的僕人。', '箴言 22:7'],
  ['你要以財物和一切初熟的土產尊榮耶和華。', '箴言 3:9'],
  ['人在最小的事上忠心，在大事上也忠心；在最小的事上不義，在大事上也不義。', '路加福音 16:10'],
  ['你們哪一個要蓋一座樓，不先坐下算計花費，能蓋成不能呢？', '路加福音 14:28'],
  ['我並不是因缺乏說這話；我無論在甚麼景況都可以知足，這是我已經學會了。', '腓立比書 4:11'],
  ['我的神必照他榮耀的豐富，在基督耶穌裏，使你們一切所需用的都充足。', '腓立比書 4:19'],
  ['你們存心不可貪愛錢財，要以自己所有的為足；因為主曾說：我總不撇下你，也不丟棄你。', '希伯來書 13:5'],
  ['然而，敬虔加上知足的心便是大利了。', '提摩太前書 6:6'],
  ['因為你的財寶在哪裏，你的心也在那裏。', '馬太福音 6:21'],
  ['你們要先求他的國和他的義，這些東西都要加給你們了。', '馬太福音 6:33'],
  ['貪愛銀子的，不因得銀子知足；貪愛豐富的，也不因得利益知足。這也是虛空。', '傳道書 5:10'],
  ['各人要隨本心所酌定的，不要作難，不要勉強，因為捐得樂意的人是神所喜愛的。', '哥林多後書 9:7']
];
const TITHE_VERSE = ['萬軍之耶和華說：你們要將當納的十分之一全然送入倉庫，使我家有糧，以此試試我，是否為你們敞開天上的窗戶，傾福與你們，甚至無處可容。', '瑪拉基書 3:10'];

// ===== 2. 第一次設定：產生密碼 =====
function setup() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('TOKEN');
  if (!token) {
    token = Utilities.getUuid().replace(/-/g, '').slice(0, 20);
    props.setProperty('TOKEN', token);
  }
  Logger.log('你的 App 密碼（k）是：' + token);
  Logger.log('部署後的網址請加上 ?k=' + token + ' 使用');
  return token;
}

function checkToken_(k) {
  const t = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!t || String(k || '') !== t) throw new Error('密碼錯誤或尚未執行 setup()');
}

// ===== 3. 網頁與捷徑入口 =====
function doGet(e) {
  const p = (e && e.parameter) || {};
  try {
    checkToken_(p.k);
  } catch (err) {
    return ContentService.createTextOutput('未授權：網址缺少正確的 k 參數。');
  }
  if (p.action) return handleShortcut_(p);
  if (p.api) return jsonOut_(function () { return api(p.k, p.api, p.args ? JSON.parse(p.args) : {}); });
  // 舊的 Apps Script 網頁版已移除（2026-12，使用者只用 GitHub 版）；直接打開這個網址只顯示提示。iPhone 捷徑的 ?action= 與 ?api= 照常
  return ContentService.createTextOutput('家計簿請改用 GitHub 版 App：' + APP_URL + '\n（這個網址只給 iPhone 捷徑用：?action=add／summary／check）');
}
const APP_URL = 'https://giligilau-wos.github.io/kakeibo/';

// 獨立網頁版（放在 GitHub Pages 等處）用的 JSON 入口
function doPost(e) {
  let body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return jsonOut_(function () { throw new Error('請求格式錯誤（內容不是 JSON）｜原文：' + (err && err.message ? err.message : err)); }); }   // 不回傳請求內容：裡面可能有密碼
  return jsonOut_(function () { return api(body.k, body.method, body.args || {}); });
}
function jsonOut_(fn) {
  let out;
  try { out = { ok: true, data: fn() }; } catch (err) { out = { ok: false, error: String(err && err.message ? err.message : err) }; try { console.error(err && err.stack ? err.stack : err); } catch (x) {} }   // 寫進執行紀錄方便查
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function handleShortcut_(p) {
  let msg;
  if (p.action === 'add') {
    const r = addEntry_({
      date: p.date || todayStr_(), cat: p.cat, item: p.item,
      amount: p.amt, pay: p.pay || '現金', note: p.note || ''
    });
    msg = r.message;
  } else if (p.action === 'summary') {
    const d = getDashboard_(todayStr_());
    msg = '本月還能花 $' + fmt_(d.left) + '｜今天可用 $' + fmt_(d.perDay);
    if (d.tips.length) msg += '\n' + d.tips[0].text;
  } else if (p.action === 'check') {
    msg = dailyCheck_();
  } else {
    msg = '未知的動作';
  }
  return ContentService.createTextOutput(msg);
}

// 網頁呼叫的統一入口
function api(k, method, args) {
  checkToken_(k);
  args = args || {};
  const useRid = args.rid && RID_METHODS[method];
  if (useRid && !/^[A-Za-z0-9_-]{1,40}$/.test(String(args.rid))) throw new Error('請求編號格式不正確（只能是英數字、-、_，最多 40 字）：' + String(args.rid).slice(0, 40));
  const run = function () { return useRid ? onceByRid_(String(args.rid), method, args) : route_(method, args); };
  if (!WRITE_METHODS[method]) return run();
  const lk = scriptLock_(20000);   // 寫入一律排隊：兩個請求同時改同一張表、同一個 rid 同時進來都不會出錯
  try { return run(); } finally { lk.releaseLock(); }
}
// 會寫入試算表或設定值的 method（selfUpdate 有自己的鎖、會跑比較久，不放進來）
const WRITE_METHODS = { moveToCard: true, saveSub: true, undoSub: true, undoAdd: true, add: true, update: true, delete: true, saveMonthly: true, circle: true, cardPrepay: true,
  allocDone: true, allocItem: true, debtDone: true, remindDone: true, remindAmt: true, payPrepaid: true, deleteLog: true, transfer: true,
  setBill: true, matchBill: true, ignoreInvoice: true, setClose: true, borrow: true, repay: true, borrowDefer: true, borrowForgive: true,
  lifePay: true, addIncome: true, lifeSetup: true, lifeUndo: true, efSetup: true, efUndo: true, efUse: true, efRepay: true, setEcard: true,
  carProfile: true, carPresetSave: true, carPresetDelete: true, carPresetActive: true };
// 可重入的指令碼鎖：已經拿著鎖時直接通過（Apps Script 的鎖在同一次執行裡重複取得會不會卡住，文件沒有保證），只有最外層真的放鎖
var _lockDepth = 0;
function scriptLock_(ms) {
  if (_lockDepth > 0) { _lockDepth++; return { releaseLock: function () { _lockDepth--; } }; }
  const lock = LockService.getScriptLock();
  try { lock.waitLock(ms); } catch (e) { throw new Error('後端忙碌中（有其他寫入正在進行），請稍後再試｜原文：' + (e && e.message ? e.message : e)); }
  _lockDepth = 1;
  return { releaseLock: function () { _lockDepth = 0; lock.releaseLock(); } };
}
// ---- 防止重送重複記帳：前端每筆記帳／繳費都帶一個請求編號 rid ----
// 情境：試算表已經寫入，但手機沒收到回應（逾時），App 放進離線佇列再送一次。
// 同一個 rid 第二次送來時直接略過，不再寫入。最近 200 個 rid 存在 Script Properties。
const RID_METHODS = { add: true, moveToCard: true, update: true, delete: true, deleteLog: true, repay: true, borrow: true, borrowDefer: true, borrowForgive: true, transfer: true, setBill: true, payPrepaid: true, saveSub: true, undoSub: true, undoAdd: true, lifePay: true, efUse: true, efRepay: true, addIncome: true, circle: true, cardPrepay: true, carPresetSave: true };   // 另存情境重送不能變兩組   // 圈存是「加上」金額：重送只能算一次
const RID_KEEP = 200, RID_MAX_BYTES = 8000;
function ridMap_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('RIDS') || '{}'); } catch (e) { return {}; } }
function ridSave_(map) {
  const keys = Object.keys(map).sort(function (a, b) { return map[a] - map[b]; });
  keys.slice(0, Math.max(0, keys.length - RID_KEEP)).forEach(function (x) { delete map[x]; });
  let json = JSON.stringify(map), i = Math.max(0, keys.length - RID_KEEP);
  while (unescape(encodeURIComponent(json)).length > RID_MAX_BYTES && i < keys.length) { delete map[keys[i++]]; json = JSON.stringify(map); }   // 從最舊的刪
  PropertiesService.getScriptProperties().setProperty('RIDS', json);
}
function onceByRid_(rid, method, args) {
  const lock = scriptLock_(10000);
  try {
    const map = ridMap_();
    if (map[rid]) {
      const d = parseDate_(String(args.date || todayStr_()).slice(0, 10));
      return { ok: true, duplicate: true, message: '這筆已經記過了，重送的請求已略過', left: safe_(function () { return readTop_(d.y, d.m).left; }) };
    }
    map[rid] = Date.now(); ridSave_(map);            // 先占位，避免原本的請求還在跑時重送又進來
  } finally { lock.releaseLock(); }
  try { return route_(method, args); }
  catch (e) {                                          // 沒寫成功：放掉 rid，之後可以重送
    const lock2 = scriptLock_(10000);
    try { const map = ridMap_(); delete map[rid]; ridSave_(map); } finally { lock2.releaseLock(); }
    throw e;
  }
}
function route_(method, args) {
  switch (method) {
    case 'form': return getFormData_();
    case 'init': return { form: getFormData_(), dashboard: getDashboard_(todayStr_()), backend: BACKEND_VERSION };
    case 'refresh': bumpVer_(); return { form: getFormData_(), dashboard: getDashboard_(todayStr_()), backend: BACKEND_VERSION };
    case 'version': return { backend: BACKEND_VERSION };
    case 'selfUpdate': return selfUpdate_({});
    case 'subs': return getSubs_(+args.y, +args.m);
    case 'saveSub': return saveSub_(args);
    case 'undoSub': return undoSub_(args);
    case 'undoAdd': return undoAdd_(args);
    case 'add': return addEntry_(args);
    case 'update': return updateEntry_(args);
    case 'delete': return deleteEntry_(args);
    case 'moveToCard': return moveToCard_(args);
    case 'dashboard': return getDashboard_(args.date || todayStr_());
    case 'month': return getMonth_(args.y, args.m);
    case 'category': return getCategory_(args.y, args.m, args.cat);
    case 'records': return getRecords_(args.y, args.m);
    case 'monthly': return getMonthly_(args.y, args.m);
    case 'saveMonthly': return saveMonthly_(args);
    case 'circle': return setCircled_(args.y, args.m, args.amount);
    case 'trend': return getTrend_(args.y, args.m);
    case 'catMore': return getCategoryMore_(args.y, args.m, args.cat);
    case 'allocDone': return setAllocDone_(args.y, args.m, args.done !== false);
    case 'allocItem': return setAllocItem_(args);
    case 'debtDone': return setDebtDone_(args.y, args.row);
    case 'remindDone': return setRemindDone_(args);
    case 'remindAmt': return setRemindAmt_(args);
    case 'prepaid': return getPrepaid_(args.y, args.m);
    case 'payPrepaid': return recordPrepaid_(args);
    case 'deleteLog': return deleteLog_(args.y, args.row, args);
    case 'transfer': return transferBudget_(args);
    case 'transfers': return transfersFor_(+args.y, +args.m);
    case 'bill': return getBill_(args.y, args.m);
    case 'cardPrepay': return recordCardPrepay_(args);
    case 'setBill': return setBill_(args);
    case 'findAmount': return findAmount_(args);
    case 'matchBill': return matchBill_(args);
    case 'invoices': return importInvoices_(args);
    case 'ignoreInvoice': return ignoreInvoice_(args);
    case 'close': return getClose_(args.y, args.m);
    case 'setClose': return setClose_(args);
    case 'planBase': return getPlanBase_(args.y);
    case 'envelopes': return getEnvelopes_(args.y, args.m);
    case 'borrow': return borrowEnvelope_(args);
    case 'repay': return repayBorrow_(args);
    case 'borrowDefer': return deferBorrow_(args);
    case 'borrowForgive': return forgiveBorrow_(args);
    case 'lifePay': return lifePay_(args);
    case 'addIncome': return addIncome_(args);
    case 'incomes': return getIncomes_(+args.y, +args.m);
    case 'logs': return getMonthLogs_(+args.y, +args.m);
    case 'lifeSetup': return setupLife_(+args.y, args.monthly);
    case 'lifeUndo': return undoLife_(+args.y);
    case 'efSetup': return setupEf_(+args.y);
    case 'efUndo': return undoEf_(+args.y);
    case 'efUse': return efUse_(args);
    case 'efRepay': return efRepay_(args);
    case 'ecard': return { balance: ecardBalance_(), state: ecardState_() };
    case 'setEcard': return setEcard_(args);
    case 'tax': return getTax_(args.y);
    case 'goals': return getGoals_(args.y, args.m);
    case 'carData': return getCarData_();
    case 'carProfile': return saveCarProfile_(args);
    case 'carPresetSave': return saveCarPreset_(args);
    case 'carPresetDelete': return deleteCarPreset_(args);
    case 'carPresetActive': return setCarPresetActive_(args);
    default: throw new Error('未知的功能：' + method);
  }
}

// ===== 4. 共用工具 =====
const _ssCache = {};
function ss_(y) {
  const id = CONFIG.files[y];
  if (!id || id.indexOf('請貼上') === 0) return null;
  if (!_ssCache[y]) _ssCache[y] = SpreadsheetApp.openById(id);
  return _ssCache[y];
}
function monthSheet_(y, m) {
  const s = ss_(y);
  if (!s) throw new Error(y + ' 年的試算表尚未設定');
  const sh = s.getSheetByName(y + '年' + m + '月');
  if (!sh) throw new Error('找不到工作表：' + y + '年' + m + '月');
  return sh;
}
function addDaysStr_(s, k) { const p = parseDate_(s), d = new Date(p.y, p.m - 1, p.d + k); return Utilities.formatDate(d, CONFIG.timezone, 'yyyy-MM-dd'); }
function todayStr_() { return Utilities.formatDate(new Date(), CONFIG.timezone, 'yyyy-MM-dd'); }
function parseDate_(s) { const a = String(s).split('-'); return { y: +a[0], m: +a[1], d: +a[2] }; }
function daysIn_(y, m) { return new Date(y, m, 0).getDate(); }
function num_(v) { const n = Number(v); return isFinite(n) ? n : 0; }
function fmt_(n) { return Math.round(num_(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
function isTopup_(r) { return r.cat === ECARD_TOPUP_CAT; }   // 一卡通儲值＝轉帳，不是花費
function catFull_(c) { return c === '國旅' ? TRAVEL_FULL : c; }
function catShort_(c) { return c === TRAVEL_FULL ? '國旅' : c; }
// 前端的付款方式 → 寫進試算表的名稱（新增與編輯共用）
function payFull_(p, cat) { return p === ECARD_PAY ? ECARD_PAY : ((p === '信用卡' || p === CONFIG.cardLabel || cat === ECARD_TOPUP_CAT) ? CONFIG.cardLabel : '現金'); }
function payShort_(p) { return p === '現金' ? '現金' : (p === ECARD_PAY ? ECARD_PAY : '信用卡'); }
function prevMonth_(y, m) { return m === 1 ? { y: y - 1, m: 12 } : { y: y, m: m - 1 }; }
function nextMonth_(y, m) { return m === 12 ? { y: y + 1, m: 1 } : { y: y, m: m + 1 }; }
function dateText_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, CONFIG.timezone, 'yyyy-MM-dd');
  return String(v || '').trim();
}

// ===== 4-1. 加速：同一次請求內記憶 + 跨請求暫存（CacheService）=====
const _memo = {};
let _ver = null;
function dataVer_() {
  if (_ver === null) _ver = PropertiesService.getScriptProperties().getProperty('DATA_VER') || '1';
  return _ver;
}
function bumpVer_() {
  const prev = Number(dataVer_()) || 0;
  _ver = String(Math.max(Date.now(), prev + 1));   // 一定要遞增，避免同一毫秒內讀到舊暫存
  PropertiesService.getScriptProperties().setProperty('DATA_VER', _ver);
  Object.keys(_memo).forEach(function (k) { delete _memo[k]; });
}
// ttl 秒；本月與未來月份短一點，過去月份長一點
function ttlFor_(y, m) {
  const t = parseDate_(todayStr_());
  return (y > t.y || (y === t.y && m >= t.m)) ? 120 : 1800;
}
function cached_(key, ttl, fn) {
  if (key in _memo) return _memo[key];
  const ck = 'v' + dataVer_() + ':' + key;
  let cache = null;
  try { cache = CacheService.getScriptCache(); } catch (e) { cache = null; }
  if (cache) {
    const hit = cache.get(ck);
    if (hit) { try { _memo[key] = JSON.parse(hit); return _memo[key]; } catch (e) {} }
  }
  const fails0 = _safeFails;
  const val = fn();
  _memo[key] = val;
  // 計算途中有 safe_ 吞錯（例如讀 App紀錄 時 Google 暫時出錯）：這次照常回傳，但不寫進快取，避免把缺漏調用／調撥的數字快取好幾分鐘
  if (cache && val !== undefined && _safeFails === fails0) {
    try { const s = JSON.stringify(val); if (s.length < 95000) cache.put(ck, s, ttl); } catch (e) {}
  }
  return val;
}

// 讀取一個月的流水帳
function readLedger_(y, m) {
  if (!ss_(y)) return [];
  return cached_('L' + y + '-' + m, ttlFor_(y, m), function () { return readLedgerRaw_(y, m); });
}
function readLedgerRaw_(y, m) {
  const sh = monthSheet_(y, m);
  const n = CONFIG.ledgerLast - CONFIG.ledgerFirst + 1;
  const vals = sh.getRange(CONFIG.ledgerFirst, 11, n, 7).getValues(); // K:Q
  const out = [];
  vals.forEach(function (r, i) {
    if (r[3] === '' || r[3] === null) return;
    out.push({
      row: CONFIG.ledgerFirst + i,
      date: dateText_(r[0]), cat: catShort_(String(r[1] || '')), item: String(r[2] || ''),
      amount: num_(r[3]), period: String(r[4] || ''), pay: payShort_(String(r[5] || '')),
      note: String(r[6] || '')
    });
  });
  return out;
}

// 舊格式（2025 每日表）每日各科目金額
function readOldGrid_(y, m) {
  const id = CONFIG.oldGridFiles[y];
  if (!id) return null;
  return cached_('G' + y + '-' + m, 21600, function () { return readOldGridRaw_(y, m, id); });
}
function readOldGridRaw_(y, m, id) {
  const sh = SpreadsheetApp.openById(id).getSheetByName(y + '年' + m + '月');
  if (!sh) return null;
  const vals = sh.getRange(1, 1, 60, 7).getValues();
  const out = [];
  vals.forEach(function (r) {
    if (r[0] instanceof Date && r[0].getMonth() + 1 === m) {
      CATS.forEach(function (c, j) {
        const a = num_(r[j + 1]);
        if (a) out.push({ date: Utilities.formatDate(r[0], CONFIG.timezone, 'yyyy-MM-dd'), cat: c, amount: a });
      });
    }
  });
  return out;
}

// 每日累計曲線（不含國旅）
function dailyCum_(y, m, cat) {
  let rows = ss_(y) ? readLedger_(y, m) : readOldGrid_(y, m);
  if (!rows) return null;
  const days = daysIn_(y, m), daily = new Array(days + 1).fill(0);
  rows.forEach(function (r) {
    if (r.cat === '國旅' || isTopup_(r) || (cat && r.cat !== cat)) return;
    const d = parseInt(String(r.date).slice(8, 10), 10);
    if (d >= 1 && d <= days) daily[d] += r.amount;
  });
  const cum = []; let s = 0;
  for (let d = 1; d <= days; d++) { s += daily[d]; cum.push(Math.round(s)); }
  return cum;
}

// 讀月表上方摘要區
function readTop_(y, m) {
  return cached_('T' + y + '-' + m, ttlFor_(y, m), function () { return readTopRaw_(y, m); });
}
function readTopRaw_(y, m) {
  const sh = monthSheet_(y, m);
  const v = sh.getRange(1, 1, 14, 18).getValues();
  const g = function (r, c) { return v[r - 1][c - 1]; };
  const cats = CATS.map(function (name, i) {
    const c = 2 + i;
    return { name: name, budget: num_(g(8, c)), cash: num_(g(9, c)), card: num_(g(10, c)), total: num_(g(11, c)) };
  });
  cats.push({ name: '國旅', budget: 0, cash: num_(g(13, 14)), card: num_(g(13, 15)), total: num_(g(13, 13)), travel: true });
  let extraSum = 0;
  safe_(function () {
    borrowExtra_(y, m).forEach(function (b) { extraSum += b.extra; cats.forEach(function (c) { if (!c.travel) c.budget += b.adj[c.name] || 0; }); });
    transfersFor_(y, m).forEach(function (t) {
      cats.forEach(function (c) { if (c.name === t.acct) c.budget -= t.amount; if (c.name === t.target) c.budget += t.amount; });
    });
  });
  return {
    disposable: num_(g(4, 2)), plan: num_(g(7, 8)), budget: num_(g(8, 8)) + extraSum, borrowedExtra: extraSum,
    cash: num_(g(9, 8)), card: num_(g(10, 8)), spent: num_(g(11, 8)), left: num_(g(12, 8)) + extraSum,
    perDaySheet: num_(g(4, 5)), cardBillCell: num_(g(2, 5)), light: String(g(4, 9) || ''),
    cardTotal: num_(g(2, 12)), cardThis: num_(g(2, 14)), cardNext: num_(g(2, 16)),
    toCircle: num_(g(3, 16)), circled: num_(g(4, 14)), recordedTo: num_(g(2, 18)), incomplete: num_(g(3, 18)),
    tithe: num_(g(8, 2)), cats: cats
  };
}

function timeProgress_(y, m, todayS) {
  const t = parseDate_(todayS), days = daysIn_(y, m);
  if (t.y > y || (t.y === y && t.m > m)) return { day: days, days: days, ratio: 1, daysLeft: 0 };
  if (t.y < y || (t.y === y && t.m < m)) return { day: 0, days: days, ratio: 0, daysLeft: days };
  return { day: t.d, days: days, ratio: t.d / days, daysLeft: days - t.d + 1 };
}

function pace_(cat, total, budget, time) {
  if (!budget) return total > 0 ? 'over' : 'ok';
  const p = total / budget;
  if (cat === '奉獻' && p >= 0.999) return 'done';
  if (p > 1 || p >= 0.9) return 'over';
  if (p > time + 0.05) return 'fast';
  return 'ok';
}

// 依 A 欄標題找列號（標題開頭相符即可）；沒有 label 或找不到時用 spec.row
function specRow_(sh, spec) {
  if (!spec.label) return spec.row;
  const a = sh.getRange(1, 1, 80, 1).getValues();
  for (let i = 0; i < a.length; i++) if (String(a[i][0] || '').trim().indexOf(spec.label) === 0) return i + 1;
  return spec.row;
}
function rowValue_(y, spec, m) {
  if (!spec) return null;
  const s = ss_(y); if (!s) return null;
  const row = cached_('R' + y + ':' + spec.sheet + ':' + (spec.label || spec.row), 120, function () {
    const sh = s.getSheetByName(spec.sheet);
    return sh.getRange(specRow_(sh, spec), spec.firstCol, 1, 12).getValues()[0].map(function (v) { return v instanceof Date ? '' : v; });
  });
  return row[m - 1];
}

// ===== 5. 記帳 =====
function getFormData_() {
  const t = parseDate_(todayStr_());
  const items = {};
  CATS.concat(['國旅']).forEach(function (c) { items[c] = []; });
  // 選單裡的建議項目
  const s = ss_(t.y);
  if (s) {
    const menu = s.getSheetByName('選單').getRange('A2:B41').getValues();
    menu.forEach(function (r) {
      const it = String(r[0] || '').trim(), c = catShort_(String(r[1] || '').trim());
      if (it && items[c] && items[c].indexOf(it) < 0) items[c].push(it);
    });
  }
  // 最近兩個月常用項目排前面
  const freq = {};
  const pm = prevMonth_(t.y, t.m);
  [[t.y, t.m], [pm.y, pm.m]].forEach(function (ym) {
    if (!ss_(ym[0])) return;
    readLedger_(ym[0], ym[1]).forEach(function (r) {
      if (!r.item || r.item === '舊帳轉入' || r.note.indexOf('帳單補登') >= 0 || !items[r.cat]) return;
      const key = r.cat + '|' + r.item; freq[key] = (freq[key] || 0) + 1;
    });
  });
  Object.keys(items).forEach(function (c) {
    const recent = Object.keys(freq).filter(function (k) { return k.indexOf(c + '|') === 0; })
      .sort(function (a, b) { return freq[b] - freq[a]; }).slice(0, 6)
      .map(function (k) { return k.split('|')[1]; });
    const merged = recent.concat(items[c].filter(function (x) { return recent.indexOf(x) < 0; }));
    items[c] = merged.slice(0, 10);
  });
  // 快速記帳範本：近兩個月重複出現的「科目＋項目＋支付方式＋金額」組合
  const combo = {}; let last = null;
  [[pm.y, pm.m], [t.y, t.m]].forEach(function (ym) {
    if (!ss_(ym[0])) return;
    readLedger_(ym[0], ym[1]).forEach(function (r) {
      if (!r.item || r.item === '舊帳轉入' || r.note.indexOf('帳單補登') >= 0 || r.cat === '國旅' || isTopup_(r)) return;
      const k = [r.cat, r.item, r.pay, r.amount].join('|'); combo[k] = (combo[k] || 0) + 1;
      if (!last || r.date > last.date || (r.date === last.date && r.row > last.row)) last = r;
    });
  });
  const quick = Object.keys(combo).filter(function (k) { return combo[k] >= 2; }).sort(function (a, b) { return combo[b] - combo[a]; }).slice(0, 6)
    .map(function (k) { const p = k.split('|'); return { cat: p[0], item: p[1], pay: p[2], amount: +p[3], n: combo[k] }; });
  return { today: todayStr_(), cats: CATS.concat(['國旅']), items: items, years: Object.keys(CONFIG.files), quick: quick,
           last: last ? { cat: last.cat, item: last.item, pay: last.pay, amount: last.amount } : null,
           prepaidItems: prepaidItems_(t.y).map(function (it) { return { key: it.key, acct: it.acct, name: it.name, plan: it.plan, months: it.months, dueDay: it.dueDay }; }) };
}

function addEntry_(a) {
  const date = String(a.date || todayStr_()).slice(0, 10);
  const amt = Math.round(num_(String(a.amount).replace(/,/g, '')));
  const cat = String(a.cat || '').trim(), item = String(a.item || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('日期格式錯誤');
  if (!amt) throw new Error('請輸入金額');
  if (CATS.concat(['國旅', ECARD_TOPUP_CAT]).indexOf(cat) < 0) throw new Error('科目錯誤：' + cat);
  const d = parseDate_(date);
  const pay = payFull_(a.pay, cat);
  travelPayCheck_(d.y, cat, pay);
  if (pay === ECARD_PAY || cat === ECARD_TOPUP_CAT) ensureSchema2_(d.y);
  let topups = 0, balBefore = null;
  if (pay === ECARD_PAY && !a.noTopup) {
    balBefore = ecardBalance_();
    if (balBefore !== null && balBefore < amt) topups = Math.ceil((amt - balBefore) / 500);
  }
  const lock = scriptLock_(10000);
  try {
    const sh = monthSheet_(d.y, d.m);
    const n = CONFIG.ledgerLast - CONFIG.ledgerFirst + 1;
    const kn = sh.getRange(CONFIG.ledgerFirst, 11, n, 4).getValues();
    const slots = []; let used = 0;
    for (let i = 0; i < n; i++) {
      const empty = kn[i][0] === '' && kn[i][3] === '';
      if (!empty) used++;
      else if (slots.length < 1 + topups) slots.push(i);
    }
    // 主筆＋自動加值要的空列一次找好；不夠就整組都不寫（不會只寫一半）
    if (slots.length < 1 + topups) throw new Error(slots.length ? '本月流水帳只剩 ' + slots.length + ' 列，不夠記這筆和 ' + topups + ' 筆一卡通自動加值，沒有寫入' : '本月流水帳已滿 500 筆');
    const row = CONFIG.ledgerFirst + slots[0];
    sh.getRange(row, 11, 1, 4).setValues([[date, catFull_(cat), item || cat, amt]]);
    sh.getRange(row, 16, 1, 2).setValues([[pay, String(a.note || '')]]);
    var res = { ok: true, row: row, used: used + 1 + topups, warnFull: used + 1 + topups >= 480, date: date, pay: payShort_(pay), y: d.y, m: d.m,
                written: [{ row: row, date: date, item: item || cat, amount: amt }] };   // 給「復原」用：剛寫入的列
    for (let k = 0; k < topups; k++) {
      const tr = CONFIG.ledgerFirst + slots[1 + k];
      sh.getRange(tr, 11, 1, 4).setValues([[date, catFull_(ECARD_TOPUP_CAT), '一卡通自動加值', 500]]);
      sh.getRange(tr, 16, 1, 2).setValues([[payFull_('信用卡', ECARD_TOPUP_CAT), '自動加值（App 依一卡通餘額推算）']]);
      res.written.push({ row: tr, date: date, item: '一卡通自動加值', amount: 500 });
    }
    SpreadsheetApp.flush();
    bumpVer_();
  } finally { lock.releaseLock(); }
  // 以下只是算給畫面看的數字：已經寫入了，出錯也不能丟錯（丟錯會放掉 rid，重送就重複記帳）
  const top = safe_(function () { return readTop_(d.y, d.m); });
  res.left = top ? top.left : null;
  res.message = '已記錄 ' + d.m + '/' + d.d + '（' + res.pay + '）' + (item || cat) + ' $' + fmt_(amt) + (top ? '｜本月還能花 $' + fmt_(top.left) : '');
  if (pay === ECARD_PAY) {
    const nb = safe_(function () { return ecardBalance_(); });
    res.ecard = nb;
    res.message += topups ? '｜一卡通餘額不足，已自動加值 $' + fmt_(topups * 500) + '（記成刷卡）' : '';
    res.message += nb == null ? '｜請先校正一卡通餘額' : '｜一卡通餘額約 $' + fmt_(nb);
  }
  return res;
}

// 刪除／修改前核對那一列還是原本那筆（w＝前端看到的日期、項目、金額；沒帶就不核對，相容舊版與離線佇列）。
// 流水帳刪除後空列會被下一筆新紀錄撿走，逾時重送或畫面過期時不能刪錯、改錯。
function checkLedgerRow_(sh, row, w) {
  if (!w) return;
  const v = sh.getRange(row, 11, 1, 4).getValues()[0];
  const same = dateText_(v[0]) === String(w.date || '').slice(0, 10) && String(v[2] || '') === String(w.item || '') && Math.round(num_(v[3])) === Math.round(num_(w.amount));
  if (!same) throw new Error('這一列已經變動（可能已經刪過，或被別的紀錄取代），沒有修改任何東西。請重新整理後再試');
}
function clearLedgerRow_(sh, row) {
  sh.getRange(row, 11, 1, 4).clearContent();     // K:N（O 欄公式保留）
  sh.getRange(row, 16, 1, 2).clearContent();     // P:Q
}
function updateEntry_(a) {
  const sh = monthSheet_(a.y, a.m);
  const row = +a.row;
  if (row < CONFIG.ledgerFirst || row > CONFIG.ledgerLast) throw new Error('列號錯誤');
  checkLedgerRow_(sh, row, a.was);
  const d = parseDate_(a.date);
  if (d.y !== +a.y || d.m !== +a.m) {           // 換到別的月份：先新增到新月份，成功了才清掉原本那一列（新增失敗時原紀錄不動）
    const seenOld = ecardRowKey_(sh, +a.y, +a.m, row);
    const res = addEntry_(Object.assign({}, a, { noTopup: true }));   // 只是搬月份，不再自動加值
    clearLedgerRow_(sh, row); bumpVer_();
    ecardSeenSwap_(seenOld, ecardRowKey_(monthSheet_(d.y, d.m), d.y, d.m, res.row));
    if (res.ecard !== undefined) res.ecard = safe_(function () { return ecardBalance_(); });   // addEntry_ 算的時候還沒換，會多扣這筆
    return res;
  }
  const pay = payFull_(a.pay, a.cat);
  travelPayCheck_(d.y, a.cat, pay);
  if (pay === ECARD_PAY || a.cat === ECARD_TOPUP_CAT) ensureSchema2_(d.y);
  const seen0 = ecardRowKey_(sh, d.y, d.m, row);
  sh.getRange(row, 11, 1, 4).setValues([[a.date, catFull_(a.cat), a.item, Math.round(num_(a.amount))]]);
  sh.getRange(row, 16, 1, 2).setValues([[pay, a.note || '']]);
  ecardSeenSwap_(seen0, ecardRowKey_(sh, d.y, d.m, row));
  bumpVer_();
  return { ok: true, message: '已更新' };
}

// 對帳「從算式移出改記刷卡」：把原本那筆的金額扣掉、再新增一筆刷卡，兩步在同一次請求裡做完。
// 新增失敗時，把原本那筆的金額（含算式）和備註照原樣還原，不會「扣了卻沒記到刷卡」。
function moveToCard_(a) {
  const sh = monthSheet_(a.y, a.m), row = +a.row;
  if (row < CONFIG.ledgerFirst || row > CONFIG.ledgerLast) throw new Error('列號錯誤');
  checkLedgerRow_(sh, row, a.was);
  const nAmt = Math.round(num_(a.amount)), add = a.add || {};
  if (!(nAmt >= 0)) throw new Error('移出後的金額不正確');
  const cN = sh.getRange(row, 14), cQ = sh.getRange(row, 17);
  const prevNf = cN.getFormula() || '', prevN = prevNf ? '' : cN.getValue(), prevQ = cQ.getValue();
  const seen0 = ecardRowKey_(sh, +a.y, +a.m, row);
  const lock = scriptLock_(10000);
  try {
    cN.setValue(nAmt); cQ.setValue(String(a.note || ''));
    let res;
    try { res = addEntry_({ date: add.date, cat: add.cat, item: add.item, amount: add.amount, pay: add.pay || '信用卡', note: add.note || '', noTopup: true }); }
    catch (e) {
      if (prevNf) cN.setFormula(prevNf); else cN.setValue(prevN);
      cQ.setValue(prevQ); SpreadsheetApp.flush(); bumpVer_();
      throw new Error('改記刷卡沒有成功，原本那筆已經還原，沒有任何改變｜原文：' + (e && e.message ? e.message : e));
    }
    ecardSeenSwap_(seen0, ecardRowKey_(sh, +a.y, +a.m, row));
    bumpVer_();
    return { ok: true, row: res.row, message: '已從原本那筆移出 $' + fmt_(Math.round(num_(add.amount))) + '，改記成刷卡' };
  } finally { lock.releaseLock(); }
}
function deleteEntry_(a) {
  const sh = monthSheet_(a.y, a.m);
  const row = +a.row;
  if (row < CONFIG.ledgerFirst || row > CONFIG.ledgerLast) throw new Error('列號錯誤');
  if (a.date && a.amount != null) checkLedgerRow_(sh, row, { date: a.date, item: a.item, amount: a.amount });
  clearLedgerRow_(sh, row);
  bumpVer_();
  return { ok: true, message: '已刪除' };
}

// 記帳後馬上「復原」：刪掉剛寫入的列（含一卡通自動加值）。每一列都要和當初寫入的內容一致才刪，
// 不一致（例如已經在別處改過）就整批不動，請使用者到紀錄頁處理。
function undoAdd_(a) {
  const y = +a.y, m = +a.m, rows = a.rows || [];
  if (!rows.length) throw new Error('沒有可以復原的紀錄');
  const lock = scriptLock_(10000);
  try {
    const now = readLedgerRaw_(y, m);
    rows.forEach(function (w) {
      const r = now.filter(function (x) { return x.row === +w.row; })[0];
      if (!r || r.date !== String(w.date) || r.item !== String(w.item) || r.amount !== +w.amount)
        throw new Error('第 ' + w.row + ' 列已經不是剛記的那筆（可能已被修改或刪除），沒有復原；請到紀錄頁確認');
    });
    rows.forEach(function (w) { deleteEntry_({ y: y, m: m, row: +w.row }); });
  } finally { lock.releaseLock(); }
  const top = readTop_(y, m);
  return { ok: true, left: top.left, ecard: safe_(function () { return ecardBalance_(); }), message: '已復原：' + rows[0].item + ' $' + fmt_(rows[0].amount) + (rows.length > 1 ? '（含一卡通自動加值 ' + (rows.length - 1) + ' 筆）' : '') };
}

// 圈存：把實際轉進待繳戶的金額加到月表 N4（已轉入待繳戶）；不給金額＝補足尚未圈存的部分（舊版行為）。
// 每次記在 App紀錄（類型「圈存」），存改動前的值，刪除時還原；N4 之後又被改過就不准刪。
const CIRCLE_LOG = '圈存';
function setCircled_(y, m, amount) {
  y = +y; m = +m;
  const amt = amount === undefined || amount === null || amount === '' ? Math.max(0, Math.round(readTopRaw_(y, m).toCircle)) : Math.round(num_(amount));
  if (!(amt > 0)) throw new Error('請輸入圈存金額');
  const d = addToN4_(y, m, amt);
  appendLog_(y, { type: CIRCLE_LOG, date: todayStr_(), m: m, name: m + '月刷卡圈存', amount: amt, acct: '郵局日常戶', target: '信用卡待繳戶', note: '', data: JSON.stringify(d) });
  return { ok: true, message: '已記錄圈存 $' + fmt_(amt) + '（本月已圈存 $' + fmt_(d.after) + '）' };
}
// 月表 N4（已轉入待繳戶）加上金額，回傳還原要用的資料；圈存與提前繳卡費共用
function addToN4_(y, m, amt) {
  const cell = monthSheet_(y, m).getRange('N4'), prevF = cell.getFormula() || '', prevV = prevF ? '' : cell.getValue();
  const after = Math.round(num_(cell.getValue())) + amt;
  cell.setValue(after); SpreadsheetApp.flush(); bumpVer_();
  return { sheet: y + '年' + m + '月', a1: 'N4', prevF: prevF, prevV: prevV, after: after };
}
function undoCircle_(y, r) {
  let d = {}; try { d = JSON.parse(r.data || '{}'); } catch (e) {}
  if (!d.sheet) return;
  const cell = ss_(y).getSheetByName(d.sheet).getRange(d.a1);
  if (cell.getFormula() || num_(cell.getValue()) !== num_(d.after)) throw new Error('「已轉入待繳戶」這一格在這筆之後又改過（現在 ' + (cell.getFormula() || cell.getValue()) + '），請先刪除較新的圈存或提前繳卡費紀錄');
  if (d.prevF) cell.setFormula(d.prevF); else cell.setValue(d.prevV === undefined ? '' : d.prevV);
}

// 提前繳卡費：發薪日還沒到，就先從郵局日常戶把下個月 6 日的帳單繳掉（整張或一部分）。
// 只能是「帳單前一個月」繳的：錢從那個月的應有現金扣（月表 N4 加上金額）。帳單當月（1 日以後）的應有現金期初已經扣過刷卡，再扣會重複，
// 所以當月繳的照舊在發薪日分配按「已轉」。記在繳款那個月的 App紀錄（跨年：1 月帳單記在前一年 12 月），data 存 N4 的還原資料。
// 發薪日分配、扣款提醒由 cardBillPlan_ 的 prepaid 扣掉；N4 裡屬於提前繳的部分不再當成一般圈存（nonPrepayCircled_），不會扣兩次。
const PREPAY_LOG = '提前繳卡費';
function prepayLogs_(ym) {   // 某個月記的提前繳：只能繳下個月 6 日那張帳單，所以不用再比對帳單
  return readLog_(ym.y).filter(function (l) { return l.type === PREPAY_LOG && l.m === ym.m; });
}
function cardPrepays_(y, m) {   // 某張帳單的提前繳紀錄
  const p = prevMonth_(+y, +m);
  return prepayLogs_(p).map(function (l) { return { y: p.y, row: l.row, date: l.date, amount: Math.round(l.amount) }; });
}
function nonPrepayCircled_(ym, circled) {
  return Math.max(0, num_(circled) - prepayLogs_(ym).reduce(function (s, l) { return s + num_(l.amount); }, 0));
}
function prepayText_(list) {   // 「12/24 已提前繳 $1,000」；多筆用、分開
  return list.map(function (x) { const d = parseDate_(x.date); return d.m + '/' + d.d + ' 已提前繳 $' + fmt_(x.amount); }).join('、');
}
function recordCardPrepay_(a) {
  const y = +a.y, m = +a.m, amt = Math.round(num_(a.amount)), date = String(a.date || todayStr_()).slice(0, 10), t = parseDate_(date), p = prevMonth_(y, m);
  if (!(y > 2000) || !(m >= 1 && m <= 12)) throw new Error('帳單月份不正確');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !(t.d >= 1 && t.d <= daysIn_(t.y, t.m))) throw new Error('繳款日期不正確');
  if (date > todayStr_()) throw new Error('繳款日期還沒到，繳了再記');
  if (t.y === y && t.m === m) throw new Error(m + ' 月 1 日以後繳的不算提前繳：請到今日頁「發薪日分配」，把信用卡待繳戶那筆按「已轉」');
  if (t.y !== p.y || t.m !== p.m) throw new Error(m + ' 月 6 日帳單的提前繳款日期要在 ' + p.y + ' 年 ' + p.m + ' 月');
  if (!PROFILE[p.y]) throw new Error(p.y + ' 年的試算表不支援記錄提前繳款');
  const b = getBill_(y, m);
  if (b.bill == null) throw new Error('請先輸入 ' + m + ' 月 6 日的帳單金額並儲存，再記提前繳款');
  const left = Math.round(b.bill) - cardPrepays_(y, m).reduce(function (s, x) { return s + x.amount; }, 0);   // 直接讀：讀不到要報錯，不能當成沒繳過
  if (!(amt > 0)) throw new Error('請輸入繳款金額');
  if (amt > left) throw new Error(left > 0 ? '超過這張帳單還沒繳的 $' + fmt_(left) : '這張帳單已經記錄繳清了');
  const d = addToN4_(p.y, p.m, amt);
  try {
    appendLog_(p.y, { type: PREPAY_LOG, date: date, m: p.m, name: m + '月6日帳單', amount: amt, acct: '郵局日常戶', target: '聯邦卡費', note: '', data: JSON.stringify(d) });
  } catch (e) {   // 紀錄沒寫成功：N4 改回去，不留下沒有紀錄的金額
    undoCircle_(p.y, { data: JSON.stringify(d) }); bumpVer_();
    throw e;
  }
  const r = getBill_(y, m);
  r.message = '已記錄 ' + t.m + '/' + t.d + ' 提前繳 ' + m + ' 月 6 日帳單 $' + fmt_(amt) + (left - amt > 0 ? '，還剩 $' + fmt_(left - amt) : '，已繳清');
  return r;
}

// ===== 6. 今日看板 =====
function verseFor_(todayS, titheAmt) {
  const t = parseDate_(todayS), dt = new Date(t.y, t.m - 1, t.d);
  if (dt.getDay() === 0 && t.d <= 7) {
    return { text: TITHE_VERSE[0], ref: TITHE_VERSE[1] + '（和合本）｜什一奉獻提醒',
             tithe: '今天是本月第一個主日，記得什一奉獻 $' + fmt_(titheAmt) };
  }
  const start = new Date(t.y, 0, 1);
  const doy = Math.floor((dt - start) / 86400000);
  const v = VERSES[doy % VERSES.length];
  return { text: v[0], ref: v[1] + '（和合本）｜今日經文', tithe: '' };
}

function getDashboard_(todayS) {
  const t = parseDate_(todayS);
  const top = readTop_(t.y, t.m);
  const time = timeProgress_(t.y, t.m, todayS);
  const spendRatio = top.budget ? top.spent / top.budget : 0;
  const perDay = time.daysLeft ? Math.max(0, Math.round(top.left / time.daysLeft)) : 0;
  const ledger = readLedger_(t.y, t.m);
  const todayRows = ledger.filter(function (r) { return r.date === todayS; });
  const todayCount = todayRows.length;
  const todayBy = {}; let todayAll = 0;
  todayRows.forEach(function (r) { if (isTopup_(r)) return; todayBy[r.cat] = (todayBy[r.cat] || 0) + r.amount; if (r.cat !== '國旅') todayAll += r.amount; });
  const dl = Math.max(1, time.daysLeft);
  const dayAllowance = Math.max(0, Math.round((top.budget - (top.spent - todayAll)) / dl));
  const tips = [];
  // 1 花費速度
  if (spendRatio > time.ratio + 0.05) {
    tips.push({ level: 'warn', text: '花費 ' + Math.round(spendRatio * 100) + '% 已超前時間進度 ' + Math.round(time.ratio * 100) + '%，接下來每天控制在 $' + fmt_(perDay) + ' 以內。' });
  } else {
    tips.push({ level: 'ok', text: '花費 ' + Math.round(spendRatio * 100) + '%，沒有超過時間進度 ' + Math.round(time.ratio * 100) + '%，做得很好！' });
  }
  // 2 最需要注意的科目
  const risky = top.cats.filter(function (c) { return !c.travel && c.name !== '奉獻' && c.budget > 0; })
    .map(function (c) { return { c: c, p: c.total / c.budget, s: pace_(c.name, c.total, c.budget, time.ratio) }; })
    .filter(function (x) { return x.s === 'fast' || x.s === 'over'; })
    .sort(function (a, b) { return b.p - a.p; });
  if (risky.length) {
    const x = risky[0], rem = Math.max(0, x.c.budget - x.c.total);
    tips.push({ level: 'warn', text: x.c.name + '已用 ' + Math.round(x.p * 100) + '%，剩 $' + fmt_(rem) +
      (time.daysLeft ? '，每天約 $' + fmt_(rem / time.daysLeft) : '') + '。' });
  }
  // 3 圈存：不提醒（使用者平常不先圈存，發薪日直接轉整張帳單；有圈存時到「信用卡對帳」記錄）
  const payday0 = t.d <= 15 ? safe_(function () { return getAllocation_(t.y, t.m); }) : null;
  const payday = payday0 && (t.d <= 5 || !payday0.done) ? payday0 : null;   // 1～5 號一定顯示；之後沒完成就一直顯示到 15 號
  // 4 卡費扣款
  if (t.d <= 6) {
    // 金額和發薪日分配同一套：整張帳單（App 輸入優先，否則 App 記錄的刷卡＋固定訂閱）。
    // 不用月表 E2：那格假設上個月 1～22 日刷卡已圈存而先扣掉，沒圈存時會少算（事故：12 月的提醒金額少了上個月 1～22 日的刷卡）
    const cb = safe_(function () { return cardBillPlan_(t.y, t.m); });
    if (cb && cb.bill > 0 && cb.prepaid >= cb.bill) {
      tips.push({ level: 'ok', text: t.m + ' 月 6 日卡費 $' + fmt_(cb.bill) + '，' + prepayText_(cb.prepays) + '，已繳清，不用再轉。' });
    } else if (cb && cb.bill > 0) {
      // 發薪日分配的「信用卡待繳戶」按過已轉：直接說夠不夠（應轉＝帳單－已圈存－台銀代繳）
      const ci = payday0 && payday0.list.filter(function (x) { return x.key === 'card'; })[0];
      const head = (t.d === 6 ? '今天' : '6 號') + '扣卡費 $' + fmt_(cb.bill - cb.prepaid) + (cb.prepaid ? '（帳單 $' + fmt_(cb.bill) + '，' + prepayText_(cb.prepays) + '）' : cb.entered ? '（App 輸入的帳單）' : '（預估：App 記錄的刷卡 $' + fmt_(cb.spent) + '＋固定訂閱 $' + fmt_(cb.fixed) + '；收到帳單後請到「信用卡對帳」輸入）');
      if (ci && ci.done && num_(ci.actual) >= ci.planned) tips.push({ level: 'ok', text: head + '，發薪日已轉 $' + fmt_(ci.actual) + ' 到待繳戶，足夠。' });
      else if (ci && ci.done) tips.push({ level: 'warn', text: head + '，發薪日只轉了 $' + fmt_(ci.actual) + ' 到待繳戶，還差 $' + fmt_(ci.planned - num_(ci.actual)) + '。' });
      else tips.push({ level: 'info', text: head + '，請確認待繳戶餘額足夠。' });
    }
    const sc = safe_(function () { return subChanges_(t.y, t.m); }) || [];
    if (sc.length) tips.push({ level: 'info', text: '本期卡費的固定訂閱有變動：' + sc.map(function (c) { return c.text; }).join('、') + '。' });
  }
  // 5 今天還沒記帳 / 月底盤點
  const hour = +Utilities.formatDate(new Date(), CONFIG.timezone, 'H');
  if (!todayCount && hour >= 18) tips.push({ level: 'info', text: '今天還沒記帳，記好每一筆就是好的開始。' });
  if (time.daysLeft && time.daysLeft <= 2) tips.push({ level: 'info', text: '月底快到了，記得到「資產」頁做滿月盤點。' });
  const prepaid = safe_(function () { return getPrepaid_(t.y, t.m); });
  if (prepaid) {
    prepaid.due.filter(function (x) { return x.status === 'overdue'; }).forEach(function (x) { tips.unshift({ level: 'warn', text: '預扣繳費逾期：' + x.name + ' $' + fmt_(x.planned) + '（期限 ' + x.dueDate.slice(5).replace('-', '/') + '，' + x.acct + '）' }); });
    const soon = prepaid.due.filter(function (x) { return x.status === 'soon'; });
    if (soon.length) tips.push({ level: 'info', text: '即將到期：' + soon.map(function (x) { return x.name + ' $' + fmt_(x.planned) + '（' + x.dueDate.slice(5).replace('-', '/') + '）'; }).join('、') });
  }
  const closeYM = time.daysLeft <= 3 ? { y: t.y, m: t.m } : (t.d <= 5 ? prevMonth_(t.y, t.m) : null);
  const closeInfo = closeYM && ss_(closeYM.y) ? safe_(function () { const c = getClose_(closeYM.y, closeYM.m); return { y: c.y, m: c.m, ok: c.ok, total: c.total, done: c.done }; }) : null;
  if (t.m === 5) tips.push({ level: 'info', text: '5 月報稅季：到「資產」頁查看去年度的報稅資料彙整。' });
  if (TRAVEL[t.y]) safe_(function () {   // weekly：前端同一週只顯示一次
    const tv = travelStatus_(t.y, t.m);
    if (t.m >= 10 && tv.lodgeLeft > 0) tips.push({ level: 'warn', weekly: 'travel-lodge', text: '國旅卡旅宿額度還剩 $' + fmt_(tv.lodgeLeft) + '，年底前沒用完補助就少拿。' });
    if (tv.pending > 0 && tv.staleDays > 30) tips.push({ level: 'info', weekly: 'travel-claim', text: '國旅卡已刷 $' + fmt_(tv.pending) + ' 還沒拿到補助（最早 ' + tv.oldest.slice(5).replace('-', '/') + '），記得申請核銷，補助下來記「國旅補助」存回國旅專款。' });
  });
  const openB = safe_(function () { return borrowsOpen_(t.y); }) || [];
  const nowYM = t.y + '-' + String(t.m).padStart(2, '0');
  const inPay = {}; if (payday) payday.list.forEach(function (x) { if (x.key.indexOf('repay:') === 0) inPay[x.key.slice(6)] = true; });   // 發薪日分配已列出的不重複提醒
  openB.filter(function (b) { return (b.y < t.y || b.m < t.m) && (!b.until || b.until <= nowYM) && !inPay[b.id]; }).reverse().forEach(function (b) {
    tips.unshift({ level: 'warn', action: 'repay', id: b.id, amount: b.amount, text: '待歸還調用：' + b.name + ' $' + fmt_(b.amount) + '（' + b.y + '/' + b.m + ' 從' + b.acct + '借到日常，' + b.cat + '）。從日常戶轉回後按「已歸還」。' });
  });
  const debts = getDebts_(t.y);
  debts.slice().reverse().forEach(function (dbt) { tips.unshift({ level: 'warn', action: 'debt', row: dbt.row, y: t.y, text: '待回補缺口：' + dbt.name + ' $' + fmt_(dbt.amount) + '。補上後請按「已補上」。' }); });
  if (top.incomplete > 0) tips.push({ level: 'warn', text: '有 ' + top.incomplete + ' 筆流水帳資料不完整，請到紀錄頁補齊。' });

  // 緊急備用金 / 可投資金額
  const prof = PROFILE[t.y] || {};
  const emergency = prof.emergency ? num_(rowValue_(t.y, prof.emergency, t.m)) : 0;
  const poolEnd = prof.pool ? num_(rowValue_(t.y, prof.pool, 12)) : 0;
  const spare = Math.max(0, Math.round(poolEnd - top.budget));
  const target = CONFIG.emergencyTarget;
  const invest = emergency >= target
    ? { mode: 'invest', amount: spare, text: '緊急備用金已補滿，目前可投資金額 $' + fmt_(spare) + '（建議存入元大，有餘額才存）。' }
    : { mode: 'emergency', current: emergency, target: target, shortfall: target - emergency, canTopUp: spare,
        text: '緊急備用金還差 $' + fmt_(target - emergency) + '，補滿 ' + fmt_(target) + ' 後才會顯示可投資金額。' };
  const check = prof.check ? String(rowValue_(t.y, prof.check, t.m) || '') : '';
  const pmd = prevMonth_(t.y, t.m);
  const sameAt = function (arr) { return arr && arr.length ? arr[Math.min(t.d, arr.length) - 1] : null; };
  const cmp = { prev: sameAt(safe_(function () { return dailyCum_(pmd.y, pmd.m); })), last: sameAt(safe_(function () { return dailyCum_(t.y - 1, t.m); })), prevLabel: pmd.m + '月', lastLabel: (t.y - 1) + '/' + t.m };

  return {
    y: t.y, m: t.m, d: t.d, weekday: '日一二三四五六'.charAt(new Date(t.y, t.m - 1, t.d).getDay()),
    left: Math.round(top.left), perDay: perDay, todaySpent: todayAll, dayAllowance: dayAllowance, todayLeft: dayAllowance - todayAll, budget: top.budget, spent: top.spent, cardSpent: top.card,
    count: ledger.length, spendRatio: spendRatio, timeRatio: time.ratio, daysLeft: time.daysLeft,
    status: top.left < 0 ? 'over' : (spendRatio > time.ratio + 0.05 ? 'fast' : 'ok'),
    tips: tips.slice(0, 5 + debts.length + openB.length), debts: debts, closeInfo: closeInfo, borrows: openB, ecard: safe_(function () { return ecardBalance_(); }), verse: verseFor_(todayS, top.tithe), invest: invest, check: check, payday: payday, cmp: cmp,
    cats: top.cats.map(function (c) {
      const td = todayBy[c.name] || 0, allow = Math.max(0, Math.round((c.budget - (c.total - td)) / dl));
      return { name: c.name, budget: c.budget, cash: c.cash, card: c.card, total: c.total, today: td, allowance: allow, todayLeft: allow - td,
               pace: pace_(c.name, c.total, c.budget, time.ratio), travel: !!c.travel };
    }),
    prepaid: prepaid,
    remind: safe_(function () { return getReminders_(todayS); }) || []
  };
}

// ===== 6-0. 待回補缺口（選單 G18:J 起）=====
function getDebts_(y) {
  return safe_(function () {
    const s = ss_(y); if (!s) return [];
    const sh = s.getSheetByName('選單');
    if (String(sh.getRange('G16').getValue()).indexOf('待回補缺口') < 0) return [];
    const v = sh.getRange(18, 7, 13, 4).getValues();
    const today = todayStr_().slice(0, 7);
    const out = [];
    v.forEach(function (r, i) {
      const name = String(r[0] || '').trim(), amt = num_(r[1]);
      const start = r[2] instanceof Date ? Utilities.formatDate(r[2], CONFIG.timezone, 'yyyy-MM') : String(r[2] || '').slice(0, 7);
      const done = r[3] instanceof Date ? Utilities.formatDate(r[3], CONFIG.timezone, 'yyyy-MM-dd') : String(r[3] || '').trim();
      if (name && amt > 0 && !done && (!start || start <= today)) out.push({ row: 18 + i, name: name, amount: amt, start: start });
    });
    return out;
  }) || [];
}
function setDebtDone_(y, row) {
  const sh = ss_(+y).getSheetByName('選單');
  row = +row; if (row < 18 || row > 30) throw new Error('列號錯誤');
  sh.getRange(row, 10).setValue(todayStr_());
  bumpVer_();
  return { ok: true, message: '已記錄補上，之後不再提醒' };
}

// ===== 6-0. App提醒（試算表「App提醒」表）=====
// 使用者在試算表自己列提醒（例如收到一筆錢要怎麼分），今日頁依日期顯示、可打勾。
// 金額只放試算表，不寫在程式裡（repo 公開）。
// 欄位：A 日期｜B 段落｜C 步驟｜D 金額｜E 備註（可用公式）｜F App可改金額（填「是」）｜G 顯示起｜H 顯示到｜I 完成（App 寫入日期）
// 顯示起空白＝日期前 7 天；顯示到空白＝日期後 14 天。1 月也讀去年的表（跨年的提醒）。
// 不快取：使用者隨時會直接在試算表改；這張表只有 App 打勾寫 I 欄、改金額寫 D 欄（舊值寫在儲存格備註）。
const REMIND_SHEET = 'App提醒';
const REMIND_HEAD = ['日期', '段落', '步驟', '金額', '備註', 'App可改金額', '顯示起', '顯示到', '完成'];
function remindDate_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, CONFIG.timezone, 'yyyy-MM-dd');
  const m = String(v || '').trim().match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/);
  return m ? m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) : '';
}
function getReminders_(todayS) {
  const t = parseDate_(todayS), years = t.m === 1 ? [t.y - 1, t.y] : [t.y], out = [];
  years.forEach(function (y) {
    safe_(function () {
      const s = ss_(y); if (!s) return;
      const sh = s.getSheetByName(REMIND_SHEET); if (!sh) return;
      const n = sh.getLastRow(); if (n < 2) return;
      const rg = sh.getRange(2, 1, n - 1, 9), v = rg.getValues(), dv = rg.getDisplayValues(), fs = rg.getFormulas();   // 公式一次讀完（逐列 getFormula 很慢）
      v.forEach(function (r, i) {
        const date = remindDate_(r[0]), text = String(r[2] || '').trim();
        if (!date || !text) return;
        const from = remindDate_(r[6]) || addDaysStr_(date, -7), to = remindDate_(r[7]) || addDaysStr_(date, 14);
        if (todayS < from || todayS > to) return;
        const raw = r[3], amt = raw === '' || raw === null ? NaN : Number(raw);
        out.push({ y: y, row: i + 2, date: date, group: String(r[1] || '').trim(), text: text, amount: isFinite(amt) ? Math.round(amt) : null,
                   note: String(dv[i][4] || '').trim(), edit: String(r[5] || '').trim() === '是' && !fs[i][3], done: remindDate_(r[8]) });
      });
    });
  });
  return out.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.y - b.y) || (a.row - b.row); });
}
function remindSheet_(y, row) {
  const s = ss_(+y), sh = s && s.getSheetByName(REMIND_SHEET);
  if (!sh) throw new Error('找不到「' + REMIND_SHEET + '」表');
  row = +row;
  if (!(row >= 2 && row <= sh.getLastRow() && row === Math.floor(row))) throw new Error('列號錯誤');
  if (!String(sh.getRange(row, 3).getValue() || '').trim()) throw new Error('這一列沒有提醒');
  return sh;
}
function setRemindDone_(a) {
  const sh = remindSheet_(a.y, a.row), done = a.done !== false;
  sh.getRange(+a.row, 9).setValue(done ? todayStr_() : '');
  bumpVer_();
  return { ok: true, message: done ? '已打勾' : '已取消打勾', remind: getReminders_(todayStr_()) };
}
function setRemindAmt_(a) {
  const sh = remindSheet_(a.y, a.row), row = +a.row, c = sh.getRange(row, 4);
  if (String(sh.getRange(row, 6).getValue() || '').trim() !== '是') throw new Error('這一列的金額不能在 App 改（F 欄要填「是」）');
  if (c.getFormula()) throw new Error('這一列的金額是公式，請到試算表改');
  const v = Math.round(Number(a.amount));
  if (!(v > 0) || v >= 1e8) throw new Error('金額要大於 0');
  const prev = c.getValue();
  if (num_(prev) !== v) { c.setValue(v); c.setNote('App 改過金額（' + todayStr_() + '），原本是 ' + prev); }
  bumpVer_();
  return { ok: true, message: '已改成 $' + fmt_(v), remind: getReminders_(todayStr_()) };
}

// ===== 6-1. 發薪日分配 =====
// 台銀表裡「房貸」當月的預留金額（用標題找列，不寫死列號）：
//   2026：右側「固定支出」預留表（P 欄標題、Q:AB＝1～12 月）；2027：「【每月標準預扣平攤表】」底下的「房貸」列（B:M＝1～12 月）。找不到就是 0（整筆都算 B 帳戶）。
function twLoanAlloc_(y, m) {
  return safe_(function () {
    if (y >= 2027) {
      const sh = ss_(y).getSheetByName('台銀帳戶_預扣及攤平'); if (!sh) return 0;
      const a = sh.getRange(1, 1, Math.min(60, Math.max(1, sh.getLastRow())), 1).getValues();
      let after = false;
      for (let i = 0; i < a.length; i++) { const t = String(a[i][0] || '').trim(); if (/每月標準預扣平攤表/.test(t)) after = true; else if (after && t === '房貸') return num_(sh.getRange(i + 1, 1 + m).getValue()); }
      return 0;
    }
    const sh = ss_(y).getSheetByName('台銀帳戶(預扣及攤平)'); if (!sh) return 0;
    const p = sh.getRange(1, 16, Math.min(60, Math.max(1, sh.getLastRow())), 1).getValues();
    for (let i = 0; i < p.length; i++) if (String(p[i][0] || '').trim() === '房貸') return num_(sh.getRange(i + 1, 16 + m).getValue());
    return 0;
  }) || 0;
}
// m 月 6 日帳單＝(m-2) 月 23 日～(m-1) 月 22 日的刷卡＋固定訂閱。
// 帳單金額：App 輸入的優先；沒輸入用卡費表「聯邦預留繳款」（2026）或「應繳帳單總額」（2027）。
// 已圈存：只算 App 記錄過的圈存（月表 N4），依各月圈存比例攤到屬於這張帳單的刷卡（(m-2) 月 23 日後、(m-1) 月 22 日前）。
// 台銀代繳：台銀表「信用卡…代繳」那一列的 (m-1) 月欄（照試算表 11 月公式的寫法）。
function cardBillPlan_(y, m) {
  const bill0 = safe_(function () { return getBill_(y, m); });
  const fixed = (safe_(function () { return subsForBill_(y, m); }) || []).reduce(function (s0, x) { return s0 + num_(x.amount); }, 0);
  let bill = bill0 && bill0.bill != null ? bill0.bill : null, entered = bill != null;
  // 沒輸入帳單：預估＝App 記錄的帳單期間刷卡（(m-2) 月 23 日～(m-1) 月 22 日，跨年也讀得到）＋這期固定訂閱。
  // 不用卡費表的預估列：2027 年 1、2 月的帳單含 2026 年的刷卡，2027 那張表看不到，只剩固定訂閱（會漏繳）
  const spent = bill0 ? Math.round((bill0.rows || []).reduce(function (s0, r) { return s0 + num_(r.amount); }, 0)) : 0;
  const travel = bill0 && TRAVEL[y] ? Math.round((bill0.rows || []).reduce(function (s0, r) { return s0 + (r.cat === '國旅' ? num_(r.amount) : 0); }, 0)) : 0;   // 這張帳單裡的國旅刷卡（由國旅專款付）
  if (!entered) bill = spent + fixed;
  const part = function (ym, which) {   // 那個月的刷卡中，屬於這張帳單的部分 × 那個月的圈存比例
    return safe_(function () {
      if (!ss_(ym.y) || !ss_(ym.y).getSheetByName(ym.y + '年' + ym.m + '月')) return 0;
      const t = readTopRaw_(ym.y, ym.m), total = num_(t.cardTotal), circled = nonPrepayCircled_(ym, t.circled);   // 提前繳的部分另外扣，不算圈存
      if (!(total > 0) || !(circled > 0)) return 0;
      return Math.min(1, circled / total) * num_(which === 'late' ? t.cardNext : t.cardThis);
    }) || 0;
  };
  const p1 = prevMonth_(y, m), p2 = prevMonth_(p1.y, p1.m);
  const circled = Math.round(part(p2, 'late') + part(p1, 'early'));
  let twPaid = 0;
  safe_(function () {
    const tw = ss_(p1.y).getSheetByName('台銀帳戶(預扣及攤平)'); if (!tw) return;
    const a = tw.getRange(1, 1, Math.min(80, Math.max(1, tw.getLastRow())), 1).getValues();
    for (let i = 0; i < a.length; i++) if (/信用卡.*代繳/.test(String(a[i][0] || ''))) { twPaid = num_(tw.getRange(i + 1, 1 + p1.m).getValue()); break; }
  });
  return { bill: Math.round(bill), entered: entered, fixed: Math.round(fixed), spent: spent, circled: circled, twPaid: Math.round(twPaid), travel: travel,
           prepaid: bill0 ? bill0.prepaid : 0, prepays: bill0 ? bill0.prepays : [] };
}
function allocKey_(y, m) { return 'ALLOC_' + y + '_' + m; }
// 每筆轉帳的狀態存在 Script Property ALLOC_年_月：{"items":{key:{at,actual}}}；舊格式（只有一個時間字串）視為全部完成
function allocState_(y, m) {
  const raw = PropertiesService.getScriptProperties().getProperty(allocKey_(y, m));
  if (!raw) return { items: {} };
  try { const j = JSON.parse(raw); if (j && typeof j === 'object' && j.items) return j; } catch (e) {}
  return { items: {}, legacy: raw };
}
function saveAllocState_(y, m, st) {
  const props = PropertiesService.getScriptProperties();
  if (!st.legacy && !Object.keys(st.items).length) props.deleteProperty(allocKey_(y, m)); else props.setProperty(allocKey_(y, m), JSON.stringify(st));
}
function allocNow_() { return Utilities.formatDate(new Date(), CONFIG.timezone, 'M/d HH:mm'); }
function allocDoneAt_(y, m) { const a = safe_(function () { return getAllocation_(y, m); }); return a && a.done ? a.done : ''; }
function setAllocDone_(y, m, done) {   // 全部標記完成／全部取消（實際金額＝預設金額）
  y = +y; m = +m;
  const st = { items: {} }, list = getAllocation_(y, m).list, tr = list.filter(function (x) { return x.key === 'travel'; })[0];
  if (done) list.forEach(function (x) { if (x.key.indexOf('repay:') !== 0) st.items[x.key] = { at: allocNow_(), actual: x.planned }; });
  travelPaySync_(y, m, done && tr ? tr.planned : 0);   // 先寫試算表，失敗就不改狀態
  saveAllocState_(y, m, st);
  return getAllocation_(y, m);
}
function setAllocItem_(a) {   // 單筆：done＝true 記實際金額與時間；false 取消
  const y = +a.y, m = +a.m, key = String(a.key || '');
  const cur = getAllocation_(y, m), it = cur.list.filter(function (x) { return x.key === key; })[0];
  if (!it) throw new Error('找不到這筆轉帳');
  if (key.indexOf('repay:') === 0) throw new Error('歸還調用請用「歸還」按鈕');
  const st = allocState_(y, m); delete st.legacy;
  if (cur.legacy) cur.list.forEach(function (x) { if (x.key.indexOf('repay:') !== 0) st.items[x.key] = st.items[x.key] || { at: cur.legacy, actual: x.planned }; });
  const oldTW = st.items['郵局日常戶>台銀 B 帳戶'];   // 拆開前的合併那一筆：展開成房貸戶、B 帳戶兩筆，之後各自改
  if (oldTW) { cur.list.forEach(function (x) { if (x.key === 'twLoan' || x.key === 'twB') st.items[x.key] = st.items[x.key] || { at: oldTW.at, actual: x.planned }; }); delete st.items['郵局日常戶>台銀 B 帳戶']; }
  if (a.done === false) delete st.items[key];
  else {
    const actual = a.actual === undefined || a.actual === '' ? it.planned : Math.round(num_(a.actual));
    if (!(actual >= 0)) throw new Error('實際金額不正確');
    st.items[key] = { at: allocNow_(), actual: actual };
  }
  if (key === 'travel') travelPaySync_(y, m, st.items[key] ? st.items[key].actual : 0);   // 先寫試算表，失敗就不改狀態
  saveAllocState_(y, m, st);
  return getAllocation_(y, m);
}
function getAllocation_(y, m) {
  y = +y; m = +m;
  const sh = monthSheet_(y, m);
  const v = sh.getRange('A1:I4').getValues();
  const salary = num_(v[0][1]), toTW = num_(v[1][3]), toCard = num_(v[1][4]), f2 = num_(v[1][5]),
        g2 = num_(v[1][6]), h2 = num_(v[1][7]), spendable = num_(v[3][1]);
  let refill = num_(v[2][1]);
  const list = [];
  const adj = (CONFIG.allocAdjust || {})[y + '-' + m] || {};
  const prepaid = num_(adj.cardPaidByTW);
  const salaryRow = y >= 2027 ? 3 : 4;
  const pay = num_(ss_(y).getSheetByName('收入').getRange(salaryRow, 1 + m).getValue());
  const add = function (from, to, amount, note, key) { amount = Math.round(amount); if (amount > 0) list.push({ key: key || (from + '>' + to), from: from, to: to, amount: amount, note: note || '' }); };
  let toSino = 0, sinoNote = '', twRefill = 0;
  // 台銀拆兩筆：房貸 → 台銀房貸戶；其餘預扣平攤 → 台銀 B 帳戶（2027 的 B 帳戶只剩電費預留平攤，其他預扣改到永豐）
  const loan = Math.min(toTW, twLoanAlloc_(y, m));
  add('郵局日常戶', '台銀房貸戶', loan, '房貸', 'twLoan');
  add('郵局日常戶', '台銀 B 帳戶', toTW - loan, y >= 2027 ? '電費預留平攤' : '房貸以外的預扣平攤（保險、稅費、學費等）', 'twB');
  // 信用卡：預設「沒有先圈存」，要轉整張帳單；只有 App 記錄過的圈存，才扣掉屬於這張帳單的部分（使用者確認的規則）
  const cb = cardBillPlan_(y, m), prepaidTW = cb.twPaid + prepaid;
  const cardAll = Math.max(0, cb.bill - cb.circled - prepaidTW), travelAmt = Math.min(cb.travel || 0, cardAll);
  // 提前繳過：從郵局日常戶轉的只剩沒繳的部分；國旅那一份已經由日常戶先墊，改成從國旅專款撥回日常戶（日常戶的淨支出不變）
  const cardLeft = Math.max(0, cardAll - cb.prepaid), cardAmt = cb.prepaid ? cardLeft : cardAll - travelAmt;
  const cardNote = m + ' 月 6 日帳單 $' + fmt_(cb.bill) + (cb.entered ? '（App 輸入）' : '（預估：App 記錄的刷卡 $' + fmt_(cb.spent) + '＋固定訂閱 $' + fmt_(cb.fixed) + '）') +
    (cb.circled ? '－已圈存 $' + fmt_(cb.circled) : '') + (prepaidTW ? '－台銀代繳 $' + fmt_(prepaidTW) : '') + (cb.prepaid ? '－' + prepayText_(cb.prepays) : '') + (cb.circled || prepaidTW || cb.prepaid ? '＝ $' + fmt_(cb.prepaid ? cardLeft : cardAll) : '；沒有先圈存，整張帳單都要轉') + (travelAmt && !cb.prepaid ? '；其中國旅刷卡 $' + fmt_(travelAmt) + ' 由永豐國旅專款付，郵局日常戶轉 $' + fmt_(cardAmt) : '');
  const billAmt = cb.entered ? cb.bill : null;
  add('郵局日常戶', '信用卡待繳戶', cardAmt, cardNote, 'card');
  if (list.length && list[list.length - 1].key === 'card') { list[list.length - 1].billEntered = billAmt != null; list[list.length - 1].billM = m; }
  if (cb.prepaid && !cardAmt) list.push({ key: 'card0', info: true, from: '郵局日常戶', to: '信用卡待繳戶', amount: 0, note: m + ' 月 6 日帳單 $' + fmt_(cb.bill) + '，' + prepayText_(cb.prepays) + (cb.prepaid >= cb.bill ? '，已繳清，不用轉' : '，剩下的已圈存或代繳，不用轉') });
  if (cb.prepaid) add('永豐國旅專款', '郵局日常戶', travelAmt, m + ' 月帳單裡的國旅刷卡已由日常戶提前繳，從國旅專款撥回（標成已轉會寫進永豐表的旅遊專款撥出）', 'travel');
  else add('永豐國旅專款', '信用卡待繳戶', travelAmt, m + ' 月帳單裡的國旅刷卡，從國旅專款付（標成已轉會寫進永豐表的旅遊專款撥出）；補助下來記「國旅補助」存回', 'travel');
  if (y >= 2027) {
    const tcol = 3 + m - 1, tsh = ss_(y).getSheetByName('總表');
    const post = num_(tsh.getRange(9, tcol).getValue()), emer = num_(tsh.getRange(10, tcol).getValue());
    add('郵局日常戶', '郵局公教優存', post, '定海神針');
    add('郵局日常戶', '永豐定存', emer, '緊急備用金');
    add('郵局日常戶', '元大交割戶', g2, '投資');
    toSino = h2; sinoNote = '平滑中心＋0050 定期定額';
    const trav = Math.round(travelAlloc_(y, m));
    const subIn = readLog_(y).filter(function (l) { return l.type === INCOME_LOG && l.name === TRAVEL_SUB_TYPE && l.m === m; }).reduce(function (t0, l) { return t0 + l.amount; }, 0);
    if (trav) sinoNote = '平滑中心（含國旅專款' + (trav - subIn ? '攤提 $' + fmt_(trav - subIn) : '') + (trav - subIn && subIn ? '、' : '') + (subIn ? '國旅補助存回 $' + fmt_(subIn) : '') + '）＋0050 定期定額';
    if (lifeReady_(y)) {   // 生活備用的錢也在這一筆裡，留在永豐活存
      const L = LIFE[y], life = num_(ss_(y).getSheetByName(L.sheet).getRange(L.allocRow, L.col0 + m - 1).getValue());
      if (life) sinoNote = sinoNote.replace('＋0050', '＋生活備用 $' + fmt_(life) + '（留在永豐活存）＋0050');
    }
  } else {
    // 2026：回補分成永豐、郵局優存、台銀三個來源
    const col = 1 + m;
    const sinoRefill = num_(ss_(y).getSheetByName('永豐銀行準備金定期定額').getRange(10, col).getValue());
    const postRefill = num_(ss_(y).getSheetByName('郵局優存帳戶').getRange(9, col).getValue());
    twRefill = num_(ss_(y).getSheetByName('台銀帳戶(預扣及攤平)').getRange(37, col).getValue());
    const postNet = f2 - postRefill;
    if (postNet > 0) add('郵局日常戶', '郵局公教優存', postNet, '定海神針' + (postRefill ? '（已扣掉本月從優存回補的 $' + fmt_(postRefill) + '）' : ''));
    else if (postNet < 0) add('郵局公教優存', '郵局日常戶', -postNet, '優存回補');
    else if (postRefill) list.push({ key: 'post0', info: true, from: '郵局公教優存', to: '郵局日常戶', amount: 0, note: '本月存入 $' + fmt_(f2) + ' 與回補 $' + fmt_(postRefill) + ' 互抵，不用轉帳' });
    toSino = g2; sinoNote = '0050 定期定額';
    refill = sinoRefill;
  }
  // 永豐：存入與回補互抵，只轉一次
  const net = refill - toSino;
  if (refill > 0 && net > 0) {
    add('永豐', '郵局日常戶', net, '回補 $' + fmt_(refill) + '，已扣掉要留在永豐的 ' + sinoNote + ' $' + fmt_(toSino) + '，只要轉這一筆');
  } else if (toSino - refill > 0) {
    add('郵局日常戶', '永豐', toSino - refill, sinoNote + (refill ? '（已扣掉回補 $' + fmt_(refill) + '）' : ''));
  }
  if (twRefill > 0) add('台銀 B 帳戶', '郵局日常戶', twRefill, '台銀回補日常戶');
  safe_(function () {
    const ym = y + '-' + String(m).padStart(2, '0');
    borrowsOpen_(y).filter(function (b) { return (b.y < y || b.m < m) && (!b.until || b.until <= ym); }).forEach(function (b) {
      add('郵局日常戶', b.y < y ? '永豐／台銀' : b.acct, b.amount, '歸還調用：' + b.name + '（' + b.y + '/' + b.m + ' 借出）', 'repay:' + b.id);
    });
  });
  // 顯示順序：先轉進郵局日常戶（錢先進來），再信用卡（6 號扣款最急）、房貸、B 帳戶，其他照原順序，歸還調用最後。只改順序，不改金額。
  const rank = function (x) { return x.key.indexOf('repay:') === 0 ? 5 : x.to === '郵局日常戶' ? 0 : ({ card: 1, card0: 1, travel: 1, twLoan: 2, twB: 3 })[x.key] || 4; };
  list.forEach(function (x, i) { x._i = i; });
  list.sort(function (a, b) { return rank(a) - rank(b) || a._i - b._i; });
  list.forEach(function (x) { delete x._i; });
  // 每筆的完成狀態與實際金額
  const st = allocState_(y, m);
  list.forEach(function (x) {
    x.planned = x.amount;
    const oldTW = (x.key === 'twLoan' || x.key === 'twB') && st.items['郵局日常戶>台銀 B 帳戶'];   // 拆開前已按「已轉」的合併那一筆
    const s0 = st.items[x.key] || (oldTW ? { at: oldTW.at, actual: x.amount } : null) || (st.legacy && x.key.indexOf('repay:') !== 0 ? { at: st.legacy, actual: x.amount } : null);
    x.done = s0 ? s0.at : ''; x.actual = s0 ? s0.actual : null;
  });
  const todo = list.filter(function (x) { return !x.info && x.key.indexOf('repay:') !== 0; });
  const allDone = todo.length > 0 && todo.every(function (x) { return x.done; }) && !list.some(function (x) { return x.key.indexOf('repay:') === 0; });
  const lastAt = todo.map(function (x) { return x.done; }).filter(Boolean).sort().pop() || '';
  return { debts: getDebts_(y), y: y, m: m, salary: pay || salary, spendable: spendable, refill: refill, list: list, done: allDone ? (st.legacy || lastAt) : '', legacy: st.legacy || '' };
}

// ===== 6-2. 圖表額外資料 =====
function monthExtra_(y, m, cutoff) {
  const rows = readLedger_(y, m), days = daysIn_(y, m);
  const cash = new Array(days).fill(0), card = new Array(days).fill(0), items = {};
  rows.forEach(function (r) {
    if (r.cat === '國旅' || isTopup_(r)) return;
    const d = parseInt(String(r.date).slice(8, 10), 10);
    if (d < 1 || d > days) return;
    if (r.pay === '現金') cash[d - 1] += r.amount; else card[d - 1] += r.amount;
    if (r.item && r.item !== '舊帳轉入' && r.cat !== '奉獻') {
      const k = r.item;
      items[k] = items[k] || { item: k, cat: r.cat, amount: 0, count: 0 };
      items[k].amount += r.amount; items[k].count += 1;
    }
  });
  const weekday = weekdayAvg_(y, m, cutoff) || [0, 0, 0, 0, 0, 0, 0];
  const weekdayLast = weekdayAvg_(y - 1, m, cutoff);
  const top = Object.keys(items).map(function (k) { return items[k]; })
    .sort(function (a, b) { return b.amount - a.amount; }).slice(0, 10);
  const pm = prevMonth_(y, m), ip = itemTotals_(pm.y, pm.m) || {};
  top.forEach(function (t) { t.prev = Math.round(ip[t.item] || 0); });
  return { daily: { cash: cash.map(Math.round), card: card.map(Math.round) }, items: top, weekday: weekday, weekdayLast: weekdayLast };
}

// 近 12 個月趨勢
function getTrend_(y, m) {
  y = +y; m = +m;
  const out = [];
  let ym = { y: y, m: m };
  for (let k = 0; k < 12; k++) {
    const cur = ym;
    const row = safe_(function () {
      if (ss_(cur.y)) {
        const t = readTop_(cur.y, cur.m);
        return { y: cur.y, m: cur.m, budget: t.budget, cash: t.cash, card: t.card, spent: t.spent };
      }
      const g = readOldGrid_(cur.y, cur.m);
      if (!g) return null;
      const s = g.reduce(function (a, r) { return a + r.amount; }, 0);
      return { y: cur.y, m: cur.m, budget: 0, cash: s, card: 0, spent: s };
    });
    const r0 = row || { y: cur.y, m: cur.m, budget: 0, cash: 0, card: 0, spent: 0, none: true };
    const ly = monthSpent_(cur.y - 1, cur.m); r0.ly = ly ? ly.spent : null;
    out.unshift(r0);
    ym = prevMonth_(ym.y, ym.m);
  }
  return out;
}

// ===== 6-3. 比較資料（上月、去年同期）=====
// 舊格式年度的滿月記帳（只讀，做去年比較用）
const LEGACY_MONTHLY = {
  2025: { firstCol: 4, totalRow: 11, incomeRow: 18, expenseRow: 38, netRow: 57, liquidRows: [4, 5, 6] }
};
function yearSeries_(y) {
  return cached_('Y' + y, 600, function () { return yearSeriesRaw_(y); });
}
function yearSeriesRaw_(y) {
  return safe_(function () {
    let sh, spec;
    if (ss_(y) && PROFILE[y]) {
      sh = ss_(y).getSheetByName('滿月記帳'); spec = PROFILE[y].monthly;
      spec = { firstCol: spec.firstCol, totalRow: spec.totalRow, incomeRow: spec.incomeRow, expenseRow: spec.expenseRow, netRow: spec.netRow,
               liquidRows: spec.accounts.filter(function (a) { return a.kind === '活存' || a.kind === '定存'; }).map(function (a) { return a.row; }) };
    } else if (CONFIG.oldGridFiles[y] && LEGACY_MONTHLY[y]) {
      sh = SpreadsheetApp.openById(CONFIG.oldGridFiles[y]).getSheetByName('滿月記帳'); spec = LEGACY_MONTHLY[y];
    } else return null;
    const last = Math.max(spec.totalRow, spec.incomeRow, spec.expenseRow, spec.netRow);
    const v = sh.getRange(1, 1, last, spec.firstCol + 12).getValues();
    const row = function (r) { const a = []; for (let i = 1; i <= 12; i++) a.push(num_(v[r - 1][spec.firstCol + i - 2])); return a; };
    const liquid = []; for (let i = 1; i <= 12; i++) liquid.push(spec.liquidRows.reduce(function (s, r) { return s + num_(v[r - 1][spec.firstCol + i - 2]); }, 0));
    return { y: y, total: row(spec.totalRow), income: row(spec.incomeRow), expense: row(spec.expenseRow), net: row(spec.netRow), liquid: liquid };
  });
}
// 某月各科目合計
function catTotals_(y, m) {
  return safe_(function () {
    const o = {};
    if (ss_(y)) { readTop_(y, m).cats.forEach(function (c) { o[c.name] = c.total; }); return o; }
    const g = readOldGrid_(y, m); if (!g) return null;
    g.forEach(function (r) { o[r.cat] = (o[r.cat] || 0) + r.amount; });
    return o;
  });
}
// 某月總花費（趨勢圖用）
function monthSpent_(y, m) {
  return safe_(function () {
    if (ss_(y)) { const t = readTop_(y, m); return { budget: t.budget, cash: t.cash, card: t.card, spent: t.spent }; }
    const g = readOldGrid_(y, m); if (!g) return null;
    const s = g.reduce(function (a, r) { return a + r.amount; }, 0);
    return { budget: 0, cash: s, card: 0, spent: s };
  });
}
// 某月各項目合計
function itemTotals_(y, m) {
  return safe_(function () {
    if (!ss_(y)) return null;
    const o = {};
    readLedger_(y, m).forEach(function (r) { if (r.item && !isTopup_(r)) o[r.item] = (o[r.item] || 0) + r.amount; });
    return o;
  });
}
// 星期分布（指定年份、截止月與天數）
function weekdayAvg_(y, m, cutoff) {
  const sum = [0, 0, 0, 0, 0, 0, 0], occ = [0, 0, 0, 0, 0, 0, 0];
  let ym = { y: y, m: m }, any = false;
  for (let k = 0; k < 3; k++) {
    const lim = k === 0 ? (cutoff || 0) : daysIn_(ym.y, ym.m);
    const cur = ym;
    const lr = safe_(function () { return ss_(cur.y) ? readLedger_(cur.y, cur.m) : readOldGrid_(cur.y, cur.m); });
    if (lr) {
      any = true;
      for (let d = 1; d <= lim; d++) occ[new Date(cur.y, cur.m - 1, d).getDay()]++;
      lr.forEach(function (r) {
        if (r.cat === '奉獻' || r.cat === '國旅' || isTopup_(r)) return;
        const d = parseInt(String(r.date).slice(8, 10), 10);
        if (d >= 1 && d <= lim) sum[new Date(cur.y, cur.m - 1, d).getDay()] += r.amount;
      });
    }
    ym = prevMonth_(ym.y, ym.m);
  }
  return any ? sum.map(function (s, i) { return occ[i] ? Math.round(s / occ[i]) : 0; }) : null;
}

// ===== 7. 圖表 =====
function getMonth_(y, m) {
  y = +y; m = +m;
  const top = readTop_(y, m);
  const time = timeProgress_(y, m, todayStr_());
  const pm = prevMonth_(y, m);
  const cur = dailyCum_(y, m), prev = safe_(function () { return dailyCum_(pm.y, pm.m); }),
        last = safe_(function () { return dailyCum_(y - 1, m); });
  const cutoff = time.ratio >= 1 ? cur.length : time.day;
  const curShown = cur.slice(0, Math.max(cutoff, 0));
  const extra = monthExtra_(y, m, cutoff);
  const same = function (arr) { return arr && cutoff ? arr[Math.min(cutoff, arr.length) - 1] : null; };
  return {
    y: y, m: m, budget: top.budget, spent: top.spent, cash: top.cash, card: top.card,
    spendRatio: top.budget ? top.spent / top.budget : 0, timeRatio: time.ratio,
    status: top.left < 0 ? 'over' : (top.budget && top.spent / top.budget > time.ratio + 0.05 ? 'fast' : 'ok'),
    curves: { cur: curShown, prev: prev, last: last, prevLabel: pm.m + '月', lastLabel: (y - 1) + '/' + m },
    sameDay: { day: cutoff, prev: same(prev), last: same(last) },
    daily: extra.daily, items: extra.items, weekday: extra.weekday, weekdayLast: extra.weekdayLast,
    catsPrev: catTotals_(pm.y, pm.m), catsLast: catTotals_(y - 1, m),
    cats: top.cats.filter(function (c) { return c.budget > 0 || c.total > 0; }).map(function (c) {
      return { name: c.name, budget: c.budget, cash: c.cash, card: c.card, total: c.total, pace: pace_(c.name, c.total, c.budget, time.ratio), travel: !!c.travel };
    })
  };
}

// safe_：讀附屬資料失敗時回傳 null、畫面照常顯示。吞掉的錯誤寫進 Apps Script 執行紀錄，
// 並記一次數：cached_ 看到這次計算中有吞錯，就不把（可能缺漏的）結果寫進快取。
var _safeFails = 0;
function safe_(fn) {
  try { return fn(); }
  catch (e) { _safeFails++; try { console.warn('safe_ 吞掉的錯誤：' + (e && e.stack ? e.stack : e)); } catch (x) {} return null; }
}

function getCategory_(y, m, cat) {
  y = +y; m = +m;
  const top = readTop_(y, m);
  const time = timeProgress_(y, m, todayStr_());
  const c = top.cats.filter(function (x) { return x.name === cat; })[0];
  if (!c) throw new Error('找不到科目：' + cat);
  const entries = readLedger_(y, m).filter(function (r) { return r.cat === cat; })
    .sort(function (a, b) { return a.date < b.date ? 1 : (a.date > b.date ? -1 : b.row - a.row); });
  // 近 3 個月同項目平均
  const hist = {};
  let ym = { y: y, m: m };
  for (let i = 0; i < 3; i++) {
    ym = prevMonth_(ym.y, ym.m);
    if (!ss_(ym.y)) continue;
    safe_(function () {
      readLedger_(ym.y, ym.m).forEach(function (r) {
        if (r.cat !== cat || !r.item || r.item === '舊帳轉入') return;
        (hist[r.item] = hist[r.item] || []).push(r.amount);
      });
    });
  }
  entries.forEach(function (r) {
    const h = hist[r.item];
    if (h && h.length >= 2) {
      const avg = h.reduce(function (s, x) { return s + x; }, 0) / h.length;
      if (r.amount > avg * CONFIG.flagRatio) {
        r.flag = '高於「' + r.item + '」近 3 個月平均 $' + fmt_(avg) + '，約 ' + (r.amount / avg).toFixed(1) + ' 倍';
      }
    }
  });
  const pm = prevMonth_(y, m);
  const cur = dailyCum_(y, m, cat);
  const cutoff = time.ratio >= 1 ? cur.length : time.day;
  const order = top.cats.filter(function (x) { return x.budget > 0 || x.total > 0; }).map(function (x) { return x.name; });
  const days = daysIn_(y, m), dc = new Array(days).fill(0), dk = new Array(days).fill(0), items = {};
  entries.forEach(function (r) {
    const dd = parseInt(String(r.date).slice(8, 10), 10);
    if (dd >= 1 && dd <= days) { if (r.pay === '現金') dc[dd - 1] += r.amount; else dk[dd - 1] += r.amount; }
    const k = r.item || cat; items[k] = items[k] || { item: k, amount: 0, count: 0, prev: 0 }; items[k].amount += r.amount; items[k].count++;
  });
  safe_(function () { if (ss_(pm.y)) readLedger_(pm.y, pm.m).forEach(function (r) { if (r.cat !== cat) return; const k = r.item || cat; items[k] = items[k] || { item: k, amount: 0, count: 0, prev: 0 }; items[k].prev += r.amount; }); });
  const itemList = Object.keys(items).map(function (k) { return items[k]; }).sort(function (a, b) { return b.amount - a.amount || b.prev - a.prev; });
  return {
    y: y, m: m, cat: cat, order: order,
    budget: c.budget, cash: c.cash, card: c.card, total: c.total,
    pace: pace_(cat, c.total, c.budget, time.ratio), daysLeft: time.daysLeft,
    curves: { cur: cur.slice(0, Math.max(cutoff, 0)), prev: safe_(function () { return dailyCum_(pm.y, pm.m, cat); }),
              last: safe_(function () { return dailyCum_(y - 1, m, cat); }), prevLabel: pm.m + '月', lastLabel: (y - 1) + '/' + m },
    flagged: entries.filter(function (r) { return r.flag; }), entries: entries,
    daily: { cash: dc.map(Math.round), card: dk.map(Math.round) }, items: itemList
  };
}

// ===== 7-1. 科目明細的進階分析（切換到時才載入）=====
const SIZE_BUCKETS = [[0, 100, '100以下'], [100, 300, '100–300'], [300, 500, '300–500'], [500, 1000, '500–1千'], [1000, 3000, '1千–3千'], [3000, 1e12, '3千以上']];
function bucketOf_(a) { for (let i = 0; i < SIZE_BUCKETS.length; i++) if (a >= SIZE_BUCKETS[i][0] && a < SIZE_BUCKETS[i][1]) return i; return SIZE_BUCKETS.length - 1; }
function getCategoryMore_(y, m, cat) {
  y = +y; m = +m;
  const time = timeProgress_(y, m, todayStr_());
  const cutoff = time.ratio >= 1 ? daysIn_(y, m) : time.day;
  const col = CATS.indexOf(cat);
  const months = [];
  let ym = { y: y, m: m };
  const ledgers = {};
  for (let k = 0; k < 12; k++) {
    const cur = ym;
    const row = { y: cur.y, m: cur.m, total: 0, cash: 0, card: 0, budget: 0, count: 0, avg: 0, ly: null, none: true };
    safe_(function () {
      if (ss_(cur.y)) {
        const t = readTop_(cur.y, cur.m), c = t.cats.filter(function (x) { return x.name === cat; })[0];
        if (c) { row.total = c.total; row.cash = c.cash; row.card = c.card; row.budget = c.budget; row.none = false; }
        const lr = readLedger_(cur.y, cur.m).filter(function (r) { return r.cat === cat; });
        ledgers[cur.y + '-' + cur.m] = lr;
        const real = lr.filter(function (r) { return r.item !== '舊帳轉入'; });
        row.count = real.length; row.avg = real.length ? Math.round(real.reduce(function (s, r) { return s + r.amount; }, 0) / real.length) : 0;
      } else {
        const g = readOldGrid_(cur.y, cur.m);
        if (g) { row.total = g.filter(function (r) { return r.cat === cat; }).reduce(function (s, r) { return s + r.amount; }, 0); row.cash = row.total; row.none = false; }
      }
    });
    const lt = catTotals_(cur.y - 1, cur.m); row.ly = lt ? Math.round(lt[cat] || 0) : null;
    months.unshift(row);
    ym = prevMonth_(ym.y, ym.m);
  }
  // 單筆金額分布：本月 vs 前 3 個月平均
  const curRows = (ledgers[y + '-' + m] || []).filter(function (r) { return r.item !== '舊帳轉入'; });
  const dist = SIZE_BUCKETS.map(function (b) { return { label: b[2], count: 0, amount: 0, prev: 0 }; });
  curRows.forEach(function (r) { const i = bucketOf_(r.amount); dist[i].count++; dist[i].amount += r.amount; });
  let pm = { y: y, m: m }, nPrev = 0;
  for (let k = 0; k < 3; k++) {
    pm = prevMonth_(pm.y, pm.m);
    const lr = ledgers[pm.y + '-' + pm.m];
    if (!lr) continue;
    const real = lr.filter(function (r) { return r.item !== '舊帳轉入'; });
    if (!real.length) continue;
    nPrev++;
    real.forEach(function (r) { dist[bucketOf_(r.amount)].prev++; });
  }
  dist.forEach(function (b) { b.prev = nPrev ? Math.round(b.prev / nPrev * 10) / 10 : null; });
  // 星期分布：近 3 個月 vs 去年同期
  const wk = function (yy, mm, lim0) {
    const sum = [0, 0, 0, 0, 0, 0, 0], occ = [0, 0, 0, 0, 0, 0, 0];
    let q = { y: yy, m: mm }, any = false;
    for (let k = 0; k < 3; k++) {
      const lim = k === 0 ? lim0 : daysIn_(q.y, q.m), cq = q;
      const lr = ledgers[cq.y + '-' + cq.m] || safe_(function () { return ss_(cq.y) ? readLedger_(cq.y, cq.m) : readOldGrid_(cq.y, cq.m); });
      if (lr) {
        any = true;
        for (let d = 1; d <= lim; d++) occ[new Date(cq.y, cq.m - 1, d).getDay()]++;
        lr.forEach(function (r) { if (r.cat !== cat) return; const d = parseInt(String(r.date).slice(8, 10), 10); if (d >= 1 && d <= lim) sum[new Date(cq.y, cq.m - 1, d).getDay()] += r.amount; });
      }
      q = prevMonth_(q.y, q.m);
    }
    return any ? sum.map(function (s, i) { return occ[i] ? Math.round(s / occ[i]) : 0; }) : null;
  };
  return { y: y, m: m, cat: cat, months: months, dist: dist, distPrevMonths: nPrev, weekday: wk(y, m, cutoff), weekdayLast: wk(y - 1, m, cutoff) };
}

// ===== 15. 預扣帳戶繳費、預算調撥、信用卡對帳（共用《App紀錄》表）=====
const EVERY = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], EVEN = [2, 4, 6, 8, 10, 12];
// 每項的月份只有「整年都還沒排金額」時才用；平常哪個月要繳以試算表排的金額為準（見 prepaidDue_）
const PREPAID = {
  2026: [
    { acct: '台銀', sheet: '台銀帳戶(預扣及攤平)', firstCol: 2, items: [
      [11, '房貸', EVERY, 20], [13, '保險費（季繳）', [2, 4, 6, 10]], [12, '產險保費', [6]], [14, '女兒意外險', [5]],
      [15, '大白車險', [4]], [16, '綜所稅', [5]], [17, '房屋稅', [4]], [18, '地價稅', [10]],
      [19, '大白牌照稅', [3]], [20, '小白牌照稅', [3]], [21, '機車燃料費', [2]], [22, '大白燃料費', [6]], [23, '小白燃料費', [6]],
      [24, '小布丁夏令營', [6]], [26, '小布丁鋼琴', EVERY], [35, '小布丁畫畫課', EVEN], [25, '小布丁英語', EVERY],
      [27, '小布丁學費', [3, 9]], [28, '小布丁社團費', [3, 9]], [29, '電費', EVEN], [31, '自來水費', EVEN],
      [30, '電信費', EVERY], [32, '瓦斯費', EVEN], [33, '營養午餐', [4, 10]]] }
  ],
  2027: [
    { acct: '台銀', sheet: '台銀帳戶_預扣及攤平', firstCol: 2, items: [[7, '房貸', EVERY, 20], [8, '電費', EVEN]] },
    { acct: '永豐', sheet: '永豐銀行準備金定期定額', firstCol: 2, items: [
      [10, '保險費（季繳）', [2, 4, 6, 10]], [11, '女兒意外險', [5]], [12, '大白車險', [4]], [13, '產險保費', [6]],
      [14, '綜所稅', [5]], [15, '房屋稅', [4]], [16, '地價稅', [10]], [17, '大白牌照稅', [3]], [18, '小白牌照稅', [3]],
      [19, '機車燃料費', [2]], [20, '大白燃料費', [6]], [21, '小白燃料費', [6]], [22, '小布丁夏令營／寒假營', [6, 11]],
      [24, '小布丁鋼琴', EVERY], [27, '小布丁畫畫課', EVEN], [23, '小布丁英語', EVERY], [25, '小布丁學費', [3, 9]],
      [26, '小布丁社團費', [3, 9]], [30, '自來水費', EVEN], [29, '電信費', EVERY], [31, '瓦斯費', EVEN],
      [28, '營養午餐', [4, 10]], [32, '汽車保養維修', [4, 10]]] }
  ]
};
const TRACK_START = { 2026: 11 };   // 這個月份以前的攤平表是歷史實際數，不移動
const LOG_HEAD = ['記錄時間', '類型', '日期', '月份', '項目／科目', '金額', '帳戶／來源', '目標／列號', '原計畫', '備註', '資料'];
function logSheet_(y) {
  const s = ss_(y); if (!s) throw new Error(y + ' 年的試算表尚未設定');
  let sh = s.getSheetByName('App紀錄');
  if (!sh) {
    sh = s.insertSheet('App紀錄');
    sh.getRange(1, 1, 1, LOG_HEAD.length).setValues([LOG_HEAD]).setFontWeight('bold').setBackground('#EBDEF0');
    sh.setFrozenRows(1);
  }
  return sh;
}
function readLog_(y) {
  if (!ss_(y)) return [];
  return cached_('LOG' + y, 300, function () {
    const s = ss_(y), sh = s.getSheetByName('App紀錄');
    if (!sh || sh.getLastRow() < 2) return [];
    const n = sh.getLastRow() - 1, vals = sh.getRange(2, 1, n, LOG_HEAD.length).getValues();
    // 「資料」欄若被試算表自動轉成時間（例如調用編號 2026:56 → 2026:56:00），改讀顯示文字，再由 borrowId_ 還原
    const isD = function (x) { return Object.prototype.toString.call(x) === '[object Date]'; };
    const disp = vals.some(function (r) { return isD(r[10]); }) ? sh.getRange(2, 11, n, 1).getDisplayValues() : null;
    return vals.map(function (r, i) {
      return { row: i + 2, at: r[0] instanceof Date ? r[0].getTime() : 0, type: String(r[1] || ''), date: dateText_(r[2]), m: num_(r[3]), name: String(r[4] || ''), amount: num_(r[5]),
               acct: String(r[6] || ''), target: String(r[7] || ''), planned: r[8] === '' ? null : num_(r[8]), note: String(r[9] || ''), data: isD(r[10]) && disp ? String(disp[i][0]) : String(r[10] || '') };
    }).filter(function (r) { return r.type; });
  });
}
function appendLog_(y, rec) {
  const sh = logSheet_(y);
  sh.appendRow([new Date(), rec.type, rec.date || todayStr_(), rec.m || '', rec.name || '', rec.amount || 0, rec.acct || '', rec.target || '', rec.planned == null ? '' : rec.planned, rec.note || '', rec.data || '']);
  bumpVer_();
}
function deleteLog_(y, row, expect) {
  const sh = logSheet_(+y); row = +row;
  if (row < 2 || row > sh.getLastRow()) throw new Error('紀錄不存在');
  const r = readLog_(+y).filter(function (x) { return x.row === row; })[0];
  // 前端帶了這筆的類型／金額就先核對：整列刪除會讓下面的列往上移，逾時重送或畫面過期時不能刪到別筆
  const e = expect || {};
  if ((e.type && (!r || r.type !== e.type)) || (e.amount != null && e.amount !== '' && (!r || Math.round(Math.abs(r.amount)) !== Math.round(Math.abs(num_(e.amount))))))
    throw new Error('這筆紀錄已經變動（可能已經刪過，或列的位置換了），沒有刪除任何東西。請重新整理後再試');
  if (r && r.type === '繳費' && r.data) replayPrepaid_(+y, sh, r);   // 還原攤平表
  if (r && r.type === INCOME_LOG) undoIncomeCell_(+y, r);
  if (r && r.type === '帳單') undoBillSync_(+y, r);
  if (r && (r.type === CIRCLE_LOG || r.type === PREPAY_LOG)) undoCircle_(+y, r);   // 還原月表 N4（之後又有修改就擋下）
  if (r && r.type === LIFE_LOG && LIFE[+y]) { const L = LIFE[+y]; addBorrowCell_(+y, r.m, { sheet: L.sheet, row: L.payRow, col0: L.col0 }, -r.amount); }   // 還原生活備用支付
  if (r && (r.type === EF_LOG || r.type === EF_REPAY_LOG) && EFUSE[+y]) { const E = EFUSE[+y]; addBorrowCell_(+y, r.m, { sheet: E.sheet, row: E.row, col0: E.col0 }, r.type === EF_LOG ? -r.amount : r.amount); }   // 還原備用金動用／補回
  sh.deleteRow(row);
  bumpVer_();
  return { ok: true, message: '已刪除紀錄' };
}
// 刪除一筆繳費後，重算這個項目在攤平表上被 App 動過的格子。
// 每一格的「原始狀態」存在第一筆動到它的紀錄裡（prevM／prevMM）；
// 把剩下的紀錄依原本順序重放一次（和 recordPrepaid_ 寫入的規則相同），
// 就不會因為刪除順序不同而留下錯的數字。原始狀態也會交給新的第一筆紀錄保存。
function replayPrepaid_(y, logSh, del) {
  const all = readLog_(y).filter(function (x) { return x.type === '繳費' && x.target === del.target && x.data; })
    .map(function (x) { return { row: x.row, m: x.m, amount: x.amount, d: JSON.parse(x.data) }; });
  const d0 = all.filter(function (x) { return x.row === del.row; })[0].d;
  const orig = {};       // 欄號 → 原始狀態
  all.forEach(function (x) {
    if (!(x.d.colM in orig)) orig[x.d.colM] = x.d.prevM;
    if (x.d.colMM && x.d.colMM !== x.d.colM && !(x.d.colMM in orig)) orig[x.d.colMM] = x.d.prevMM;
  });
  const rest = all.filter(function (x) { return x.row !== del.row; });
  const state = {}, sumByM = {}, owner = {};   // owner：剩下的紀錄中，第一筆動到某欄的是哪一筆
  rest.forEach(function (x) {
    if (x.d.colMM && x.d.colMM !== x.d.colM) { if (!(x.d.colMM in owner)) owner[x.d.colMM] = { x: x, key: 'prevMM' }; state[x.d.colMM] = { v: 0 }; }
    if (!(x.d.colM in owner)) owner[x.d.colM] = { x: x, key: 'prevM' };
    sumByM[x.m] = (sumByM[x.m] || 0) + x.amount;
    state[x.d.colM] = { v: sumByM[x.m] };
  });
  const sh2 = ss_(y).getSheetByName(d0.sheet);
  Object.keys(orig).forEach(function (col) { restoreCell_(sh2, d0.row, +col, col in state ? state[col] : orig[col]); });
  // 原始狀態改由新的第一筆紀錄保存
  Object.keys(owner).forEach(function (col) {
    const o = owner[col];
    if (JSON.stringify(o.x.d[o.key]) === JSON.stringify(orig[col])) return;
    o.x.d[o.key] = orig[col];
    logSh.getRange(o.x.row, LOG_HEAD.length).setValue(JSON.stringify(o.x.d));
  });
}
function restoreCell_(sh, row, col, prev) {
  const r = sh.getRange(row, col);
  if (prev && prev.f) r.setFormula(prev.f); else r.setValue(prev && prev.v !== undefined ? prev.v : '');
}

// ---- 預扣繳費 ----
function prepaidItems_(y) {
  const out = [];
  (PREPAID[y] || []).forEach(function (a) {
    const vals = safe_(function () { return cached_('PP' + y + a.sheet, ttlFor_(y, 12), function () {
      return ss_(y).getSheetByName(a.sheet).getRange(1, 1, 60, a.firstCol + 12).getValues().map(function (r) { return r.map(function (x) { return x instanceof Date ? '' : x; }); });
    }); }) || [];
    a.items.forEach(function (it) {
      const row = it[0], plan = [];
      for (let m = 1; m <= 12; m++) plan.push(num_((vals[row - 1] || [])[a.firstCol + m - 2]));
      out.push({ key: a.acct + ':' + row, acct: a.acct, sheet: a.sheet, firstCol: a.firstCol, row: row, name: it[1], months: it[2], dueDay: it[3] || 0, plan: plan });
    });
  });
  return out;
}
function dueDate_(y, m, dueDay) { const d = dueDay || daysIn_(y, m); return y + '-' + String(m).padStart(2, '0') + '-' + String(Math.min(d, daysIn_(y, m))).padStart(2, '0'); }
// 這個月要不要繳：試算表那個月有排金額就要；每月固定的項目沒填金額也算；整年都沒排金額才看 PREPAID 的月份
function prepaidDue_(it, m) {
  if (it.plan[m - 1] > 0 || it.months.length === 12) return true;
  return !it.plan.some(function (x) { return x > 0; }) && it.months.indexOf(m) >= 0;
}
function getPrepaid_(y, m) {
  y = +y; m = +m;
  const items = prepaidItems_(y), log = readLog_(y).filter(function (r) { return r.type === '繳費'; }), today = todayStr_();
  const list = items.map(function (it) {
    const paid = log.filter(function (r) { return r.target === it.key && r.m === m; });
    const due = prepaidDue_(it, m);
    let planned = it.plan[m - 1], est = false;
    if (!planned) { const nz = it.plan.filter(function (x) { return x > 0; }); if (nz.length) { planned = Math.round(nz.reduce(function (a, b) { return a + b; }, 0) / nz.length); est = true; } }
    const paidAmt = paid.reduce(function (s, r) { return s + r.amount; }, 0);
    const dd = dueDate_(y, m, it.dueDay);
    const status = paid.length ? 'paid' : (!due ? 'none' : (today > dd ? 'overdue' : (today >= dueDate_(y, m, Math.max(1, (it.dueDay || daysIn_(y, m)) - 5)) ? 'soon' : 'todo')));
    return { key: it.key, acct: it.acct, name: it.name, due: due, every: it.months.length === 12, dueDate: dd, planned: planned, est: est, paid: paidAmt,
             paidDate: paid.length ? paid[paid.length - 1].date : '', logRows: paid.map(function (r) { return r.row; }), status: status };
  });
  const shown = list.filter(function (x) { return x.due || x.paid; });
  // 上個月剛繳、這個月不用繳的（1 月不跨年看：兩年的列號不同）
  const justPaid = list.filter(function (x) { return !x.due && !x.paid && log.some(function (r) { return r.target === x.key && r.m === m - 1; }); }).map(function (x) { return x.name; });
  return { y: y, m: m, items: list, due: shown, justPaid: justPaid,
           totalPlanned: shown.filter(function (x) { return x.due; }).reduce(function (s, x) { return s + x.planned; }, 0),
           totalPaid: shown.reduce(function (s, x) { return s + x.paid; }, 0),
           unpaid: shown.filter(function (x) { return x.due && !x.paid; }).length,
           overdue: shown.filter(function (x) { return x.status === 'overdue'; }).length };
}
function cellState_(r) { const f = r.getFormula(); return f ? { f: f } : { v: r.getValue() }; }
function recordPrepaid_(a) {
  const date = String(a.date || todayStr_()).slice(0, 10), d = parseDate_(date);
  const y = d.y, m = +a.m || d.m, amt = Math.round(num_(String(a.amount).replace(/,/g, '')));
  if (!amt) throw new Error('請輸入金額');
  const it = prepaidItems_(y).filter(function (x) { return x.key === a.key; })[0];
  if (!it) throw new Error('找不到這個預扣項目');
  const lock = scriptLock_(10000);
  try {
    const sh = ss_(y).getSheetByName(it.sheet), colM = it.firstCol + m - 1;
    // 找出原本排定的月份（本月沒排、但別的月份有排且尚未繳）
    const paidMonths = readLog_(y).filter(function (r) { return r.type === '繳費' && r.target === it.key; }).map(function (r) { return r.data ? JSON.parse(r.data).mm : r.m; });
    let mm = m;
    if (!it.plan[m - 1]) {
      let best = null;
      const start = TRACK_START[y] || 1;
      it.plan.forEach(function (v, i) { const mo = i + 1; if (v > 0 && mo !== m && mo >= start && paidMonths.indexOf(mo) < 0 && (best === null || Math.abs(mo - m) < Math.abs(best - m))) best = mo; });
      if (best !== null && Math.abs(best - m) <= 3) mm = best;
    }
    const colMM = it.firstCol + mm - 1;
    const prevM = cellState_(sh.getRange(it.row, colM)), prevMM = colMM !== colM ? cellState_(sh.getRange(it.row, colMM)) : null;
    const planned = it.plan[mm - 1];
    if (colMM !== colM) sh.getRange(it.row, colMM).setValue(0);
    const already = readLog_(y).filter(function (r) { return r.type === '繳費' && r.target === it.key && r.m === m; }).reduce(function (s, r) { return s + r.amount; }, 0);
    sh.getRange(it.row, colM).setValue(already + amt);
    appendLog_(y, { type: '繳費', date: date, m: m, name: it.name, amount: amt, acct: it.acct, target: it.key, planned: planned || null, note: a.note || '',
      data: JSON.stringify({ sheet: it.sheet, row: it.row, colM: colM, colMM: colMM, mm: mm, prevM: prevM, prevMM: prevMM }) });
    const nz = it.plan.filter(function (x) { return x > 0; }), est = nz.length ? Math.round(nz.reduce(function (s2, x) { return s2 + x; }, 0) / nz.length) : 0;
    const diff = planned ? amt - planned : null;
    return { ok: true, message: '已記錄繳費：' + it.name + ' $' + fmt_(amt) + '（' + it.acct + '，' + d.m + '/' + d.d + '）' + (diff ? '｜比計畫' + (diff > 0 ? '多 $' : '少 $') + fmt_(Math.abs(diff)) : (!planned && est ? '｜本月原無計畫金額（平常約 $' + fmt_(est) + '）' : '')) + (mm !== m ? '｜已把 ' + mm + ' 月的計畫移到 ' + m + ' 月' : '') };
  } finally { lock.releaseLock(); }
}

// ---- 預算調撥（只影響 App 顯示的科目預算，總預算不變）----
function transfersFor_(y, m) { return readLog_(y).filter(function (r) { return r.type === '調撥' && r.m === m; }); }
function transferBudget_(a) {
  const y = +a.y, m = +a.m, amt = Math.round(num_(a.amount));
  if (!amt || amt < 0) throw new Error('請輸入調撥金額');
  if (a.from === a.to) throw new Error('請選擇不同的科目');
  if (CATS.indexOf(a.from) < 0 || CATS.indexOf(a.to) < 0) throw new Error('科目錯誤');
  appendLog_(y, { type: '調撥', date: todayStr_(), m: m, name: a.from, amount: amt, acct: a.from, target: a.to, note: a.note || '' });
  return { ok: true, message: '已從「' + a.from + '」調撥 $' + fmt_(amt) + ' 到「' + a.to + '」' };
}

// ---- 信用卡帳單對帳（帳單 P 月 6 日扣款＝P-1 月 1～22 日＋P-2 月 23 日以後）----
function getBill_(y, m) {
  y = +y; m = +m;
  const p1 = prevMonth_(y, m), p2 = prevMonth_(p1.y, p1.m);
  const pick = function (ym, cond) { return safe_(function () { return readLedger_(ym.y, ym.m).filter(function (r) { return r.pay === '信用卡' && cond(parseInt(r.date.slice(8, 10), 10)); }); }) || []; };
  const rows = pick(p2, function (dd) { return dd > 22; }).concat(pick(p1, function (dd) { return dd <= 22; }))
    .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  let recorded = rows.reduce(function (s, r) { return s + r.amount; }, 0), fixed = 0;
  if (y >= 2027) fixed = num_(safe_(function () { return readTop_(y, m).cardBillCell; }));
  recorded += fixed;
  const logs = readLog_(y).filter(function (r) { return r.type === '帳單' && r.m === m; });
  const isDetail = function (r) { return String(r.data || '').charAt(0) === '['; };
  const bill = logs.filter(function (r) { return !isDetail(r); }).pop() || null;      // 你輸入的帳單金額（data 是空的或 {sync}）
  const detail = logs.filter(isDetail).pop();                                          // 最後一次貼上的明細
  const subs = safe_(function () { return subsForBill_(y, m); }) || [];
  const prepays = safe_(function () { return cardPrepays_(y, m); }) || [], prepaid = prepays.reduce(function (s, x) { return s + x.amount; }, 0);
  return { y: y, m: m, subs: subs, prepays: prepays, prepaid: prepaid, from: p2.y + '-' + String(p2.m).padStart(2, '0') + '-23', to: p1.y + '-' + String(p1.m).padStart(2, '0') + '-22',
           rows: rows, fixed: fixed, detail: detail ? safe_(function () { return JSON.parse(detail.data); }) : null, detailTotal: detail ? detail.amount : null, recorded: recorded, bill: bill ? bill.amount : null, billRow: bill ? bill.row : null, diff: bill ? bill.amount - recorded : null };
}
// 對帳找差異：在帳單期間前後 3 天，找金額相同、或算式裡含這個數字的紀錄
function findAmount_(a) {
  const y = +a.y, m = +a.m, amt = Math.round(num_(a.amount));
  if (!amt) throw new Error('請輸入要找的金額');
  const b = getBill_(y, m), from = addDaysStr_(b.from, -3), to = addDaysStr_(b.to, 3);
  const c0 = a.center ? addDaysStr_(a.center, -3) : null, c1 = a.center ? addDaysStr_(a.center, 3) : null;
  const out = [];
  cardPool_(a.center ? [a.center] : [], b).forEach(function (r) {
    {
      if (!((r.date >= from && r.date <= to) || (c0 && r.date >= c0 && r.date <= c1))) return;
      const text = (r.note || '') + ' ' + (r.item || '');
      const terms = (text.match(/\d+(?:\.\d+)?/g) || []).map(Number);
      let kind = null;
      if (Math.round(r.amount) === amt) kind = 'exact';
      else if (terms.indexOf(amt) >= 0) kind = 'term';
      if (!kind) return;
      const inPeriod = r.date >= b.from && r.date <= b.to;
      const hints = [];
      if (r.pay === '現金') hints.push('記成現金，若這是刷卡消費就是誤記');
      if (kind === 'term') hints.push('包在 ' + r.date.slice(5).replace('-', '/') + '「' + r.cat + '」的算式裡');
      if (!inPeriod) hints.push('日期在帳單期間外');
      if (r.pay === '信用卡' && kind === 'exact' && inPeriod) hints.push('已記為本期刷卡');
      out.push({ date: r.date, cat: r.cat, item: r.item, pay: r.pay, amount: r.amount, note: r.note, row: r.row, kind: kind, inPeriod: inPeriod, hints: hints });
    }
  });
  out.sort(function (p, q) { const w = function (x) { return (x.pay === '信用卡' && x.kind === 'exact' && x.inPeriod) ? 2 : (x.kind === 'exact' ? 0 : 1); }; return w(p) - w(q) || (p.date < q.date ? -1 : 1); });
  return { amount: amt, from: from, to: to, matches: out };
}
// 解析貼上的帳單明細（支援「日期 店名：NTD 金額」一行一筆，以及聯邦 App 兩行一筆）
const BILL_SKIP = /(應繳|已繳|餘額|新增|調整\)?款項|最低|查證|帳單日期|截止|額度|紅利|點數|循環|利率|合計|總計|小計|前期|上期|注意|信用卡帳單明細|離開|最近一期|帳單$)/;
const AMT_TAG = /(-?)\s*(?:NTD|NT\$|TWD|NT|\$)\s*(-?)\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*$/i;
function parseBillLines_(text, y) {
  const norm = String(text || '').replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 65248); })
    .replace(/，/g, ',').replace(/\u00a0/g, ' ');
  const out = []; let cur = null, skipNext = false;
  const push = function () { if (cur && cur.amount) out.push({ amount: cur.amount, date: cur.date || '', iso: cur.iso || '', desc: (cur.desc || '').replace(/[：:]\s*$/, '').trim().slice(0, 40) }); cur = null; };
  norm.split(/\r?\n/).forEach(function (raw) {
    let L = raw.trim(); if (!L) return;
    if (BILL_SKIP.test(L) && !/[：:]\s*(?:NTD|NT\$|TWD)/i.test(L)) { push(); skipNext = !/\d/.test(L.replace(/\d{3,4}[\/\-.]\d{1,2}[\/\-.]\d{1,2}/g, '')); return; }
    let date = '', iso = '';
    const full = L.match(/^\s*(\d{3,4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/) || L.match(/(?:^|\s)(\d{3,4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})(?=\s|$)/);
    const short = full ? null : L.match(/^\s*(\d{1,2})[\/\-](\d{1,2})(?=\s)/);
    if (full) { let yy = +full[1]; if (yy < 1911) yy += 1911; date = (+full[2]) + '/' + (+full[3]); iso = yy + '-' + String(+full[2]).padStart(2, '0') + '-' + String(+full[3]).padStart(2, '0'); L = L.replace(full[0], ' '); }
    else if (short) { date = (+short[1]) + '/' + (+short[2]); L = L.replace(short[0], ' '); }
    L = L.replace(/\*+\s*\d{4}/g, ' ').replace(/\d{4}-\d{4}-\d{4}-\d{4}/g, ' ').trim();
    let amt = null, desc = '';
    const tag = L.match(AMT_TAG);
    if (tag) { amt = (tag[1] || tag[2] ? -1 : 1) * Number(tag[3].replace(/,/g, '')); desc = L.slice(0, tag.index).trim(); }
    else {
      const m2 = L.match(/(-?\d{1,3}(?:,\d{3})+|-?\d+)(?:\.\d+)?\s*$/);
      if (m2 && (L.length === m2[0].length || /\s/.test(L.charAt(m2.index - 1)))) { amt = Math.round(Number(m2[1].replace(/,/g, ''))); desc = L.slice(0, m2.index).trim(); }
      else desc = L;
    }
    if (amt !== null && (!amt || Math.abs(amt) > 1000000)) amt = null;
    if (skipNext) { skipNext = false; if (amt !== null && !desc && !date) return; }
    if (amt !== null) {
      if (cur && cur.amount) push();
      cur = cur || {};
      cur.amount = Math.round(amt); if (date) { cur.date = date; cur.iso = iso; } if (desc) cur.desc = ((cur.desc || '') + ' ' + desc).trim();
    } else if (date) {
      if (cur && cur.amount && !cur.date) { cur.date = date; cur.iso = iso; if (desc && !cur.desc) cur.desc = desc; }
      else { push(); cur = { date: date, iso: iso, desc: desc }; }
    } else if (desc) {
      if (cur && cur.amount && cur.date) push();
      cur = cur || {}; cur.desc = ((cur.desc || '') + ' ' + desc).trim();
    }
  });
  push();
  return out;
}
function lineIso_(L, b) {
  if (L.iso) return L.iso;
  if (!L.date) return '';
  const p = L.date.split('/'), mo = +p[0], d = +p[1];
  const fy = +b.from.slice(0, 4), fm = +b.from.slice(5, 7), ty = +b.to.slice(0, 4);
  const yy = mo === fm ? fy : (mo > +b.to.slice(5, 7) && fy < ty ? fy : ty);
  return yy + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}
// 店名比對用：全形轉半形、去掉標點空白與數字、轉大寫
function normName_(t) {
  return String(t || '').replace(/[\uFF01-\uFF5E]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 65248); })
    .replace(/（.*?）|\(.*?\)|〔.*?〕/g, '').replace(/[\s\-－:：*＊\/.,，、]/g, '').replace(/\d+/g, '').toUpperCase().slice(0, 12);
}
function instNo_(t) {   // 分期期數，例如（03/03）→ "3/3"
  const m = String(t || '').replace(/[\uFF10-\uFF19]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 65248); }).match(/[（(]\s*0*(\d+)\s*\/\s*0*(\d+)\s*[）)]/);
  return m ? m[1] + '/' + m[2] : '';
}
function sameShop_(line, r) {
  const a = normName_(line.desc), b = normName_(r.item);
  if (!a || !b) return false;
  const short = a.length < b.length ? a : b, long = a.length < b.length ? b : a;
  if (long.indexOf(short.slice(0, Math.min(4, short.length))) < 0) return false;
  const i1 = instNo_(line.desc), i2 = instNo_(r.item);
  return !(i1 && i2 && i1 !== i2);
}
function dayDiff_(a, b) { return Math.round(Math.abs(new Date(a + 'T00:00:00') - new Date(b + 'T00:00:00')) / 86400000); }
function cardPool_(isoList, b) {   // 期間內＋期間前10天後3天＋每筆明細日期前後5天 的刷卡紀錄
  const months = {}, add = function (iso) { months[iso.slice(0, 7)] = true; };
  add(addDaysStr_(b.from, -10)); add(b.from); add(b.to); add(addDaysStr_(b.to, 3));
  isoList.forEach(function (iso) { if (iso) { add(addDaysStr_(iso, -5)); add(iso); add(addDaysStr_(iso, 5)); } });
  const pool = [];
  Object.keys(months).forEach(function (k) {
    const yy = +k.slice(0, 4), mm = +k.slice(5, 7);
    (safe_(function () { return readLedger_(yy, mm); }) || []).forEach(function (r) { pool.push(r); });
  });
  return pool;
}
// 逐筆比對：帳單明細 vs App 記錄
function matchBill_(a) {
  const y = +a.y, m = +a.m, b = getBill_(y, m);
  const lines = parseBillLines_(a.text, y);
  if (!lines.length) throw new Error('沒有讀到任何金額，請確認每行有一筆金額');
  lines.forEach(function (L) { L.iso = lineIso_(L, b); });
  // 刷退與原消費互相抵銷
  const cancelled = [], base = function (d) { return String(d || '').replace(/[（(]?刷退[）)]?/g, '').trim(); };
  lines.forEach(function (L) {
    if (L.amount >= 0 || L.cancel) return;
    const P = lines.filter(function (x) { return !x.cancel && x.amount === -L.amount && x !== L && (x.iso === L.iso || base(x.desc) === base(L.desc)); })
      .sort(function (p, q) { return (base(q.desc) === base(L.desc)) - (base(p.desc) === base(L.desc)); })[0];
    if (P) { P.cancel = L.cancel = true; cancelled.push({ charge: P, refund: L }); }
  });
  const active = lines.filter(function (L) { return !L.cancel; });
  const pool = cardPool_(active.map(function (L) { return L.iso; }), b);
  const cards = pool.filter(function (r) { return r.pay === '信用卡'; }).map(function (r) { return { r: r, used: false }; });
  const lo = addDaysStr_(b.from, -10), hi = addDaysStr_(b.to, 3);
  const matched = [], billOnly = [], refunds = [];
  active.forEach(function (L) {
    if (L.amount < 0) { refunds.push(L); return; }
    let best = null, bestGap = 1e9;
    cards.forEach(function (x) {
      if (x.used || Math.round(x.r.amount) !== L.amount) return;
      const inPer = x.r.date >= b.from && x.r.date <= b.to, inExt = x.r.date >= lo && x.r.date <= hi;
      const gap = L.iso ? dayDiff_(L.iso, x.r.date) : (inPer ? 0 : 50);
      if (L.iso ? gap > 5 && !inExt : !inExt) return;
      const score = gap + (inPer ? 0 : 0.5) - (sameShop_(L, x.r) ? 3 : 0);
      if (score < bestGap) { best = x; bestGap = score; }
    });
    if (best) { best.used = true; matched.push({ line: L, rec: best.r, ext: !(best.r.date >= b.from && best.r.date <= b.to) }); }
    else {
      const f = findAmount_({ y: y, m: m, amount: L.amount, center: L.iso });
      billOnly.push({ line: L, found: f.matches.filter(function (x) { return !(x.pay === '信用卡' && x.kind === 'exact'); }) });
    }
  });
  // App 有、帳單沒有：期間內未配對的刷卡；以及期間外「補記／補登」、和帳單某筆同金額、同店名、同期數、日期相近卻沒配到的（可能重複補記）
  const appOnly = cards.filter(function (x) {
    if (x.used) return false;
    if (x.r.date >= b.from && x.r.date <= b.to) return true;
    if (!/補記|補登/.test(x.r.note)) return false;
    return active.some(function (L) { return L.amount === Math.round(x.r.amount) && L.iso && dayDiff_(L.iso, x.r.date) <= 5 && sameShop_(L, x.r); });
  }).map(function (x) { const o = JSON.parse(JSON.stringify(x.r)); o.dup = !(x.r.date >= b.from && x.r.date <= b.to); return o; });
  const billTotal = lines.reduce(function (s2, L) { return s2 + L.amount; }, 0);
  if (!a.nosave) appendLog_(y, { type: '帳單', date: todayStr_(), m: m, name: m + '月6日帳單（明細）', amount: billTotal, acct: '信用卡', note: lines.length + ' 筆', data: JSON.stringify(lines).slice(0, 45000) });
  return { y: y, m: m, from: b.from, to: b.to, lines: lines.length, parsed: lines, billTotal: billTotal, billInput: b.bill, recorded: b.recorded, fixed: b.fixed,
           matched: matched, billOnly: billOnly, appOnly: appOnly, refunds: refunds, cancelled: cancelled };
}
// 輸入帳單金額：記在 App紀錄（類型「帳單」），並把卡費表「非固定消費」那個月改成「帳單 − 固定訂閱」。
// 只有「非固定消費」是手打的那一年（2026）才同步；2027 那一列是公式自動連動，不改。
// 改動前的公式／值存在紀錄的 data.sync，刪除紀錄時還原；那一格之後又被改過就不准刪（避免蓋掉手改的內容）。
function cardNonFixedCell_(y, m) {
  const sh = ss_(y) && ss_(y).getSheetByName('卡費'); if (!sh) return null;
  const a = sh.getRange(1, 1, Math.min(80, Math.max(1, sh.getLastRow())), 1).getValues();
  for (let i = 0; i < a.length; i++) if (String(a[i][0] || '').trim() === '非固定消費') return { sh: sh, row: i + 1, col: 1 + m };
  return null;
}
function setBill_(a) {
  const y = +a.y, m = +a.m, amt = Math.round(num_(a.amount));
  if (!(amt > 0)) throw new Error('請輸入帳單金額');
  let data = '', synced = null;
  const c = cardNonFixedCell_(y, m);
  if (c) {
    const fixed = (subsForBill_(y, m) || []).reduce(function (s0, x) { return s0 + num_(x.amount); }, 0);
    const cell = c.sh.getRange(c.row, c.col), prevF = cell.getFormula() || '', prevV = prevF ? '' : cell.getValue();
    const after = '=' + amt + (fixed ? '-' + fixed : '');
    cell.setFormula(after); SpreadsheetApp.flush();
    synced = { sheet: '卡費', row: c.row, col: c.col, prevF: prevF, prevV: prevV, after: after, fixed: fixed };
    data = JSON.stringify({ sync: synced });
  }
  appendLog_(y, { type: '帳單', date: todayStr_(), m: m, name: m + '月6日帳單', amount: amt, acct: '信用卡', note: a.note || '', data: data });
  const r = getBill_(y, m);
  r.message = '已記錄 ' + m + ' 月 6 日帳單 $' + fmt_(amt) + (synced ? '，卡費表非固定消費改成 $' + fmt_(amt - synced.fixed) + '（帳單 − 固定訂閱 $' + fmt_(synced.fixed) + '）' : '');
  return r;
}
function undoBillSync_(y, r) {
  let d = {}; try { d = JSON.parse(r.data || '{}'); } catch (e) {}
  const sy = d && d.sync; if (!sy) return;
  const cell = ss_(y).getSheetByName(sy.sheet).getRange(sy.row, sy.col);
  if ((cell.getFormula() || '') !== sy.after) throw new Error('卡費表這一格在這筆之後又改過（' + (cell.getFormula() || cell.getValue()) + '），請先刪除較新的帳單紀錄，或直接到試算表修改');
  if (sy.prevF) cell.setFormula(sy.prevF); else cell.setValue(sy.prevV === undefined ? '' : sy.prevV);
}

// ---- 報稅資料彙整 ----
function getTax_(y) {
  y = +y;
  let tithe = 0;
  for (let m = 1; m <= 12; m++) safe_(function () { tithe += readLedger_(y, m).filter(function (r) { return r.cat === '奉獻'; }).reduce(function (s, r) { return s + r.amount; }, 0); });
  const items = prepaidItems_(y);
  const sumRow = function (re) { return items.filter(function (it) { return re.test(it.name); }).reduce(function (s, it) { return s + it.plan.reduce(function (a, b) { return a + b; }, 0); }, 0); };
  return { y: y, tithe: tithe, insurance: sumRow(/保險|意外險/), mortgage: sumRow(/房貸/), houseTax: sumRow(/房屋稅|地價稅/), tuition: sumRow(/學費/) };
}

// ---- 財務目標 ----
function getGoals_(y, m) {
  y = +y; m = +m;
  const out = { y: y, m: m, emergency: null, dawho: null, etf: null };
  if (y >= 2027) safe_(function () {
    const s = ss_(y), t = s.getSheetByName('總表'), yf = s.getSheetByName('永豐銀行準備金定期定額'), mf = s.getSheetByName('滿月記帳');
    const em = t.getRange(18, 3, 1, 12).getValues()[0].map(num_), dw = yf.getRange(8, 2, 1, 12).getValues()[0].map(num_), e50 = yf.getRange(33, 2, 1, 12).getValues()[0].map(num_);
    const fdActual = num_(mf.getRange(49, 5 + m).getValue()), etfMv = num_(mf.getRange(10, 5 + m).getValue());
    const cur = fdActual || em[m - 1];
    out.emergency = { current: cur, target: CONFIG.emergencyTarget, yearEnd: em[11], actual: !!fdActual };
    out.dawho = { current: dw[m - 1], low: 100000, high: 300000, yearEnd: dw[11] };
    out.etf = { invested: e50.slice(0, m).reduce(function (a, b) { return a + b; }, 0), yearPlan: e50.reduce(function (a, b) { return a + b; }, 0), market: etfMv };
  });
  return out;
}

// ---- 自動備份 ----
function 立即備份() {
  let folder; const it = DriveApp.getFoldersByName('家計簿備份');
  folder = it.hasNext() ? it.next() : DriveApp.createFolder('家計簿備份');
  const stamp = Utilities.formatDate(new Date(), CONFIG.timezone, 'yyyyMMdd-HHmm');
  Object.keys(CONFIG.files).forEach(function (y) {
    const f = DriveApp.getFileById(CONFIG.files[y]);
    f.makeCopy(y + '年家計簿_備份_' + stamp, folder);
    // 每個年度只保留最新 8 份
    const files = [], fi = folder.searchFiles('title contains "' + y + '年家計簿_備份_" and trashed = false');
    while (fi.hasNext()) files.push(fi.next());
    files.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
    files.slice(8).forEach(function (x) { x.setTrashed(true); });
  });
  Logger.log('備份完成：雲端硬碟「家計簿備份」資料夾（' + stamp + '）');
}
function 設定每週自動備份() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === '立即備份') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('立即備份').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(3).create();
  立即備份();
  Logger.log('已設定：每週日凌晨 3 點自動備份，並已先備份一次。');
}

// ===== 16. 電子發票匯入（財政部電子發票整合服務平台「載具消費明細」CSV）=====
const STORE_CAT = [
  [/加油|中油|台塑|全國加油|福懋|台亞|一卡通儲值|ETAG|遠通/i, '油料', '加油'],
  [/全聯|家樂福|好市多|COSTCO|美廉社|大潤發|愛買|頂好|超市|市場/i, '食物', '超市/菜市場採買'],
  [/統一超商|7-?ELEVEN|全家|萊爾富|OK|便利/i, '食物', '飲料'],
  [/麥當勞|摩斯|肯德基|星巴克|路易莎|85度C|咖啡|餐|飯|麵|食|小吃|早餐|便當|鍋|茶|飲/i, '食物', '午餐'],
  [/藥局|藥妝|屈臣氏|康是美|診所|醫院|醫/i, '其他', '醫療/藥品'],
  [/書局|書店|誠品|金石堂|文具/i, '教育', '學費/教材'],
  [/停車|車旅/i, '其他', '停車/過路費'],
  [/寵物/i, '其他', '寵物用品'],
  [/影城|威秀|樂園|遊樂|KTV|玩具/i, '娛樂', '電影/娛樂']
];
// CSV 一行拆欄：雙引號裡的逗號不算分隔，"" 代表一個雙引號
function splitCsv_(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}
function parseInvoices_(text) {
  const out = {}, items = {};
  String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).forEach(function (line) {
    const L = line.trim(); if (!L || /^表頭|^明細/.test(L)) return;
    const sep = L.indexOf('|') >= 0 ? '|' : ',';
    const c = (sep === ',' ? splitCsv_(L) : L.split(sep)).map(function (x) { return x.trim().replace(/^"|"$/g, ''); });
    if (c[0] === 'M' && c.length >= 8) {
      let d = c[3].replace(/\D/g, '');
      if (d.length === 7) d = String(+d.slice(0, 3) + 1911) + d.slice(3);
      if (d.length !== 8) return;
      const no = c[6];
      out[no] = { no: no, date: d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8), taxId: c[4], store: c[5], amount: Math.round(num_(c[7])), status: c[8] || '', items: [] };
    } else if (c[0] === 'D' && c.length >= 4) {
      (items[c[1]] = items[c[1]] || []).push({ amount: num_(c[2]), name: c[3] });
    }
  });
  Object.keys(items).forEach(function (no) { if (out[no]) out[no].items = items[no]; });
  return Object.keys(out).map(function (k) { return out[k]; }).filter(function (v) { return !/作廢|折讓/.test(v.status) && v.amount > 0; })
    .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
}
function guessCat_(store, itemsText, history) {
  const h = history[normName_(store)];
  if (h) return h;
  const text = store + ' ' + itemsText;
  for (let i = 0; i < STORE_CAT.length; i++) if (STORE_CAT[i][0].test(text)) return { cat: STORE_CAT[i][1], item: STORE_CAT[i][2] };
  return { cat: '食物', item: '' };
}
function importInvoices_(a) {
  const inv = parseInvoices_(a.text);
  if (!inv.length) throw new Error('沒有讀到發票。請確認是從「電子發票整合服務平台」匯出的載具消費明細 CSV。');
  const months = {};
  inv.forEach(function (v) { months[v.date.slice(0, 7)] = true; [-1, 1].forEach(function (k) { months[addDaysStr_(v.date, k).slice(0, 7)] = true; }); });
  const rows = [], ignored = {};
  Object.keys(months).forEach(function (k) {
    const yy = +k.slice(0, 4), mm = +k.slice(5, 7);
    (safe_(function () { return readLedger_(yy, mm); }) || []).forEach(function (r) { rows.push({ r: r, used: 0 }); });
    safe_(function () { readLog_(yy).forEach(function (l) { if (l.type === '發票忽略') ignored[l.target] = true; }); });
  });
  // 店名 → 過去記過的科目／項目
  const history = {};
  rows.forEach(function (x) { if (x.r.item && x.r.item !== '舊帳轉入') history[normName_(x.r.item)] = { cat: x.r.cat, item: x.r.item }; });
  const matched = [], missing = [], skipped = [];
  inv.forEach(function (v) {
    if (ignored[v.no]) { skipped.push(v); return; }
    // 1) 同金額、日期 ±1 天的紀錄（剩餘可用金額足夠）
    let best = null, bg = 9;
    rows.forEach(function (x) {
      const remain = Math.round(x.r.amount) - x.used;
      const g = dayDiff_(x.r.date, v.date); if (g > 1 || remain < v.amount) return;
      const exact = remain === v.amount;
      const terms = (String(x.r.note || '').match(/\d+/g) || []).map(Number);
      if (!exact && terms.indexOf(v.amount) < 0) return;
      const sc = g + (exact ? 0 : 0.5);
      if (sc < bg) { best = x; bg = sc; }
    });
    if (best) { best.used += v.amount; matched.push({ inv: v, rec: best.r, how: Math.round(best.r.amount) === v.amount ? 'exact' : 'term' }); return; }
    const g = guessCat_(v.store, v.items.map(function (i) { return i.name; }).join(' '), history);
    missing.push({ inv: v, cat: g.cat, item: g.item || v.store });
  });
  if (!a.nosave) {
    const ms = {}; inv.forEach(function (v) { ms[v.date.slice(0, 7)] = (ms[v.date.slice(0, 7)] || 0) + 1; });
    Object.keys(ms).forEach(function (k) { appendLog_(+k.slice(0, 4), { type: '發票匯入', date: todayStr_(), m: +k.slice(5, 7), name: k + ' 電子發票', amount: ms[k], note: '比對 ' + ms[k] + ' 張' }); });
  }
  return { count: inv.length, total: inv.reduce(function (s, v) { return s + v.amount; }, 0), matched: matched, missing: missing, skipped: skipped.length,
           from: inv[0].date, to: inv[inv.length - 1].date };
}
function ignoreInvoice_(a) {
  appendLog_(+String(a.date).slice(0, 4), { type: '發票忽略', date: todayStr_(), m: +String(a.date).slice(5, 7), name: a.store || '', amount: a.amount || 0, target: a.no, note: a.reason || '' });
  return { ok: true, message: '這張發票之後不再列出' };
}

// ===== 17. 月底結帳精靈 =====
function closeKey_(y, m) { return 'CLOSE_' + y + '_' + m; }
function getClose_(y, m) {
  y = +y; m = +m;
  const st = JSON.parse(PropertiesService.getScriptProperties().getProperty(closeKey_(y, m)) || '{}');
  const man = st.manual || {}, items = [];
  const top = safe_(function () { return readTop_(y, m); });
  const sh = monthSheet_(y, m), g3 = sh.getRange('G3'), cashEntered = !g3.getFormula() && g3.getValue() !== '';
  const diff = num_(sh.getRange('I3').getValue()), expected = num_(sh.getRange('E3').getValue());
  const pp = safe_(function () { return getPrepaid_(y, m); });
  const bill = safe_(function () { const nm = nextMonth_(y, m); return getBill_(nm.y, nm.m); });
  const log = readLog_(y);
  const invDone = log.some(function (l) { return l.type === '發票匯入' && l.m === m; });
  const mon = safe_(function () { return getMonthly_(y, m); });
  const monMissing = mon ? mon.accounts.filter(function (x) { return !x.auto && x.prev && (x.value === '' || x.value === null); }).length : null;
  const debts = getDebts_(y);
  const check = PROFILE[y] && PROFILE[y].check ? String(rowValue_(y, PROFILE[y].check, m) || '') : '';
  const add = function (key, title, ok, detail, action, manualOk) { items.push({ key: key, title: title, ok: !!(ok || (manualOk && man[key])), auto: !manualOk, detail: detail, action: action || '', manual: !!man[key] }); };
  add('ledger', '流水帳資料完整', top && !top.incomplete, top && top.incomplete ? '有 ' + top.incomplete + ' 筆缺日期、科目或支付方式' : '每筆都有日期、科目、支付方式', 'records');
  // 不檢查「本月刷卡都已圈存」：使用者平常不先圈存，發薪日直接轉整張帳單（見 cardBillPlan_）
  add('prepaid', '預扣項目都已繳費', pp && !pp.unpaid, pp ? (pp.unpaid ? '還有 ' + pp.unpaid + ' 項未繳：' + pp.due.filter(function (x) { return x.due && !x.paid; }).map(function (x) { return x.name; }).join('、') : '本月 ' + pp.due.length + ' 項都已繳') : '', 'prepaid');
  add('bill', '信用卡帳單已對帳', bill && bill.bill != null && bill.diff === 0, bill ? (bill.bill == null ? (bill.m + ' 月 6 日帳單還沒輸入金額（帳單出來後再做，可以先手動打勾）') : (bill.diff === 0 ? '帳單金額和紀錄一致' : '差 $' + fmt_(Math.abs(bill.diff)))) : '', 'bill', true);
  add('invoice', '電子發票已比對', invDone, invDone ? '本月發票已匯入比對' : '到「紀錄」頁匯入本月電子發票', 'invoice', true);
  add('cash', '郵局＋錢包實際現金已盤點', cashEntered && Math.abs(diff) <= 1000, cashEntered ? ('實際 $' + fmt_(g3.getValue()) + '，帳面 $' + fmt_(expected) + '，差 ' + (diff >= 0 ? '+' : '−') + '$' + fmt_(Math.abs(diff)) + (Math.abs(diff) > 1000 ? '（超過 1,000，請找漏記）' : '')) : '帳面應有 $' + fmt_(expected) + '，請輸入實際金額', 'cash');
  add('monthly', '滿月盤點已填', monMissing === 0, monMissing === null ? '' : (monMissing ? '還有 ' + monMissing + ' 個帳戶未填' : '各帳戶餘額都已填'), 'assets');
  if (debts.length) add('debt', '待回補缺口', false, debts.map(function (d) { return d.name + ' $' + fmt_(d.amount); }).join('；'), 'today', true);
  if (check) add('verify', '總表驗算通過', check.indexOf('✅') === 0, check, '', false);
  if (y >= 2027) add('transfer', '月底結餘已轉入永豐（日常平衡金）', false, '依總表把本月結餘轉入永豐，完成後打勾', '', true);
  const okN = items.filter(function (x) { return x.ok; }).length;
  return { y: y, m: m, items: items, ok: okN, total: items.length, done: st.doneAt || '', expectedCash: expected };
}
function setClose_(a) {
  const y = +a.y, m = +a.m, props = PropertiesService.getScriptProperties();
  const st = JSON.parse(props.getProperty(closeKey_(y, m)) || '{}'); st.manual = st.manual || {};
  if (a.key) st.manual[a.key] = !!a.val;
  if (a.finish === true) st.doneAt = Utilities.formatDate(new Date(), CONFIG.timezone, 'M/d HH:mm');
  if (a.finish === false) delete st.doneAt;
  props.setProperty(closeKey_(y, m), JSON.stringify(st));
  if (a.cash != null && a.cash !== '') { monthSheet_(y, m).getRange('G3').setValue(Math.round(num_(a.cash))); SpreadsheetApp.flush(); bumpVer_(); }
  return getClose_(y, m);
}

// ===== 18. 明年預算試算 =====
function getPlanBase_(y) {
  y = +y;
  const t = parseDate_(todayStr_());
  const months = [];
  for (let m = 1; m <= 12; m++) {
    const top = safe_(function () { return readTop_(y, m); });
    const past = y < t.y || (y === t.y && m < t.m);
    months.push({ m: m, past: past, budget: top ? top.cats.filter(function (c) { return !c.travel; }).map(function (c) { return c.budget; }) : [0, 0, 0, 0, 0, 0],
                  actual: top ? top.cats.filter(function (c) { return !c.travel; }).map(function (c) { return c.total; }) : [0, 0, 0, 0, 0, 0] });
  }
  const ys = yearSeries_(y), done = months.filter(function (x) { return x.past; }).length;
  let saving = null;
  if (ys && done) { const inc = ys.income.slice(0, done).reduce(function (a2, b2) { return a2 + b2; }, 0), exp = ys.expense.slice(0, done).reduce(function (a2, b2) { return a2 + b2; }, 0); saving = Math.round((inc - exp) / done); }
  const goals = safe_(function () { return getGoals_(y, Math.max(1, Math.min(12, done || 1))); });
  return { y: y, cats: CATS, months: months, done: done, saving: saving, emergencyGap: goals && goals.emergency ? Math.max(0, goals.emergency.target - goals.emergency.yearEnd) : CONFIG.emergencyTarget };
}

// ===== 19. 試算表升級：一卡通、信封調用列（每個年度只做一次）=====
const ECARD_PAY = '一卡通', ECARD_TOPUP_CAT = '一卡通儲值';
function ensureSchema2_(y) {
  y = +y;
  const props = PropertiesService.getScriptProperties(), flag = 'SCHEMA2_' + y;
  if (props.getProperty(flag) || !ss_(y)) return false;
  const s = ss_(y);
  for (let m = 1; m <= 12; m++) {
    const sh = s.getSheetByName(y + '年' + m + '月'); if (!sh) continue;
    sh.getRange('L2').setFormula('=SUMIFS($N$16:$N$515, $O$16:$O$515, "*期帳單*", $P$16:$P$515, "<>' + ECARD_PAY + '")');
    sh.getRange('N2').setFormula('=SUMIFS($N$16:$N$515, $O$16:$O$515, "本期帳單(次月6日繳)", $P$16:$P$515, "<>' + ECARD_PAY + '")');
    sh.getRange('P2').setFormula('=SUMIFS($N$16:$N$515, $O$16:$O$515, "下期帳單(下下月6日繳)", $P$16:$P$515, "<>' + ECARD_PAY + '")');
    const rule = SpreadsheetApp.newDataValidation().requireValueInList(['奉獻', '食物', '教育', '油料', '娛樂', '其他', '國旅專款(不扣日常預算)', ECARD_TOPUP_CAT], true).setAllowInvalid(false).build();
    sh.getRange('L16:L515').setDataValidation(rule);
  }
  const menu = s.getSheetByName('選單');
  const pays = menu.getRange('C2:C11').getValues().map(function (r) { return String(r[0] || ''); });
  if (pays.indexOf(ECARD_PAY) < 0) { const i = pays.indexOf(''); if (i >= 0) menu.getRange(2 + i, 3).setValue(ECARD_PAY); }
  if (y >= 2027) {
    const yf = s.getSheetByName('永豐銀行準備金定期定額'), tb = s.getSheetByName('台銀帳戶_預扣及攤平'), inc = s.getSheetByName('收入');
    const L = 'BCDEFGHIJKLM';
    yf.getRange('A66').setValue('【調用】信封臨時調用到日常戶（正數＝借出，負數＝歸還；App 自動寫入）');
    tb.getRange('A14').setValue('【調用】信封臨時調用到日常戶（正數＝借出，負數＝歸還；App 自動寫入）');
    for (let i = 0; i < 12; i++) {
      const c = L.charAt(i), mon = (i + 1);
      if (yf.getRange(c + '66').getValue() === '') yf.getRange(c + '66').setValue(0);
      if (tb.getRange(c + '14').getValue() === '') tb.getRange(c + '14').setValue(0);
      yf.getRange(c + '5').setFormula('=SUM(' + c + '10:' + c + '33)+' + c + '59+' + c + '61+' + c + '66+' + c + '67');
      tb.getRange(c + '4').setFormula('=SUM(' + c + '7:' + c + '8)+' + c + '14');
      inc.getRange(c + '8').setFormula("='" + y + '年' + mon + "月'!B3+'永豐銀行準備金定期定額'!" + c + "66+'永豐銀行準備金定期定額'!" + c + "67+'永豐銀行準備金定期定額'!" + c + "69+'台銀帳戶_預扣及攤平'!" + c + '14');
    }
    inc.getRange('A8').setValue('其他(永豐回補：補當月缺額，自動＋信封調用)');
  }
  SpreadsheetApp.flush();
  props.setProperty(flag, Utilities.formatDate(new Date(), CONFIG.timezone, 'yyyy-MM-dd HH:mm'));
  bumpVer_();
  return true;
}
function 升級試算表_一卡通與信封() {
  Object.keys(CONFIG.files).forEach(function (y) { PropertiesService.getScriptProperties().deleteProperty('SCHEMA2_' + y); Logger.log(y + ' 年：' + (ensureSchema2_(+y) ? '已升級' : '略過')); });
}

// ===== 20. 一卡通（當成錢包）=====
function ecardState_() { return JSON.parse(PropertiesService.getScriptProperties().getProperty('ECARD') || 'null'); }
// 校正餘額當天「已經算在校正值裡」的紀錄（ECARD.seen）：列號＋日期＋內容。
// 只記列號會出錯：刪掉其中一筆後，同一天新記的一筆會撿走那個空列，被當成已計入而漏扣。
// 舊格式只有「年-月:列」（沒有 |），仍照列號比對，下次校正後就換成新格式。
function ecardSeenKey_(y, m, r) { return y + '-' + m + ':' + r.row + '|' + [r.date, r.cat, r.item, r.amount, r.pay].join('|'); }
function ecardRowKey_(sh, y, m, row) {
  const v = sh.getRange(row, 11, 1, 6).getValues()[0];
  return ecardSeenKey_(y, m, { row: row, date: dateText_(v[0]), cat: catShort_(String(v[1] || '')), item: String(v[2] || ''), amount: num_(v[3]), pay: payShort_(String(v[5] || '')) });
}
// 在 App 修改已計入的那筆（改金額、項目、日期，含搬到別的月份）：換成新內容，仍然算已計入（校正值以使用者看到的卡片餘額為準）
function ecardSeenSwap_(from, to) {
  if (from === to) return;
  const st = ecardState_(), i = st && st.seen ? st.seen.indexOf(from) : -1;
  if (i < 0) return;
  st.seen[i] = to;
  PropertiesService.getScriptProperties().setProperty('ECARD', JSON.stringify(st));
}
function ecardBalance_() {
  const st = ecardState_(); if (!st) return null;
  let bal = num_(st.bal);
  const seen = {}; (st.seen || []).forEach(function (k) { seen[k] = true; });
  const t = parseDate_(todayStr_()); let ym = { y: +st.date.slice(0, 4), m: +st.date.slice(5, 7) }, guard = 0;
  while ((ym.y < t.y || (ym.y === t.y && ym.m <= t.m)) && guard++ < 36) {
    const cur = ym;
    (safe_(function () { return ss_(cur.y) ? readLedger_(cur.y, cur.m) : []; }) || []).forEach(function (r) {
      if (r.date < st.date || seen[ecardSeenKey_(cur.y, cur.m, r)] || (r.date === st.date && seen[cur.y + '-' + cur.m + ':' + r.row])) return;
      if (r.cat === ECARD_TOPUP_CAT) bal += r.amount;
      else if (r.pay === ECARD_PAY) bal -= r.amount;
    });
    ym = nextMonth_(ym.y, ym.m);
  }
  return Math.round(bal);
}
function setEcard_(a) {
  const td = todayStr_(), t = parseDate_(td);
  const seen = (safe_(function () { return readLedger_(t.y, t.m); }) || []).filter(function (r) { return r.date === td && (r.pay === ECARD_PAY || r.cat === ECARD_TOPUP_CAT); }).map(function (r) { return ecardSeenKey_(t.y, t.m, r); });
  PropertiesService.getScriptProperties().setProperty('ECARD', JSON.stringify({ bal: Math.round(num_(a.balance)), date: td, seen: seen }));
  bumpVer_();
  return { ok: true, balance: ecardBalance_(), message: '一卡通餘額已校正為 $' + fmt_(a.balance) };
}

// ===== 21. 預扣信封（每個攤平項目的水位）=====
// 生活備用信封（2027 起）：不規則的必要支出（醫療、修繕、家具家用、紅包禮金）每月先存進永豐，
// 用到時「從生活備用支付」到日常，不用歸還。放在永豐表最下方兩列（不插入列，現有列號都不動）；
// 每月存入額由「其他」預算撥出：月表 G7 扣掉同額，所以永豐每月回補日常的金額不變。
const LIFE = {
  2027: { sheet: '永豐銀行準備金定期定額', payRow: 67, allocRow: 68, col0: 2, cutCol: 7, monthly: 4000,
          payLabel: '【生活備用】實際支付到日常戶（醫療、修繕、家用、禮金；App 自動寫入）',
          allocLabel: '【生活備用】每月存入（由「其他」預算撥出；錢放在永豐活存）',
          where: '永豐 DAWHO 活存（和稅保學費平滑中心同一個帳戶，不是緊急備用金定存）。每月初發薪日跟「永豐準備金」一起轉入；要用時從永豐轉到郵局日常戶。' }
};
const LIFE_LOG = '生活備用';
// 緊急備用金動用（2027 起）：日常不夠時優先從緊急備用金（永豐定存）動用到日常，不提醒歸還，隔年 2 月年終照「補到 15 萬」補回。
// 永豐表第 69 列記每月動用（正數）／補回（負數）；總表第 18 列（備用金累計）扣掉它、收入表第 8 列加上它。永豐活存與各信封都不受影響。
const EFUSE = {
  2027: { sheet: '永豐銀行準備金定期定額', row: 69, col0: 2,
          label: '【備用金動用】緊急備用金（永豐定存）轉到日常戶（正數＝動用，負數＝補回；App 自動寫入）' }
};
const EF_LOG = '備用金動用', EF_REPAY_LOG = '備用金補回';
const ENV = {
  // attr：不屬於任何項目的支出列，歸到指定信封（列號 → 信封列號）
  // depRow：「本月預扣存入」那一列，和支出、結餘一樣在 payCol 起的 12 欄（不是右側預留表的欄位）
  // lines：在帳戶總覽單獨列出的進出（borrow:true 表示也是 App 調用寫入的列）
  2026: [{ acct: '台銀', sheet: '台銀帳戶(預扣及攤平)', payCol: 2, allocCol: 17, allocOffset: -6, depRow: 4, balRow: 7, borrowRow: 37,
           rows: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 35],
           attr: { 34: 16, 36: 24 },                                  // 5 月投資轉出 → 綜所稅；10 月代繳卡費 → 小布丁夏令營
           lines: [{ row: 37, label: '轉出回補日常戶', borrow: true }] }],
  2027: [{ acct: '台銀', sheet: '台銀帳戶_預扣及攤平', payCol: 2, allocCol: 2, allocOffset: 4, balRow: 5, borrowRow: 14, rows: [7, 8],
           attr: {}, lines: [{ row: 14, label: '信封調用（借出／歸還）', borrow: true }], opening: { row: 2, col: 2, label: '電費週轉金（期初）' } },
         { acct: '永豐', sheet: '永豐銀行準備金定期定額', payCol: 2, allocCol: 2, allocOffset: 25, balRow: 65, borrowRow: 66,
           rows: [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 61, 67],
           allocRows: { 67: 68, 61: 70 }, optionalRows: [67],   // 生活備用（見 LIFE）：預存在第 68 列；還沒建立時略過
           // 國旅專款（見 TRAVEL）：第 61 列 8 月撥出、第 70 列每月攤提（2026-12-05 起，原本是 7 月一次存入整筆）
           attr: {}, lines: [{ row: 66, label: '信封調用（借出／歸還）', borrow: true }], carryIn: true }]
};
// 國旅專款：每月攤提存在永豐活存（第 70 列，總表第 7 列平滑中心加上它），8 月撥出（第 61 列）
const TRAVEL = { 2027: { sheet: '永豐銀行準備金定期定額', payRow: 61, allocRow: 70, col0: 2, name: '國旅專款' } };
// 國旅專款＝周轉金（2027 起，使用者確認）：國旅卡刷的錢由國旅專款付，補助入帳後存回國旅專款，不算家用收入。
// 補助規定（公開）：最高 16,000；8,000 限觀光旅遊業（旅宿），8,000 自行運用。旅宿消費在項目前面加「【旅宿】」。
const TRAVEL_QUOTA = { total: 16000, lodge: 8000, free: 8000 }, TRAVEL_LODGE_TAG = '【旅宿】';
const TRAVEL_PAY_LOG = '國旅撥出', TRAVEL_SUB_TYPE = '國旅補助';
function travelStatus_(y, m) {
  if (!TRAVEL[y]) return null;
  const spends = [];
  for (let mm = 1; mm <= 12; mm++) safe_(function () { readLedger_(y, mm).forEach(function (r) { if (r.cat === '國旅') spends.push({ date: r.date, amount: r.amount, lodge: r.item.indexOf(TRAVEL_LODGE_TAG) === 0 }); }); });
  spends.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  const lodge = spends.filter(function (x) { return x.lodge; }).reduce(function (t, x) { return t + x.amount; }, 0);
  const total = spends.reduce(function (t, x) { return t + x.amount; }, 0), general = total - lodge;
  const subsidy = readLog_(y).filter(function (l) { return l.type === INCOME_LOG && l.name === TRAVEL_SUB_TYPE; }).reduce(function (t, l) { return t + l.amount; }, 0);
  const freeUsed = general + Math.max(0, lodge - TRAVEL_QUOTA.lodge);   // 旅宿超過 8,000 的部分算進自行運用
  const pending = Math.max(0, Math.min(total, TRAVEL_QUOTA.total) - subsidy);
  let oldest = '', cum = 0;   // 補助先抵最早的消費；第一筆還沒抵到的就是「最早未核銷」
  spends.forEach(function (x) { cum += x.amount; if (!oldest && cum > subsidy + 0.5 && cum - x.amount < TRAVEL_QUOTA.total) oldest = x.date; });
  const utc = function (d) { const q = parseDate_(d); return Date.UTC(q.y, q.m - 1, q.d); }, staleDays = oldest ? Math.round((utc(todayStr_()) - utc(oldest)) / 86400000) : 0;
  return { y: y, quota: TRAVEL_QUOTA, total: Math.round(total), lodge: Math.round(lodge), general: Math.round(general), subsidy: Math.round(subsidy),
           lodgeLeft: Math.max(0, TRAVEL_QUOTA.lodge - Math.round(lodge)), freeLeft: Math.max(0, TRAVEL_QUOTA.free - Math.round(freeUsed)),
           pending: Math.round(pending), oldest: oldest, staleDays: staleDays };
}
// 發薪日分配「永豐國旅專款 → 信用卡待繳戶」標成完成時，把實際金額寫進永豐表當月「旅遊專款撥出」；取消或改金額時先還原上一次寫的。
function travelPaySync_(y, m, amt) {
  const T = TRAVEL[y]; if (!T) return;
  amt = Math.round(num_(amt));
  const sh = ss_(y).getSheetByName(T.sheet), cell = sh.getRange(T.payRow, T.col0 + m - 1);
  const old = readLog_(y).filter(function (l) { return l.type === TRAVEL_PAY_LOG && l.m === m; }).pop();
  if (old && old.amount === amt) return;
  if (old) {
    let d = {}; try { d = JSON.parse(old.data || '{}'); } catch (e) {}
    if ((cell.getFormula() || '') !== d.after) throw new Error('永豐表 ' + m + ' 月「旅遊專款撥出」在 App 寫入之後又改過（' + (cell.getFormula() || cell.getValue()) + '），請到試算表確認後再改');
    if (d.prevF) cell.setFormula(d.prevF); else cell.setValue(d.prevV === undefined ? '' : d.prevV);
    cell.setNote(d.prevNote || '');
    logSheet_(y).deleteRow(old.row);
  }
  if (amt > 0) {
    const prevF = cell.getFormula() || '', prevV = prevF ? '' : cell.getValue(), prevNote = cell.getNote() || '';
    const base = prevF || (num_(prevV) ? '=' + num_(prevV) : ''), after = base ? base + '+' + amt : '=' + amt;
    cell.setFormula(after); cell.setNote((prevNote ? prevNote + '\n' : '') + m + ' 月帳單國旅刷卡 ' + amt + '（App）');
    appendLog_(y, { type: TRAVEL_PAY_LOG, date: todayStr_(), m: m, name: T.name, amount: amt, acct: '永豐', target: T.sheet + '!R' + T.payRow + 'C' + (T.col0 + m - 1), note: '國旅卡帳單',
                    data: JSON.stringify({ prevF: prevF, prevV: prevV, prevNote: prevNote, after: after }) });
  }
  SpreadsheetApp.flush(); bumpVer_();
}
// 國旅只刷國旅卡（聯邦信用卡）：2027 起擋下現金、一卡通（2026 的舊紀錄可能有現金，修改時不擋）
function travelPayCheck_(y, cat, pay) { if (TRAVEL[y] && (cat === '國旅' || cat === TRAVEL_FULL) && pay !== CONFIG.cardLabel) throw new Error('國旅只能刷國旅卡（信用卡），請把支付方式改成信用卡'); }
function travelAlloc_(y, m) {
  const T = TRAVEL[y]; if (!T) return 0;
  return num_(safe_(function () { return ss_(y).getSheetByName(T.sheet).getRange(T.allocRow, T.col0 + m - 1).getValue(); }));
}
function envName_(y, acct, row) {
  if (LIFE[y] && acct === '永豐' && row === LIFE[y].payRow) return '生活備用';
  if (TRAVEL[y] && acct === '永豐' && row === TRAVEL[y].payRow) return TRAVEL[y].name;
  const it = (PREPAID[y] || []).reduce(function (a, g) { return a.concat(g.items.map(function (x) { return { acct: g.acct, row: x[0], name: x[1] }; })); }, [])
    .filter(function (x) { return x.acct === acct && x.row === row; })[0];
  return it ? it.name : '';
}
function envKeyName_(n) { return String(n || '').replace(/（.*?）|\(.*?\)|／.*$/g, '').replace(/平攤|攤提/g, '').trim(); }
// 待歸還的調用。「調用不還」＝當作花掉：不再列為待歸還，但信封照樣少這筆錢（getEnvelopes_ 用 withForgiven 取得）。
// 「調用延後」：until（YYYY-MM）之前不出現在發薪日清單與提醒。
const BORROW_FORGIVE_LOG = '調用不還', BORROW_DEFER_LOG = '調用延後';
// 「調用歸還」「調用不還」的資料欄指向哪一筆調用（編號＝年:列號）。
// 新紀錄存 JSON {"id":"2026:56"}：純文字 2026:56 會被試算表自動轉成時間 2026:56:00（事故：不還按了沒反應）。舊紀錄兩種寫法都認得。
function borrowId_(data) {
  const s = String(data || '').trim();
  if (s.charAt(0) === '{') { try { return String(JSON.parse(s).id || ''); } catch (e) { return ''; } }
  const t = s.match(/^(\d{4}):(\d+):00$/);
  return t ? t[1] + ':' + Number(t[2]) : s;
}
function borrowsOpen_(y, withForgiven) {
  const out = [], repaid = {}, forgiven = {}, until = {};
  [y - 1, y].forEach(function (yy) { if (ss_(yy)) readLog_(yy).forEach(function (l) {
    if (l.type === '調用歸還') repaid[borrowId_(l.data)] = (repaid[borrowId_(l.data)] || 0) + l.amount;
    if (l.type === BORROW_FORGIVE_LOG) forgiven[borrowId_(l.data)] = true;
    if (l.type === BORROW_DEFER_LOG) { let d = {}; try { d = JSON.parse(l.data || '{}'); } catch (e) {} if (d.id) until[d.id] = d.until || ''; }
  }); });
  [y - 1, y].forEach(function (yy) {
    if (!ss_(yy)) return;
    const log = readLog_(yy);
    log.forEach(function (l) {
      if (l.type !== '調用') return;
      const id = yy + ':' + l.row, back = repaid[id] || 0;
      if (forgiven[id] && !withForgiven) return;
      if (l.amount - back > 0) out.push({ id: id, y: yy, m: l.m, date: l.date, name: l.name, acct: l.acct, key: l.target, amount: l.amount - back, cat: l.note, forgiven: !!forgiven[id], until: until[id] || '' });
    });
  });
  return out;
}
function envRaw_(y) {
  return cached_('ENV3_' + y, ttlFor_(y, 12), function () {
    const out = [];
    (ENV[y] || []).forEach(function (a) {
      const sh = ss_(y).getSheetByName(a.sheet), v = sh.getRange(1, 1, 70, 30).getValues();   // 讀到第 70 列（2027 國旅專款攤提）；用到更下面的列要一起加大
      const n = function (r, c) { return Math.round(num_((v[r - 1] || [])[c - 1])); };   // 逐月取整數，和表上顯示一致
      const row12 = function (r) { const p = []; for (let i = 0; i < 12; i++) p.push(n(r, a.payCol + i)); return p; };
      const rows = a.rows.filter(function (row) { return (a.optionalRows || []).indexOf(row) < 0 || String((v[row - 1] || [])[0] || '') !== ''; });
      const items = rows.map(function (row) {
        const ar = (a.allocRows && a.allocRows[row]) || row + a.allocOffset;
        const alloc = []; for (let i = 0; i < 12; i++) alloc.push(n(ar, a.allocCol + i));
        const attr = Object.keys(a.attr || {}).filter(function (k) { return a.attr[k] === row; }).map(function (k) {
          return { name: String(v[+k - 1][0] || '').replace(/（.*$/, ''), pay: row12(+k) };
        });
        return { key: a.acct + ':' + row, acct: a.acct, row: row, name: envName_(y, a.acct, row) || String(v[row - 1][0] || ''), pay: row12(row), alloc: alloc, attr: attr,
                 life: !!(LIFE[y] && a.sheet === LIFE[y].sheet && row === LIFE[y].payRow) };
      });
      const lines = (a.lines || []).map(function (L) { return { row: L.row, label: L.label, borrow: !!L.borrow, pay: row12(L.row) }; });
      out.push({ acct: a.acct, sheet: a.sheet, items: items, lines: lines, dep: a.depRow ? row12(a.depRow) : null, bal: row12(a.balRow), opening: a.opening ? n(a.opening.row, a.opening.col) : 0,
                 openingLabel: a.opening ? a.opening.label : '', carryIn: !!a.carryIn, carryActual: a.carryIn ? n(3, 2) : 0 });
    });
    return out;
  });
}
// 跨年：去年底透支的信封，今年從 0 開始，差額由「沒有分配到任何信封的錢」（實際轉入 − 各信封結轉）吸收。
// 錢都在同一個帳戶，只是重新分配，帳戶總結餘、發薪日轉帳、預算都不變，也不寫試算表。
// 沒分配的錢不夠補全部透支時就一個都不補，照樣顯示透支。只看年初的數字（和月份無關），每個月看到的結果才會一致。
// 回傳每個信封補多少（opens 同順序）。
function carryFill_(opens, actual) {
  const lack = opens.reduce(function (s, c) { return s + Math.max(0, -c); }, 0), spare = actual - opens.reduce(function (s, c) { return s + c; }, 0);
  const ok = lack > 0 && spare >= lack;
  return opens.map(function (c) { return ok ? Math.max(0, -c) : 0; });
}
function getEnvelopes_(y, m) {
  y = +y; m = +m;
  const raw = envRaw_(y), sumTo = function (arr, k) { let s = 0; for (let i = 0; i < k; i++) s += arr[i] || 0; return s; };
  // 2027 的永豐信封，期初＝2026 年底各信封預估餘額（依名稱結轉；透支的見 carryFill_）
  const carry = {};
  if (raw.some(function (a) { return a.carryIn; }) && ENV[y - 1] && ss_(y - 1)) {
    getEnvelopes_(y - 1, 12).accounts.forEach(function (a) { a.items.forEach(function (it) { carry[envKeyName_(it.name)] = (carry[envKeyName_(it.name)] || 0) + it.yearEnd; }); });
  }
  const unpaid = {};
  safe_(function () { getPrepaid_(y, m).due.forEach(function (x) { if (x.due && !x.paid) unpaid[x.key] = true; }); });
  const borrows = borrowsOpen_(y, true);   // 含「不還」的：信封照樣少這筆錢
  const crossRepaid = {};
  readLog_(y).forEach(function (l) { if (l.type === '調用歸還' && borrowId_(l.data).indexOf((y - 1) + ':') === 0) crossRepaid[l.acct] = (crossRepaid[l.acct] || 0) + l.amount; });
  const accounts = raw.map(function (a) {
    const opens = a.items.map(function (it) { return a.carryIn ? Math.round(carry[envKeyName_(it.name)] || 0) : 0; });
    const fills = carryFill_(opens, a.carryActual);
    const items = a.items.map(function (it, idx) {
      const c = opens[idx] + fills[idx];
      const out = it.pay.map(function (p, i) { return p + it.attr.reduce(function (s, x) { return s + x.pay[i]; }, 0); });
      const mine = borrows.filter(function (b) { return b.key === it.key && b.y === y; });
      const borrowed = mine.filter(function (b) { return !b.forgiven; }).reduce(function (s, b) { return s + b.amount; }, 0);
      const forgivenAmt = mine.filter(function (b) { return b.forgiven; }).reduce(function (s, b) { return s + b.amount; }, 0);
      const balance = c + sumTo(it.alloc, m) - sumTo(out, m) - borrowed - forgivenAmt;               // 本月底（本月應繳視為已繳）
      const yearEnd = c + sumTo(it.alloc, 12) - sumTo(out, 12) - borrowed - forgivenAmt;
      let run = balance, low = balance, next = null;
      const pend = unpaid[it.key] ? it.pay[m - 1] : 0;
      if (pend > 0) next = { m: m, amount: pend };
      for (let k = m; k < 12; k++) { run += it.alloc[k] - out[k]; if (run < low) low = run; if (!next && it.pay[k] > 0) next = { m: k + 1, amount: it.pay[k] }; }
      const attrNote = it.attr.map(function (x) { const t = sumTo(x.pay, m); return t ? x.name + ' $' + fmt_(t) : ''; }).filter(Boolean);
      return { key: it.key, acct: it.acct, name: it.name, life: it.life, carry: c, carryFill: fills[idx], allocYear: sumTo(it.alloc, 12), allocYTD: sumTo(it.alloc, m),
               paidYTD: sumTo(out, m), attrNote: attrNote, pending: pend, borrowed: borrowed, forgiven: forgivenAmt, balance: balance, yearEnd: yearEnd,
               nextAlloc: m < 12 ? it.alloc[m] : 0, nextPay: m < 12 ? out[m] : 0, safe: Math.max(0, Math.min(low, balance)), next: next };
    });
    const openThis = borrows.filter(function (b) { return b.y === y && b.acct === a.acct; }).reduce(function (s, b) { return s + b.amount; }, 0);
    const lineVal = function (L, k) {   // 帳戶裡的錢「被這一列拿走」多少（負數），已扣掉 App 調用（那部分算在信封上）
      let t = sumTo(L.pay, k);
      if (L.borrow) t = t - openThis + (crossRepaid[a.acct] || 0);
      return -t;
    };
    const lines = a.lines.map(function (L) { return { label: L.label, now: lineVal(L, m), yearEnd: lineVal(L, 12) }; }).filter(function (L) { return L.now || L.yearEnd; });
    const envSum = items.reduce(function (s, x) { return s + x.balance; }, 0), envYE = items.reduce(function (s, x) { return s + x.yearEnd; }, 0);
    const actual = a.bal[m - 1], actualYE = a.bal[11];
    const lineNow = lines.reduce(function (s, L) { return s + L.now; }, 0), lineYE = lines.reduce(function (s, L) { return s + L.yearEnd; }, 0);
    // 緩衝底金：有存入表時＝累計存入 − 累計分配到各信封（和表上一致）；沒有時用帳戶實際倒推
    const allocSum = function (k) { return a.items.reduce(function (s, it) { return s + sumTo(it.alloc, k); }, 0); };
    const buffer = a.dep ? sumTo(a.dep, m) - allocSum(m) + a.opening : actual - envSum - lineNow;
    const bufferYE = a.dep ? sumTo(a.dep, 12) - allocSum(12) + a.opening : actualYE - envYE - lineYE;
    const tail = actual - envSum - buffer - lineNow, tailYE = actualYE - envYE - bufferYE - lineYE;   // 小數尾差
    // 需要底金沖銷的＝到年底仍然透支的信封；其他目前為負、年底會回正的只是暫時超前支付
    const neg = items.filter(function (x) { return x.yearEnd < 0; });
    const negSum = neg.reduce(function (s, x) { return s + Math.min(0, x.balance); }, 0), negYE = neg.reduce(function (s, x) { return s + x.yearEnd; }, 0);
    return { acct: a.acct, items: items, envSum: envSum, envYearEnd: envYE, actual: actual, actualYearEnd: actualYE, lines: lines,
             buffer: buffer, bufferYearEnd: bufferYE, tail: tail, tailYearEnd: tailYE, overdraft: neg.map(function (x) { return x.name; }), overdraftSum: negSum, overdraftSumYE: negYE,
             ahead: items.filter(function (x) { return x.balance < 0 && x.yearEnd >= 0; }).map(function (x) { return x.name; }),
             lowActual: Math.min.apply(null, a.bal.slice(m - 1)),   // 這個月到年底，帳戶結餘最低會到多少
             bufferAfterOffset: buffer + negSum, bufferAfterOffsetYE: bufferYE + negYE,
             opening: a.opening, openingLabel: a.openingLabel,
             carryTotal: opens.reduce(function (s, x) { return s + x; }, 0), carryFill: fills.reduce(function (s, x) { return s + x; }, 0), carryActual: a.carryIn ? a.carryActual : null };
  });
  const life = LIFE[y] ? {
    ready: lifeReady_(y), monthly: LIFE[y].monthly, where: LIFE[y].where,
    pays: readLog_(y).filter(function (l) { return l.type === LIFE_LOG; }).map(function (l) { return { row: l.row, date: l.date, m: l.m, amount: l.amount, cat: l.note, reason: (function () { try { return JSON.parse(l.data || '{}').reason || ''; } catch (e) { return ''; } })() }; })
  } : null;
  const ef = EFUSE[y] && PROFILE[y] && PROFILE[y].emergency ? {
    ready: efReady_(y), current: Math.round(num_(rowValue_(y, PROFILE[y].emergency, m))), target: CONFIG.emergencyTarget,
    uses: readLog_(y).filter(function (l) { return l.type === EF_LOG || l.type === EF_REPAY_LOG; }).map(function (l) {
      let d = {}; try { d = JSON.parse(l.data || '{}'); } catch (e) {}
      return { row: l.row, date: l.date, m: l.m, amount: l.type === EF_LOG ? l.amount : -l.amount, cat: l.note, reason: d.reason || '' };
    })
  } : null;
  const travel = TRAVEL[y] ? safe_(function () {
    const st = travelStatus_(y, m), it = accounts.reduce(function (t, a) { return t.concat(a.items); }, []).filter(function (x) { return x.key === '永豐:' + TRAVEL[y].payRow; })[0];
    st.fund = it ? it.balance : 0; st.key = it ? it.key : ''; return st;
  }) : null;
  return { y: y, m: m, accounts: accounts, borrows: borrows.filter(function (b) { return !b.forgiven; }), life: life, ef: ef, travel: travel };   // 不還的不列為待歸還
}
// ---- 調用與歸還 ----
function borrowRowFor_(y, key) {
  const name = key.split(':')[0];
  const cfg = (ENV[y] || []).filter(function (a) { return a.acct === name; })[0] || (ENV[y] || [])[(ENV[y] || []).length - 1];
  return cfg ? { sheet: cfg.sheet, row: cfg.borrowRow, col0: cfg.payCol, acct: cfg.acct } : null;
}
function addBorrowCell_(y, m, cfg, delta) {
  const r = ss_(y).getSheetByName(cfg.sheet).getRange(cfg.row, cfg.col0 + m - 1);
  r.setValue(num_(r.getValue()) + delta);
}
// 把錢從預扣帳戶撥到日常戶（寫進 cfg 指定的那一格，當月加 amt）。
// 試算表的預算公式會在可支配現金不足時自動刪減科目；撥進來的錢有一部分會先被公式「補回」那些被刪的科目。
// 記下每個科目被補回多少（deltas），App 顯示時再把它們移回使用者選的科目，讓選的科目剛好多出撥入金額。
function drawToDaily_(y, m, cfg, amt) {
  const b0 = readTopRaw_(y, m);
  addBorrowCell_(y, m, cfg, amt);
  SpreadsheetApp.flush(); bumpVer_();
  const b1 = readTopRaw_(y, m), deltas = {};
  let absorbed = 0;
  CATS.forEach(function (c, i) { const d = Math.round(b1.cats[i].budget - b0.cats[i].budget); if (d) { deltas[c] = d; absorbed += d; } });
  return { deltas: deltas, absorbed: absorbed };
}
function borrowEnvelope_(a) {
  const t = parseDate_(todayStr_()), y = t.y, m = t.m, amt = Math.round(num_(a.amount));
  if (!amt || amt <= 0) throw new Error('請輸入調用金額');
  ensureSchema2_(y);
  const env = getEnvelopes_(y, m), it = env.accounts.reduce(function (s, x) { return s.concat(x.items); }, []).filter(function (x) { return x.key === a.key; })[0];
  if (!it) throw new Error('找不到這個信封');
  if (amt > it.safe && !a.force) throw new Error('超過可安全調用的 $' + fmt_(it.safe) + '，借出後 ' + (it.next ? it.next.m + ' 月繳費時會不夠' : '年底前會不夠'));
  const cfg = borrowRowFor_(y, a.key);
  const dr = drawToDaily_(y, m, cfg, amt);
  const cat = CATS.indexOf(a.cat) >= 0 ? a.cat : '食物';
  appendLog_(y, { type: '調用', date: todayStr_(), m: m, name: it.name, amount: amt, acct: cfg.acct, target: a.key, note: cat,
                  data: JSON.stringify({ absorbed: dr.absorbed, extra: amt - dr.absorbed, cat: cat, reason: a.note || '', deltas: dr.deltas }) });
  return { ok: true, message: '已從「' + it.name + '」調用 $' + fmt_(amt) + ' 到日常，' + cat + '預算 +$' + fmt_(amt) + '；下個月發薪日提醒歸還' };
}
// 調用在 App 層對各科目預算的調整：adj＝每個科目要加減的金額，extra＝試算表總預算以外多出的部分。
// 新紀錄有 deltas：把公式自動補回的金額從原科目扣掉，借入金額全部加到選的科目。
// 舊紀錄（沒有 deltas）維持舊算法：只把 extra 加到選的科目。
function borrowExtra_(y, m) {
  return readLog_(y).filter(function (l) { return (l.type === '調用' || l.type === LIFE_LOG || l.type === EF_LOG || l.type === INCOME_LOG) && l.m === m; }).map(function (l) {
    let d = {}; try { d = JSON.parse(l.data || '{}'); } catch (e) {}
    if (l.type === INCOME_LOG && CATS.indexOf(d.cat) < 0) return null;   // 收入沒選科目：只算收入，不調整科目預算
    const cat = d.cat || l.note, adj = {};
    if (d.deltas && typeof d.deltas === 'object') {
      let sum = 0;
      Object.keys(d.deltas).forEach(function (c) { const v = num_(d.deltas[c]); adj[c] = (adj[c] || 0) - v; sum += v; });
      adj[cat] = (adj[cat] || 0) + num_(l.amount);
      return { cat: cat, adj: adj, extra: num_(l.amount) - sum };
    }
    adj[cat] = num_(d.extra);
    return { cat: cat, adj: adj, extra: num_(d.extra) };
  }).filter(function (b) { return b; });
}
function findOpenBorrow_(id) {
  const t = parseDate_(todayStr_()), b = borrowsOpen_(t.y).filter(function (x) { return x.id === id; })[0];
  if (!b) throw new Error('這筆調用已經歸還或設為不歸還');
  return { t: t, b: b };
}
function deferBorrow_(a) {
  const f = findOpenBorrow_(a.id), until = String(a.until || '');
  if (!/^\d{4}-\d{2}$/.test(until)) throw new Error('請選擇要延後到哪個月');
  const now = f.t.y + '-' + String(f.t.m).padStart(2, '0');
  if (until <= now) throw new Error('延後的月份要在這個月之後');
  appendLog_(f.t.y, { type: BORROW_DEFER_LOG, date: todayStr_(), m: f.t.m, name: f.b.name, amount: f.b.amount, acct: f.b.acct, target: f.b.key, note: until.replace('-', '/') + ' 再歸還', data: JSON.stringify({ id: f.b.id, until: until }) });
  return { ok: true, message: '「' + f.b.name + '」$' + fmt_(f.b.amount) + ' 延後到 ' + (+until.slice(5)) + ' 月再歸還' };
}
function forgiveBorrow_(a) {
  const f = findOpenBorrow_(a.id);
  appendLog_(f.t.y, { type: BORROW_FORGIVE_LOG, date: todayStr_(), m: f.t.m, name: f.b.name, amount: f.b.amount, acct: f.b.acct, target: f.b.key, note: '不歸還，當作花掉', data: JSON.stringify({ id: f.b.id }) });
  return { ok: true, message: '「' + f.b.name + '」$' + fmt_(f.b.amount) + ' 不歸還，信封直接少這筆錢；不再提醒' };
}
function repayBorrow_(a) {
  const t = parseDate_(todayStr_()), y = t.y, m = t.m;
  const b = borrowsOpen_(y).filter(function (x) { return x.id === a.id; })[0];
  if (!b) throw new Error('這筆調用已經歸還');
  const amt = Math.round(num_(a.amount || b.amount));
  if (!(amt > 0) || amt > b.amount) throw new Error('歸還金額要在 $1～$' + fmt_(b.amount) + ' 之間');
  ensureSchema2_(y);
  let cfg = borrowRowFor_(y, b.key);
  if (b.y !== y) {   // 跨年度：歸還到今年這個項目所在的帳戶
    const hit = envRaw_(y).filter(function (a2) { return a2.items.some(function (it) { return envKeyName_(it.name) === envKeyName_(b.name); }); })[0];
    cfg = borrowRowFor_(y, (hit ? hit.acct : '永豐') + ':0');
  }
  addBorrowCell_(y, m, cfg, -amt);
  SpreadsheetApp.flush(); bumpVer_();
  appendLog_(y, { type: '調用歸還', date: todayStr_(), m: m, name: b.name, amount: amt, acct: cfg.acct, target: b.key, data: JSON.stringify({ id: b.id }) });
  return { ok: true, message: '已記錄歸還「' + b.name + '」$' + fmt_(amt) + '（從日常戶轉回' + cfg.acct + '）' };
}

// ---- 生活備用信封 ----
function lifeReady_(y) {
  const L = LIFE[y]; if (!L || !ss_(y)) return false;
  const sh = ss_(y).getSheetByName(L.sheet);
  return !!sh && String(sh.getRange(L.payRow, 1).getValue()) === L.payLabel;
}
// 建立會改到的儲存格（每一格改之前的內容都存在 Script Properties「LIFE_BAK_年度」，還原時照原樣寫回）：
//   永豐表 A67:N68（新增兩列；原本必須是空白）
//   永豐表 B5:M5「本月實際扣繳支出」公式 ＋第 67 列
//   收入表 B8:M8「永豐回補」公式 ＋永豐第 67 列（支付到日常的錢算日常收入）
//   總表 C7:N7「永豐年度大額鎖入」＋永豐第 68 列（每月多存進永豐）
//   各月表 G7「其他」預算 −永豐第 68 列（從其他撥出，總預算與回補不變）
function setupLife_(y, monthly) {
  y = +y;
  const L = LIFE[y]; if (!L) throw new Error(y + ' 年沒有生活備用信封的設定');
  const s = ss_(y); if (!s) throw new Error(y + ' 年的試算表尚未設定');
  if (lifeReady_(y)) return { ok: true, already: true, message: y + ' 年的生活備用信封已經建立過了' };
  const amt = Math.round(num_(monthly == null || monthly === '' ? L.monthly : monthly));
  if (!(amt > 0)) throw new Error('每月存入金額要大於 0');
  const yf = s.getSheetByName(L.sheet), inc = s.getSheetByName('收入'), top = s.getSheetByName('總表');
  if (!yf || !inc || !top) throw new Error('找不到永豐、收入或總表工作表，沒有做任何修改');
  const COLS = 'BCDEFGHIJKLM', TOPC = 'CDEFGHIJKLMN', Q = "'" + L.sheet + "'!";
  for (const r of [L.payRow, L.allocRow]) {
    const v = yf.getRange(r, 1, 1, 14).getValues()[0];
    if (v.some(function (x) { return x !== '' && x !== null; })) throw new Error('永豐表第 ' + r + ' 列不是空白，為了不蓋掉資料，沒有做任何修改');
  }
  const months = [];
  for (let m = 1; m <= 12; m++) { const sh = s.getSheetByName(y + '年' + m + '月'); if (!sh) throw new Error('找不到「' + y + '年' + m + '月」工作表，沒有做任何修改'); months.push(sh); }
  const bak = [];
  const keep = function (sheet, a1) { const r = s.getSheetByName(sheet).getRange(a1); bak.push([sheet, a1, r.getFormula() || '', r.getFormula() ? '' : r.getValue()]); return r; };
  const plus = function (r, add) { const f = r.getFormula(); const base = f ? f : '=' + (num_(r.getValue()) || 0); return base + add; };
  // 先全部備份，再寫入
  for (const r of [L.payRow, L.allocRow]) for (let c = 1; c <= 14; c++) keep(L.sheet, 'ABCDEFGHIJKLMN'.charAt(c - 1) + r);
  const plan = [];
  for (let i = 0; i < 12; i++) {
    const c = COLS.charAt(i), tc = TOPC.charAt(i);
    plan.push([keep(L.sheet, c + '5'), '+' + c + L.payRow, c + L.payRow]);
    plan.push([keep('收入', c + '8'), '+' + Q + c + L.payRow, Q + c + L.payRow]);
    plan.push([keep('總表', tc + '7'), '+' + Q + c + L.allocRow, Q + c + L.allocRow]);
    plan.push([keep(y + '年' + (i + 1) + '月', 'G' + 7), '-' + Q + c + L.allocRow, Q + c + L.allocRow]);
  }
  PropertiesService.getScriptProperties().setProperty('LIFE_BAK_' + y, JSON.stringify(bak));
  yf.getRange(L.payRow, 1).setValue(L.payLabel); yf.getRange(L.allocRow, 1).setValue(L.allocLabel).setNote('錢放在：' + L.where);
  for (let i = 0; i < 12; i++) { yf.getRange(L.payRow, 2 + i).setValue(0); yf.getRange(L.allocRow, 2 + i).setValue(amt); }
  yf.getRange(L.payRow, 14).setFormula('=SUM(B' + L.payRow + ':M' + L.payRow + ')');
  yf.getRange(L.allocRow, 14).setFormula('=SUM(B' + L.allocRow + ':M' + L.allocRow + ')');
  plan.forEach(function (p) { if (p[0].getFormula().indexOf(p[2]) < 0) p[0].setFormula(plus(p[0], p[1])); });
  SpreadsheetApp.flush(); bumpVer_();
  return { ok: true, message: '已建立 ' + y + ' 年生活備用信封：每月存入 $' + fmt_(amt) + '，同額從各月「其他」預算撥出。要取消可以在 App 按「取消生活備用」或執行「還原生活備用信封」。' };
}
function undoLife_(y) {
  y = +y;
  const L = LIFE[y]; if (!L || !ss_(y)) throw new Error(y + ' 年沒有生活備用信封');
  const used = readLog_(y).filter(function (l) { return l.type === LIFE_LOG; }).length;
  if (used) throw new Error('已經有 ' + used + ' 筆生活備用支付，請先在信封頁刪除那些紀錄再取消');
  const props = PropertiesService.getScriptProperties(), raw = props.getProperty('LIFE_BAK_' + y);
  if (!raw) throw new Error('找不到建立前的備份，沒有做任何修改');
  const s = ss_(y);
  JSON.parse(raw).forEach(function (b) { const r = s.getSheetByName(b[0]).getRange(b[1]); if (b[2]) r.setFormula(b[2]); else r.setValue(b[3]); });
  s.getSheetByName(L.sheet).getRange(L.allocRow, 1).setNote('');
  props.deleteProperty('LIFE_BAK_' + y);
  SpreadsheetApp.flush(); bumpVer_();
  return { ok: true, message: '已取消 ' + y + ' 年生活備用信封，相關儲存格都還原成建立前的樣子' };
}
// ---- 緊急備用金動用 ----
function efReady_(y) {
  const E = EFUSE[y]; if (!E || !ss_(y)) return false;
  const sh = ss_(y).getSheetByName(E.sheet);
  return !!sh && String(sh.getRange(E.row, 1).getValue()) === E.label;
}
// 啟用時會改到的儲存格（改之前的內容存在 Script Properties「EFUSE_BAK_年度」，還原時照原樣寫回）：
//   永豐表 A69:N69（新增一列；原本必須是空白）
//   總表 C18:N18「緊急備用金累計」公式 −永豐第 69 列
//   收入表 B8:M8「永豐回補」公式 ＋永豐第 69 列（動用的錢算日常收入）
function setupEf_(y) {
  y = +y;
  const E = EFUSE[y]; if (!E) throw new Error(y + ' 年沒有緊急備用金動用的設定');
  const s = ss_(y); if (!s) throw new Error(y + ' 年的試算表尚未設定');
  if (efReady_(y)) return { ok: true, already: true, message: y + ' 年的緊急備用金動用已經啟用過了' };
  const yf = s.getSheetByName(E.sheet), inc = s.getSheetByName('收入'), top = s.getSheetByName('總表');
  if (!yf || !inc || !top) throw new Error('找不到永豐、收入或總表工作表，沒有做任何修改');
  if (yf.getRange(E.row, 1, 1, 14).getValues()[0].some(function (x) { return x !== '' && x !== null; })) throw new Error('永豐表第 ' + E.row + ' 列不是空白，為了不蓋掉資料，沒有做任何修改');
  const COLS = 'BCDEFGHIJKLM', TOPC = 'CDEFGHIJKLMN', Q = "'" + E.sheet + "'!";
  const bak = [], plan = [];
  const keep = function (sheet, a1) { const r = s.getSheetByName(sheet).getRange(a1); bak.push([sheet, a1, r.getFormula() || '', r.getFormula() ? '' : r.getValue()]); return r; };
  for (let c = 1; c <= 14; c++) keep(E.sheet, 'ABCDEFGHIJKLMN'.charAt(c - 1) + E.row);
  for (let i = 0; i < 12; i++) {
    const c = COLS.charAt(i);
    plan.push([keep('總表', TOPC.charAt(i) + '18'), '-' + Q + c + E.row, Q + c + E.row]);
    plan.push([keep('收入', c + '8'), '+' + Q + c + E.row, Q + c + E.row]);
  }
  PropertiesService.getScriptProperties().setProperty('EFUSE_BAK_' + y, JSON.stringify(bak));
  yf.getRange(E.row, 1).setValue(E.label);
  for (let i = 0; i < 12; i++) yf.getRange(E.row, 2 + i).setValue(0);
  yf.getRange(E.row, 14).setFormula('=SUM(B' + E.row + ':M' + E.row + ')');
  plan.forEach(function (p) {
    if (p[0].getFormula().indexOf(p[2]) >= 0) return;
    const f = p[0].getFormula();
    p[0].setFormula((f ? f : '=' + (num_(p[0].getValue()) || 0)) + p[1]);
  });
  SpreadsheetApp.flush(); bumpVer_();
  return { ok: true, message: '已啟用 ' + y + ' 年緊急備用金動用：之後在信封頁可以從緊急備用金動用到日常。還沒有動用紀錄前，可以按「取消」還原。' };
}
function undoEf_(y) {
  y = +y;
  const E = EFUSE[y]; if (!E || !ss_(y)) throw new Error(y + ' 年沒有緊急備用金動用的設定');
  const used = readLog_(y).filter(function (l) { return l.type === EF_LOG || l.type === EF_REPAY_LOG; }).length;
  if (used) throw new Error('已經有 ' + used + ' 筆緊急備用金動用或補回紀錄，請先刪除那些紀錄再取消');
  const props = PropertiesService.getScriptProperties(), raw = props.getProperty('EFUSE_BAK_' + y);
  if (!raw) throw new Error('找不到啟用前的備份，沒有做任何修改');
  const s = ss_(y);
  JSON.parse(raw).forEach(function (b) { const r = s.getSheetByName(b[0]).getRange(b[1]); if (b[2]) r.setFormula(b[2]); else r.setValue(b[3]); });
  props.deleteProperty('EFUSE_BAK_' + y);
  SpreadsheetApp.flush(); bumpVer_();
  return { ok: true, message: '已取消 ' + y + ' 年緊急備用金動用，相關儲存格都還原成啟用前的樣子' };
}
function efCurrent_(y, m) { return Math.round(num_(rowValue_(y, PROFILE[y].emergency, m))); }
function efUse_(a) {
  const t = parseDate_(todayStr_()), y = t.y, m = t.m, amt = Math.round(num_(a.amount));
  const E = EFUSE[y];
  if (!E || !efReady_(y)) throw new Error(y + ' 年還沒有啟用緊急備用金動用');
  if (!amt || amt <= 0) throw new Error('請輸入金額');
  const cur = efCurrent_(y, m);
  if (amt > Math.max(0, cur) && !a.force) throw new Error('緊急備用金目前只有 $' + fmt_(Math.max(0, cur)));
  const dr = drawToDaily_(y, m, { sheet: E.sheet, row: E.row, col0: E.col0 }, amt);
  const cat = CATS.indexOf(a.cat) >= 0 ? a.cat : '其他';
  appendLog_(y, { type: EF_LOG, date: todayStr_(), m: m, name: '緊急備用金', amount: amt, acct: '永豐定存', target: 'EF', note: cat,
                  data: JSON.stringify({ absorbed: dr.absorbed, extra: amt - dr.absorbed, cat: cat, reason: a.note || '', deltas: dr.deltas }) });
  return { ok: true, message: '已從緊急備用金動用 $' + fmt_(amt) + '，' + cat + '預算 +$' + fmt_(amt) + '（不用每月歸還，明年 2 月年終補回）。記得到永豐解約定存，轉 $' + fmt_(amt) + ' 到郵局日常戶。' };
}
function efRepay_(a) {
  const t = parseDate_(todayStr_()), y = t.y, m = t.m, amt = Math.round(num_(a.amount));
  const E = EFUSE[y];
  if (!E || !efReady_(y)) throw new Error(y + ' 年還沒有啟用緊急備用金動用');
  if (!amt || amt <= 0) throw new Error('請輸入金額');
  addBorrowCell_(y, m, { sheet: E.sheet, row: E.row, col0: E.col0 }, -amt);
  SpreadsheetApp.flush(); bumpVer_();
  appendLog_(y, { type: EF_REPAY_LOG, date: todayStr_(), m: m, name: '緊急備用金', amount: amt, acct: '永豐定存', target: 'EF', note: '', data: JSON.stringify({ reason: a.note || '' }) });
  return { ok: true, message: '已記錄補回緊急備用金 $' + fmt_(amt) + '（從郵局日常戶轉回永豐定存），本月可花的錢少 $' + fmt_(amt) + '。' };
}
// 編輯器手動執行：對「有設定的最新年度」動作（通常在前一年 12 月就要先建好明年的，所以不用「今年」）
function newestYear_(cfg) { return Math.max.apply(null, Object.keys(cfg).map(Number).filter(function (y) { return CONFIG.files[y]; })); }
function 啟用緊急備用金動用() { Logger.log(setupEf_(newestYear_(EFUSE)).message); }
function 還原緊急備用金動用() { Logger.log(undoEf_(newestYear_(EFUSE)).message); }
function 建立生活備用信封() { Logger.log(setupLife_(newestYear_(LIFE)).message); }
function 還原生活備用信封() { Logger.log(undoLife_(newestYear_(LIFE)).message); }
// ---- 收入（App 記到「收入」表那個月的格子）----
// 照使用者原本的習慣：格子是公式時在後面加「+金額」（例如 =1732 → =1732+500），說明附加到儲存格備註。
// 每筆記在 App紀錄（類型「收入」），存改動前的公式／值／備註，刪除時還原；之後同一格又有修改就不准刪（避免蓋掉較新的收入）。
// 選了科目（cat）：收入會讓可支配現金變多、試算表公式可能自動補回被刪減的科目，做法同調用：記下 deltas，App 顯示時把錢全部算到選的科目。
const INCOME_LOG = '收入';
const INCOME_TYPES = [['其他收入', /^其他收入/], ['股息收入', /^股息/], ['不休假獎金', /^不休假/], [TRAVEL_SUB_TYPE, /^不休假/]];   // 國旅補助：2027 起，同時存回永豐國旅專款
function incomeTypes_(y) { return INCOME_TYPES.map(function (x) { return x[0]; }).filter(function (t) { return t !== TRAVEL_SUB_TYPE || !!TRAVEL[y]; }); }
function incomeRow_(y, type) {
  const t = INCOME_TYPES.filter(function (x) { return x[0] === type; })[0];
  if (!t) throw new Error('不認得的收入類別：' + type);
  const sh = ss_(y) && ss_(y).getSheetByName('收入');
  if (!sh) throw new Error(y + ' 年的試算表沒有「收入」工作表');
  const a = sh.getRange(1, 1, 30, 1).getValues();
  for (let i = 0; i < a.length; i++) if (t[1].test(String(a[i][0] || '').trim())) return { sh: sh, row: i + 1 };
  throw new Error(y + ' 年「收入」表找不到「' + type + '」那一列，沒有寫入');
}
function addIncome_(a) {
  const amt = Math.round(num_(a.amount)), dt = String(a.date || todayStr_()), p = parseDate_(dt), y = p.y, m = p.m;
  if (!amt || amt <= 0) throw new Error('請輸入收入金額');
  if (!(m >= 1 && m <= 12) || !ss_(y)) throw new Error('沒有 ' + y + ' 年的試算表');
  const type = a.type || '其他收入', isSub = type === TRAVEL_SUB_TYPE;
  if (isSub && !TRAVEL[y]) throw new Error(y + ' 年沒有國旅專款（2027 年起才有），國旅補助請記成「不休假獎金」');
  const loc = incomeRow_(y, type), cell = loc.sh.getRange(loc.row, 1 + m);
  const prevF = cell.getFormula() || '', prevV = prevF ? '' : cell.getValue(), prevNote = cell.getNote() || '';
  const base = prevF || (num_(prevV) ? '=' + num_(prevV) : '');
  const after = base ? base + '+' + amt : '=' + amt;
  const what = String(a.note || '').trim() || type;
  const note = (prevNote ? prevNote + '\n' : '') + m + '/' + p.d + ' ' + what + ' ' + amt;
  const cat = !isSub && CATS.indexOf(a.cat) >= 0 ? a.cat : '';   // 國旅補助不加到任何科目預算
  const b0 = cat && ss_(y).getSheetByName(y + '年' + m + '月') ? readTopRaw_(y, m) : null;   // 沒有月表（例如明年還沒建）就只記收入
  let tdata = null;
  if (isSub) {   // 同一筆錢存回永豐國旅專款：加到永豐表當月的國旅攤提列（總表平滑中心含這一列），家用可支配不變
    const T = TRAVEL[y], tc = ss_(y).getSheetByName(T.sheet).getRange(T.allocRow, T.col0 + m - 1);
    const tF = tc.getFormula() || '', tV = tF ? '' : tc.getValue(), tN = tc.getNote() || '', tb = tF || (num_(tV) ? '=' + num_(tV) : '');
    tdata = { sheet: T.sheet, row: T.allocRow, col: T.col0 + m - 1, prevF: tF, prevV: tV, prevNote: tN, after: tb ? tb + '+' + amt : '=' + amt };
    tc.setFormula(tdata.after); tc.setNote((tN ? tN + '\n' : '') + m + '/' + p.d + ' 國旅補助存回 ' + amt + '（App）');
  }
  cell.setFormula(after); cell.setNote(note);
  SpreadsheetApp.flush(); bumpVer_();
  const data = { sheet: '收入', row: loc.row, col: 1 + m, prevF: prevF, prevV: prevV, prevNote: prevNote, after: after, cat: cat };
  if (tdata) data.travel = tdata;
  if (b0) {
    const b1 = readTopRaw_(y, m), deltas = {}; let absorbed = 0;
    CATS.forEach(function (c, i) { const d = Math.round(b1.cats[i].budget - b0.cats[i].budget); if (d) { deltas[c] = d; absorbed += d; } });
    data.deltas = deltas; data.absorbed = absorbed; data.extra = amt - absorbed;
  }
  appendLog_(y, { type: INCOME_LOG, date: dt, m: m, name: type, amount: amt, acct: '收入', target: '收入!' + String.fromCharCode(65 + m) + loc.row, note: what, data: JSON.stringify(data) });
  const logRow = logSheet_(y).getLastRow();
  return { ok: true, y: y, row: logRow, message: isSub ? '已記錄國旅補助 ' + m + '/' + p.d + ' $' + fmt_(amt) + '，存回永豐國旅專款（不算家用收入；發薪日轉永豐那筆會多轉這筆）'
    : '已記錄收入 ' + m + '/' + p.d + ' ' + what + ' $' + fmt_(amt) + (cat ? '，' + cat + '預算 +$' + fmt_(amt) : '') };
}
function undoIncomeCell_(y, r) {
  let d = {}; try { d = JSON.parse(r.data || '{}'); } catch (e) {}
  if (!d.row || !d.col) return;
  const sh = ss_(y).getSheetByName(d.sheet || '收入'), cell = sh.getRange(d.row, d.col);
  const t = d.travel, tc = t ? ss_(y).getSheetByName(t.sheet).getRange(t.row, t.col) : null;
  if ((cell.getFormula() || '') !== d.after) throw new Error('收入表這一格在這筆之後又改過（' + (cell.getFormula() || cell.getValue()) + '），請先刪除較新的收入，或直接到試算表修改');
  if (tc && (tc.getFormula() || '') !== t.after) throw new Error('永豐表國旅攤提那一格在這筆之後又改過（' + (tc.getFormula() || tc.getValue()) + '），請先刪除較新的國旅補助，或直接到試算表修改');
  if (d.prevF) cell.setFormula(d.prevF); else cell.setValue(d.prevV === undefined ? '' : d.prevV);
  cell.setNote(d.prevNote || '');
  if (tc) { if (t.prevF) tc.setFormula(t.prevF); else tc.setValue(t.prevV === undefined ? '' : t.prevV); tc.setNote(t.prevNote || ''); }
}
// 紀錄頁「其他紀錄」：列出這個月 App 記的收入、繳費、調撥、調用等（只讀）。
// canDelete＝deleteLog_ 刪除時會把試算表一起還原的類型；調用／調用歸還刪除不會還原借出格，所以不給刪。
const MONTH_LOG_TYPES = ['收入', '繳費', '調撥', '調用', '調用歸還', '生活備用', '備用金動用', '備用金補回', '帳單', '圈存', '提前繳卡費', '調用延後', '調用不還', '國旅撥出'];   // 國旅撥出由發薪日分配的勾選管理，不在紀錄頁刪
const MONTH_LOG_DELETABLE = { '收入': true, '繳費': true, '調撥': true, '生活備用': true, '備用金動用': true, '備用金補回': true, '帳單': true, '圈存': true, '提前繳卡費': true, '調用延後': true, '調用不還': true };
function getMonthLogs_(y, m) {
  if (!ss_(y)) return { y: y, m: m, list: [] };
  const list = readLog_(y).filter(function (l) { return l.m === m && MONTH_LOG_TYPES.indexOf(l.type) >= 0 && (l.type !== '帳單' || String(l.data || '').indexOf('"sync"') >= 0); }).map(function (l) {   // 帳單只列有同步卡費表的（明細、舊紀錄不列）
    let d = {}; try { d = JSON.parse(l.data || '{}'); } catch (e) {}
    return { row: l.row, type: l.type, date: l.date, name: l.name, amount: l.amount, acct: l.acct, target: l.target, note: l.note,
             cat: (d && d.cat) || '', canDelete: !!MONTH_LOG_DELETABLE[l.type] };
  });
  return { y: y, m: m, list: list };
}
function getIncomes_(y, m) {
  if (!ss_(y)) return { y: y, m: m, types: incomeTypes_(y), list: [] };
  const list = readLog_(y).filter(function (l) { return l.type === INCOME_LOG && l.m === m; }).map(function (l) {
    let d = {}; try { d = JSON.parse(l.data || '{}'); } catch (e) {}
    return { row: l.row, date: l.date, type: l.name, amount: l.amount, note: l.note, cat: d.cat || '' };
  });
  return { y: y, m: m, types: incomeTypes_(y), list: list };
}
function lifePay_(a) {
  const t = parseDate_(todayStr_()), y = t.y, m = t.m, amt = Math.round(num_(a.amount));
  const L = LIFE[y];
  if (!L || !lifeReady_(y)) throw new Error(y + ' 年還沒有建立生活備用信封');
  if (!amt || amt <= 0) throw new Error('請輸入金額');
  const it = getEnvelopes_(y, m).accounts.reduce(function (s, x) { return s.concat(x.items); }, []).filter(function (x) { return x.life; })[0];
  if (!it) throw new Error('找不到生活備用信封');
  if (amt > Math.max(0, it.balance) && !a.force) throw new Error('生活備用目前只有 $' + fmt_(Math.max(0, it.balance)) + '，超過的部分會由永豐帳戶的緩衝底金墊付');
  const cfg = { sheet: L.sheet, row: L.payRow, col0: L.col0 };
  const dr = drawToDaily_(y, m, cfg, amt);
  const cat = CATS.indexOf(a.cat) >= 0 ? a.cat : '其他';
  appendLog_(y, { type: LIFE_LOG, date: todayStr_(), m: m, name: '生活備用', amount: amt, acct: '永豐', target: it.key, note: cat,
                  data: JSON.stringify({ absorbed: dr.absorbed, extra: amt - dr.absorbed, cat: cat, reason: a.note || '', deltas: dr.deltas }) });
  return { ok: true, message: '已從生活備用支付 $' + fmt_(amt) + '，' + cat + '預算 +$' + fmt_(amt) + '（不用歸還）。記得從永豐活存轉 $' + fmt_(amt) + ' 到郵局日常戶。' };
}

// ===== 24. 購車評估（car.html）：只讀試算表 =====
// 看板需要的原始範圍（顯示值）原樣回傳，解析與核對在前端做；這一段不寫任何試算表儲存格。
// 收入等不在試算表裡的個人參數存在 Script Properties「CAR_PROFILE」（repo 是公開的，不能寫在程式裡）。
const CAR_RANGES_2027 = {
  total: ['總表', 'A1:O60'], income: ['收入', 'A1:O15'],
  yongfeng: ['永豐銀行準備金定期定額', 'A1:O70'], march: ['2027年3月', 'A6:H8'],
  subs: ['卡費', 'A1:N20'],   // 固定訂閱區（購車頁勾選可停的訂閱）
  post: ['郵局優存帳戶', 'A1:O12']   // 郵局公教優存餘額（算進緊急預備金目標）
};
// 車價拆解（CQ373 詢價）：空車折讓、首年保費、第 2 年起保費、小白每月稅險保（太太接手）、大白車險信封份額與保單退費
const CAR_NUM_KEYS = ['gross1', 'net1', 'gross2', 'net2', 'backpay', 'efLock', 'efTarget', 'pchome', 'gemini', 'subsCutAmt', 'yetiSale', 'carDisc', 'ins1', 'ins2', 'whiteMonthly', 'yetiEnv', 'yetiRefund', 'carFlags', 'maint'];   // maint：新車定保與耗材每年金額   // carFlags：菜單勾選（位元，第 0 位＝存過）
function carTrim_(rows) {                    // 去掉尾端整列空白，減少回傳量
  let n = rows.length;
  while (n && rows[n - 1].every(function (c) { return c === ''; })) n--;
  return rows.slice(0, n);
}
function getCarData_() {
  const b27 = ss_(2027), b26 = ss_(2026);
  if (!b27 || !b26) throw new Error('找不到 2026 或 2027 年的試算表（檢查 CONFIG.files）');
  const read = function (book, name, a1) {
    const sh = book.getSheetByName(name);
    if (!sh) throw new Error('找不到工作表「' + name + '」');
    return carTrim_(sh.getRange(a1).getDisplayValues());
  };
  const out = { backend: BACKEND_VERSION, at: new Date().toISOString(), profile: carProfile_(), presets: carPresets_(), presetActive: carPresetActive_(), months: [], actual27: carActual27_(), plan27: carPlan27_() };
  Object.keys(CAR_RANGES_2027).forEach(function (k) { out[k] = read(b27, CAR_RANGES_2027[k][0], CAR_RANGES_2027[k][1]); });
  const t = parseDate_(todayStr_()), lastM = t.y > 2026 ? 12 : t.m - 1;   // 只算完整的月份
  for (let m = 7; m <= lastM; m++) {
    const sh = b26.getSheetByName('2026年' + m + '月');
    if (sh) out.months.push({ m: m, values: carTrim_(sh.getRange('K16:P515').getDisplayValues()) });
  }
  return out;
}
// 購車情境：使用者存的多組比較條件（只存情境，薪資、報價等事實在 CAR_PROFILE）。存在 Script Properties「CAR_PRESETS」
const CAR_PRESET_NUM = ['startMonth', 'lumpMonth', 'regular', 'lifeEnv', 'optIrr', 'edu', 'eduYear', 'subsCut', 'yetiRepair', 'rate', 'loanFee', 'prepayPct',
  'merit', 'bonusWH', 's2Month', 'etfRate', 'etfBuffer', 'scrap', 'tradeInRefund', 'newRefund', 'inflate', 'raise', 'leavePay'];
const CAR_PRESET_BOOL = ['meritRetro', 'dca', 'lockEF', 'fillEF', 'efMerge', 'postToEtf', 'etfYearly', 'vanTradeIn', 'proj9', 'fskFree', 'keyless', 'wifeWhite', 'wifeSlide', 'wifeStep'];
const CAR_PRESET_ENUM = { incMode: ['s1', 's2', 'sheet'], car: ['CQ335', 'CQ333', 'CQ375', 'CQ373', 'CQ3C3', 'YETI'], dest: ['cash', 'paydown', 'etf'], yetiMode: ['sell', 'trade'] };
const CAR_PRESET_MAX = 10, CAR_PRESET_BYTES = 8000;
function carPresets_() {
  try { const v = JSON.parse(PropertiesService.getScriptProperties().getProperty('CAR_PRESETS') || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}
function cleanPreset_(s) {   // 只收白名單欄位；型別不對就整筆拒絕
  if (!s || typeof s !== 'object') throw new Error('情境內容不正確');
  const out = {};
  Object.keys(s).forEach(function (k) {
    const v = s[k];
    if (CAR_PRESET_NUM.indexOf(k) >= 0) { const n = Number(v); if (!isFinite(n) || Math.abs(n) > 10000000) throw new Error('情境欄位「' + k + '」不是合理的數字：' + v); out[k] = n; }
    else if (CAR_PRESET_BOOL.indexOf(k) >= 0) { if (typeof v !== 'boolean') throw new Error('情境欄位「' + k + '」要是是／否'); out[k] = v; }
    else if (CAR_PRESET_ENUM[k]) { if (CAR_PRESET_ENUM[k].indexOf(v) < 0) throw new Error('情境欄位「' + k + '」的值不認得：' + v); out[k] = v; }
    else if (k === 'etfLumps') {
      if (!Array.isArray(v) || v.length > 10) throw new Error('一次投入最多 10 筆');
      out[k] = v.map(function (L) {
        const y = Number(L && L.y), m = Number(L && L.m), amt = Number(L && L.amt);
        if (!(y >= 2027 && y <= 2034 && m >= 1 && m <= 12 && amt >= 0 && amt <= 10000000)) throw new Error('一次投入的年、月或金額不正確');
        return { y: y, m: m, amt: Math.round(amt), src: L.src === 'ext' ? 'ext' : 'bal' };
      });
    }
    else throw new Error('情境裡有不認得的欄位：' + k);
  });
  return out;
}
function saveCarPreset_(a) {
  const name = String(a.name || '').trim();
  if (!name || name.length > 20) throw new Error('情境名稱要 1～20 個字');
  const s = cleanPreset_(a.s), list = carPresets_(), id = String(a.id || '');
  const i = id ? list.findIndex(function (x) { return x.id === id; }) : -1;
  if (id && i < 0) throw new Error('找不到要覆蓋的情境（可能已被刪除），請改成另存新組');
  if (i < 0 && list.length >= CAR_PRESET_MAX) throw new Error('最多存 ' + CAR_PRESET_MAX + ' 組，請先刪掉不用的');
  let nid = id; if (i < 0) { let k = Date.now(); do { nid = 'p' + (k++).toString(36); } while (list.some(function (x) { return x.id === nid; })); }   // 同一毫秒存兩組也不撞號
  const rec = { id: nid, name: name, savedAt: new Date().toISOString(), s: s };
  if (i >= 0) list[i] = rec; else list.push(rec);
  const json = JSON.stringify(list);
  if (json.length > CAR_PRESET_BYTES) throw new Error('情境資料太大（' + json.length + ' 字元），請刪掉幾組或減少一次投入');
  PropertiesService.getScriptProperties().setProperty('CAR_PRESETS', json);
  return { presets: list, id: rec.id };
}
function deleteCarPreset_(a) {
  const list = carPresets_(), id = String(a.id || ''), rest = list.filter(function (x) { return x.id !== id; });
  if (rest.length === list.length) throw new Error('找不到這組情境');
  const props = PropertiesService.getScriptProperties();
  props.setProperty('CAR_PRESETS', JSON.stringify(rest));
  if (carPresetActive_() === id) props.deleteProperty('CAR_PRESET_ACTIVE');   // 刪掉的是執行中的計畫：一起取消標記
  return { presets: rest, presetActive: carPresetActive_() };
}
// 執行中的計畫：實際 vs 試算拿這組情境當基準（只存情境 id，在 Script Property「CAR_PRESET_ACTIVE」）
function carPresetActive_() { return PropertiesService.getScriptProperties().getProperty('CAR_PRESET_ACTIVE') || ''; }
function setCarPresetActive_(a) {
  const id = String(a.id || ''), props = PropertiesService.getScriptProperties();
  if (!id) { props.deleteProperty('CAR_PRESET_ACTIVE'); return { presetActive: '' }; }
  if (!carPresets_().some(function (x) { return x.id === id; })) throw new Error('找不到這組情境');
  props.setProperty('CAR_PRESET_ACTIVE', id);
  return { presetActive: id };
}
// 實際 vs 試算：2027 年已經過完的月份（只讀）。每月：月表的預算（第 8 列，不含調用加額）、實際花費（第 11 列，六個科目，不含國旅）、
// 各科目實際、總表的永豐緊急備用金水位。今天還在 2026 年就是空陣列
function carActual27_() {
  const t = parseDate_(todayStr_()), last = t.y > 2027 ? 12 : t.y === 2027 ? t.m - 1 : 0, out = [];
  if (!ss_(2027)) return out;
  for (let m = 1; m <= last; m++) {
    const r = safe_(function () {
      const top = readTop_(2027, m), cats = {};
      top.cats.forEach(function (c) { if (!c.travel) cats[c.name] = c.total; });
      return { m: m, budget: top.budget - top.borrowedExtra, spent: top.spent, cats: cats, ef: efCurrent_(2027, m) };
    });
    if (r) out.push(r);
  }
  return out;
}
// 2027 每月的分科預算（月表 H8）。總表第 5 列在該月有記帳後就變成實支，看板的計畫要用這個
function carPlan27_() {
  if (!ss_(2027)) return null;
  const out = [];
  for (let m = 1; m <= 12; m++) {
    const v = safe_(function () { return num_(monthSheet_(2027, m).getRange(8, 8).getValue()); });
    if (v == null) return null;
    out.push(v);
  }
  return out;
}
function carProfile_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('CAR_PROFILE') || 'null'); } catch (e) { return null; }
}
function saveCarProfile_(args) {
  const p = {};
  CAR_NUM_KEYS.forEach(function (k) {
    const v = Number(args[k] == null && k === 'maint' ? 0 : args[k]);   // 舊版頁面沒送 maint 時當 0
    if (!isFinite(v) || v < 0 || v > 10000000) throw new Error('購車參數「' + k + '」不是 0～10,000,000 的數字：' + args[k]);
    p[k] = Math.round(v);
  });
  p.subsCutText = String(args.subsCutText || '').slice(0, 100);
  p.savedAt = new Date().toISOString();
  PropertiesService.getScriptProperties().setProperty('CAR_PROFILE', JSON.stringify(p));
  return p;
}

// ===== 22. 從 GitHub 自我更新（取代手動貼上＋部署）=====
// 第一次使用前：到 https://script.google.com/home/usersettings 開啟「Google Apps Script API」，
// 並在編輯器執行一次「更新到最新版」完成授權。之後在 App 按「立即更新」或在編輯器執行即可。
// 只會更新成 GitHub repo main 上的程式；「Index」等其他檔案原樣保留；部署網址不變。
const SELF_UPDATE = { repo: 'giligilau-WOS/kakeibo', branch: 'main', codeFile: 'Code_單一檔案版.gs', manifestFile: 'appsscript.json', codeName: '程式碼', manifestName: 'appsscript' };
// 更新功能本身需要的授權範圍（appsscript.json 一定要有，tools/check.mjs 也會檢查）
const SELF_UPDATE_SCOPES = ['https://www.googleapis.com/auth/script.projects', 'https://www.googleapis.com/auth/script.deployments', 'https://www.googleapis.com/auth/script.external_request'];
function 更新到最新版() { const r = selfUpdate_({}); Logger.log(r.message); return r; }
function 退回上一版() { const r = rollbackDeploy_(); Logger.log(r.message); return r; }

// 比較時忽略換行符號與檔尾空白（手動貼上常少一個檔尾換行）；設定檔依 JSON 內容比較
function sameCode_(a, b) { const n = function (x) { return String(x || '').replace(/\r\n/g, '\n').replace(/\s+$/, ''); }; return n(a) === n(b); }
function sameJson_(a, b) { try { return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b)); } catch (e) { return false; } }
function verOfCode_(src) { const m = String(src || '').match(/const BACKEND_VERSION = '([^']+)'/); return m ? m[1] : null; }
// 從 GitHub 讀檔（用 API 而不是 raw 網址：raw 有約 5 分鐘快取，剛推上去的會讀到舊的）
// GitHub API 對未登入的請求有每小時次數限制（Apps Script 共用對外 IP，容易被擋），被擋時改讀 raw 網址
function githubFile_(path) {
  const api = 'https://api.github.com/repos/' + SELF_UPDATE.repo + '/contents/' + encodeURIComponent(path) + '?ref=' + SELF_UPDATE.branch;
  let r = UrlFetchApp.fetch(api, { headers: { Accept: 'application/vnd.github.raw' }, muteHttpExceptions: true });
  if (r.getResponseCode() === 200) return r.getContentText('UTF-8');
  const raw = 'https://raw.githubusercontent.com/' + SELF_UPDATE.repo + '/' + SELF_UPDATE.branch + '/' + encodeURIComponent(path) + '?t=' + Date.now();
  r = UrlFetchApp.fetch(raw, { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('讀不到 GitHub 上的 ' + path + '（HTTP ' + r.getResponseCode() + '），沒有做任何更新');
  return r.getContentText('UTF-8');
}
// 呼叫 Apps Script API（以擁有者身分）
function scriptApi_(method, path, body) {
  const opt = { method: method, contentType: 'application/json', headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true };
  if (body) opt.payload = JSON.stringify(body);
  const r = UrlFetchApp.fetch('https://script.googleapis.com/v1/projects/' + ScriptApp.getScriptId() + path, opt);
  const code = r.getResponseCode(), text = r.getContentText();
  if (code >= 300) {
    // 保留 Google 的原始訊息（曾把兩種不同原因都改寫成「去 usersettings 開啟」，誤導使用者）
    let msg = text; try { msg = JSON.parse(text).error.message || text; } catch (e) {}
    let hint = '';
    if (code === 403 && /has not been used in project|SERVICE_DISABLED/i.test(text)) hint = '（這個 Apps Script 專案所屬的 Google Cloud 專案沒有啟用 Apps Script API。預設的 Cloud 專案無法啟用，需要改連到自己建立的標準 Cloud 專案並在那裡啟用。）';
    else if (code === 403 && /User has not enabled the Apps Script API/i.test(text)) hint = '（請到 https://script.google.com/home/usersettings 開啟「Google Apps Script API」，開啟後等幾分鐘再試。）';
    throw new Error('Apps Script API 錯誤（HTTP ' + code + '）' + hint + '：' + String(msg).slice(0, 300));
  }
  return text ? JSON.parse(text) : {};
}
// 檢查從 GitHub 抓到的程式和設定檔，任何一項不對就丟錯（還沒寫入任何東西）
function checkNewCode_(code, manifestText) {
  const v = verOfCode_(code);
  if (!v) throw new Error('GitHub 上的程式找不到 BACKEND_VERSION，可能抓到錯的檔案，沒有更新');
  ['function api(', 'function doPost(', 'function selfUpdate_('].forEach(function (k) { if (String(code).indexOf(k) < 0) throw new Error('GitHub 上的程式缺少「' + k + '」，可能不完整，沒有更新'); });
  let man;
  try { man = JSON.parse(manifestText); } catch (e) { throw new Error('GitHub 上的 appsscript.json 不是正確的 JSON，沒有更新'); }
  const scopes = man.oauthScopes || [];
  const missing = SELF_UPDATE_SCOPES.filter(function (x) { return scopes.indexOf(x) < 0; });
  if (missing.length) throw new Error('appsscript.json 缺少授權範圍：' + missing.join('、') + '，沒有更新');
  if (!man.webapp) throw new Error('appsscript.json 少了 webapp 設定，沒有更新');
  return v;
}
// 找要更新的網頁部署：Script Properties 有 DEPLOY_ID 就用它；否則必須剛好只有一個（不用猜的）
function pickDeployment_(list) {
  const want = PropertiesService.getScriptProperties().getProperty('DEPLOY_ID');
  const web = (list || []).filter(function (d) {
    return d.deploymentConfig && d.deploymentConfig.versionNumber && (d.entryPoints || []).some(function (e) { return e.entryPointType === 'WEB_APP'; });
  });
  if (want) { const hit = web.filter(function (d) { return d.deploymentId === want; })[0]; if (!hit) throw new Error('找不到 DEPLOY_ID 指定的網頁部署，沒有更新'); return hit; }
  if (web.length === 1) return web[0];
  throw new Error(web.length ? '有 ' + web.length + ' 個網頁部署，不確定要更新哪一個。請在「專案設定 → 指令碼屬性」新增 DEPLOY_ID＝App 連線網址中 /s/ 和 /exec 之間那一段，再試一次' : '找不到已部署的網頁應用程式，請先手動部署一次');
}
function deployedVer_(d) { const m = String((d.deploymentConfig || {}).description || '').match(/^GitHub (\S+)$/); return m ? m[1] : null; }
function logSelfUpdate_(rec) {
  const p = PropertiesService.getScriptProperties();
  let a = []; try { a = JSON.parse(p.getProperty('SELF_UPDATE_LOG') || '[]'); } catch (e) { a = []; }
  a.push(rec); p.setProperty('SELF_UPDATE_LOG', JSON.stringify(a.slice(-10)));
}
/**
 * 從 GitHub main 更新：
 * 1. 抓程式與設定檔並檢查（版本不能比專案裡的舊、關鍵函式要在、授權範圍要齊）
 * 2. 先確定要更新哪個部署，再寫入程式（避免寫了一半）
 * 3. 程式有變才寫入；部署的版本比 GitHub 舊（或是手動部署、看不出版本）才建立新版本並部署
 */
function selfUpdate_(opt) {
  opt = opt || {};
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    const code = githubFile_(SELF_UPDATE.codeFile), manifest = githubFile_(SELF_UPDATE.manifestFile);
    const newV = checkNewCode_(code, manifest);
    const dep = pickDeployment_(scriptApi_('get', '/deployments').deployments);
    const content = scriptApi_('get', '/content'), files = content.files || [];
    const codeF = files.filter(function (f) { return f.name === SELF_UPDATE.codeName && f.type === 'SERVER_JS'; })[0];
    const manF = files.filter(function (f) { return f.name === SELF_UPDATE.manifestName && f.type === 'JSON'; })[0];
    if (!codeF || !manF) throw new Error('專案裡找不到「' + SELF_UPDATE.codeName + '」或 appsscript 檔，沒有更新');
    const headV = verOfCode_(codeF.source) || '';
    if (newV < headV) throw new Error('GitHub 上是 ' + newV + '，比專案裡的 ' + headV + ' 舊，不會降版');
    const codeChanged = sameCode_(codeF.source, code) === false || sameJson_(manF.source, manifest) === false;
    if (codeChanged && newV === headV && !opt.force) throw new Error('GitHub 上的程式和專案不同，但版本號一樣（' + newV + '），沒有更新；請確認 BACKEND_VERSION 有調高');
    const depV = deployedVer_(dep);
    if (!codeChanged && depV && depV >= newV) return { ok: true, updated: false, version: newV, message: '已經是最新版 ' + newV };
    if (codeChanged) {
      scriptApi_('put', '/content', { files: files.map(function (f) {
        const src = f === codeF ? code : (f === manF ? manifest : f.source);
        return { name: f.name, type: f.type, source: src };
      }) });
    }
    const ver = scriptApi_('post', '/versions', { description: 'GitHub ' + newV });
    const prev = dep.deploymentConfig.versionNumber;
    scriptApi_('put', '/deployments/' + dep.deploymentId, { deploymentConfig: { scriptId: ScriptApp.getScriptId(), versionNumber: ver.versionNumber, manifestFileName: SELF_UPDATE.manifestName, description: 'GitHub ' + newV } });
    logSelfUpdate_({ at: Utilities.formatDate(new Date(), CONFIG.timezone, 'yyyy-MM-dd HH:mm'), from: depV || headV, to: newV, version: ver.versionNumber, prevVersion: prev });
    return { ok: true, updated: true, version: newV, versionNumber: ver.versionNumber, message: ((depV || headV) && (depV || headV) !== newV ? '已從 ' + (depV || headV) + ' 更新到 ' + newV : '已部署 ' + newV) + '（部署版本 ' + ver.versionNumber + '，網址不變）' };
  } finally { lock.releaseLock(); }
}
// 把網頁部署指回上一個版本（緊急用；不會改動專案裡的程式）
function rollbackDeploy_() {
  const lock = scriptLock_(30000);
  try { return rollbackDeployLocked_(); } finally { lock.releaseLock(); }
}
function rollbackDeployLocked_() {
  const dep = pickDeployment_(scriptApi_('get', '/deployments').deployments);
  const cur = dep.deploymentConfig.versionNumber;
  const vs = (scriptApi_('get', '/versions').versions || []).map(function (v) { return v.versionNumber; }).filter(function (n) { return n < cur; });
  if (!vs.length) throw new Error('目前已是最早的版本，無法退回');
  let log = []; try { log = JSON.parse(PropertiesService.getScriptProperties().getProperty('SELF_UPDATE_LOG') || '[]'); } catch (e) { log = []; }
  const lastUp = log.filter(function (r) { return !r.rollback && r.version === cur && r.prevVersion; }).pop();
  const prev = lastUp && vs.indexOf(+lastUp.prevVersion) >= 0 ? +lastUp.prevVersion : Math.max.apply(null, vs);   // 例：更新失敗後又手動部署過，最大的舊版不一定是更新前那一版
  scriptApi_('put', '/deployments/' + dep.deploymentId, { deploymentConfig: { scriptId: ScriptApp.getScriptId(), versionNumber: prev, manifestFileName: SELF_UPDATE.manifestName, description: '退回版本 ' + prev } });
  logSelfUpdate_({ at: Utilities.formatDate(new Date(), CONFIG.timezone, 'yyyy-MM-dd HH:mm'), rollback: true, version: prev, prevVersion: cur });
  return { ok: true, version: prev, message: '已把部署從版本 ' + cur + ' 退回版本 ' + prev };
}

// ===== 23. 固定訂閱（直接讀寫「卡費」表的訂閱區）=====
// 卡費表的欄是「帳單月份」（幾月 6 日繳），每一列是一個訂閱。訂閱區用 A 欄標題定位，不寫死列號。
// 每次修改都記在 App紀錄（類型「訂閱」）並保存改動前每一格的狀態；只能復原「最近一次」的修改，避免順序錯亂。
// 已經扣款的帳單月份屬於歷史紀錄，不能修改（minFrom_）。
const SUBS = {
  2026: { sheet: '卡費', after: '月份', before: '非固定消費', firstCol: 2, tree: false },
  2027: { sheet: '卡費', after: '① 聯邦固定數位訂閱小計', before: '【自動連動', firstCol: 2, tree: true }
};
function subName_(a) { return String(a || '').replace(/^[\s├└─│]+/, '').trim(); }
// 找訂閱區：after 標題的下一列到 before 標題的上一列
function subBlock_(y) {
  const spec = SUBS[y];
  if (!spec || !ss_(y)) throw new Error(y + ' 年沒有固定訂閱（卡費表）設定');
  const sh = ss_(y).getSheetByName(spec.sheet);
  if (!sh) throw new Error(y + ' 年找不到「' + spec.sheet + '」表');
  const a = sh.getRange(1, 1, 120, 1).getValues().map(function (r) { return String(r[0] || '').trim(); });
  let first = -1, last = -1;
  for (let i = 0; i < a.length; i++) {
    if (first < 0) { if (a[i].indexOf(spec.after) === 0) first = i + 2; }
    else if (a[i].indexOf(spec.before) === 0) { last = i; break; }
  }
  if (first < 0 || last < first) throw new Error(y + ' 年「' + spec.sheet + '」表找不到訂閱區（「' + spec.after + '」到「' + spec.before + '」之間），請確認標題沒有改名');
  return { sh: sh, spec: spec, first: first, last: last };
}
function readSubs_(y) {
  const b = subBlock_(y), n = b.last - b.first + 1;
  const v = b.sh.getRange(b.first, 1, n, b.spec.firstCol + 11).getValues();
  return v.map(function (r, i) {
    const name = subName_(r[0]), values = [];
    for (let k = 0; k < 12; k++) { const x = r[b.spec.firstCol - 1 + k]; values.push(x instanceof Date ? 0 : num_(x)); }
    return { row: b.first + i, name: name, values: values, installment: /分期/.test(name) };
  }).filter(function (x) { return x.name; });
}
// 最早可以修改的帳單月份：今年 6 日以後，本月帳單已扣款；過去年度全部不能改；未來年度從 1 月起
function minFrom_(y) {
  const t = parseDate_(todayStr_());
  if (y > t.y) return 1;
  if (y < t.y) return 13;
  return t.d > 6 ? t.m + 1 : t.m;
}
// 最近一次的訂閱修改（可能在不同年度的 App紀錄）：依寫入時給的遞增序號判斷，不用時間（同一毫秒會分不出先後）
function subSeqOf_(l) { try { return num_(JSON.parse(l.data || '{}').seq); } catch (e) { return 0; } }
function lastSubLog_() {
  let best = null;
  Object.keys(CONFIG.files).forEach(function (yy) {
    safe_(function () { readLog_(+yy).forEach(function (l) {
      if (l.type !== '訂閱') return;
      const q = subSeqOf_(l);
      if (!best || q > best.seq || (q === best.seq && l.at > best.at)) best = Object.assign({ y: +yy, seq: q }, l);
    }); });
  });
  return best;
}
function getSubs_(y, m) {
  y = +y; m = +m || parseDate_(todayStr_()).m;
  const rows = readSubs_(y), totals = [];
  for (let k = 0; k < 12; k++) totals.push(rows.reduce(function (s, r) { return s + r.values[k]; }, 0));
  const u = lastSubLog_();
  return { y: y, m: m, rows: rows, totals: totals, minFrom: minFrom_(y), hasNext: !!(SUBS[y + 1] && ss_(y + 1)),
           canUndo: u ? { y: u.y, row: u.row, text: (u.target === 'add' ? '新增' : u.target === 'stop' ? '停用' : '修改') + '「' + u.name + '」' + (u.target === 'stop' ? '' : ' $' + fmt_(u.amount)) + '（' + u.y + ' 年 ' + u.m + ' 月帳單起' + (u.note ? '，' + u.note : '') + '）' } : null };
}
function subsForBill_(y, m) {
  return readSubs_(y).filter(function (r) { return r.values[m - 1]; }).map(function (r) { return { name: r.name, amount: r.values[m - 1] }; });
}
// 本期（m 月 6 日帳單）和上一期比較的變動；1 月和去年的表名稱不一致，不比較。
// 週期性費用（例如 4、10 月才扣）不當成新增或停止：
//   新增＝今年第一次出現且下一期還有；本期才有＝這期有、上期沒有的其他情況；
//   停止＝前兩期都有扣、本期以後都不再扣（例如分期付完）；調整＝前後都有但金額不同
function subChanges_(y, m) {
  if (m < 2) return [];
  return readSubs_(y).map(function (r) {
    const v = r.values, a = v[m - 2], b = v[m - 1];
    const before = v.slice(0, m - 2).some(function (x) { return x; }), after = v.slice(m).some(function (x) { return x; });
    if (!a && b) return { name: r.name, text: !before && (m === 12 || v[m]) ? r.name + ' 新增 $' + fmt_(b) : r.name + ' $' + fmt_(b) + '（本期才有）' };
    if (a && !b) return m >= 3 && v[m - 3] && !after ? { name: r.name, text: r.name + ' 停止' } : null;
    if (a && b && a !== b) return { name: r.name, text: r.name + ' $' + fmt_(a) + '→$' + fmt_(b) };
    return null;
  }).filter(Boolean);
}
// 對某一年套用變更，可還原的資料記在 parts。每次寫入前先記，寫到一半出錯時 rollbackSubs_ 才還原得了
function applySub_(y, action, name, amount, from, parts, undo) {
  const b = subBlock_(y), rows = readSubs_(y), hit = rows.filter(function (r) { return r.name === name; })[0];
  const part = { y: y, sheet: b.spec.sheet, name: name, added: false, cells: [] };
  if (action === 'add' && !hit) {
    b.sh.insertRowBefore(b.last);                 // 插在訂閱區最後一列之前：一定在小計 SUM 的範圍內
    part.added = true; parts.push(part); undo.push({ part: part, sh: b.sh, row: b.last });
    const r = b.last, vals = [b.spec.tree ? '   ├─ ' + name : name];
    for (let mo = 1; mo <= 12; mo++) vals.push(mo >= from ? amount : (b.spec.tree ? 0 : ''));
    b.sh.getRange(r, 1, 1, 13).setValues([vals]);
    b.sh.getRange(r, 14).setFormula('=SUM(B' + r + ':M' + r + ')');   // 和其他訂閱列一樣的全年總計
    return true;
  }
  if (!hit) { if (action === 'stop') return false; throw new Error('找不到訂閱「' + name + '」'); }
  parts.push(part); undo.push({ part: part, sh: b.sh, row: hit.row });
  for (let mo = from; mo <= 12; mo++) {
    const rg = b.sh.getRange(hit.row, b.spec.firstCol + mo - 1);
    part.cells.push({ col: b.spec.firstCol + mo - 1, prev: cellState_(rg) });
    rg.setValue(action === 'stop' ? (b.spec.tree ? 0 : '') : amount);
  }
  return true;
}
// 儲存訂閱中途出錯：照相反順序把這次寫過的格子還原（新增的列刪掉）。
// 逐格還原：其中一格失敗也繼續還原其他格。回傳還原不了的年度
function rollbackSubs_(undo) {
  const bad = [];
  undo.slice().reverse().forEach(function (u) {
    let why = '', n = 0;
    const tryDo = function (fn) { try { fn(); } catch (e) { n++; why = why || String(e && e.message ? e.message : e); } };
    if (u.part.added) tryDo(function () { u.sh.deleteRow(u.row); });
    else u.part.cells.forEach(function (c) { tryDo(function () { restoreCell_(u.sh, u.row, c.col, c.prev); }); });
    if (n) bad.push(u.part.y + ' 年' + (u.part.added ? '新增的列' : ' ' + n + ' 格') + '（' + why + '）');
  });
  return bad;
}
function saveSub_(a) {
  const y = +a.y, action = String(a.action || ''), name = subName_(a.name), from = +a.from;
  const amount = action === 'stop' ? 0 : Math.round(num_(String(a.amount).replace(/,/g, '')));
  if (['add', 'set', 'stop'].indexOf(action) < 0) throw new Error('不認得的動作：' + action);
  if (!name) throw new Error('請輸入訂閱名稱');
  if (action !== 'stop' && !(amount > 0)) throw new Error('請輸入每期金額');
  const minF = minFrom_(y);
  if (!(from >= minF && from <= 12)) throw new Error(minF > 12 ? y + ' 年的帳單都已扣款，請切到下一年修改' : '只能從 ' + minF + ' 月帳單開始修改（之前的帳單已經扣款，屬於歷史紀錄）');
  if (action === 'add' && readSubs_(y).some(function (r) { return r.name === name; })) throw new Error('已經有「' + name + '」，請改用修改金額');
  const lock = scriptLock_(10000);
  try {
    const parts = [], undo = [];
    let nextNote = '';
    try {
      applySub_(y, action, name, amount, from, parts, undo);
      if (a.alsoNext && SUBS[y + 1] && ss_(y + 1)) {
        const exists = readSubs_(y + 1).some(function (r) { return r.name === name; });
        if (applySub_(y + 1, action === 'stop' ? 'stop' : (exists ? 'set' : 'add'), name, amount, 1, parts, undo)) nextNote = '含 ' + (y + 1) + ' 年整年';
      }
      SpreadsheetApp.flush();
      const props = PropertiesService.getScriptProperties(), seq = num_(props.getProperty('SUB_SEQ')) + 1;
      props.setProperty('SUB_SEQ', String(seq));
      appendLog_(y, { type: '訂閱', date: todayStr_(), m: from, name: name, amount: amount, acct: CONFIG.cardLabel, target: action, note: nextNote,
                      data: JSON.stringify({ seq: seq, parts: parts }) });
    } catch (e) {   // 今年寫好、明年失敗（或紀錄寫不進去）：兩年都還原，不留下一半、也復原不了的變更
      const bad = rollbackSubs_(undo), why = '｜原文：' + (e && e.message ? e.message : e);
      try { SpreadsheetApp.flush(); } catch (e2) { bad.push('還原後無法確認已寫入（' + (e2 && e2.message ? e2.message : e2) + '）'); }   // 不能蓋掉原本的錯誤
      safe_(function () { bumpVer_(); });
      throw new Error(bad.length ? '訂閱沒有存成功，而且「卡費」表有部分沒能還原，請檢查「' + name + '」那一列：' + bad.join('、') + why : '訂閱沒有存成功，「卡費」表已還原成修改前的樣子' + why);
    }
    SpreadsheetApp.flush(); bumpVer_();
  } finally { lock.releaseLock(); }
  const r = getSubs_(y, from);
  r.message = (action === 'add' ? '已新增' : action === 'stop' ? '已停用' : '已修改') + '「' + name + '」' + (action === 'stop' ? '' : ' 每期 $' + fmt_(amount)) + '，從 ' + from + ' 月 6 日帳單起';
  return r;
}
function undoSub_(a) {
  const u = lastSubLog_();
  if (!u) throw new Error('沒有可以復原的訂閱變更');
  if (a.row && (u.y !== +a.y || u.row !== +a.row)) throw new Error('只能復原最近一次的訂閱變更');
  const d = JSON.parse(u.data || '{}');
  const lock = scriptLock_(10000);
  try {
    (d.parts || []).slice().reverse().forEach(function (p) {
      const hit = readSubs_(p.y).filter(function (r) { return r.name === p.name; })[0];
      if (!hit) throw new Error('「卡費」表裡找不到「' + p.name + '」，可能被手動改過名稱，無法復原');
      const sh = ss_(p.y).getSheetByName(p.sheet);
      if (p.added) sh.deleteRow(hit.row);
      else p.cells.forEach(function (c) { restoreCell_(sh, hit.row, c.col, c.prev); });
    });
    logSheet_(u.y).deleteRow(u.row);
    SpreadsheetApp.flush(); bumpVer_();
  } finally { lock.releaseLock(); }
  const r = getSubs_(+a.y || u.y, +a.m);
  r.message = '已復原：' + u.name;
  return r;
}

// ===== 8. 紀錄 =====
function getRecords_(y, m) {
  y = +y; m = +m;
  const rows = readLedger_(y, m).sort(function (a, b) { return a.date < b.date ? 1 : (a.date > b.date ? -1 : b.row - a.row); });
  const total = rows.reduce(function (s, r) { return isTopup_(r) ? s : s + r.amount; }, 0);   // 一卡通儲值列出但不算進合計
  return { y: y, m: m, rows: rows, total: total, capacity: CONFIG.ledgerLast - CONFIG.ledgerFirst + 1 };
}

// ===== 9. 滿月盤點 =====
function getMonthly_(y, m) {
  y = +y; m = +m;
  const prof = PROFILE[y];
  if (!prof) throw new Error(y + ' 年沒有滿月記帳設定');
  const sh = ss_(y).getSheetByName('滿月記帳');
  const mp = prof.monthly, col = mp.firstCol + m - 1;
  const lastRow = Math.max.apply(null, mp.accounts.map(function (a) { return a.inputRow || a.row; }).concat([mp.totalRow, mp.incomeRow, mp.expenseRow, mp.netRow]));
  const v = sh.getRange(1, 1, lastRow, mp.firstCol + 12).getValues();
  const accounts = mp.accounts.map(function (a) {
    const prevVal = m > 1 || mp.type === 'new' ? num_(v[a.row - 1][col - 2]) : 0;
    const cur = a.inputRow ? v[a.inputRow - 1][col - 1] : v[a.row - 1][col - 1];
    const book = a.inputRow ? num_(v[a.row - 1][col - 1]) : null;
    return { key: a.key, label: a.label, kind: a.kind, prev: prevVal, value: cur === '' ? '' : num_(cur), book: book, auto: !!a.inputRow };
  });
  const history = [];
  for (let i = 1; i <= 12; i++) history.push(num_(v[mp.totalRow - 1][mp.firstCol + i - 2]));
  const prevTotal = m > 1 ? history[m - 2] : (mp.type === 'new' ? num_(v[mp.totalRow - 1][mp.firstCol - 2]) : 0);
  // 每月序列（給資產頁圖表）
  const cell = function (row, i) { return num_(v[row - 1][mp.firstCol + i - 2]); };
  const series = { income: [], expense: [], net: [], liquid: [], emergency: null, pool: null, reserve: null };
  for (let i = 1; i <= m; i++) {
    series.income.push(cell(mp.incomeRow, i)); series.expense.push(cell(mp.expenseRow, i)); series.net.push(cell(mp.netRow, i));
    series.liquid.push(mp.accounts.reduce(function (s, a) { return (a.kind === '活存' || a.kind === '定存') ? s + cell(a.row, i) : s; }, 0));
  }
  if (prof.emergency) {
    const tsh = ss_(y).getSheetByName(prof.emergency.sheet), psh = ss_(y).getSheetByName(prof.pool.sheet);
    series.emergency = tsh.getRange(prof.emergency.row, prof.emergency.firstCol, 1, m).getValues()[0].map(num_);
    series.pool = psh.getRange(prof.pool.row, prof.pool.firstCol, 1, m).getValues()[0].map(num_);
    series.reserve = psh.getRange(prof.pool.row + 1, prof.pool.firstCol, 1, m).getValues()[0].map(num_);
  }
  const yearStart = mp.type === 'new' ? num_(v[mp.totalRow - 1][mp.firstCol - 2]) : 0;
  return { y: y, m: m, accounts: accounts, history: history.slice(0, m), prevTotal: prevTotal, yearStart: yearStart, series: series, target: CONFIG.emergencyTarget, lastYear: yearSeries_(y - 1) };
}

function saveMonthly_(a) {
  const y = +a.y, m = +a.m, prof = PROFILE[y];
  const sh = ss_(y).getSheetByName('滿月記帳');
  const col = prof.monthly.firstCol + m - 1;
  prof.monthly.accounts.forEach(function (acc) {
    if (!(acc.key in a.values)) return;
    const raw = a.values[acc.key];
    const val = raw === '' || raw === null ? '' : Math.round(num_(String(raw).replace(/,/g, '')));
    sh.getRange(acc.inputRow || acc.row, col).setValue(val);
  });
  SpreadsheetApp.flush();
  bumpVer_();
  return getMonthly_(y, m);
}

// ===== 10. 每日提醒（給 iPhone 捷徑的晚間自動化）=====
function dailyCheck_() {
  const s = todayStr_(), t = parseDate_(s);
  const msgs = [];
  const d = getDashboard_(s);
  const todayCount = readLedger_(t.y, t.m).filter(function (r) { return r.date === s; }).length;
  if (!todayCount) msgs.push('今天還沒記帳喔！');
  const dt = new Date(t.y, t.m - 1, t.d);
  const tomorrow = new Date(t.y, t.m - 1, t.d + 1);
  if (tomorrow.getDay() === 0 && tomorrow.getDate() <= 7) msgs.push('明天是本月第一個主日，記得準備什一奉獻。');
  if (t.d === 5) {
    const cb = safe_(function () { return cardBillPlan_(t.y, t.m); });
    if (cb && cb.bill > 0 && cb.prepaid >= cb.bill) msgs.push(t.m + ' 月 6 日卡費 $' + fmt_(cb.bill) + ' 已提前繳清，不用再轉。');
    else msgs.push('明天 6 號扣卡費' + (cb && cb.bill > 0 ? ' $' + fmt_(cb.bill - cb.prepaid) : '') + '，請確認待繳戶餘額。');
  }
  safe_(function () {
    const pp = getPrepaid_(t.y, t.m), tmr = addDaysStr_(s, 1);
    pp.due.forEach(function (x) {
      if (x.status === 'overdue') msgs.push('預扣繳費逾期：' + x.name + ' $' + fmt_(x.planned));
      else if (!x.paid && (x.dueDate === tmr || x.dueDate === s)) msgs.push((x.dueDate === s ? '今天' : '明天') + '到期：' + x.name + ' $' + fmt_(x.planned) + '（' + x.acct + '）');
    });
  });
  safe_(function () { borrowsOpen_(t.y).filter(function (b) { return b.y < t.y || b.m < t.m; }).forEach(function (b) { if (dt.getDay() === 0 || t.d <= 6) msgs.push('待歸還調用：' + b.name + ' $' + fmt_(b.amount) + '，轉回後請在 App 按「已歸還」。'); }); });
  getDebts_(t.y).forEach(function (dbt) { if (dt.getDay() === 0 || t.d <= 6) msgs.push('待回補缺口：' + dbt.name + ' $' + fmt_(dbt.amount) + '，補上後請在 App 按「已補上」。'); });
  if (t.d <= 5 && !allocDoneAt_(t.y, t.m)) msgs.push('本月薪資分配還沒完成，請到 App「今日」頁查看各帳戶要轉多少。');
  if (d.daysLeft === 1) msgs.push('今天是月底，記得做滿月盤點。');
  msgs.push('本月還能花 $' + fmt_(d.left) + '｜明天可用約 $' + fmt_(d.daysLeft > 1 ? d.left / (d.daysLeft - 1) : d.left));
  return msgs.join('\n');
}

// ===== 14. 檢查 App 連到哪兩份試算表 =====
// 年度設定完整性：CONFIG.files 裡的每個年度都要有這些設定（新增 2028 時漏了哪個，這裡會列出來；CLAUDE.md 有新增年度清單）
// 2027 起的版面（永豐平滑中心、生活備用、緊急備用金動用、國旅周轉金）還要 LIFE／EFUSE／TRAVEL。
function configGaps_() {
  const need = { PROFILE: PROFILE, PREPAID: PREPAID, ENV: ENV, SUBS: SUBS }, need27 = { LIFE: LIFE, EFUSE: EFUSE, TRAVEL: TRAVEL };
  const out = [];
  Object.keys(CONFIG.files).map(Number).forEach(function (y) {
    Object.keys(need).forEach(function (k) { if (!need[k][y]) out.push(y + ' 年缺 ' + k); });
    if (y >= 2027) Object.keys(need27).forEach(function (k) { if (!need27[k][y]) out.push(y + ' 年缺 ' + k); });
  });
  return out;
}
function 檢查連線的試算表() {
  const gaps = configGaps_();
  Logger.log(gaps.length ? '⚠ 年度設定不完整：' + gaps.join('、') + '（見 CLAUDE.md「新增年度清單」）' : '年度設定完整 ✓');
  Object.keys(CONFIG.files).map(Number).forEach(function (y) {
    try {
      const ss = SpreadsheetApp.openById(CONFIG.files[y]);
      Logger.log(y + ' 年：「' + ss.getName() + '」');
      Logger.log('   網址：' + ss.getUrl());
      if (y === 2026) {
        const n = ss.getSheetByName('2026年11月');
        Logger.log('   11月 可支配現金 B4 = ' + Math.round(n.getRange('B4').getValue()) + '，實際預算 H8 = ' + Math.round(n.getRange('H8').getValue()) + '，E2 公式 = ' + n.getRange('E2').getFormula());
        Logger.log('   收入 A11 = ' + ss.getSheetByName('收入').getRange('A11').getValue());
      } else {
        const m = ss.getSheetByName('選單');
        Logger.log('   選單 H8 = ' + m.getRange('H8').getValue() + '，H12 = ' + m.getRange('H12').getValue() + '，H9 = ' + m.getRange('H9').getValue() + '，G16 = ' + m.getRange('G16').getValue());
      }
    } catch (e) { Logger.log(y + ' 年：打不開（' + e.message + '）'); }
  });
  Logger.log('請比對上面的網址，和你平常打開的試算表網址是否相同（/d/ 後面那一串）。');
}
