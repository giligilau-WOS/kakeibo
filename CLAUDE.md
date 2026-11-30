# 家計簿 App（kakeibo）

張家的家庭記帳 App。資料存在 Google 試算表，後端是 Google Apps Script，前端是放在 GitHub Pages 的 PWA。
回覆與程式註解一律使用**繁體中文**。

## 工作方式（重要）

- **先討論設計，經使用者核准後才寫程式碼。** 功能改動要先提出方案（資料放哪張表、哪些欄位、UI 怎麼呈現），等使用者說好再動手。
- 不要直接動到試算表的歷史資料。凡是會改寫儲存格的函式（例如 `修正2026年回補與預算()` 這類一次性修正），都要先說明會改哪些格子，並保留還原的方法（參考 `App紀錄` 表的 `prevM` 還原機制）。
- 改完後，提醒使用者要部署哪一邊：Apps Script（貼上並部署新版本，見「部署方式」），或 GitHub Pages（push 到 `main`）。

## 檔案結構

| 檔案 | 用途 |
|---|---|
| `appsscript.json` | Apps Script 設定檔（時區、授權範圍、網頁部署設定），自我更新時一起部署 |
| `Code_單一檔案版.gs` | Apps Script 後端，單一檔案。內含 `CONFIG`／`PROFILE`（各年度試算表 ID 與儲存格位置）、`api()` 路由、各功能函式，最後的 `APP_HTML` 是**內嵌的 Apps Script 網頁版前端** |
| `index.html` | GitHub Pages 獨立前端（PWA），用 `fetch` POST 到 Apps Script `/exec`，連線網址和密碼 `k` 存在 localStorage `kakeiboCfg` |
| `manifest.json`、`icon-*.png` | PWA 設定 |
| `kid-demo.html` | **另一個專案**：小布丁的「學習面板」，與家計簿無關，改家計簿時不要動它 |
| `tools/check.mjs` | 低成本檢查：語法、機密掃描、版本號（`node tools/check.mjs`） |
| `tests/` | 後端屬性測試 `node --test 'tests/**/*.test.mjs'`、前端流程測試 `node tests/e2e.mjs`（假試算表，不連正式資料） |
| `REVIEW.md` | Code review 規範與依 diff 觸發的檢查表 |
| `.claude/skills/verify/` | 提交前驗證技能（`/verify`） |
| `.claude/skills/ui-ux-pro-max/` | 外部 UI/UX 設計技能（MIT，來源見資料夾內 `SOURCE.txt`），改介面時參考；原樣複製，更新時整個資料夾換新，不要在裡面改 |

**使用者只用 GitHub 版前端（`index.html`）。** `.gs` 裡的 `APP_HTML` 是舊的 Apps Script 網頁版，已不維護：改 UI 只改 `index.html`，不需要同步 `APP_HTML`，除非使用者明確要求。

### 部署方式（使用者只在網頁上作業，不用 clasp）

使用者用網頁版 Claude Code，常在學校電腦上作業，沒有固定的電腦可以跑 clasp。

- **前端**：`index.html` push 到 `main`，GitHub Pages 會自動更新。
- **後端**：**repo 裡的 `Code_單一檔案版.gs` 與 `appsscript.json` 是唯一正式版本。** 改完 push 到 `main` 之後，請使用者更新後端（擇一）：
  - **App 按「立即更新」**（今日頁頂端的「後端還沒部署新版本」提醒裡），或在 Apps Script 編輯器執行 `更新到最新版`。後端會從 GitHub `main` 抓最新程式、建立新版本並部署，網址不變；不准降版，「Index」等其他檔案原樣保留。出問題時執行 `退回上一版`。
  - **手動（自我更新壞掉時的備援）**：打開 `https://raw.githubusercontent.com/giligilau-WOS/kakeibo/main/Code_單一檔案版.gs` 全選複製，到 Apps Script「Giau的家計簿 App」把「程式碼」全部取代貼上並儲存（`appsscript.json` 有改也要一起貼），再點「部署 → 管理部署 → 編輯（鉛筆）→ 版本：新版本 → 部署」。
- 後端有改的話，回報時要明確寫出「需要更新後端（App 按立即更新）」。只改前端就不用。
- 自我更新只會在 `BACKEND_VERSION` 變新時部署，所以改 `.gs` 或 `appsscript.json` 都必須調高它（`tools/check.mjs` 會擋）。`appsscript.json` 明確列了 `oauthScopes`，**程式用到新的 Google 服務時要同步加授權範圍**（`check.mjs` 會檢查常見服務），加了之後使用者要在編輯器執行一次 `更新到最新版` 重新授權。
- **版本號**：改 `.gs` 要調高 `BACKEND_VERSION`；改 `index.html` 要調高 `APP_VERSION`；前端用到後端新功能時，把 `NEED_BACKEND` 調到對應的後端版本（`tools/check.mjs` 會擋忘記升版）。手機連到的後端比 `NEED_BACKEND` 舊時，App 頂端會提醒「後端還沒部署新版本」，今日頁底部也會顯示前後端版本。
- 使用者如果直接在 Apps Script 編輯器裡改了程式，要請他把整份貼回 repo，否則下次貼上時會覆蓋掉那些修改。

## 資料與帳戶模型

- 每個年度一份試算表（2026、2027），ID 寫在 `CONFIG.files`；2025 是舊的每日表格式，只用來畫去年同期曲線。各年度的版面差異寫在 `PROFILE`。
- 日常分類：`奉獻、食物、教育、油料、娛樂、其他`，另有「國旅專款（不扣日常預算）」。
- 帳戶：日常戶是**郵局日常戶**。預扣／攤平用的帳戶：2026 年是**台銀 B 帳戶**，2027 年房貸和電費留在台銀，其餘改到**永豐**（見 `PREPAID`）。
- 信用卡寫入試算表時的名稱是 `CONFIG.cardLabel`（聯邦信用卡）。
- `App紀錄` 表（`LOG_HEAD`）是 App 寫入的流水帳：繳費、調撥、對帳等，刪除時會還原攤平表。
- **固定訂閱**：App 直接讀寫「卡費」表的訂閱區（`SUBS`，用 A 欄標題定位，不寫死列號；欄＝帳單月份）。已扣款的帳單月份不能改（`minFrom_`）；每次修改記在 `App紀錄`（類型「訂閱」，含改動前每一格），只能依序號復原最近一次。

### 記帳規則（使用者已確認）

- **預扣／攤平**：每個項目每月要存多少錢是事先規劃好的；每月初把當月所有項目的總額一次轉進預扣戶，所以銀行端看不到各項目的餘額。目標是在 App 裡呈現**各項目的預扣水位**（已預留 vs. 已支出），從 2026 年起盡量回推重建（`TRACK_START`）。
- **緊急調撥**：有時候會從比較不急的預扣項目調錢到當月日常；目前調撥主要用來支援日常，下個月發薪日再還回去。
- **一卡通**：餘額不足時會自動從信用卡儲值 NT$500。**一卡通視為錢包**：每筆消費在花用當下就記到實際分類，儲值只算轉帳，不算支出。

## 驗證與測試規範

1. **未驗證不提交**：commit 前必須跑過 `/verify`（至少 `node tools/check.mjs` 要通過）。驗證報告裡沒做到的項目要誠實寫出來。
2. **依變更性質選測試**：
   - 改到 `index.html` 的使用者流程：用 Playwright 搭配**假後端**實際點一遍，並截圖。
   - 改到金額、水位、調撥、一卡通、日期換算、`App紀錄` 寫入或還原：寫**屬性測試**（不變量、往返還原、冪等）。
   - 重構或搬移邏輯：寫**差分測試**，用舊函式當標準答案。
   - 測試一律用 Node 內建 `node:test`。需要新套件時，先問使用者。
3. **測試絕不碰正式資料**：不能連到真正的試算表或正式部署網址。試算表行為用假實作（stub）模擬；需要實機確認的部分交給使用者。
4. **不准作弊**：不准加 `skip`、加 `sleep` 硬等、重跑到變綠、放寬斷言，也不准為了讓測試通過去改 `REVIEW.md`。
5. **三輪上限**：同一個錯誤連修 3 輪還沒好，就停下來回報證據和試過的方向。
6. **審查**：commit 前用 `REVIEW.md` 的檢查表自我審查 diff，問題標成 `[Important]`／`[Nit]`／`[Pre-existing]`。`[Important]` 歸零才能提交。
7. **漏網之魚變規則**：事後發現漏抓的 bug，要判斷它屬於哪一類：能自動攔的，加進 `tools/check.mjs` 或 verify 技能；寫程式時常犯的，在本檔加一行禁令；特定模組的陷阱，在 `REVIEW.md` 加一列「觸發條件＋檢查＋事故原因」。同時順手刪掉重複或過時的規則。

- **錯誤訊息不能吞掉原文**：把外部 API 的錯誤改寫成中文說明時，一定要附上原始訊息；不要把多種原因歸成同一個提示（事故：Apps Script API 的「Cloud 專案沒啟用」被說成「去個人設定開啟」，使用者明明開了還是失敗）。

## 注意

- 這個 repo 是 **public**，`CONFIG` 裡看得到試算表 ID。所以三份試算表的共用設定必須維持「**限制**」（只有擁有者），不能用「知道連結的任何人」。Apps Script 以擁有者身分執行，不受影響。
- 不要把 Apps Script 的密碼 `TOKEN`（存在 Script Properties）、部署網址或任何帳號資訊寫進 repo。
- 時區固定是 `Asia/Taipei`。
