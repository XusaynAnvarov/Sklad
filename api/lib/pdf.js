// ========================================================================
//  Генерация PDF накладной (pdf-lib + кириллический шрифт Noto Sans)
// ========================================================================
import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { снимок } from "./imgproxy.js";
// Главное фото товара выбирает владелец звездой в карточке товара.
// Правило общее с браузером — один модуль на всех: js/photo.js.
import { главноеФото } from "../../js/photo.js";
import { поКоробкам, видКоробки, местВсего, таЖеКоробка } from "../../js/boxes.js";
// Знак GENERAL MODERN 2026 — пути из фирменного пакета (brand/gm-2026)
import { GM } from "../../js/shared/gm-brand.js";
// Номер накладной: order_no из базы, а пока его нет — короткий номер из id.
import { номер } from "./orderno.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SIGN = { yuan: "¥", usd: "$", som: "сум" };
// Цвета документов — палитра BRAND.md 2026 (было: фиолетовый акцент и чёрный)
const hex = (h) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
const ACCENT = hex("#C9A24A");     // золото
const DARK = hex("#16233B");       // тёмно-синий: текст, линии, плашки
const GREY = hex("#5A6578");
const LINE = hex("#E2D9C6");
const ЗЕБРА = hex("#FBF8F1");      // подсветка через строку в таблице

// Знак-щит. (x, верх) — левый верхний угол щита в координатах PDF, h — высота.
// тёмный: на тёмно-синей плашке щит глубокого синего (BRAND.md).
function знак(pg, x, верх, h, { тёмный = false } = {}) {
  const s = h / 364, ox = x - 104 * s, oy = верх + 92 * s;   // щит в SVG: 104…408 × 92…456
  const путь = (d, o, dx = 0, dy = 0) => pg.drawSvgPath(d, { x: ox + dx * s, y: oy - dy * s, scale: s, ...o });
  путь(GM.shield, { color: тёмный ? hex("#0F1828") : DARK });
  путь(GM.stitch, { borderColor: ACCENT, borderWidth: 7 * s, borderDashArray: [14 * s, 11 * s] });
  путь(GM.collarL, { color: ACCENT });
  путь(GM.collarR, { color: ACCENT });
  const [bx, by, br] = GM.button;
  путь(`M ${bx - br} ${by} a ${br} ${br} 0 1 0 ${2 * br} 0 a ${br} ${br} 0 1 0 ${-2 * br} 0 Z`, { color: ACCENT });
  путь(GM.letters, { color: hex("#F6F1E6") });
  const [nx, ny] = GM.needleAt;
  путь(GM.needle, { color: ACCENT }, nx, ny);
  return h * 304 / 364;   // ширина щита
}

function money(n, cur) {
  const v = Number(n) || 0;
  const s = (cur === "som" ? Math.round(v) : Math.round(v * 100) / 100).toLocaleString("ru-RU");
  return cur === "som" ? s + " сум" : (SIGN[cur] || "") + s;
}

// прямоугольник со скруглёнными углами (через SVG-path). x,y — левый-НИЖНИЙ угол (как в pdf-lib).
function roundRect(pg, x, y, w, h, r, opts = {}) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  const path = `M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${h - r} Q ${w} ${h} ${w - r} ${h} H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`;
  // drawSvgPath рисует от точки (x, yTop) вниз → передаём верхнюю грань
  pg.drawSvgPath(path, { x, y: y + h, ...opts });
}

// ------------------------------------------------------------------
//  Ширина колонок накладной — по ФАКТИЧЕСКОМУ тексту, а не на глаз.
//  Ширины на глаз и подвели: «3 600 000 сум» не влезало в отведённое
//  место, и колонка «Цена» налезала на «Сумму». Здесь каждая денежная
//  колонка получает ровно столько, сколько занимает её самое длинное
//  значение, плюс поля; остаток отдаётся названию товара.
//  Вынесено отдельно, чтобы это можно было проверить тестом.
// ------------------------------------------------------------------
export function колонкиНакладной({ позиции, reg, bold, M, R, PAD }) {
  const ш = (s, size, f) => f.widthOfTextAtSize(String(s == null ? "" : s), size);
  const макс = (тексты, size, f, минимум) => Math.max(минимум, ...тексты.map(t => ш(t, size, f)));

  // Колонка «КОР.» появляется только если коробки вообще проставлены.
  // У накладной на три позиции, которую везут в одном пакете, пустой
  // столбец — это просто отнятое у названия место.
  const естьКор = позиции.some(p => String(p.кор ?? "").trim() !== "");

  const шN = макс([...позиции.map(p => p.n), "№"], 9.5, reg, 12) + PAD * 2;
  const шКор = естьКор ? макс([...позиции.map(p => p.кор), "КОР."], 9.5, bold, 26) + PAD * 2 : 0;
  const шКво = макс([...позиции.map(p => p.кво), "КОЛ-ВО"], 9.5, bold, 30) + PAD * 2;
  const шЦена = макс([...позиции.map(p => p.цена), "ЦЕНА"], 9.5, bold, 40) + PAD * 2;
  const шСумма = макс([...позиции.map(p => p.сумма), "СУММА"], 9.5, bold, 50) + PAD * 2;
  // Названию — всё, что осталось. Если товаров с длинными ценами много,
  // места под название становится меньше, и оно обрезается многоточием.
  const шИмя = (R - M) - шN - шКор - шКво - шЦена - шСумма;

  const xИмя = M + шN + шКор + PAD;
  return {
    n: M + PAD,
    // null — колонки нет; по этому полю её и рисуют
    кор: естьКор ? M + шN + PAD : null,
    имя: xИмя,
    имяПредел: xИмя + шИмя - PAD * 2,
    квоR: M + шN + шКор + шИмя + шКво - PAD,
    ценаR: M + шN + шКор + шИмя + шКво + шЦена - PAD,
    суммаR: R - PAD,
    ширины: { шN, шКор, шИмя, шКво, шЦена, шСумма },
  };
}

// ======================================================================
//  ПЛИТКИ ПОЗИЦИЙ — оформление, выбранное владельцем («Плитка»).
//  Снимок товара крупно, под ним название и цифры.
//
//  Колонок две, но не всегда. Замерено по базе: средняя накладная — 11
//  позиций, у 142 из 319 их больше восьми, в самой длинной 117. По
//  восемь плиток на лист такая накладная заняла бы пятнадцать страниц,
//  поэтому с тринадцатой позиции сетка уплотняется до трёх колонок —
//  пятнадцать на лист. Оформление не меняется: тот же снимок, тот же
//  подача, только мельче.
// ======================================================================
export function сеткаПлиток(сколько, M, R) {
  const плотно = Number(сколько) > 12;
  const колонок = плотно ? 3 : 2;
  const зазор = плотно ? 10 : 12;
  const ширина = (R - M - зазор * (колонок - 1)) / колонок;
  const высотаФото = плотно ? 70 : 100;
  return { плотно, колонок, зазор, ширина, высотаФото, высота: высотаФото + (плотно ? 44 : 50) };
}

// Разбить название на строки по ширине. По числу букв делить нельзя:
// «Ш» и «і» занимают разное место, и строка то не доходит до края, то
// вылезает за него.
function строкиПоШирине(текст, предел, size, шрифт, максСтрок) {
  const слова = String(текст || "").split(/\s+/).filter(Boolean);
  const строки = [];
  let текущая = "";
  for (const слово of слова) {
    const проба = текущая ? текущая + " " + слово : слово;
    if (шрифт.widthOfTextAtSize(проба, size) <= предел) { текущая = проба; continue; }
    if (текущая) строки.push(текущая);
    текущая = слово;
    if (строки.length === максСтрок) break;
  }
  if (текущая && строки.length < максСтрок) строки.push(текущая);
  // Не поместилось — последнюю строку укорачиваем с многоточием.
  if (строки.length === максСтрок) {
    const хвост = слова.join(" ");
    const вышло = строки.join(" ");
    if (вышло.length < хвост.length) {
      let t = строки[максСтрок - 1];
      while (t.length > 1 && шрифт.widthOfTextAtSize(t + "…", size, шрифт) > предел) t = t.slice(0, -1);
      строки[максСтрок - 1] = t + "…";
    }
  }
  return строки.length ? строки : [""];
}

// Одна плитка. верх — координата верхнего края; рисуем вниз.
function нарисоватьПлитку({ pg, x, верх, сетка, поз, снимок, reg, bold }) {
  const { ширина, высотаФото, высота, плотно } = сетка;
  const ПОДЛОЖКА = hex("#F4F0E7");
  const низ = верх - высота;

  pg.drawRectangle({ x, y: низ, width: ширина, height: высота, borderColor: LINE, borderWidth: 0.7 });

  // --- снимок ---
  const yФото = верх - высотаФото;
  pg.drawRectangle({ x: x + 0.7, y: yФото, width: ширина - 1.4, height: высотаФото - 0.7, color: ПОДЛОЖКА });
  if (снимок) {
    // Вписываем целиком, а не обрезаем: владелец отдельно просил, чтобы
    // товар на снимке был виден полностью.
    const k = Math.min((ширина - 6) / снимок.width, (высотаФото - 6) / снимок.height);
    const ш = снимок.width * k, в = снимок.height * k;
    // −0.7 — толщина нижней линии рамки: без этого снимок на неё наезжает
    pg.drawImage(снимок, { x: x + (ширина - ш) / 2, y: yФото + (высотаФото - 0.7 - в) / 2, width: ш, height: в });
  } else {
    const т = "без фото";
    pg.drawText(т, {
      x: x + (ширина - reg.widthOfTextAtSize(т, 7)) / 2,
      y: yФото + высотаФото / 2 - 2.5, size: 7, font: reg, color: hex("#9AA0AA"),
    });
  }

  // --- подпись ---
  const пад = плотно ? 5 : 6;
  const размерИмени = плотно ? 7.5 : 8.5;
  let y = yФото - (плотно ? 10 : 11);
  for (const строка of строкиПоШирине(поз.имя, ширина - пад * 2, размерИмени, bold, 2)) {
    pg.drawText(строка, { x: x + пад, y, size: размерИмени, font: bold, color: DARK });
    y -= размерИмени + 1.5;
  }

  // --- цифры: слева «кол-во × цена», справа сумма ---
  const рЦифр = плотно ? 6.5 : 7.5;
  const рСуммы = плотно ? 8 : 9.5;
  const yЦифр = низ + пад;
  if (поз.расчёт) pg.drawText(поз.расчёт, { x: x + пад, y: yЦифр + 1, size: рЦифр, font: reg, color: GREY });
  const шСуммы = bold.widthOfTextAtSize(поз.сумма || "", рСуммы);
  pg.drawText(поз.сумма || "", { x: x + ширина - пад - шСуммы, y: yЦифр, size: рСуммы, font: bold, color: DARK });
}

export async function buildInvoicePDF({ sale, customer, products, company = "GENERAL MODERN", status, debt }) {
  const pmap = Object.fromEntries((products || []).map(p => [p.id, p]));
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const reg = await doc.embedFont(readFileSync(join(__dirname, "../fonts/NotoSans-Regular.ttf")));
  const bold = await doc.embedFont(readFileSync(join(__dirname, "../fonts/NotoSans-Bold.ttf")));

  const W = 595, H = 842, M = 45, R = W - M;
  // НИЗ — граница, ниже которой содержимое не опускается. Строки подписи
  // стоят на 96, поэтому запас обязателен: иначе последняя строка таблицы
  // или итог упрутся прямо в «Отпустил / Получил».
  const PAD = 7, ROW = 19, НИЗ = 132;

  let pg = doc.addPage([W, H]);
  const ш = (s, size, f) => f.widthOfTextAtSize(String(s == null ? "" : s), size);
  const T = (s, x, y, size, f = reg, c = DARK) => pg.drawText(String(s == null ? "" : s), { x, y, size, font: f, color: c });
  const TR = (s, xr, y, size, f = reg, c = DARK) => T(s, xr - ш(s, size, f), y, size, f, c);
  const линия = (x1, y, x2, толщ = 0.6, цвет = LINE) =>
    pg.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: толщ, color: цвет });

  // ------------------------------------------------------------------
  //  Ширина колонок — по фактическому тексту, а не на глаз.
  //  Иначе «3 600 000 сум» не влезает в отведённое место и наезжает на
  //  соседнюю колонку: именно так и было.
  // ------------------------------------------------------------------
  // Позиции идут по коробкам: всё из первой, потом из второй… — клиент
  // открывает коробку и читает её содержимое подряд. Без коробки — в конце.
  // Номер строки ставится уже после сортировки, чтобы шёл 1, 2, 3.
  const позиции = поКоробкам(sale.items || []).map((it, i) => {
    const p = pmap[it.product_id] || { name: "?" };
    const cur = it.currency || sale.currency;
    const сумма = (Number(it.qty) || 0) * (Number(it.unit_price) || 0);
    return {
      n: String(i + 1), имя: p.name || "?", кво: String(it.qty ?? ""),
      // Номер коробки, в которую этот товар уложили при сборке, или
      // промежуток «4–11», если позиция заняла несколько мешков.
      // Пусто у всех позиций — колонки в накладной не будет вовсе.
      кор: видКоробки(it.box), сырКор: it.box,
      цена: money(it.unit_price, cur), сумма: money(сумма, cur), cur, число: сумма,
    };
  });
  const кол = колонкиНакладной({ позиции, reg, bold, M, R, PAD });

  // Название обрезаем по ширине, а не по числу букв: буквы разной ширины.
  const вместить = (s, предел, size, f = reg) => {
    let t = String(s || "");
    if (ш(t, size, f) <= предел) return t;
    while (t.length > 1 && ш(t + "…", size, f) > предел) t = t.slice(0, -1);
    return t + "…";
  };

  // ---------------- шапка ----------------
  function шапкаДокумента(y) {
    const отступ = знак(pg, M, y + 20, 34) + 11;
    T(company, M + отступ, y, 15, bold);
    TR("№ " + номер(sale), R, y, 12, bold);
    y -= 14;
    T("Накладная / Hisob-faktura", M + отступ, y, 8.5, reg, GREY);
    TR("от " + new Date(sale.date).toLocaleDateString("ru-RU"), R, y, 9, reg, GREY);
    y -= 12;
    линия(M, y, R, 1.4, ACCENT);
    return y;
  }

  let y = шапкаДокумента(H - 55);

  // ---------------- покупатель ----------------
  y -= 26;
  T("Покупатель:", M, y, 9, reg, GREY);
  T(customer?.name || "—", M + 66, y, 11, bold);
  const st = status || ((sale.items || []).length > 0 && sale.items.every(i => i.paid) ? "paid" : "debt");
  const stTxt = st === "paid" ? "ОПЛАЧЕНО" : st === "partial" ? "ОПЛАЧЕНО ЧАСТИЧНО" : "В ДОЛГ";
  TR("Статус оплаты: " + stTxt, R, y, 9.5, bold);

  // Мест — сколько указал владелец, но не меньше, чем видно по самим
  // позициям: «4–11» у гилдирака это восемь мест, а не одно.
  const мест = Math.max(Number(sale.boxes) || 0, местВсего(sale.items));
  if (customer?.contact || мест > 0) {
    y -= 15;
    if (customer?.contact) { T("Телефон:", M, y, 9, reg, GREY); T(customer.contact, M + 66, y, 9.5); }
    if (мест > 0) TR("Мест (коробок): " + мест, R, y, 9.5, reg, GREY);
  }

  // ---------------- позиции таблицей ----------------
  //
  // БЕЗ ФОТО — так решил владелец, и по делу: снимок есть не у каждого
  // товара, и накладная на три позиции состояла из серых пустых окон
  // «без фото». К тому же её отправляют клиенту в Telegram, а каждый
  // вложенный снимок — лишняя четверть мегабайта. Накладная на 18 позиций
  // укладывается в один лист и весит около 0,6 МБ (почти всё — шрифты).
  //
  // Фото остались в заказе поставщику (buildSupplierOrderPDF): там по
  // снимку товар ищет китайский поставщик, и это другая задача.
  function шапкаТаблицы(y) {
    const b = y - 13;
    T("№", кол.n, b, 8, bold, GREY);
    if (кол.кор !== null) T("КОР.", кол.кор, b, 8, bold, GREY);
    T("НАИМЕНОВАНИЕ", кол.имя, b, 8, bold, GREY);
    TR("КОЛ-ВО", кол.квоR, b, 8, bold, GREY);
    TR("ЦЕНА", кол.ценаR, b, 8, bold, GREY);
    TR("СУММА", кол.суммаR, b, 8, bold, GREY);
    линия(M, y - 18, R, 0.9, DARK);
    return y - 22;
  }

  y -= 24;
  y = шапкаТаблицы(y);
  const итоги = {};
  позиции.forEach((поз, i) => {
    if (y - ROW < НИЗ) { pg = doc.addPage([W, H]); y = шапкаТаблицы(H - 55); }
    итоги[поз.cur] = (итоги[поз.cur] || 0) + поз.число;
    // Подсветка через строку: глаз не сползает на соседнюю строку в
    // накладной на два десятка позиций.
    if (i % 2) pg.drawRectangle({ x: M, y: y - ROW + 2, width: R - M, height: ROW, color: ЗЕБРА });
    const b = y - 13;
    T(поз.n, кол.n, b, 9, reg, GREY);
    // Номер коробки — жирным: по нему глаз ищет, когда разбирают груз.
    if (кол.кор !== null && поз.кор) T(поз.кор, кол.кор, b, 9.5, bold);
    T(вместить(поз.имя, кол.имяПредел - кол.имя, 9.5), кол.имя, b, 9.5);
    TR(поз.кво, кол.квоR, b, 9.5);
    TR(поз.цена, кол.ценаR, b, 9.5);
    TR(поз.сумма, кол.суммаR, b, 9.5, bold);
    y -= ROW;
    // Между коробками — заметная черта: видно, где кончается одна
    // коробка и начинается следующая. Внутри коробки — тонкая.
    const след = позиции[i + 1];
    const граница = кол.кор !== null && след && !таЖеКоробка(поз.сырКор, след.сырКор);
    линия(M, y, R, граница ? 0.9 : 0.4, граница ? hex("#B8AE98") : hex("#EDE5D3"));
  });

  // ---------------- итог ----------------
  const строкаИтога = ["som", "yuan", "usd"]
    .filter(c => Math.abs(итоги[c] || 0) >= (c === "som" ? 1 : 0.01))
    .map(c => money(итоги[c], c)).join("  +  ") || money(0, sale.currency);

  const местоПодИтог = 34;
  if (y - местоПодИтог < НИЗ) { pg = doc.addPage([W, H]); y = H - 70; }
  y -= 22;
  TR("ИТОГО К ОПЛАТЕ", кол.суммаR - ш(строкаИтога, 14, bold) - 18, y, 10, bold, GREY);
  TR(строкаИтога, кол.суммаR, y, 14, bold);
  y -= 8;
  линия(Math.max(M, кол.суммаR - ш(строкаИтога, 14, bold) - 170), y, R, 1.2, DARK);

  // ---------------- расчёты с клиентом ----------------
  if (debt) {
    const CURS = ["som", "yuan", "usd"];
    const есть = (v, c) => Math.abs(Number(v) || 0) >= (c === "som" ? 1 : 0.01);
    const показать = CURS.filter(c => есть(debt.invoiceTotal[c], c) || есть(debt.balanceBefore[c], c) || есть(debt.balanceAfter[c], c));
    if (показать.length) {
      const нужно = 26 + показать.length * 72;
      let dy = y - 28;
      if (dy - нужно < НИЗ) { pg = doc.addPage([W, H]); dy = H - 70; }
      T("Расчёты с клиентом", M, dy, 10, bold, GREY);
      dy -= 20;
      for (const c of показать) {
        const было = debt.balanceBefore[c], счёт = debt.invoiceTotal[c], стало = debt.balanceAfter[c];
        if (было > 0 && есть(было, c)) { T("Прошлый долг", M, dy, 9.5, reg, GREY); TR("+ " + money(было, c), R, dy, 9.5); dy -= 15; }
        else if (было < 0 && есть(было, c)) { T("Аванс клиента", M, dy, 9.5, reg, GREY); TR("− " + money(-было, c), R, dy, 9.5); dy -= 15; }
        if (есть(счёт, c)) { T("Эта накладная", M, dy, 9.5, reg, GREY); TR(money(счёт, c), R, dy, 9.5); dy -= 15; }
        линия(M, dy + 7, R, 0.6, LINE);
        dy -= 9;
        if (стало >= 0) { T("Общий долг клиента", M, dy, 10, bold); TR(money(стало, c), R, dy, 10, bold); }
        else { T("Аванс клиенту (мы должны)", M, dy, 10, bold); TR(money(-стало, c), R, dy, 10, bold); }
        dy -= 27;
      }
      y = dy;
    }
  }

  // ---------------- подписи и подвал ----------------
  // Подписи всегда внизу листа: документ подписывают от руки, и место под
  // это должно быть на своём месте, а не ехать за списком товаров.
  линия(M, 96, M + 170, 0.6, LINE);
  линия(R - 170, 96, R, 0.6, LINE);
  T("Отпустил", M, 84, 8.5, reg, GREY);
  TR("Получил", R, 84, 8.5, reg, GREY);

  линия(M, 60, R, 0.6, LINE);
  T(company, M, 44, 9, reg, GREY);
  TR(new Date().toLocaleString("ru-RU"), R, 44, 8.5, reg, hex("#8C93A0"));

  return await doc.save(); // Uint8Array
}

// ---- Заказ поставщику: фото товара + название + кол-во + себестоимость ----
// Фото тянутся из публичного бакета и встраиваются в PDF (тяжелее обычной накладной).
// Путь снимка в хранилище из того, что записано у товара. В товарах,
// заведённых до переезда, лежит адрес прежнего проекта Supabase — он уже
// не отвечает, поэтому адрес из базы не используется вовсе: берём из него
// только путь, а базу подставляет сам уменьшитель.
export function путьСнимкаPDF(url) {
  const s = String(url || "");
  const i = s.indexOf("/object/public/");
  if (i >= 0) return decodeURIComponent(s.slice(i + "/object/public/".length).split("?")[0]);
  return s.startsWith("product-photos/") ? s : "";
}

// Снимок для документа берём через свой уменьшитель (api/lib/imgproxy.js):
//   • 480 px вместо оригинала — накладная на 20 позиций весила 4,7 МБ,
//     а её ещё отправлять клиенту в Telegram;
//   • тот же кэш на диске, что у сайта, — второй раз снимок не качается;
//   • путь проверяется (путьДопустим), и наружу уходит только обращение
//     в своё хранилище. Раньше здесь стоял fetch по адресу прямо из поля
//     photo_url: подменив его в базе на внутренний, можно было заставить
//     сервер сходить туда и вложить ответ в накладную.
async function embedPhoto(doc, url) {
  const путь = путьСнимкаPDF(url);
  if (!путь) return null;
  try {
    const взято = await снимок(путь, 480);
    if (!взято || !взято.байты || !взято.байты.length) return null;
    const buf = new Uint8Array(взято.байты);
    try { return await doc.embedJpg(buf); } catch { try { return await doc.embedPng(buf); } catch { return null; } }
  } catch { return null; }
}

// Ярлыки PDF. Для zh нужен CJK-шрифт (NotoSansSC) — он же покрывает кириллицу/латиницу,
// поэтому в китайском режиме используем его для ВСЕГО текста (включая русские названия).
const SO_PDF_LABELS = {
  ru: { po: "Заказ поставщику", supplier: "Поставщик", photo: "Фото", name: "Товар", qty: "Кол-во", price: "Себест.", sum: "Сумма", total: "ИТОГО", from: "от" },
  uz: { po: "Yetkazib beruvchiga buyurtma", supplier: "Yetkazib beruvchi", photo: "Rasm", name: "Mahsulot", qty: "Soni", price: "Narx", sum: "Summa", total: "JAMI", from: "sana" },
  en: { po: "Purchase order", supplier: "Supplier", photo: "Photo", name: "Product", qty: "Qty", price: "Price", sum: "Amount", total: "TOTAL", from: "date" },
  zh: { po: "采购订单", supplier: "供应商", photo: "产品图片", name: "品名", qty: "数量", price: "单价", sum: "金额", total: "合计", from: "日期" },
};

export async function buildSupplierOrderPDF({ items, supplier, currency = "yuan", products, company = "GENERAL MODERN", lang = "ru" }) {
  const pmap = Object.fromEntries((products || []).map(p => [p.id, p]));
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  let reg = await doc.embedFont(readFileSync(join(__dirname, "../fonts/NotoSans-Regular.ttf")));
  let bold = await doc.embedFont(readFileSync(join(__dirname, "../fonts/NotoSans-Bold.ttf")));
  let LB = SO_PDF_LABELS[lang] || SO_PDF_LABELS.ru;
  if (lang === "zh") {
    try {
      // NotoSansSC покрывает 中文 + кириллицу + латиницу → используем как единый шрифт
      const cjk = await doc.embedFont(readFileSync(join(__dirname, "../fonts/NotoSansSC-Regular.otf")), { subset: true });
      reg = cjk; bold = cjk; LB = SO_PDF_LABELS.zh;
    } catch (e) { LB = SO_PDF_LABELS.en; } // шрифт недоступен → латиница (без «квадратиков»)
  }

  const W = 595, H = 842, M = 44;
  // встраиваем фото уникальных товаров параллельно (id → image | null)
  const uniq = [...new Set((items || []).map(it => it.product_id).filter(Boolean))];
  const imgs = {};
  await Promise.all(uniq.map(async (id) => {
    const p = pmap[id]; if (!p) return;
    const url = главноеФото(p) || null;
    imgs[id] = await embedPhoto(doc, url);
  }));

  // Колонок у заказа больше нет — позиции идут плитками. Из прежней
  // раскладки осталось только то, на чём стоит итоговая плашка.
  const WHITE = rgb(1, 1, 1);
  const tableX = M, tableR = W - M;
  const cx = { qty: tableX + 300, r: tableR };
  const padR = 8, BOTTOM = 70;
  const tw = (s, size, f) => f.widthOfTextAtSize(String(s == null ? "" : s), size);

  let pg = doc.addPage([W, H]);
  const PT = (s, x, yy, size, f = reg, c = DARK) => pg.drawText(String(s == null ? "" : s), { x, y: yy, size, font: f, color: c });
  const PRT = (s, xr, yy, size, f, c = DARK) => pg.drawText(String(s == null ? "" : s), { x: xr - tw(s, size, f), y: yy, size, font: f, color: c });

  function banner() {
    const bannerH = 96, bannerR = 16;
    pg.drawSvgPath(`M 0 0 H ${W} V ${bannerH - bannerR} Q ${W} ${bannerH} ${W - bannerR} ${bannerH} H ${bannerR} Q 0 ${bannerH} 0 ${bannerH - bannerR} V 0 Z`, { x: 0, y: H, color: DARK });
    const отступ = знак(pg, M, H - 17, 62, { тёмный: true }) + 14;
    pg.drawText(company, { x: M + отступ, y: H - 50, size: 24, font: bold, color: hex("#F6F1E6") });
    pg.drawText(LB.po, { x: M + отступ, y: H - 74, size: 12, font: reg, color: hex("#C9CFDA") });
    const dateStr = new Date().toLocaleDateString("ru-RU");
    PRT(LB.from + " " + dateStr, W - M, H - 50, 12, reg, hex("#F6F1E6"));
  }
  banner();
  let y = H - 130;
  pg.drawText(LB.supplier + ": " + (supplier || "—"), { x: M, y, size: 12, font: bold, color: DARK }); y -= 26;

  // ---- позиции плитками ----
  // Заказ поставщику — то место, ради которого владелец и выбрал плитку:
  // китайский поставщик ищет товар глазами по снимку.
  const сетка = сеткаПлиток((items || []).length, M, W - M);
  let cy = y;
  let total = 0;
  const позиции = (items || []).map(it => {
    const p = pmap[it.product_id] || { name: "?" };
    const cur = it.currency || currency;
    const sum = (Number(it.qty) || 0) * (Number(it.cost) || 0);
    total += sum;
    return {
      имя: p.name || "?",
      расчёт: `${it.qty ?? ""} × ${money(it.cost, cur)}`,
      сумма: money(sum, cur),
      снимок: imgs[it.product_id] || null,
    };
  });
  for (let i = 0; i < позиции.length; i += сетка.колонок) {
    if (cy - сетка.высота < BOTTOM) { pg = doc.addPage([W, H]); banner(); cy = H - 130; }
    for (let к = 0; к < сетка.колонок; к++) {
      const поз = позиции[i + к];
      if (!поз) break;
      нарисоватьПлитку({
        pg, x: M + к * (сетка.ширина + сетка.зазор), верх: cy,
        сетка, поз, снимок: поз.снимок, reg, bold,
      });
    }
    cy -= сетка.высота + сетка.зазор;
  }

  // итог
  const boxH = 34, gap = 16;
  let boxY = cy - gap - boxH;
  if (boxY < BOTTOM) { pg = doc.addPage([W, H]); banner(); boxY = H - 130 - boxH; }
  roundRect(pg, cx.qty, boxY, cx.r - cx.qty, boxH, 10, { color: DARK });
  PT(LB.total + ":", cx.qty + 14, boxY + 11, 13, bold, WHITE);
  PRT(money(total, currency), cx.r - padR, boxY + 11, 13, bold, ACCENT);

  pg.drawText("Сформировано: " + new Date().toLocaleString("ru-RU") + " · " + company, { x: M, y: 40, size: 9, font: reg, color: GREY });
  return await doc.save();
}

// ---- Акт сверки взаиморасчётов (по каждой валюте, хронология, остаток) ----
export async function buildReconciliationPDF({ customer, sales, payments, company = "GENERAL MODERN" }) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const reg = await doc.embedFont(readFileSync(join(__dirname, "../fonts/NotoSans-Regular.ttf")));
  const bold = await doc.embedFont(readFileSync(join(__dirname, "../fonts/NotoSans-Bold.ttf")));

  const W = 595, H = 842, M = 45, R = W - M;
  const PAD = 7, ROW = 18, HEAD = 21, НИЗ = 132;
  const CURS = ["som", "yuan", "usd"];
  const ИМЯ_ВАЛЮТЫ = { som: "Расчёты в сумах", usd: "Расчёты в долларах", yuan: "Расчёты в юанях" };

  let pg, y;
  const ш = (s, size, f) => f.widthOfTextAtSize(String(s == null ? "" : s), size);
  const T = (s, x, yy, size, f = reg, c = DARK) => pg.drawText(String(s == null ? "" : s), { x, y: yy, size, font: f, color: c });
  const TR = (s, xr, yy, size, f = reg, c = DARK) => T(s, xr - ш(s, size, f), yy, size, f, c);
  const линия = (x1, yy, x2, толщ = 0.6, цвет = LINE) =>
    pg.drawLine({ start: { x: x1, y: yy }, end: { x: x2, y: yy }, thickness: толщ, color: цвет });

  // ------------------------------------------------------------------
  //  Собираем движения по всем валютам ЗАРАНЕЕ: ширина денежных колонок
  //  считается по самому длинному значению, а не задаётся числом на глаз.
  //  Накладная уже наступала на эти грабли — там «Цена» налезала на «Сумму».
  // ------------------------------------------------------------------
  const начальный = customer?.opening_debt || {};
  const разделы = [];
  for (const cur of CURS) {
    const события = [];
    (sales || []).forEach(s => {
      let сумма = 0;
      (s.items || []).forEach(it => {
        const c = it.currency || s.currency;
        if (c === cur) сумма += (Number(it.qty) || 0) * (Number(it.unit_price) || 0);
      });
      if (сумма > 0.0001) события.push({ date: s.date, type: "ship", amount: сумма });
    });
    (payments || []).forEach(p => {
      if ((p.currency || "som") === cur && (Number(p.amount) || 0) > 0.0001)
        события.push({ date: p.date, type: "pay", amount: Number(p.amount) });
    });
    const открытие = Number(начальный[cur]) || 0;
    if (!события.length && Math.abs(открытие) < (cur === "som" ? 1 : 0.01)) continue;
    события.sort((a, b) => new Date(a.date) - new Date(b.date));

    // прогоняем остаток заранее — заодно узнаём самые длинные строки
    let остаток = открытие;
    const строки = события.map(ev => {
      остаток += ev.type === "ship" ? ev.amount : -ev.amount;
      return {
        дата: new Date(ev.date).toLocaleDateString("ru-RU"),
        операция: ev.type === "ship" ? "Накладная" : "Оплата",
        отгружено: ev.type === "ship" ? money(ev.amount, cur) : "",
        оплачено: ev.type === "pay" ? money(ev.amount, cur) : "",
        остаток: money(остаток, cur),
      };
    });
    разделы.push({ cur, открытие, строки, итог: остаток });
  }

  const все = разделы.flatMap(р => р.строки);
  const макс = (тексты, минимум) => Math.max(минимум, ...тексты.map(t => ш(t, 9, bold)));
  const шДата = макс([...все.map(с => с.дата), "ДАТА"], 44) + PAD * 2;
  const шОтгр = макс([...все.map(с => с.отгружено), "ОТГРУЖЕНО"], 50) + PAD * 2;
  const шОпл = макс([...все.map(с => с.оплачено), "ОПЛАЧЕНО"], 50) + PAD * 2;
  const шОст = макс([...все.map(с => с.остаток), "ОСТАТОК"], 50) + PAD * 2;
  const шОпер = (R - M) - шДата - шОтгр - шОпл - шОст;

  const кол = {
    дата: M + PAD,
    операция: M + шДата + PAD,
    отгрR: M + шДата + шОпер + шОтгр - PAD,
    оплR: M + шДата + шОпер + шОтгр + шОпл - PAD,
    остR: R - PAD,
  };

  // ---------------- страницы ----------------
  function шапка() {
    const отступ = знак(pg, M, H - 35, 34) + 11;
    T(company, M + отступ, H - 55, 15, bold);
    TR("от " + new Date().toLocaleDateString("ru-RU"), R, H - 55, 9.5, reg, GREY);
    T("Акт сверки взаиморасчётов", M + отступ, H - 69, 8.5, reg, GREY);
    линия(M, H - 81, R, 1.4, ACCENT);
    y = H - 81;
  }
  function новаяСтраница() { pg = doc.addPage([W, H]); шапка(); }
  function шапкаТаблицы() {
    const b = y - 14;
    T("ДАТА", кол.дата, b, 8, bold, GREY);
    T("ОПЕРАЦИЯ", кол.операция, b, 8, bold, GREY);
    TR("ОТГРУЖЕНО", кол.отгрR, b, 8, bold, GREY);
    TR("ОПЛАЧЕНО", кол.оплR, b, 8, bold, GREY);
    TR("ОСТАТОК", кол.остR, b, 8, bold, GREY);
    y -= HEAD;
    линия(M, y, R, 0.9, LINE);
  }

  новаяСтраница();

  y -= 26;
  T("Клиент:", M, y, 9, reg, GREY);
  T(customer?.name || "—", M + 52, y, 11, bold);
  TR("Период: за всё время", R, y, 9, reg, GREY);
  if (customer?.contact) {
    y -= 15;
    T("Телефон:", M, y, 9, reg, GREY);
    T(customer.contact, M + 52, y, 9.5);
  }
  y -= 24;

  // ---------------- разделы по валютам ----------------
  const итоги = {};
  for (const р of разделы) {
    if (y - (HEAD + ROW * 3 + 46) < НИЗ) { новаяСтраница(); y -= 20; }
    T(ИМЯ_ВАЛЮТЫ[р.cur], M, y - 2, 11, bold);
    TR("начальный долг: " + money(р.открытие, р.cur), R, y - 2, 9, reg, GREY);
    y -= 18;
    шапкаТаблицы();

    for (const с of р.строки) {
      if (y - ROW < НИЗ) { новаяСтраница(); y -= 20; шапкаТаблицы(); }
      const b = y - 12.5;
      T(с.дата, кол.дата, b, 9, reg, GREY);
      T(с.операция, кол.операция, b, 9);
      if (с.отгружено) TR(с.отгружено, кол.отгрR, b, 9);
      if (с.оплачено) TR(с.оплачено, кол.оплR, b, 9);
      TR(с.остаток, кол.остR, b, 9, bold);
      y -= ROW;
      линия(M, y, R, 0.4, hex("#EDE5D3"));
    }
    итоги[р.cur] = р.итог;
    y -= 24;
  }

  // ---------------- итог ----------------
  if (!разделы.length) {
    T("Движений по счёту нет.", M, y, 10, reg, GREY);
  } else {
    const части = CURS
      .filter(c => Math.abs(итоги[c] || 0) >= (c === "som" ? 1 : 0.01))
      .map(c => money(итоги[c], c));
    const строкаДолга = части.length ? части.join("  +  ") : money(0, "som");

    if (y - 40 < НИЗ) { новаяСтраница(); y -= 20; }
    y -= 6;
    TR("ОБЩИЙ ДОЛГ КЛИЕНТА", кол.остR - ш(строкаДолга, 14, bold) - 18, y, 10, bold, GREY);
    TR(строкаДолга, кол.остR, y, 14, bold);
    y -= 8;
    линия(Math.max(M, кол.остR - ш(строкаДолга, 14, bold) - 190), y, R, 1.2, DARK);
  }

  // ---------------- подписи и подвал ----------------
  // Акт подписывают обе стороны — место под это должно быть всегда внизу
  // листа, а не ехать следом за последней строкой таблицы.
  линия(M, 96, M + 190, 0.6, LINE);
  линия(R - 190, 96, R, 0.6, LINE);
  T("От поставщика", M, 84, 8.5, reg, GREY);
  TR("От покупателя", R, 84, 8.5, reg, GREY);

  линия(M, 60, R, 0.6, LINE);
  T(company, M, 44, 9, reg, GREY);
  TR(new Date().toLocaleString("ru-RU"), R, 44, 8.5, reg, hex("#8C93A0"));

  return await doc.save();
}
