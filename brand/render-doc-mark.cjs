// Знак для документов (Excel): щит-шеврон на прозрачном фоне, щит глубокого
// синего — ставится в тёмно-синюю шапку листа (BRAND.md: на тёмно-синем
// фоне щит #0F1828). Источник — brand/gm-2026/svg/GM-mark-layers.svg.
// Запуск: node brand/render-doc-mark.cjs → brand/gm-mark-on-navy.png
const { Resvg } = require("@resvg/resvg-js");
const fs = require("fs"), path = require("path");
const src = fs.readFileSync(path.join(__dirname, "gm-2026", "svg", "GM-mark-layers.svg"), "utf8")
  .replace(/<metadata>[\s\S]*?<\/metadata>/g, "")
  .replace(/viewBox="0 0 512 512"/, 'viewBox="96 84 320 380"')
  .replace(/width="512" height="512"/, 'width="320" height="380"')
  .replace('<g id="gm-shield"><path', '<g id="gm-shield"><path data-x="1"')
  .replace(/(<g id="gm-shield"><path data-x="1"[^>]*fill=")#16233B"/, '$1#0F1828"');
if (!src.includes("#0F1828")) throw new Error("не нашёл щит");
const png = new Resvg(src, { fitTo: { mode: "height", value: 160 } }).render().asPng();
const out = path.join(__dirname, "gm-mark-on-navy.png");
fs.writeFileSync(out, png);
console.log(`✓ brand/gm-mark-on-navy.png — ${(png.length / 1024).toFixed(1)} KB`);
