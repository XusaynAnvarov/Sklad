// ========================================================================
//  Сборка js/shared/gm-brand.js из фирменного пакета brand/gm-2026/svg.
//  Пути слоёв берутся ТОЛЬКО из исходных SVG — знак не перерисовывается.
//  Запуск: node brand/build-brand-js.cjs   (нужен после правки SVG-пакета)
// ========================================================================
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const SVG = path.join(__dirname, "gm-2026", "svg");
const read = (f) => fs.readFileSync(path.join(SVG, f), "utf8").replace(/<metadata>[\s\S]*?<\/metadata>/g, "");

const hor = read("GM-horizontal-layers-light.svg");
const dark = read("GM-horizontal-layers-dark.svg");
const thread = read("GM-thread-path.svg");

// содержимое <g id="...">…</g> с учётом вложенных <g>
function слой(src, id) {
  const i = src.indexOf(`<g id="${id}">`);
  if (i < 0) throw new Error("нет слоя " + id);
  const re = /<\/?g\b[^>]*>/g; re.lastIndex = i;
  let глубина = 0, m;
  while ((m = re.exec(src))) {
    глубина += m[0].startsWith("</") ? -1 : 1;
    if (!глубина) return src.slice(i, m.index + m[0].length);
  }
  throw new Error("незакрытый слой " + id);
}
const d = (s) => { const m = s.match(/\sd="([^"]+)"/); if (!m) throw new Error("нет d"); return m[1]; };
const attr = (s, a) => { const m = s.match(new RegExp(`\\s${a}="([^"]+)"`)); return m ? m[1] : null; };

const needle = слой(hor, "gm-needle");
const tr = attr(needle, "transform").match(/translate\(([\d.\-]+)[ ,]+([\d.\-]+)\)/);
const btn = слой(hor, "gm-button");
const rule = слой(hor, "gm-rule");

const GM = {
  shield: d(слой(hor, "gm-shield")),
  stitch: d(слой(hor, "gm-stitch")),
  collarL: d(слой(hor, "gm-collar-l")),
  collarR: d(слой(hor, "gm-collar-r")),
  button: [+attr(btn, "cx"), +attr(btn, "cy"), +attr(btn, "r")],
  letters: d(слой(hor, "gm-letters")),
  needle: d(needle), needleAt: [+tr[1], +tr[2]],
  word: d(слой(hor, "gm-word")),
  rule: [+attr(rule, "x"), +attr(rule, "y"), +attr(rule, "width"), +attr(rule, "height")],
  tagline: d(слой(hor, "gm-tagline")),
  thread: d(thread.match(/<path id="gm-thread"[^>]*>/)[0]),
};
// Слово делим на GENERAL и MODERN по пробелу между ними (x≈1150…1208):
// на узком телефоне они встают в две строки рядом со знаком.
{
  const части = GM.word.match(/M[^M]*/g);
  const x0 = (s) => +s.match(/^M([\d.]+)/)[1];
  GM.word1 = части.filter((s) => x0(s) < 1180).join("");
  GM.word2 = части.filter((s) => x0(s) >= 1180).join("");
  delete GM.word;
}
const цветСлова = attr(слой(dark, "gm-word"), "fill"), цветПодписиТёмн = attr(слой(dark, "gm-tagline"), "fill");
const цветПодписи = attr(слой(hor, "gm-tagline"), "fill");

const out = `// ========================================================================
//  ФИРМЕННЫЙ ЗНАК GENERAL MODERN 2026 (щит-шеврон) — общий для сайта,
//  склада, ролика и серверных страниц. ФАЙЛ СОБРАН АВТОМАТИЧЕСКИ:
//  node brand/build-brand-js.cjs  (источник — brand/gm-2026/svg). Не править руками.
//
//  Координаты — как в исходниках: знак в квадрате 512, горизонтальный
//  логотип 1746×512. Слова и подпись — кривыми, шрифт не нужен.
// ========================================================================
export const GM = ${JSON.stringify(GM, null, 1).replace(/\n\s*/g, " ")};

export const GM_COLORS = { navy: "#16233B", gold: "#C9A24A", ivory: "#F6F1E6", deep: "#0F1828",
  tag: "${цветПодписи}", wordDark: "${цветСлова}", tagDark: "${цветПодписиТёмн}" };

// Рамки слоёв (измерены по исходникам): знак, слово, линия+подпись.
export const GM_BOX = { mark: [104, 92, 304, 364], word: [604, 193.8, 1109.7, 69.2], w1: [604, 193.8, 545.6, 69.2], w2: [1208.8, 193.8, 504.9, 69.2], sub: [603, 290, 1112.5, 51.3] };

// Подпись под названием. ru — кривыми из пакета, остальные языки — текстом.
export const GM_TAGLINE = { ru: "Спецодежда · Швейные запчасти", uz: "Maxsus kiyim · Tikuv ehtiyot qismlari", en: "Workwear · Sewing parts" };

const box = (b) => b.join(" ");

/** Слои знака (без <svg>). Классы gm-shield, gm-stitch… — для анимации. */
export function markLayers({ shield = GM_COLORS.navy, gold = GM_COLORS.gold, letters = GM_COLORS.ivory } = {}) {
  const [bx, by, br] = GM.button, [nx, ny] = GM.needleAt;
  return \`<g class="gm-shield"><path d="\${GM.shield}" fill="\${shield}"/></g>\` +
    \`<g class="gm-stitch"><path d="\${GM.stitch}" fill="none" stroke="\${gold}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="14 11"/></g>\` +
    \`<g class="gm-collar-l"><path d="\${GM.collarL}" fill="\${gold}"/></g>\` +
    \`<g class="gm-collar-r"><path d="\${GM.collarR}" fill="\${gold}"/></g>\` +
    \`<g class="gm-button"><circle cx="\${bx}" cy="\${by}" r="\${br}" fill="\${gold}"/></g>\` +
    \`<g class="gm-letters"><path d="\${GM.letters}" fill="\${letters}"/></g>\` +
    \`<g class="gm-needle"><path transform="translate(\${nx} \${ny})" d="\${GM.needle}" fill="\${gold}" fill-rule="evenodd"/></g>\`;
}

/** Знак отдельным <svg>. tight — рамка по щиту (без полей квадрата 512). */
export function markSVG({ cls = "", tight = true, label = "", ...colors } = {}) {
  const vb = tight ? box(GM_BOX.mark) : "0 0 512 512";
  const a11y = label ? \`role="img" aria-label="\${label}"\` : \`aria-hidden="true" focusable="false"\`;
  return \`<svg class="gm-mark \${cls}" viewBox="\${vb}" \${a11y}>\${markLayers(colors)}</svg>\`;
}

/** Слово GENERAL MODERN отдельным <svg>; цвет — currentColor. */
export function wordSVG({ cls = "" } = {}) {
  return \`<svg class="gm-word \${cls}" viewBox="\${box(GM_BOX.word)}" aria-hidden="true" focusable="false"><path d="\${GM.word1}\${GM.word2}" fill="currentColor"/></svg>\`;
}

/** Золотая линия и подпись; подпись на языке lang (ru — кривыми). */
export function subSVG({ cls = "", lang = "ru" } = {}) {
  const [rx, ry, rw, rh] = GM.rule;
  const tag = lang === "ru" || !GM_TAGLINE[lang]
    ? \`<path class="gm-tagline" d="\${GM.tagline}" style="fill:var(--gm-tag,\${GM_COLORS.tag})"/>\`
    : \`<text class="gm-tagline" x="604" y="337" textLength="\${Math.min(1110, GM_TAGLINE[lang].length * 23)}" lengthAdjust="spacingAndGlyphs" style="fill:var(--gm-tag,\${GM_COLORS.tag});font:600 40px Montserrat,Inter,system-ui,sans-serif">\${GM_TAGLINE[lang]}</text>\`;
  return \`<svg class="gm-sub \${cls}" viewBox="\${box(GM_BOX.sub)}" aria-hidden="true" focusable="false"><rect class="gm-rule" x="\${rx}" y="\${ry}" width="\${rw}" height="\${rh}" fill="\${GM_COLORS.gold}"/>\${tag}</svg>\`;
}

/**
 * Горизонтальный логотип для шапки: знак + слово + линия + подпись,
 * разложенные ровно как в GM-horizontal-layers-*.svg. Высота — CSS-переменная
 * --gm-h у .gm-logo (по умолчанию 48px). Знак и слово — отдельные <svg>, чтобы
 * ролик мог «прилететь» в каждый из них, а на телефоне (класс/медиа
 * .gm-logo--compact) подпись пряталась, а слово становилось крупнее.
 */
export function logoHTML({ lang = "ru", tagline = true, label = "GENERAL MODERN", row = !tagline } = {}) {
  const H = 364, [mx, my] = GM_BOX.mark, s = GM_BOX.sub;
  const k = (v) => \`calc(var(--gm-h,48px)*\${(v / H).toFixed(4)})\`;
  return \`<span class="gm-logo\${row ? " gm-logo--row" : ""}" role="img" aria-label="\${label}" style="--gm-w:\${k(1611)}">\` +
    markSVG({ cls: "gm-logo-mark" }).replace("<svg ", \`<svg style="height:var(--gm-h,48px);width:\${k(304)}" \`) +
    [["w1", GM.word1], ["w2", GM.word2]].map(([n, dd]) => { const b = GM_BOX[n];
      return \`<svg class="gm-logo-word gm-logo-\${n}" viewBox="\${box(b)}" aria-hidden="true" focusable="false" style="left:\${k(b[0] - mx)};top:\${k(b[1] - my)};height:\${k(b[3])};width:\${k(b[2])}"><path d="\${dd}" fill="currentColor"/></svg>\`; }).join("") +
    (tagline ? subSVG({ cls: "gm-logo-sub", lang }).replace("<svg ", \`<svg style="left:\${k(s[0] - mx)};top:\${k(s[1] - my)};height:\${k(s[3])};width:\${k(s[2])}" \`) : "") +
    \`</span>\`;
}

// Раскладка «в строку»: знак + слово по центру, подписи нет. Её получают
// .gm-logo--row всегда и любой логотип на ширине < 760px (кроме --keep).
const строка = (S) => \`\${S}{--gm-wh:calc(var(--gm-h,48px)*.26);display:inline-flex;align-items:center;width:auto}
\${S}>svg{position:static}
\${S}>.gm-logo-word{height:var(--gm-wh)!important;width:auto!important}
\${S}>.gm-logo-w1{aspect-ratio:545.6/69.2;margin-left:calc(var(--gm-h,48px)*.26)}
\${S}>.gm-logo-w2{aspect-ratio:504.9/69.2;margin-left:calc(var(--gm-wh)*.855)}
\${S}>.gm-logo-sub{display:none}\`;
export const GM_ROW_CSS = строка;

/** CSS логотипа шапки — вставляется один раз (ensureLogoCss). */
export const GM_LOGO_CSS = \`.gm-logo{position:relative;display:inline-block;flex:none;height:var(--gm-h,48px);width:var(--gm-w);color:\${GM_COLORS.navy};--gm-tag:\${GM_COLORS.tag};line-height:0}
.gm-logo>svg{position:absolute;top:0;left:0;overflow:visible}
html[data-site-theme="dark"] .gm-logo,html[data-theme="dark"] .gm-logo,.gm-on-dark .gm-logo{color:\${GM_COLORS.wordDark};--gm-tag:\${GM_COLORS.tagDark}}
/* на тёмно-синем фоне щит — глубокий синий (BRAND.md), иначе сливается */
html[data-site-theme="dark"] .gm-logo .gm-shield path,html[data-theme="dark"] .gm-logo .gm-shield path,.gm-on-dark .gm-logo .gm-shield path{fill:\${GM_COLORS.deep}}
\${строка(".gm-logo.gm-logo--row")}
@media (max-width:759.98px){\${строка(".gm-logo:not(.gm-logo--keep)")}}
@media (max-width:430px){.gm-logo:not(.gm-logo--keep):not(.gm-logo--row){--gm-wh:calc(var(--gm-h,48px)*.25);display:inline-grid;grid-template-columns:auto auto;grid-template-rows:auto auto;column-gap:calc(var(--gm-h,48px)*.24);row-gap:calc(var(--gm-wh)*.5);align-items:center;justify-items:start}
.gm-logo:not(.gm-logo--keep):not(.gm-logo--row)>.gm-logo-mark{grid-row:1/3}
.gm-logo:not(.gm-logo--keep):not(.gm-logo--row)>.gm-logo-w1{margin:0;align-self:end}
.gm-logo:not(.gm-logo--keep):not(.gm-logo--row)>.gm-logo-w2{margin:0;grid-column:2;align-self:start}}
@keyframes gm-sew{to{stroke-dashoffset:-50}}
@keyframes gm-pop{0%{transform:none}40%{transform:scale(1.08)}100%{transform:none}}
@keyframes gm-resew{from{stroke-dashoffset:50}to{stroke-dashoffset:0}}
.gm-shine .gm-logo-mark{animation:gm-pop .6s cubic-bezier(.34,1.56,.64,1);transform-origin:50% 60%}
.gm-shine .gm-logo-mark .gm-stitch path{animation:gm-resew .7s cubic-bezier(.2,.8,.2,1)}
.gm-busy .gm-logo-mark .gm-stitch path,.gm-busy.gm-mark .gm-stitch path{animation:gm-sew 1.2s linear infinite}
@media (prefers-reduced-motion:reduce){.gm-shine .gm-logo-mark,.gm-shine .gm-stitch path,.gm-busy .gm-stitch path{animation:none!important}}\`;

export function ensureLogoCss(doc = globalThis.document) {
  if (!doc || doc.getElementById("gm-logo-css")) return;
  const st = doc.createElement("style"); st.id = "gm-logo-css"; st.textContent = GM_LOGO_CSS;
  doc.head.append(st);
}
`;
const target = path.join(ROOT, "js", "shared", "gm-brand.js");
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, out);
console.log("✓ js/shared/gm-brand.js —", (out.length / 1024).toFixed(1), "KB");
