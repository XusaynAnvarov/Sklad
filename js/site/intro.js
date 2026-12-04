// ========================================================================
//  РОЛИК ПРИ ВХОДЕ НА САЙТ — «Доставка» (≈5,2 с, js/shared/gm-intro.js).
//
//  Знак собирается золотой нитью → детали и спецодежда слетаются в
//  коробку, пломба → фургон увозит заказ → нить сшивает знак → знак
//  садится в логотип шапки. Прежний 17-секундный ролик убран (01.12.2026,
//  по просьбе владельца): остался только этот.
//
//  Показывается при каждом входе на главную (частота — в складе,
//  «Презентация сайта»). Не показывается: вошедшим клиентам, по прямой
//  ссылке на раздел, роботам, в Telegram-мини-приложении, при экономии
//  трафика / 2G. При «уменьшении движения» — только мягкое появление
//  знака. Любая ошибка — сразу сайт.
//  Подробная экскурсия «▶ Как заказать» — отдельно (js/site/tour.js).
// ========================================================================
import { playGmIntro, подключитьCssРолика } from "../shared/gm-intro.js?v=20261202i";

const КЛЮЧ_СМОТРЕЛ = "gm_intro_seen";
// v2: прежние сохранённые настройки (частота «один раз») не должны
// задерживать новый показ «каждый раз при входе».
const КЛЮЧ_НАСТРОЕК = "gm_intro_cfg2";
const ДЕНЬ = 864e5;
const ЯЗЫКИ = ["ru", "uz", "en"];

const язык = () => { try { const l = localStorage.getItem("gm_lang"); return ЯЗЫКИ.includes(l) ? l : "ru"; } catch { return "ru"; } };
const телефон = () => { try { return matchMedia("(max-width: 760px)").matches; } catch { return false; } };
const прочитать = (k) => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } };
const записать = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } };

async function загрузитьНастройки(lang, мс = 2500) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), мс);
  try {
    const r = await fetch(`/api/intro-config?lang=${lang}`, { signal: ctl.signal, credentials: "omit" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}
function запомнитьНастройки(c) {
  записать(КЛЮЧ_НАСТРОЕК, { enabled: c.enabled !== false, frequency: c.frequency, seen_version: c.seen_version, howto_button: c.howto_button !== false, tour_mode: c.tour_mode || "intro", at: Date.now() });
}
function отметить(event, extra = {}) {
  try {
    const body = JSON.stringify({ event, device: телефон() ? "mobile" : "desktop", lang: язык(), ...extra });
    navigator.sendBeacon ? navigator.sendBeacon("/api/intro-stat", new Blob([body], { type: "application/json" }))
      : fetch("/api/intro-stat", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => { });
  } catch { }
}

function подходит() {
  try {
    const ua = navigator.userAgent || "";
    if (/bot|crawl|spider|slurp|lighthouse|headless|preview|yandex|facebookexternalhit|whatsapp|pagespeed/i.test(ua) || navigator.webdriver) return false;
    if (window.Telegram?.WebApp?.initData) return false;
    if (localStorage.getItem("gm_client_token")) return false;
    const h = location.hash.replace(/^#\/?/, "").split("?")[0];
    if (h && h !== "catalog") return false;
    const q = new URLSearchParams(location.search);
    if (q.has("reg") || q.has("tour")) return false;
    const c = navigator.connection;
    if (c && (c.saveData || /(^|-)2g$/.test(c.effectiveType || ""))) return false;
    return true;
  } catch { return false; }
}
function уже(cfg) {
  if (!cfg.frequency || cfg.frequency === "always") return false;   // каждый раз при входе
  if (cfg.frequency === "session") { try { return sessionStorage.getItem("gm_intro_s") === "1"; } catch { return false; } }
  const r = прочитать(КЛЮЧ_СМОТРЕЛ);
  if (!r || (Number(r.v) || 0) < (Number(cfg.seen_version) || 1)) return false;
  if (cfg.frequency === "once") return true;
  return Date.now() - (Number(r.at) || 0) < (cfg.frequency === "7d" ? 7 : 30) * ДЕНЬ;
}
const логотипШапки = () => document.querySelector(".site-header .site-logo .gm-logo");
const показывать = (c) => c && c.enabled !== false && (c.tour_mode || "intro") === "intro";
function отметитьПросмотр(cfg) {
  записать(КЛЮЧ_СМОТРЕЛ, { v: Number(cfg.seen_version) || 1, at: Date.now() });
  try { sessionStorage.setItem("gm_intro_s", "1"); } catch { }
}

// ========================================================================
//  Вызывается из boot() сайта до отрисовки; сайт грузится под оверлеем.
// ========================================================================
export async function maybeShowIntro() {
  let q; try { q = new URLSearchParams(location.search); } catch { q = new URLSearchParams(); }
  const режим = q.get("intro");
  if (режим === "0") return false;
  const lang = язык();
  // ?intro=1 (и прежний ?intro=draft из склада) — предпросмотр без правил и статистики
  if (режим === "1" || режим === "draft") {
    try { await подключитьCssРолика(); } catch { return false; }
    playGmIntro({ lang, preview: true, target: логотипШапки });
    return true;
  }
  if (!подходит()) return false;
  const сохр = прочитать(КЛЮЧ_НАСТРОЕК);
  if (сохр && (!показывать(сохр) || уже(сохр))) {
    if (Date.now() - (Number(сохр.at) || 0) > 3600e3) (window.requestIdleCallback || setTimeout)(() => загрузитьНастройки(lang, 6000).then(запомнитьНастройки).catch(() => { }), 3000);
    return false;
  }
  // кандидат: сразу закрываем сайт подложкой цвета начала ролика — без вспышки
  const щит = document.createElement("div");
  щит.setAttribute("aria-hidden", "true");
  щит.style.cssText = "position:fixed;inset:0;z-index:10001;background:#0F1828;transition:opacity .4s ease";
  document.body.append(щит);
  const снятьЩит = () => { щит.style.opacity = "0"; setTimeout(() => щит.remove(), 420); };
  let cfg = null;
  try { cfg = await загрузитьНастройки(lang); запомнитьНастройки(cfg); await подключитьCssРолика(); } catch { cfg = null; }
  if (!cfg || !показывать(cfg) || уже(cfg)) { снятьЩит(); return false; }
  try { playGmIntro({ lang, target: логотипШапки, onStat: отметить, onEnd: () => отметитьПросмотр(cfg) }); }
  catch (e) { console.warn("[intro]", e); }
  снятьЩит();
  return true;
}
