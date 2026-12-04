// ========================================================================
//  ОБЩАЯ ГАЛЕРЕЯ ФОТО ТОВАРА (во весь экран) — ОДНА на весь сайт.
//
//  Её используют витрина сайта (js/site/catalog.js), раздел «Заказать»
//  (js/site/order.js) и страница /catalog (js/catalog.js). Фото тянется за
//  пальцем один к одному и долетает туда, куда брошено (js/spring.js).
//  Стили инлайновые — отдельного css не нужно, поэтому галерея одинакова
//  на любой странице, подключён ли у неё theme.css или нет.
//
//  z-index 9800: выше шапки сайта (100) и нижней панели кабинета (900),
//  тостов (9000) и окон кабинета (9500); ниже заставки (9999) и ролика
//  (10000) — галерею и они одновременно не открываются.
//
//  Галерею склада (js/ui.js) и мини-аппа (js/order/photo.js) не трогаем.
// ========================================================================
import { full } from "./img.js?v=20261204a";
// Пружина, бросок, сопротивление на краю и ведение пальцем (js/spring.js).
import { пустить, проекция, резинка, вести } from "./spring.js?v=20261204a";

function mkEl(tag, cls = "") {
  const e = document.createElement(tag);
  if (cls) cls.split(" ").forEach(c => c && e.classList.add(c));
  return e;
}

// Полноэкранная галерея фото товара (стрелки + ведение пальцем), видна всем клиентам
export function openGallery(photos, start, name) {
  if (!photos || !photos.length) return;
  let idx = start || 0;
  const ov = mkEl("div");
  ov.style.cssText = "position:fixed;inset:0;z-index:9800;background:rgba(0,0,0,.92);display:flex;align-items:center;justify-content:center;cursor:zoom-out;box-sizing:border-box";
  const img = document.createElement("img");
  // Высота фото зависит от ФАКТИЧЕСКОЙ высоты подписи (см. fit() ниже): длинное
  // название на узком экране переносится на 2–3 строки, и запас «на глаз» не
  // работал. Здесь — только верхний предел 92 % экрана; остальное ставит fit().
  img.style.cssText = "max-width:92vw;max-height:92vh;border-radius:12px;box-shadow:0 20px 60px rgba(0,0,0,.6);object-fit:contain";
  // Клик (тап) по самому фото закрывает просмотр — как и клик по фону: событие
  // идёт вверх к оверлею. Перетаскивание не закрывает: после ведения оверлей
  // гасит клик в фазе перехвата (см. «вели» ниже), стрелки гасят клик сами.
  const counter = mkEl("div"); counter.style.cssText = "position:absolute;bottom:18px;left:0;right:0;text-align:center;color:#fff;font-size:14px;line-height:1.3;padding:0 16px;box-sizing:border-box";
  // Подпись занимает внизу свою полосу, фото — всё оставшееся место над ней.
  // Меряем подпись после отрисовки: снизу оставляем её высоту + отступ, и
  // оверлей центрирует фото в оставшейся области; предел высоты картинки — та
  // же область. Пересчитываем при смене снимка (подпись «i / N» меняется) и при
  // повороте/изменении окна (число строк зависит от ширины).
  const ОТСТУП_СВЕРХУ = 14, ОТСТУП_ПОДПИСИ = 18, ЗАЗОР = 12;
  function fit() {
    const h = counter.offsetHeight;
    const низ = Math.max(ОТСТУП_СВЕРХУ, h ? h + ОТСТУП_ПОДПИСИ + ЗАЗОР : 0);
    ov.style.padding = ОТСТУП_СВЕРХУ + "px 0 " + низ + "px";
    img.style.maxHeight = "min(92vh,calc(100vh - " + (ОТСТУП_СВЕРХУ + низ) + "px))";
  }
  // Снимок берём через свой сервер (full), а не по адресу из базы: у большей
  // части товаров там лежит адрес прежнего проекта Supabase, который уже не
  // отвечает — на телефоне вместо фото открывался значок «картинка не
  // загрузилась». /api/img ходит в ту базу, на которой сервер работает сейчас.
  function show() {
    img.src = full(photos[idx]);
    // счётчик «i / N» — только когда снимков больше одного; название — всегда
    const н = photos.length > 1 ? (idx + 1) + " / " + photos.length : "";
    counter.textContent = [name, н].filter(Boolean).join(" · ");
    fit();
  }

  // Фото тянется за пальцем один к одному и долетает туда, куда брошено.
  // Раньше было «сдвинул больше 40 px — листаем»: палец вёл, а фото стояло.
  let тяга = null, сдвиг = 0;
  const ширина = () => Math.max(1, ov.clientWidth || window.innerWidth);
  const поставить = (x) => { сдвиг = x; img.style.transform = "translate3d(" + x + "px,0,0)"; };
  const долететь = (куда, скорость, после) => {
    if (тяга) тяга.стоп();
    тяга = пустить({ от: сдвиг, к: куда, скорость, затухание: 1, отклик: 0.32,
      наКадр: поставить, наКонец: () => { тяга = null; if (после) после(); } });
  };
  function go(d, e) {
    if (e) e.stopPropagation();
    idx = (idx + d + photos.length) % photos.length;
    const край = ширина();
    долететь(-d * край * 0.6, 0, () => { show(); поставить(d * край * 0.6); долететь(0, 0); });
  }
  function close() { document.removeEventListener("keydown", onKey); window.removeEventListener("resize", fit); ov.remove(); }
  const onKey = (e) => { if (e.key === "Escape") close(); else if (photos.length > 1 && e.key === "ArrowLeft") go(-1); else if (photos.length > 1 && e.key === "ArrowRight") go(1); };
  document.addEventListener("keydown", onKey);
  ov.addEventListener("click", close);
  ov.append(img, counter);
  if (photos.length > 1) {
    const prev = mkEl("button"); prev.textContent = "‹";
    const next = mkEl("button"); next.textContent = "›";
    [prev, next].forEach(b => b.style.cssText = "position:absolute;top:50%;transform:translateY(-50%);background:rgba(255,255,255,.16);color:#fff;border:none;font-size:42px;width:54px;height:74px;border-radius:12px;cursor:pointer;line-height:1");
    prev.style.left = "12px"; next.style.right = "12px";
    prev.addEventListener("click", (e) => go(-1, e)); next.addEventListener("click", (e) => go(1, e));
    ov.append(prev, next);

    // После перетаскивания браузер всё равно шлёт клик, а клик по фону
    // закрывает галерею — без этой отметки пролистывание пальцем закрывало
    // бы её каждый раз.
    let вели = 0;
    ov.addEventListener("click", (e) => { if (Date.now() - вели < 400) { e.stopPropagation(); e.preventDefault(); } }, true);

    вести(ov, {
      наНачало: () => { if (тяга) { тяга.стоп(); тяга = null; } },   // поймали на лету
      наДвижение: ({ дх }) => {
        const край = (idx === 0 && дх > 0) || (idx === photos.length - 1 && дх < 0);
        поставить(край ? резинка(дх, ширина()) : дх);
      },
      наОтпускание: ({ дх, скорость }) => {
        вели = Date.now();
        const долёт = дх + проекция(скорость.x);     // куда бросок летит, а не где отпустили
        const порог = ширина() * 0.28;
        if (долёт < -порог && idx < photos.length - 1) {
          долететь(-ширина() * 0.6, скорость.x, () => { idx++; show(); поставить(ширина() * 0.6); долететь(0, 0); });
        } else if (долёт > порог && idx > 0) {
          долететь(ширина() * 0.6, скорость.x, () => { idx--; show(); поставить(-ширина() * 0.6); долететь(0, 0); });
        } else {
          долететь(0, скорость.x);
        }
      },
    });
  }
  document.body.append(ov);
  window.addEventListener("resize", fit);
  show();
}
