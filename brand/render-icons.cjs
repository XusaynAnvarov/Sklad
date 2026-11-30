// Растеризация фирменного пакета 2026 (brand/gm-2026/svg) в PNG-иконки
// сайта и аватар бота. Запуск: node brand/render-icons.cjs
// Готовые PNG уже лежат в brand/gm-2026/png и скопированы в корень —
// скрипт нужен, только если правили исходные SVG.
// favicon.ico (16/32/48) не собирается: берите brand/gm-2026/png/favicon.ico.
const { Resvg } = require("@resvg/resvg-js");
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const SRC = path.join(__dirname, "gm-2026", "svg");

function render(svgName, outFile, size) {
  const svg = fs.readFileSync(path.join(SRC, svgName), "utf8").replace(/<metadata>[\s\S]*?<\/metadata>/g, "");
  const png = new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();
  const out = path.join(ROOT, outFile);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, png);
  console.log(`✓ ${outFile} — ${size}px, ${(png.length / 1024).toFixed(1)} KB`);
}

// вкладка браузера — упрощённый знак (BRAND.md: меньше 24 px только favicon.svg)
render("favicon.svg",          "favicon-48.png",           48);
render("favicon.svg",          "favicon-96.png",           96);
// иконки приложения
render("icon.svg",             "favicon-144.png",          144);
render("apple-touch-icon.svg", "apple-touch-icon-180.png", 180);
render("icon.svg",             "icon-192.png",             192);
render("icon.svg",             "icon-512.png",             512);
render("icon-maskable.svg",    "icon-maskable-512.png",    512);
render("og-image.svg",         "og-image-1200x630.png",    1200);

// Telegram: аватар бота (обрезается в круг — знак в безопасной зоне)
render("tg-avatar.svg",        "brand/bot-avatar.png",     640);

console.log("Готово.");
