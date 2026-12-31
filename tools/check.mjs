// 家計簿 低成本檢查（Cheap Checks）：不需安裝任何套件，只要 Node 18 以上。
// 用法：node tools/check.mjs
// 檢查項目：
//   1. Apps Script 後端（*.gs）語法
//   2. index.html 內所有 <script> 的語法
//   2a. car.html 的 <script> 語法、內建資料不能有實際金額、App 的 NEED_BACKEND 要涵蓋 car.html 需要的後端
//   2c. index.html 不能寫死「$金額」（家裡的實際金額要放試算表，repo 是公開的）
//   2d. *.gs、*.md 不能有疑似實際金額（千分位數字、$金額、setValue(四位數以上)、陣列裡的四位數以上），公開數字列白名單
//   2h. tests/ 的假資料不能有「尾數很具體」的五～六位數或千分位金額（要用整百以上的數字）
//   2b. CSS 變數不能引用自己
//   3. 機密外洩掃描：部署網址、密碼 k、Token 不可出現在 repo 中
//   5. appsscript.json：授權範圍要涵蓋用到的服務
//   4. 版本號：改了 .gs／index.html 就要調高 BACKEND_VERSION／APP_VERSION；前端需要的後端版本不能比 repo 的後端新
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { reportAmounts, testAmounts } from './report-amounts.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(join(tmpdir(), 'kakeibo-check-'));
let failed = 0;

function syntax(label, code) {
  const f = join(tmp, label.replace(/[^\w.-]/g, '_') + '.js');
  writeFileSync(f, code);
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
    console.log('✔ 語法', label);
  } catch (e) {
    failed++;
    console.log('✘ 語法', label + '\n' + String(e.stderr || e.message).replace(f, label));
  }
}

// 1. 後端 .gs（根目錄）
const gsFiles = readdirSync(root).filter(n => n.endsWith('.gs'));
for (const f of gsFiles) syntax(f, readFileSync(join(root, f), 'utf8'));

// 2. index.html 的 <script>
const html = readFileSync(join(root, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
syntax('index.html <script>×' + scripts.length, scripts.join('\n;\n'));

// 2a. car.html（購車評估）：語法；而且 repo 是公開的，內建資料 D 只能是 0，實際金額一律從後端讀
//     （事故預防：購車看板原本內建薪資、預算等數字，搬到 GitHub Pages 前全部拿掉）
{
  const car = readFileSync(join(root, 'car.html'), 'utf8');
  const cs = [...car.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  syntax('car.html <script>×' + cs.length, cs.join('\n;\n'));
  const blk = (car.match(/const D = \{([\s\S]*?)\n    \};/) || [])[1];
  const nums = blk == null ? null : (blk.match(/\b[1-9]\d*\b/g) || []).filter(n => n !== '12');
  if (nums === null) { failed++; console.log('✘ car.html 找不到內建資料 D'); }
  else if (nums.length) { failed++; console.log('✘ car.html 內建資料 D 出現非 0 的數字（公開 repo 不能放實際金額）：' + nums.slice(0, 5).join('、')); }
  else console.log('✔ car.html 內建資料沒有實際金額');
  // car.html 用到的後端功能要靠 App 的「立即更新」部署：App 的 NEED_BACKEND 必須 ≥ car.html 的 NEED_BACKEND
  // （事故：新增 carData 後只升了 BACKEND_VERSION，App 認為後端夠新，沒有跳出「立即更新」）
  const carNeed = (car.match(/const NEED_BACKEND = '([^']+)'/) || [])[1], appNeed = (html.match(/const NEED_BACKEND = '([^']+)'/) || [])[1];
  if (!carNeed) { failed++; console.log('✘ car.html 找不到 NEED_BACKEND'); }
  else if (!appNeed || appNeed < carNeed) { failed++; console.log(`✘ index.html 的 NEED_BACKEND（${appNeed}）比 car.html 需要的（${carNeed}）舊：App 不會提醒更新後端`); }
  else console.log(`✔ car.html 需要後端 ≥ ${carNeed}，App 會提醒更新`);
}

// 2c. index.html 不能寫死「$金額」：家裡的實際金額（收入、分流、卡費、水位）只能放試算表或後端，畫面上的金額一律從後端讀。
//     事故：年底資金分流提醒把實際金額寫死在 index.html、測試和 commit 訊息，推上公開的分支。
{
  const src = readFileSync(join(root, 'index.html'), 'utf8');
  const hits = [...src.matchAll(/(?:NT)?\$\s?(\d{1,3}(?:,\d{3})+|\d{3,})(?!\d)/g)].map(m => m[0]);
  if (hits.length) { failed++; console.log('✘ index.html 寫死金額（公開 repo 不能放實際金額，請改從後端／試算表讀）：' + hits.slice(0, 5).join('、')); }
  else console.log('✔ index.html 沒有寫死的 $金額');
}
// 2g. index.html 的按鈕寫死高度不能小於 44px（手指點得到的最小尺寸）
//     事故：信封頁刪除、一卡通校正、對帳修正等按鈕只有 28～36px，報告列為觸控目標太小。
{
  const src = readFileSync(join(root, 'index.html'), 'utf8');
  const small = [...src.matchAll(/<button\b[^>]*?style=\\?"[^"]*?\bheight:(\d+)px/g)].filter(m => +m[1] < 44 && !/class=\\?"[^"]*\bhit\b/.test(m[0])).map(m =>   // 帶 hit 類別的按鈕用 ::after 把可點範圍撐到 44px
     m[0].replace(/\s+/g, ' ').slice(0, 70) + '…');
  if (small.length) { failed++; console.log('✘ index.html 有按鈕高度小於 44px：\n  ' + small.slice(0, 6).join('\n  ')); }
  else console.log('✔ index.html 按鈕高度都至少 44px');
}
// 2f. sw.js（Service Worker）語法
syntax('sw.js', readFileSync(join(root, 'sw.js'), 'utf8'));
// 2d. *.gs、*.md 不能有疑似實際金額：千分位數字（12,345）、$金額、setValue(三位數以上)、setValues([[三位數以上]])。
//     事故：一次性修正函式、註解與 REVIEW.md 的事故說明寫了家裡的帳單、預算與調用金額，推上公開的 main。
//     白名單只放公開數字（補助規定、稅法上限、介面範例）；要寫例子請用文字描述或明顯虛構的寫法。
{
  const PUBLIC = new Set(['16,000', '8,000', '24,000', '1,000', '10,000,000']);   // 國旅補助額度、保險費扣除上限、介面範例、參數檢查上限
  const files = readdirSync(root).filter(f => /\.(gs|md)$/.test(f));
  // 驗收報告（reports/*.md）更嚴：「1234 元」「12.3 萬」這種沒有千分位的寫法也擋（tools/report-amounts.mjs，有測試）；報告只寫項目、結果、版本，不寫金額
  const reports = existsSync(join(root, 'reports')) ? readdirSync(join(root, 'reports')).filter(f => /\.md$/.test(f)).map(f => 'reports/' + f) : [];
  const bad = [];
  for (const f of reports) bad.push(...reportAmounts(readFileSync(join(root, f), 'utf8')).map(h => f + ':' + h));
  files.push(...reports);
  for (const f of files) {
    readFileSync(join(root, f), 'utf8').split('\n').forEach((line, i) => {
      // 陣列最後一個元素是四位數以上（例：["選單", "H12", 金額]），排除 20xx 年份
      const hits = (line.match(/(?<![\d,])\d{1,3}(?:,\d{3})+(?![\d,])|(?<![A-Za-z$])\$ ?\d{3,}|setValues?\(\s*(?:\[\s*)*-?\d{3,}|,\s*-?\d{4,}\s*\]/g) || [])
        .filter(h => !PUBLIC.has(h.replace(/^\$ ?/, '')) && !/^,\s*20\d\d\s*\]$/.test(h));
      if (hits.length) bad.push(f + ':' + (i + 1) + ' ' + hits.join(' '));
    });
  }
  if (bad.length) { failed++; console.log('✘ 疑似實際金額（公開 repo 不能放；公開數字請加進 check.mjs 的白名單）：\n  ' + bad.slice(0, 10).join('\n  ')); }
  else console.log('✔ ' + files.join('、') + ' 沒有疑似實際金額');
}
// 2h. 測試的假資料不能沿用真實金額：尾數很具體的五～六位數、千分位數字一律改成整百以上（規則與限制見 tools/report-amounts.mjs）。
//     事故：測試沿用了真實試算表的房貸、台銀預扣、信用卡帳單與國旅專款金額；2d 只掃 *.gs、*.md，沒擋到。
//     沒有白名單：被擋下就把數字換成整千，不要把數字寫進這裡放行。
{
  const files = readdirSync(join(root, 'tests'), { recursive: true }).map(f => 'tests/' + String(f).replace(/\\/g, '/')).filter(f => /\.mjs$/.test(f)).sort();
  const bad = files.flatMap(f => testAmounts(readFileSync(join(root, f), 'utf8')).map(n => f + ':' + n));
  if (bad.length) { failed++; console.log('✘ 測試檔疑似實際金額（假資料請改用整千的數字；這裡只列位置，不印數字）：\n  ' + bad.slice(0, 20).join('\n  ')); }
  else console.log('✔ tests/ ' + files.length + ' 個測試檔沒有疑似實際金額');
}
// 2e. 後端取鎖一律用 scriptLock_（可重入）；直接呼叫 LockService.getScriptLock() 只允許 selfUpdate_ 那一處。
//     原因：api() 已經把寫入包在鎖裡，裡面再直接取鎖，若 Apps Script 的鎖不可重入就會自己卡住到逾時。
{
  const gs = readFileSync(join(root, 'Code_單一檔案版.gs'), 'utf8');
  const raw = (gs.match(/LockService\.getScriptLock\(\)/g) || []).length;
  if (raw !== 2) { failed++; console.log('✘ 後端直接呼叫 LockService.getScriptLock() ' + raw + ' 次（應該只有 scriptLock_ 與 selfUpdate_ 各一次），請改用 scriptLock_'); }
  else console.log('✔ 後端取鎖都經過 scriptLock_（selfUpdate_ 除外）');
}
// 2b. CSS 變數不能引用自己（例如 --line2:var(--line2)）：瀏覽器會整條判定無效，
//     用到它的邊框全部消失（事故：淺色模式下所有按鈕、輸入框的外框都不見）
{
  // index.html 與 car.html 都要查（事故：car.html 的 --hair 自我引用，淺色模式的分隔線全部消失，這項只查 index.html 沒擋到）
  for (const f of ['index.html', 'car.html']) {
    const src = readFileSync(join(root, f), 'utf8');
    const selfRef = [...src.matchAll(/--([\w-]+)\s*:\s*var\(\s*--\1\s*[,)]/g)].map(m => '--' + m[1]);
    if (selfRef.length) { failed++; console.log(`✘ ${f} CSS 變數引用自己：` + [...new Set(selfRef)].join('、')); }
    else console.log(`✔ ${f} CSS 變數沒有引用自己`);
  }
}

// 3. 機密外洩掃描（kid-demo.html 屬另一專案「學習面板」，不在家計簿的檢查範圍）
const SECRET = [
  [/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,}/, 'Apps Script 部署網址'],
  [/[?&]k=[A-Za-z0-9]{16,}/, '網址中的密碼 k'],
  [/setProperty\(\s*['"]TOKEN['"]\s*,\s*['"][A-Za-z0-9]{8,}['"]/, '寫死的 TOKEN'],
];
const tracked = execFileSync('git', ['-C', root, 'ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\n')
  .filter(f => /\.(gs|js|mjs|html|json|md)$/.test(f) && f !== 'kid-demo.html');
for (const f of tracked) {
  const text = readFileSync(join(root, f), 'utf8');
  for (const [re, what] of SECRET) {
    const m = text.match(re);
    if (m) { failed++; console.log(`✘ 機密 ${f}：疑似${what}「${m[0].slice(0, 40)}…」`); }
  }
}
// 4. 版本號：改了檔案就要更新版本號，否則手機不會提示更新、也看不出後端是不是舊的
//    （事故：後端修好了卻沒部署，手機連到舊後端，花時間查了一輪）
const verOf = (text, name) => { const m = String(text).match(new RegExp(name + " = '([^']+)'")); return m ? m[1] : null; };
const GS = gsFiles[0], gsText = gsFiles.length ? readFileSync(join(root, GS), 'utf8') : '';
const backendV = verOf(gsText, 'BACKEND_VERSION'), appV = verOf(html, 'APP_VERSION'), needV = verOf(html, 'NEED_BACKEND');
if (!backendV || !appV || !needV) { failed++; console.log('✘ 版本號：找不到 BACKEND_VERSION／APP_VERSION／NEED_BACKEND'); }
else if ([backendV, appV, needV].some(v => !/^\d{4}\.\d{2}\.\d{2}-\d{4}$/.test(v))) { failed++; console.log(`✘ 版本號格式要是 YYYY.MM.DD-HHMM（版本是用文字比大小，格式不同會比錯）：後端 ${backendV}、前端 ${appV}、需要後端 ${needV}`); }
else if (needV > backendV) { failed++; console.log(`✘ 版本號：前端需要後端 ${needV}，但 ${GS} 只有 ${backendV}（App 會一直提醒後端太舊）`); }
else {
  let base = null;
  for (const ref of ['origin/main', 'main']) { try { execFileSync('git', ['-C', root, 'rev-parse', '--verify', '-q', ref], { stdio: 'pipe' }); base = ref; break; } catch (e) {} }
  if (!base) console.log('－ 版本號：找不到 main 分支，略過「有改檔案就要升版本」的檢查');
  else {
    const show = f => { try { return execFileSync('git', ['-C', root, 'show', base + ':' + f], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 }); } catch (e) { return null; } };
    for (const [file, name, now] of [[GS, 'BACKEND_VERSION', backendV], ['index.html', 'APP_VERSION', appV], ['car.html', 'CAR_VERSION', verOf(readFileSync(join(root, 'car.html'), 'utf8'), 'CAR_VERSION') || '']]) {
      const before = show(file), cur = readFileSync(join(root, file), 'utf8');
      if (before === null || before === cur) continue;
      const was = verOf(before, name);
      if (was && now <= was) { failed++; console.log(`✘ 版本號：${file} 和 ${base} 不同，但 ${name} 沒有調高（${base}：${was}，現在：${now}）`); }
    }
    const manBefore = show('appsscript.json'), wasB = verOf(show(GS) || '', 'BACKEND_VERSION');
    if (manBefore !== null && manBefore !== readFileSync(join(root, 'appsscript.json'), 'utf8') && wasB && backendV <= wasB) { failed++; console.log(`✘ 版本號：appsscript.json 有改，但 BACKEND_VERSION 沒有調高（自我更新只在版本變新時才會部署）`); }
    console.log(`✔ 版本號 前端 ${appV}／後端 ${backendV}／前端需要後端 ≥ ${needV}`);
  }
}
// 5. Apps Script 設定檔：授權範圍要涵蓋程式用到的服務與自我更新功能。
//    明確列出 oauthScopes 後 Google 不再自動偵測，少一項 App 就會因權限不足而壞掉。
try {
  const man = JSON.parse(readFileSync(join(root, 'appsscript.json'), 'utf8'));
  const scopes = man.oauthScopes || [], need = new Set();
  const g = 'https://www.googleapis.com/auth/';
  if (/\bSpreadsheetApp\./.test(gsText)) need.add(g + 'spreadsheets');
  if (/\bDriveApp\./.test(gsText)) need.add(g + 'drive');
  if (/\bScriptApp\.(newTrigger|getProjectTriggers|deleteTrigger)/.test(gsText)) need.add(g + 'script.scriptapp');
  if (/\bUrlFetchApp\./.test(gsText)) need.add(g + 'script.external_request');
  const su = gsText.match(/const SELF_UPDATE_SCOPES = \[([^\]]*)\]/);
  if (su) (su[1].match(/'[^']+'/g) || []).forEach(x => need.add(x.slice(1, -1)));
  const missing = [...need].filter(x => scopes.indexOf(x) < 0);
  if (missing.length) { failed++; console.log('✘ appsscript.json 缺少授權範圍：' + missing.join('、')); }
  else if (!man.webapp || man.webapp.executeAs !== 'USER_DEPLOYING') { failed++; console.log('✘ appsscript.json 的 webapp 設定不對（要以部署者身分執行）'); }
  else console.log('✔ appsscript.json 授權範圍 ' + scopes.length + ' 項');
} catch (e) { failed++; console.log('✘ appsscript.json 讀不到或不是正確的 JSON：' + e.message); }

console.log(failed ? `\n${failed} 項未通過` : '\n全部通過');
process.exit(failed ? 1 : 0);
