// Анимированный знак GENERAL MODERN 2026 → brand/bot-intro.gif
// (заставка бота на /start и Description Picture в BotFather).
// resvg не знает pathLength — длина нити посчитана заранее (≈844 ед.).
// Сценарий 2,4 с: золотая нить прорисовывает строчку → проявляется щит →
// воротник складывается сверху → «щёлк» пуговица → GM поднимается →
// игла проезжает слева направо → блик. Слои — из brand/gm-2026 (через
// js/shared/gm-brand.js), без шрифтов. Запуск: node brand/render-intro.cjs
const { Resvg } = require("@resvg/resvg-js");
const { GIFEncoder, quantize, applyPalette } = require("gifenc");
const fs = require("fs"), path = require("path");

(async () => {
  const { pathToFileURL } = require("url");
  const { GM } = await import(pathToFileURL(path.join(__dirname, "..", "js", "shared", "gm-brand.js")).href);
  const SIZE = 320, FPS = 15, DUR = 2.4, FRAMES = Math.round(DUR * FPS), DELAY = Math.round(1000 / FPS);
  const cl = (x) => Math.max(0, Math.min(1, x));
  const out3 = (x) => 1 - Math.pow(1 - cl(x), 3);
  const back = (x) => { x = cl(x); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
  const [bx, by, br] = GM.button, [nx, ny] = GM.needleAt;
  const G = "#C9A24A";

  function кадр(t) {
    const нить = out3(t / 0.75);                       // 0–0.75 с: нить
    const щит = out3((t - 0.35) / 0.45);               // 0.35–0.8: щит
    const строчка = cl((t - 0.7) / 0.2);               // нить → пунктир строчки
    const ворот = back((t - 0.75) / 0.4);              // 0.75–1.15: воротник
    const пуг = back((t - 1.1) / 0.25);                // 1.1–1.35: пуговица
    const gm = out3((t - 1.2) / 0.4);                  // 1.2–1.6: GM
    const игла = out3((t - 1.5) / 0.45);               // 1.5–1.95: игла
    const блик = cl((t - 1.85) / 0.5);                 // 1.85–2.35: блик
    const вор = (сторона) => `translate(0 ${(-70 * (1 - ворот)).toFixed(1)}) rotate(${(сторона * 35 * (1 - ворот)).toFixed(1)} 256 92)`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#22324F"/><stop offset="1" stop-color="#121D31"/></linearGradient>
    <linearGradient id="sh" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#FFF4D6" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <clipPath id="cp"><path d="${GM.shield}"/></clipPath>
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>
  <g transform="translate(256 274) scale(1.18) translate(-256 -274)">
    <path d="${GM.shield}" fill="#0F1828" opacity="${щит.toFixed(3)}"/>
    <path d="${GM.thread}" fill="none" stroke="${G}" stroke-width="6" stroke-linecap="round" stroke-dasharray="846 846" stroke-dashoffset="${(846 * (1 - нить)).toFixed(1)}" opacity="${(1 - строчка).toFixed(3)}"/>
    <path d="${GM.stitch}" fill="none" stroke="${G}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="14 11" opacity="${строчка.toFixed(3)}"/>
    <g opacity="${cl(ворот * 3).toFixed(3)}"><path d="${GM.collarL}" fill="${G}" transform="${вор(-1)}"/><path d="${GM.collarR}" fill="${G}" transform="${вор(1)}"/></g>
    <circle cx="${bx}" cy="${by}" r="${(br * Math.max(0, пуг)).toFixed(2)}" fill="${G}"/>
    <g opacity="${gm.toFixed(3)}" transform="translate(0 ${(30 * (1 - gm)).toFixed(1)})"><path d="${GM.letters}" fill="#F6F1E6"/></g>
    <g clip-path="url(#cp)"><path transform="translate(${(nx - 240 * (1 - игла)).toFixed(1)} ${ny})" d="${GM.needle}" fill="${G}" fill-rule="evenodd" opacity="${cl(игла * 4).toFixed(3)}"/></g>
    ${блик > 0 && блик < 1 ? `<g clip-path="url(#cp)"><rect x="${(40 + 440 * блик).toFixed(1)}" y="40" width="60" height="460" fill="url(#sh)" transform="rotate(18 256 274)"/></g>` : ""}
  </g>
</svg>`;
  }

  const gif = GIFEncoder();
  for (let f = 0; f < FRAMES; f++) {
    const t = f / FPS;
    const data = new Uint8Array(new Resvg(кадр(t), { fitTo: { mode: "width", value: SIZE } }).render().pixels);
    const palette = quantize(data, 256);
    // последний кадр держим дольше — знак «стоит»
    gif.writeFrame(applyPalette(data, palette), SIZE, SIZE, { palette, delay: f === FRAMES - 1 ? 1200 : DELAY });
  }
  gif.finish();
  const out = path.join(__dirname, "bot-intro.gif");
  fs.writeFileSync(out, gif.bytes());
  console.log(`✓ bot-intro.gif — ${FRAMES} кадров, ${SIZE}×${SIZE}, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
})();
