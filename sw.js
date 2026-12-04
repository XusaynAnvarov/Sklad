// ========================================================================
//  Service Worker — оффлайн-оболочка + быстрый старт (stale-while-revalidate).
//  Данные (Supabase/api) НЕ кэшируем — всегда из сети.
// ========================================================================
const CACHE = "sklad-v304";
const BUILD = "20261202h";   // версия кода: по ней ловим устаревшую страницу
const SHELL = ["./", "./index.html", "./admin.html", "./catalog.html", "./sklad.html", "./css/theme.css", "./css/site.css", "./css/glassos.css", "./css/glassos-site.css", "./config.js", "./icon.svg", "./favicon.svg", "./manifest.webmanifest"];
// код (html/css/js) грузим «сеть в приоритете», чтобы изменения были видны сразу;
// картинки/иконки/шрифты — из кэша (быстро + офлайн).
//
// Адрес без расширения — тоже страница: nginx отдаёт /order, /sklad, /admin
// и /catalog из одноимённых html. Раньше такие адреса попадали в ветку
// «сначала кэш», и приложение навсегда застревало на первой открытой сборке:
// страница несёт версии всех модулей, и старая страница тянет старый код.
const isPage = (p) => !p.split("/").pop().includes(".");
const isCode = (p) => p.endsWith(".html") || p.endsWith(".css") || p.endsWith(".js") || p.endsWith("/") || isPage(p);

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL).catch(() => {})));
  self.skipWaiting();
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // только своя статика; чужие домены (Supabase, Telegram) и /api/ — мимо (сеть)
  if (url.origin !== location.origin || url.pathname.startsWith("/api/")) return;

  // JS/CSS: добавляем ?v=CACHE к запросу → Cloudflare/nginx отдают immutable-файл как НОВЫЙ
  // URL при смене версии (иначе старый код «застревает» в кэше Cloudflare). Кэшируем под исходным URL.
  if (url.pathname.endsWith(".js") || url.pathname.endsWith(".css")) {
    // Версию из адреса (?v=20261202h — её ставит свежая страница) НЕ
    // выбрасываем, а дописываем к ней имя кэша. Раньше SW подменял её своим
    // именем, и первая загрузка после выкладки под старым SW тянула из
    // Cloudflare вчерашний код (так 01.12 склад открылся со старой шапкой).
    const vurl = new URL(req.url);
    const своя = url.searchParams.get("v");
    vurl.searchParams.set("v", своя ? своя + "-" + CACHE : CACHE);
    e.respondWith(
      fetch(vurl.toString(), { cache: "reload" }).then(res => {
        if (res && res.ok) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(req, cp)); }
        return res;
      }).catch(() => caches.match(req))
    );
    return;
  }
  if (isCode(url.pathname)) {
    // HTML / "/" — отдаётся динамически (не кэшируется Cloudflare), просто свежая сеть
    e.respondWith(
      fetch(req, { cache: "reload" }).then(res => {
        if (res && res.ok) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(req, cp)); }
        return res;
      }).catch(() => caches.match(req))
    );
    return;
  }
  // остальное (картинки/иконки/шрифты) — stale-while-revalidate
  e.respondWith(
    caches.match(req).then(cached => {
      const net = fetch(req).then(res => {
        if (res && res.ok) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(req, cp)); }
        return res;
      }).catch(() => cached);
      return cached || net;
    })
  );
});
