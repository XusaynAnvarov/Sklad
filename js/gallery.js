// ========================================================================
//  ОБЩАЯ ГАЛЕРЕЯ ФОТО (во весь экран): стрелки, свайп, Esc, счётчик.
//  Её используют публичный каталог (js/catalog.js) и страница «Заказать»
//  (js/site/order.js). Стили — .lightbox в css/theme.css.
// ========================================================================
import { full } from "./img.js?v=20261202f";

// увеличение фото по клику (повторный клик — закрыть)
export function openLightbox(src) {
  const box = document.createElement("div");
  box.className = "lightbox";
  const img = document.createElement("img");
  // через свой сервер: адрес из базы у старых товаров ведёт на прежний
  // проект Supabase, который уже не отвечает
  img.src = full(src); box.append(img);
  function close() { document.removeEventListener("keydown", onKey); box.classList.remove("show"); setTimeout(() => box.remove(), 250); }
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  box.addEventListener("click", close);
  document.body.append(box);
  requestAnimationFrame(() => box.classList.add("show"));
}

// галерея нескольких фото (стрелки + свайп)
export function openGallery(photos, start, name) {
  if (!photos || !photos.length) return;
  if (photos.length === 1) return openLightbox(photos[0]);
  let idx = start || 0;
  const box = document.createElement("div");
  box.className = "lightbox";
  const img = document.createElement("img");
  img.addEventListener("click", (e) => e.stopPropagation());
  const counter = document.createElement("div");
  counter.style.cssText = "position:absolute;bottom:18px;left:0;right:0;text-align:center;color:#fff;font-size:14px";
  const prev = document.createElement("button"); prev.textContent = "‹";
  const next = document.createElement("button"); next.textContent = "›";
  [prev, next].forEach(b => b.style.cssText = "position:absolute;top:50%;transform:translateY(-50%);background:rgba(255,255,255,.16);color:#fff;border:none;font-size:42px;width:54px;height:74px;border-radius:12px;cursor:pointer;line-height:1;z-index:2");
  prev.style.left = "12px"; next.style.right = "12px";
  function show() { img.src = full(photos[idx]); counter.textContent = (name ? name + " · " : "") + (idx + 1) + " / " + photos.length; }
  function go(d, e) { if (e) e.stopPropagation(); idx = (idx + d + photos.length) % photos.length; show(); }
  prev.addEventListener("click", (e) => go(-1, e)); next.addEventListener("click", (e) => go(1, e));
  function close() { document.removeEventListener("keydown", onKey); box.classList.remove("show"); setTimeout(() => box.remove(), 250); }
  const onKey = (e) => { if (e.key === "ArrowLeft") go(-1); else if (e.key === "ArrowRight") go(1); else if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  box.addEventListener("click", close);
  let sx = 0;
  box.addEventListener("touchstart", (e) => { sx = e.touches[0].clientX; }, { passive: true });
  box.addEventListener("touchend", (e) => { const dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1); });
  box.append(img, counter, prev, next);
  document.body.append(box);
  show();
  requestAnimationFrame(() => box.classList.add("show"));
}
