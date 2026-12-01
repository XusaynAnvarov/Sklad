// ========================================================================
//  РОЛИК «ДОСТАВКА» — вступление GENERAL MODERN 2026 (общий для магазина
//  и склада). Только inline SVG + Web Animations, без библиотек.
//
//  full  (~5,2 с, магазин): знак собирается → коробка, в неё слетаются
//        детали и спецодежда, пломба → фургон увозит коробку, за ним
//        золотая нить → нить сшивает знак → знак летит в шапку (FLIP).
//  short (~2,8 с, склад): знак → три коробки уезжают в фургоне → в шапку.
//  calm  (prefers-reduced-motion): знак мягко проявляется 0,6 с — и сайт.
//
//  Каждая дорожка — ОДНА анимация длиной во весь ролик (ключевые кадры по
//  смещению), поэтому пауза/продолжение — это pause()/play() у всех сразу,
//  и поздние анимации не перебивают ранние. Двигаются только transform,
//  opacity и stroke-dashoffset. Любая ошибка — ролик убирается, сайт виден.
// ========================================================================
import { GM, logoHTML, markLayers, ensureLogoCss } from "./gm-brand.js?v=20261130a";
import { деталь } from "../site/parts.js?v=20261130a";

const CSS_URL = new URL("../../css/gm-intro.css?v=20261130a", import.meta.url).href;
const ПОЛЁТ = "cubic-bezier(.2,.8,.2,1)", ШЛЁП = "cubic-bezier(.34,1.56,.64,1)";
const РАЗГОН = "cubic-bezier(.55,0,.85,.35)", FLIP_EASE = "cubic-bezier(.65,0,.2,1)";
const НИТЬ = 846;   // длина контура строчки в единицах знака (512)

export const СЛОГАН = {
  ru: "Детали для шитья. Одежда для работы.",
  uz: "Tikuv uchun ehtiyot qismlar. Ish uchun kiyim.",
  en: "Parts for sewing. Clothing for work.",
};
const UI = {
  ru: { skip: "Пропустить", label: "Вступление GENERAL MODERN" },
  uz: { skip: "O‘tkazib yuborish", label: "GENERAL MODERN — kirish" },
  en: { skip: "Skip", label: "GENERAL MODERN intro" },
};

export const меньшеДвижения = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };

let cssОбещание = null;
export function подключитьCssРолика() {
  if (cssОбещание) return cssОбещание;
  cssОбещание = new Promise((ok, fail) => {
    if (document.querySelector("link[data-gmi]")) return ok();
    const l = document.createElement("link"); l.rel = "stylesheet"; l.href = CSS_URL; l.dataset.gmi = "1";
    const t = setTimeout(() => { cssОбещание = null; fail(new Error("css")); }, 4000);
    l.onload = () => { clearTimeout(t); ok(); };
    l.onerror = () => { clearTimeout(t); cssОбещание = null; fail(new Error("css")); };
    document.head.append(l);
  });
  return cssОбещание;
}

const узел = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

// Одна дорожка: [[мс, значение, easing?], …] → анимация длиной total.
function трек(el, prop, кадры, total) {
  if (!el) return null;
  const kf = [];
  if (кадры[0][0] > 0) kf.push({ offset: 0, [prop]: кадры[0][1] });
  for (const [мс, v, e] of кадры) kf.push({ offset: Math.max(0, Math.min(1, мс / total)), [prop]: v, easing: e || "linear" });
  if (кадры[кадры.length - 1][0] < total) kf.push({ offset: 1, [prop]: кадры[кадры.length - 1][1] });
  return el.animate(kf, { duration: total, fill: "both" });
}

// Коробка: корпус, две створки крышки, щит на борту, пломба GM.
const КОРОБКА = () => `<svg viewBox="0 0 200 170" overflow="visible">
  <g class="gmi-flap gmi-flap-l"><rect x="10" y="47" width="91" height="15" rx="4" fill="#22324F"/><path d="M14 54h83" stroke="#C9A24A" stroke-width="2" stroke-dasharray="6 5"/></g>
  <g class="gmi-flap gmi-flap-r"><rect x="99" y="47" width="91" height="15" rx="4" fill="#22324F"/><path d="M103 54h83" stroke="#C9A24A" stroke-width="2" stroke-dasharray="6 5"/></g>
  <rect x="10" y="60" width="180" height="106" rx="10" fill="#16233B"/>
  <rect x="10" y="60" width="180" height="10" fill="#0F1828" opacity=".55"/>
  <rect x="93" y="60" width="14" height="106" fill="#C9A24A" opacity=".9"/>
  <g transform="translate(100 118) scale(.15) translate(-256 -274)"><path d="${GM.shield}" fill="#0F1828"/><path d="${GM.stitch}" fill="none" stroke="#C9A24A" stroke-width="9" stroke-dasharray="14 11"/><path d="${GM.collarL}${GM.collarR}" fill="#C9A24A"/><path d="${GM.letters}" fill="#F6F1E6"/></g>
  <g class="gmi-seal"><circle cx="100" cy="62" r="21" fill="#C9A24A"/><circle cx="100" cy="62" r="16.5" fill="none" stroke="#16233B" stroke-width="1.6" stroke-dasharray="3 2.4"/><g transform="translate(100 63) scale(.105) translate(-256 -288)"><path d="${GM.letters}" fill="#16233B"/></g></g>
</svg>`;

// Фургон смотрит влево: кабина слева, грузовой отсек и задние двери справа.
const ФУРГОН = () => `<svg viewBox="0 0 400 200" overflow="visible">
  <g class="gmi-speed" opacity="0"><path d="M408 70h60M414 96h44M406 122h70" stroke="#C9A24A" stroke-width="4" stroke-linecap="round"/></g>
  <g class="gmi-van-body">
    <rect x="118" y="30" width="272" height="122" rx="12" fill="#16233B"/>
    <path d="M132 60H74Q52 60 42 80L24 112Q18 122 18 132V152H132Z" fill="#1E2E4D"/>
    <path d="M120 70H80Q66 70 58 84L48 104H120Z" fill="#A9BCD4" opacity=".9"/>
    <rect x="118" y="118" width="272" height="7" fill="#C9A24A"/>
    <g transform="translate(140 38) scale(.19) translate(-104 -92)">${markLayers({ shield: "#0F1828" })}</g>
    <g transform="translate(214 75) scale(.134) translate(-604 -193.8)"><path d="${GM.word1}${GM.word2}" fill="#F6F1E6"/></g>
    <rect x="18" y="128" width="12" height="9" rx="2" fill="#F3E2A0"/>
    <rect x="372" y="40" width="18" height="104" fill="#070C16"/>
    <g class="gmi-door"><rect x="372" y="40" width="18" height="104" fill="#22324F"/><rect x="376" y="88" width="9" height="4" rx="2" fill="#C9A24A"/></g>
  </g>
  ${[96, 318].map(x => `<g class="gmi-wheel"><circle cx="${x}" cy="152" r="25" fill="#0A111D"/><circle cx="${x}" cy="152" r="12" fill="#9AA6B8"/><path d="M${x} 141v22M${x - 10} 146l20 12M${x - 10} 158l20-12" stroke="#4A5468" stroke-width="3"/><circle cx="${x}" cy="152" r="4" fill="#C9A24A"/></g>`).join("")}
</svg>`;

/**
 * playGmIntro({ variant: "full"|"short", lang, preview, target, onStat, onEnd })
 *   target()  — .gm-logo в шапке, куда прилетает знак (или null)
 *   onStat(event, extra) — статистика (shown/completed/skipped/error)
 */
export function playGmIntro(opts = {}) {
  const lang = UI[opts.lang] ? opts.lang : "ru";
  const ui = UI[lang];
  const calm = меньшеДвижения();
  const variant = calm ? "calm" : (opts.variant === "short" ? "short" : "full");
  const stat = (e, x) => { if (!opts.preview && opts.onStat) try { opts.onStat(e, x); } catch { } };
  const html = document.documentElement;
  const прежнийФокус = document.activeElement;
  let root = null, конец = false, flipИдёт = false;
  const началось = performance.now();

  function убрать() {
    конец = true;
    document.removeEventListener("keydown", клавиши, true);
    document.removeEventListener("visibilitychange", видимость);
    html.classList.remove("gmi-lock");
    if (root) root.remove();
    try { if (прежнийФокус && прежнийФокус !== document.body && document.contains(прежнийФокус)) прежнийФокус.focus({ preventScroll: true }); else document.activeElement?.blur?.(); } catch { }
    opts.onEnd && opts.onEnd();
  }
  function видимость() {
    if (!root) return;
    root.getAnimations({ subtree: true }).forEach(a => { try { document.hidden ? a.pause() : a.play(); } catch { } });
  }
  function клавиши(e) {
    if (конец) return;
    if (e.key === "Escape") { e.preventDefault(); пропустить(); }
    else if (e.key === "Tab") { e.preventDefault(); root.querySelector(".gmi-skip")?.focus(); }
  }
  function пропустить() {
    if (конец || flipИдёт) return;
    конец = true;
    stat("skipped", { at_sec: Math.round((performance.now() - началось) / 100) / 10 });
    root.style.pointerEvents = "none";
    const a = root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 320, easing: "ease", fill: "forwards" });
    a.onfinish = () => { конец = false; убрать(); };
  }

  try {
    ensureLogoCss();
    const W = innerWidth, H = innerHeight, порт = H > W * 1.1, S = Math.min(W, H);
    const short = variant === "short";
    const total = variant === "calm" ? 900 : short ? 2800 : 5200;
    const FLIP_AT = short ? 2000 : 4500, FLIP_DUR = short ? 800 : 700;

    root = узел("div", "gmi");
    root.setAttribute("role", "dialog"); root.setAttribute("aria-modal", "true"); root.setAttribute("aria-label", ui.label);
    root.innerHTML = `<div class="gmi-bg" aria-hidden="true"></div><div class="gmi-bg2" aria-hidden="true"></div>
      <svg class="gmi-fx" viewBox="0 0 ${W} ${H}" aria-hidden="true"></svg><div class="gmi-stage" aria-hidden="true"></div>`;
    const stage = root.querySelector(".gmi-stage"), fx = root.querySelector(".gmi-fx");
    const skip = узел("button", "gmi-skip", ""); skip.type = "button"; skip.textContent = ui.skip;
    root.append(skip);

    // ---------- логотип ----------
    const Lh = порт ? (W * 0.8) / 4.426 : Math.min(H * 0.16, (W * 0.62) / 4.426), Lw = Lh * 4.426;
    const лого = узел("div", "gmi-el gmi-logo",
      logoHTML({ lang, tagline: !short, row: false }).replace('class="gm-logo', 'class="gm-logo gm-logo--keep')
        .replace('fill="#16233B"', 'fill="#0F1828"')   // щит на тёмно-синем — глубокий синий (BRAND.md)
        .replace("</svg>", `<path class="gmi-thread" d="${GM.thread}" fill="none" stroke="#C9A24A" stroke-width="6" stroke-linecap="round" stroke-dasharray="${НИТЬ} ${НИТЬ}"/></svg>`));
    Object.assign(лого.style, { width: Lw + "px", height: Lh + "px" });
    лого.firstElementChild.style.setProperty("--gm-h", Lh + "px");
    stage.append(лого);
    const T = (w, h) => (x, y, s = 1, r = 0) => `translate(${(x - w / 2).toFixed(1)}px,${(y - h / 2).toFixed(1)}px) scale(${s})${r ? ` rotate(${r}deg)` : ""}`;
    const Tл = T(Lw, Lh);
    const $ = (sel) => лого.querySelector(sel);

    if (variant === "calm") {
      трек(лого, "transform", [[0, Tл(W / 2, H / 2)]], total);
      трек(лого, "opacity", [[0, 0], [600, 1, "ease"], [900, 1]], total);
      трек($(".gmi-thread"), "opacity", [[0, 0]], total);
    } else {
      // сборка знака (A — сжатие времени для короткого варианта)
      const A = short ? 0.72 : 1, t = (мс) => мс * A;
      // нить прорисовывает строчку; в полном ролике — ещё раз, когда «сшивает» знак
      трек($(".gmi-thread"), "strokeDashoffset", short ? [[0, НИТЬ, ПОЛЁТ], [t(550), 0]]
        : [[0, НИТЬ, ПОЛЁТ], [550, 0], [3990, 0], [4000, НИТЬ, ПОЛЁТ], [4400, 0]], total);
      трек($(".gmi-thread"), "opacity", short ? [[t(520), 1], [t(700), 0]]
        : [[520, 1], [700, 0], [3990, 0], [4000, 1], [4400, 1], [4550, 0]], total);
      трек($(".gm-shield"), "opacity", [[t(150), 0], [t(450), 1]], total);
      трек($(".gm-stitch"), "opacity", [[t(480), 0], [t(620), 1]], total);
      трек($(".gm-collar-l"), "transform", [[t(380), "translate(-40px,-150px) rotate(-35deg)", ШЛЁП], [t(700), "none"]], total);
      трек($(".gm-collar-r"), "transform", [[t(380), "translate(40px,-150px) rotate(35deg)", ШЛЁП], [t(700), "none"]], total);
      трек($(".gm-collar-l"), "opacity", [[t(380), 0], [t(480), 1]], total);
      трек($(".gm-collar-r"), "opacity", [[t(380), 0], [t(480), 1]], total);
      трек($(".gm-button"), "transform", [[t(640), "scale(0)", ШЛЁП], [t(760), "none"]], total);
      трек($(".gm-letters"), "transform", [[t(600), "translateY(60px)", ПОЛЁТ], [t(880), "none"]], total);
      трек($(".gm-letters"), "opacity", [[t(600), 0], [t(800), 1]], total);
      трек($(".gm-needle"), "transform", [[t(700), "translateX(-260px)", ПОЛЁТ], [t(950), "none"]], total);
      трек($(".gm-needle"), "opacity", [[t(700), 0], [t(780), 1]], total);
      трек($(".gm-logo-w1"), "transform", [[t(550), "translateX(40px)", ПОЛЁТ], [t(880), "none"]], total);
      трек($(".gm-logo-w1"), "opacity", [[t(550), 0], [t(800), 1]], total);
      трек($(".gm-logo-w2"), "transform", [[t(620), "translateX(40px)", ПОЛЁТ], [t(940), "none"]], total);
      трек($(".gm-logo-w2"), "opacity", [[t(620), 0], [t(860), 1]], total);
      if (!short) {
        трек($(".gm-logo-sub"), "opacity", [[750, 0], [1050, 1], [3700, 1], [3900, 0]], total);
        трек($(".gm-logo-mark .gm-stitch path"), "strokeDashoffset", [[3950, 50], [4450, 0, ПОЛЁТ]], total);
      }
    }

    if (variant !== "calm") {
      const верх = H * (порт ? 0.17 : 0.2);
      const B = порт ? W * 0.36 : Math.min(S * 0.26, 210), Bh = B * 0.85;
      const Tк = T(B, Bh), bx = W / 2, by = H * (порт ? 0.55 : 0.58);
      const Vw = порт ? W * (variant === "short" ? 0.52 : 0.6) : Math.min(W * 0.42, 520), Vh = Vw * 0.5, Tф = T(Vw, Vh);
      const фургон = узел("div", "gmi-el gmi-van", ФУРГОН());
      Object.assign(фургон.style, { width: Vw + "px", height: Vh + "px" });
      stage.append(фургон);
      const колёса = фургон.querySelectorAll(".gmi-wheel");

      // ---------- общая часть: фургон приезжает, стоит, уезжает ----------
      const ездить = ({ въезд, стоп, выезд, ушёл, rearX, floorY }) => {
        const vx = rearX - Vw * 0.475, vy = floorY - Vh * 0.5 + Vh * 0.12;
        трек(фургон, "transform", [[въезд, Tф(W + Vw * 0.7, vy), ПОЛЁТ], [стоп, Tф(vx, vy)], [выезд, Tф(vx, vy), РАЗГОН], [ушёл, Tф(-Vw * 0.8, vy, 1, -2.5)]], total);
        колёса.forEach(к => трек(к, "transform", [[въезд, "rotate(0deg)", ПОЛЁТ], [стоп, "rotate(-720deg)"], [выезд, "rotate(-720deg)", РАЗГОН], [ушёл, "rotate(-2160deg)"]], total));
        const кач = []; for (let мс = въезд; мс <= ушёл; мс += 120) кач.push([мс, `translateY(${(кач.length % 2 ? -1.6 : 0)}px)`]);
        трек(фургон.querySelector(".gmi-van-body"), "transform", кач, total);
        трек(фургон.querySelector(".gmi-speed"), "opacity", [[выезд, 0], [выезд + 80, 1], [ушёл - 60, 1], [ушёл, 0]], total);
        // золотая нить тянется за фургоном
        // длина = пробег фургона, та же кривая времени — нить держится за задние двери
        const ny = vy + Vh * 0.12, L = vx + Vw * 0.8;
        const хвост = document.createElementNS("http://www.w3.org/2000/svg", "path");
        хвост.setAttribute("d", `M${rearX.toFixed(1)} ${ny.toFixed(1)}H${(rearX - L).toFixed(1)}`);
        хвост.style.strokeDasharray = `${L} ${L}`;
        fx.append(хвост);
        трек(хвост, "strokeDashoffset", [[выезд, L, РАЗГОН], [ушёл, 0]], total);
        трек(хвост, "opacity", [[выезд, 1], [ушёл + 150, 1], [ушёл + 400, 0]], total);
        return { vx, vy, ny };
      };

      if (!short) {
        // ---------- полный: логотип вверх, коробка, детали, пломба ----------
        трек(лого, "transform", [[0, Tл(W / 2, H / 2)], [900, Tл(W / 2, H / 2), ПОЛЁТ], [1400, Tл(W / 2, верх, 0.7)], [3700, Tл(W / 2, верх, 0.7), ПОЛЁТ], [4500, Tл(W / 2, H * 0.45, 0.85)]], total);
        const коробка = узел("div", "gmi-el gmi-box", КОРОБКА());
        Object.assign(коробка.style, { width: B + "px", height: Bh + "px" });
        stage.append(коробка);
        const sb = порт ? 0.7 : 0.8, bx2 = порт ? W * 0.78 : bx + B * 0.6;
        const rearX = bx2 - B * sb * 0.55, floorY = by + Bh * sb * 0.5;
        const ф = ездить({ въезд: 2600, стоп: 3000, выезд: 3350, ушёл: 3700, rearX, floorY });
        const jx = rearX - Vw * 0.1, jy = ф.vy;
        трек(коробка, "transform", [[1000, Tк(bx, by, 0.6), ШЛЁП], [1400, Tк(bx, by)], [2600, Tк(bx, by), ПОЛЁТ], [2950, Tк(bx2, by, sb)],
          [3030, Tк(bx2, by, sb), ПОЛЁТ], [3150, Tк((bx2 + jx) / 2, Math.min(by, jy) - B * 0.45, (sb + 0.45) / 2)], [3260, Tк(jx, jy, 0.4)]], total);
        трек(коробка, "opacity", [[1000, 0], [1250, 1], [3220, 1], [3270, 0]], total);
        трек(коробка.querySelector(".gmi-flap-l"), "transform", [[2560, "rotate(-125deg)", ШЛЁП], [2700, "none"]], total);
        трек(коробка.querySelector(".gmi-flap-r"), "transform", [[2560, "rotate(125deg)", ШЛЁП], [2700, "none"]], total);
        трек(коробка.querySelector(".gmi-seal"), "transform", [[2680, "scale(2.4)", ШЛЁП], [2850, "none"]], total);
        трек(коробка.querySelector(".gmi-seal"), "opacity", [[2680, 0], [2760, 1]], total);
        трек(фургон.querySelector(".gmi-door"), "transform", [[3180, "scaleX(.06)", ШЛЁП], [3330, "none"]], total);

        // детали и спецодежда слетаются по дугам и ныряют в коробку
        const I = B * 0.42, Tд = T(I, I), верхКоробки = by - Bh * 0.5 + Bh * 0.3;
        const виды = ["foot", "jacket", "bobbin", "hook", "overalls", "needle", "spool", "gear"];
        const старты = [[-0.12, 0.28], [1.12, 0.3], [-0.12, 0.72], [1.12, 0.74], [0.18, -0.12], [0.82, -0.12], [-0.12, 0.5], [1.12, 0.52]];
        виды.forEach((вид, k) => {
          const д = узел("div", "gmi-el gmi-item", деталь(вид, "gi" + k));
          Object.assign(д.style, { width: I + "px", height: I + "px" });
          stage.append(д);
          const s0 = 1400 + k * 95, [ux, uy] = старты[k];
          const p0 = [ux * W, uy * H], p2 = [bx + (k % 2 ? 1 : -1) * B * 0.12, верхКоробки - I * 0.35];
          const p1 = [(p0[0] + p2[0]) / 2, Math.min(p0[1], p2[1]) - H * 0.25];
          const r0 = (k % 2 ? 1 : -1) * 140;
          const кадры = [];
          for (let i = 0; i <= 5; i++) {
            const tt = i / 5, u = 1 - Math.pow(1 - tt, 2.2);
            const x = (1 - u) ** 2 * p0[0] + 2 * (1 - u) * u * p1[0] + u * u * p2[0];
            const y = (1 - u) ** 2 * p0[1] + 2 * (1 - u) * u * p1[1] + u * u * p2[1];
            кадры.push([s0 + tt * 430, Tд(x, y, 1 - 0.25 * u, r0 * (1 - u))]);
          }
          кадры.push([s0 + 520, Tд(bx, верхКоробки + Bh * 0.25, 0.6)]);
          трек(д, "transform", кадры, total);
          трек(д, "opacity", [[s0 - 1, 0], [s0, 1], [s0 + 480, 1], [s0 + 520, 0]], total);
        });

        // слоган
        const слоган = узел("p", "gmi-slogan"); слоган.textContent = СЛОГАН[lang]; слоган.setAttribute("aria-hidden", "true");
        root.append(слоган);
        трек(слоган, "opacity", [[1400, 0], [1700, 1, "ease"], [3400, 1], [3700, 0, "ease"]], total);
        трек(слоган, "transform", [[1400, "translateY(12px)", ПОЛЁТ], [1700, "none"]], total);

        // нить возвращается и «сшивает» знак со словом
        const лх = W / 2, лy = H * 0.45, ох = лх - Lw * 0.85 * 0.5 + Lh * 0.85 * 0.42;
        const обратно = document.createElementNS("http://www.w3.org/2000/svg", "path");
        обратно.setAttribute("d", `M-40 ${ф.ny.toFixed(1)}C${(W * 0.18).toFixed(1)} ${ф.ny.toFixed(1)} ${(W * 0.22).toFixed(1)} ${(лy - Lh * 0.6).toFixed(1)} ${ох.toFixed(1)} ${(лy - Lh * 0.1).toFixed(1)}S${(ох + Lw * 0.5).toFixed(1)} ${(лy + Lh * 0.15).toFixed(1)} ${(ох + Lw * 0.62).toFixed(1)} ${(лy - Lh * 0.05).toFixed(1)}`);
        fx.append(обратно);
        root._обратно = обратно;   // длину пути считаем после вставки в DOM
      } else {
        // ---------- короткий: три коробки уезжают в фургоне ----------
        трек(лого, "transform", [[0, Tл(W / 2, H / 2)], [600, Tл(W / 2, H / 2), ПОЛЁТ], [850, Tл(W / 2, верх, 0.7)]], total);
        // три коробки пирамидой; «фургон + коробки» — по центру экрана
        const bs = порт ? W * 0.15 : B * 0.5, bsh = bs * 0.85, Tm = T(bs, bsh), шаг = bs * 1.08;
        const группа = Vw * 0.975 + bs * 0.25 + шаг + bs;
        const rearX = (W - группа) / 2 + Vw * 0.975, floorY = by + bsh * 0.5;
        const x0 = rearX + bs * 0.75, места = [[(x0 + x0 + шаг) / 2, by - bsh * 0.98], [x0, by], [x0 + шаг, by]];
        const ф = ездить({ въезд: 800, стоп: 1150, выезд: 1620, ушёл: 1950, rearX, floorY });
        трек(фургон.querySelector(".gmi-door"), "transform", [[1480, "scaleX(.06)", ШЛЁП], [1600, "none"]], total);
        места.forEach(([x, y], k) => {
          const к = узел("div", "gmi-el gmi-box gmi-box--mini", КОРОБКА());
          Object.assign(к.style, { width: bs + "px", height: bsh + "px" });
          stage.append(к);
          const s = 1150 + k * 100, jx = rearX - Vw * 0.1, jy = ф.vy;
          трек(к, "transform", [[650 + k * 60, Tm(x, y, 0.5), ШЛЁП], [850 + k * 60, Tm(x, y)], [s, Tm(x, y), ПОЛЁТ],
            [s + 120, Tm((x + jx) / 2, Math.min(y, jy) - bs * 0.6, 0.7)], [s + 230, Tm(jx, jy, 0.4)]], total);
          трек(к, "opacity", [[650 + k * 60, 0], [800 + k * 60, 1], [s + 200, 1], [s + 240, 0]], total);
        });
      }
    }

    // фон: из глубокого синего в тёмно-синий
    трек(root.querySelector(".gmi-bg2"), "opacity", [[0, 1], [900, short ? 0.35 : 0, "ease"]], total);

    // ---------- запуск ----------
    document.body.append(root);
    html.classList.add("gmi-lock");
    if (root._обратно) {   // длину пути можно взять только в DOM
      const p = root._обратно, L = p.getTotalLength();
      p.style.strokeDasharray = `${L} ${L}`;
      трек(p, "strokeDashoffset", [[3700, L, ПОЛЁТ], [4250, 0]], total);
      трек(p, "opacity", [[3700, 1], [4300, 1], [4550, 0]], total);
    }
    root.addEventListener("click", (e) => { if (e.target !== skip) пропустить(); });
    skip.addEventListener("click", (e) => { e.stopPropagation(); пропустить(); });
    document.addEventListener("keydown", клавиши, true);
    document.addEventListener("visibilitychange", видимость);
    stat("shown");
    requestAnimationFrame(() => { try { skip.focus({ preventScroll: true }); } catch { } });

    const часы = root.animate([{ opacity: 1 }, { opacity: 1 }], { duration: variant === "calm" ? 600 : FLIP_AT, fill: "none" });
    часы.onfinish = () => { if (!конец) финал(variant === "calm" ? 300 : FLIP_DUR); };
    if (document.hidden) видимость();

    // ---------- финал: знак летит в шапку, сайт проявляется ----------
    function финал(dur) {
      try {
        flipИдёт = true;
        root.style.pointerEvents = "none";
        html.classList.remove("gmi-lock");
        const tgt = variant === "calm" ? null : (opts.target && opts.target());
        const rl = лого.getBoundingClientRect(), sp = rl.height / Lh || 1;
        const виден = (r) => r.width > 0 && r.height > 0 && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight;
        const пары = [];
        if (tgt) for (const c of ["gm-logo-mark", "gm-logo-w1", "gm-logo-w2"]) {
          const a = $("." + c), b = tgt.querySelector("." + c);
          if (!a || !b || getComputedStyle(b).display === "none") continue;
          const rb = b.getBoundingClientRect(); if (!виден(rb)) continue;
          пары.push([a, b, a.getBoundingClientRect(), rb]);
        }
        const летят = new Set(пары.map(p => p[0]));
        for (const [a, , ra, rb] of пары) {
          a.style.transformOrigin = "0 0";
          a.animate([{ transform: "none" }, { transform: `translate(${((rb.left - ra.left) / sp).toFixed(1)}px,${((rb.top - ra.top) / sp).toFixed(1)}px) scale(${(rb.height / ra.height).toFixed(4)})` }],
            { duration: dur, easing: FLIP_EASE, fill: "forwards" });
          // в конце полёта — плавная передача: знак ролика гаснет, знак шапки проявляется
          a.animate([{ opacity: 1 }, { opacity: 1, offset: 0.72 }, { opacity: 0 }], { duration: dur, fill: "forwards", composite: "replace" });
        }
        const проявить = tgt && пары.length ? tgt.animate([{ opacity: 0 }, { opacity: 0, offset: 0.6 }, { opacity: 1 }], { duration: dur, fill: "forwards" }) : null;
        лого.querySelectorAll(".gm-logo > svg").forEach(e => { if (!летят.has(e)) e.animate([{ opacity: 1 }, { opacity: 0 }], { duration: dur * 0.5, fill: "forwards" }); });
        root.querySelectorAll(".gmi-bg,.gmi-bg2,.gmi-fx,.gmi-slogan,.gmi-skip,.gmi-van,.gmi-box,.gmi-item").forEach(e =>
          e.animate([{ opacity: getComputedStyle(e).opacity }, { opacity: 0 }], { duration: dur, easing: "ease", fill: "forwards" }));
        const все = root.animate([{ opacity: 1 }, { opacity: 1 }], { duration: dur + 30 });
        все.onfinish = () => {
          if (проявить) { проявить.cancel(); tgt.classList.add("gm-shine"); setTimeout(() => tgt.classList.remove("gm-shine"), 1000); }
          stat("completed");
          убрать();
        };
      } catch (e) { console.warn("[gm-intro]", e); stat("error"); убрать(); }
    }
    return { finish: пропустить };
  } catch (e) {
    console.warn("[gm-intro]", e);
    stat("error");
    try { убрать(); } catch { }
    return { finish() { } };
  }
}

// ========================================================================
//  СКЛАД: короткий ролик один раз за сессию (sessionStorage), не мешает
//  работе — без ожиданий сети, пропуск кликом/Esc.
// ========================================================================
export async function maybeShowSkladIntro(target) {
  try {
    if (sessionStorage.getItem("gm_intro_sklad") === "1") return false;
    const q = new URLSearchParams(location.search);
    if (q.get("intro") === "0" || navigator.webdriver && q.get("intro") !== "1") return false;
    sessionStorage.setItem("gm_intro_sklad", "1");
    await подключитьCssРолика();
    let lang = "ru"; try { const l = localStorage.getItem("gm_lang"); if (UI[l]) lang = l; } catch { }
    playGmIntro({ variant: "short", lang, target });
    return true;
  } catch { return false; }
}
