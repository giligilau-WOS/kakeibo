// 家計簿 Service Worker：只快取 App 本身的檔案，讓沒有網路時也能從桌面圖示打開（離線記帳會先暫存，連線後上傳）。
// 策略：有網路一律先抓最新版（network-first），抓不到才用快取，所以不會卡在舊版。
// 不碰任何後端請求：只處理同網站的 GET；Apps Script 的 POST、其他網站（Google 字型、CDN）一律不經過這裡。
// 要停用：App 設定頁「清除這支手機的暫存畫面資料」會移除這個 Service Worker 和快取。
const CACHE = 'kakeibo-shell-v1';
const SHELL = ['./', './index.html', './car.html', './manifest.json', './icon-180.png', './icon-192.png', './icon-512.png'];
const isShell = url => SHELL.some(p => new URL(p, self.registration.scope).pathname === url.pathname);

self.addEventListener('install', e => {
  // 預先存一份；有檔案抓不到也不影響安裝（之後瀏覽時會補上）
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(p => c.add(new Request(p, { cache: 'reload' })).catch(() => null)))));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !isShell(url)) return;   // 只管 App 本身的檔案（kid-demo 等其他頁面不快取）
  e.respondWith(
    fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(url.pathname, copy)); }   // 存的時候不帶 ?v= 之類的參數
      return res;
    }).catch(() => caches.match(url.pathname).then(r => {
      if (r) return r;
      // 只有 App 首頁（./ 和 index.html）可以互相代替；car.html、圖示沒有快取時不能拿記帳頁充數
      const home = new URL('./index.html', self.registration.scope).pathname, root = new URL('./', self.registration.scope).pathname;
      if (url.pathname === root || url.pathname === home) return caches.match(home).then(h => h || Response.error());
      if (req.mode !== 'navigate') return Response.error();
      return new Response('<!DOCTYPE html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>目前離線</title><body style="font-family:sans-serif;padding:24px;line-height:1.7"><h1 style="font-size:20px">目前離線</h1><p>這一頁還沒有存到這支手機上，連上網路後再打開一次就可以了。</p><p><a href="./index.html">回到記帳 App</a></p></body></html>', { status: 503, headers: { 'Content-Type': 'text/html;charset=utf-8' } });
    }))
  );
});
