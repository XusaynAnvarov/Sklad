// ========================================================================
//  Telegram-бот @generalmodernbot (webhook).
//  Клиент: /start → выбор языка (ru/uz/en) → телефон → меню (каталог/долг/накладные→PDF).
//  Владелец (ADMIN_CHAT_ID): панель Каталог/Клиенты/Долги (на русском).
//  Бот остаётся только в чатах, где владелец — админ/создатель.
//  ENV: CLIENT_BOT_TOKEN, SUPABASE_URL, SUPABASE_SERVICE_KEY,
//       TELEGRAM_BOT_TOKEN, ADMIN_CHAT_ID, PUBLIC_URL
// ========================================================================
import { sget, spatch, supsert } from "./lib/supa.js";
import { buildInvoicePDF, buildReconciliationPDF } from "./lib/pdf.js";
import { invoiceCoverageStatus, invoiceDebtSummary } from "./lib/debt.js";
import { отправитьНакладнуюPDF } from "./lib/invoicesend.js";
import { накладныеКлиента, подписьКнопки, своя } from "./lib/clientinvoices.js";
// Номер заказа: order_no из базы (если миграция применена), иначе короткий номер из id.
import { номер } from "./lib/orderno.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { touchTelegram, registerTelegramContact, setTelegramGeo, parseStartPayload, recordEvent, botRate,
  nearestCity, cityByName, countryName, CITY_BUTTONS } from "./lib/crm.js";

// Ждём, что клиент напишет свой город (после кнопки «Другой город»).
// В памяти, а не в bot_sessions.state: state уже занят регистрацией на
// сайте и оплатами — перезаписывать его ради города нельзя. Потеря при
// перезапуске сервера не страшна: клиент просто нажмёт кнопку ещё раз.
const ждёмГород = new Map();   // chat_id → до какого времени ждём
const PRIVACY = () => (process.env.PUBLIC_URL || "https://generalmodern.uz") + "/privacy.html";

const TOKEN = process.env.CLIENT_BOT_TOKEN;
const ADMIN_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const ADMIN_CHAT = process.env.ADMIN_CHAT_ID;
const PUBLIC_URL = process.env.PUBLIC_URL || "https://generalmodern.uz";

// ------------------------------------------------------------------
//  Адрес мини-приложения с меткой версии.
//  Телефон держит страницу в своём кэше, а страницу отдаёт nginx — без
//  Cache-Control, и браузер решает сам, сколько её хранить. Выкладка
//  проходила, а на экране оставалось вчерашнее приложение.
//  Метка версии делает адрес НОВЫМ при каждой выкладке: взять такой из
//  кэша телефон уже не может. Версию читаем из sw.js — её ставит
//  _tools/bump.mjs, значит она всегда совпадает с выложенным кодом.
// ------------------------------------------------------------------
let ВЕРСИЯ = null;
function версияСклада() {
  if (ВЕРСИЯ !== null) return ВЕРСИЯ;
  ВЕРСИЯ = "";
  try {
    // ищем sw.js рядом с кодом, а не от текущей папки: сервер может быть
    // запущен откуда угодно, и тогда файла бы просто не нашлось
    const sw = readFileSync(fileURLToPath(new URL("../sw.js", import.meta.url)), "utf8");
    const от = sw.indexOf('CACHE = "');
    if (от >= 0) {
      const начало = от + 'CACHE = "'.length;
      const до = sw.indexOf('"', начало);
      if (до > начало) ВЕРСИЯ = sw.slice(начало, до);
    }
  } catch { }
  return ВЕРСИЯ;
}
const skladUrl = () => {
  const v = версияСклада();
  return PUBLIC_URL + "/sklad" + (v ? "?v=" + encodeURIComponent(v) : "");
};
const WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET;
const SIGN = { yuan: "¥", usd: "$", som: "сум" };

const api = (m) => `https://api.telegram.org/bot${TOKEN}/${m}`;
const tg = (method, payload) => fetch(api(method), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }).then(r => r.json());

// Номер подтверждён — зовём клиента обратно на сайт КНОПКОЙ, сразу на шаг пароля.
// Ссылка с токеном обязательна: встроенный браузер Telegram имеет своё хранилище,
// и сохранённое в Safari/Chrome состояние регистрации там недоступно.
// Токен тот же одноразовый (48 hex, живёт 1 час, сгорает после регистрации).
// Двумя сообщениями: убрать клавиатуру «Поделиться номером» и показать инлайн-кнопку
// в одном сообщении Telegram не позволяет.
async function verifiedGoSetPassword(chatId, token) {
  await tg("sendMessage", { chat_id: chatId, text: "✅ Номер подтверждён.", reply_markup: { remove_keyboard: true } });
  await tg("sendMessage", {
    chat_id: chatId,
    text: "Осталось задать пароль — нажмите кнопку ниже, и сайт откроется сразу на этом шаге.",
    reply_markup: { inline_keyboard: [[{ text: "🔐 Задать пароль на сайте", url: `${PUBLIC_URL}/?reg=${encodeURIComponent(token)}` }]] },
  });
}
async function notifyAdmin(text) {
  if (!ADMIN_TOKEN || !ADMIN_CHAT) return;
  try { await fetch(`https://api.telegram.org/bot${ADMIN_TOKEN}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: ADMIN_CHAT, text }) }); } catch {}
}
const isAdmin = (id) => String(id) === String(ADMIN_CHAT);

// Антифрод-уведомление владельцу: кто-то прислал ЧУЖОЙ контакт (попытка войти в чужой аккаунт).
async function alertImpersonation(from, sharedPhone, where) {
  const who = [from?.first_name, from?.last_name].filter(Boolean).join(" ") || "—";
  const uname = from?.username ? "@" + from.username : "—";
  let targetName = "не наш номер";
  try {
    const all = await sget("customers?select=name,contact,phones");
    const tgt = all.find(x => custNumbers(x).some(n => norm(n) === norm(sharedPhone)));
    if (tgt) targetName = `клиента «${tgt.name}»`;
  } catch {}
  await notifyAdmin(
    `🚨 Попытка входа по ЧУЖОМУ номеру (${where})\n\n` +
    `Кто пытается войти:\n` +
    `• Имя: ${who}\n` +
    `• Username: ${uname}\n` +
    `• Telegram ID: ${from?.id || "—"}\n` +
    `• chat_id: ${from?.id || "—"}\n\n` +
    `Отправил контакт:\n` +
    `• Номер: ${sharedPhone}\n` +
    `• Это номер: ${targetName}\n\n` +
    `❌ Доступ заблокирован — контакт не принадлежит отправителю.`
  );
  await recordEvent(null, { kind: "impersonation", channel: "telegram", ok: false, phone9: norm(sharedPhone), impersonation: true, silent: true }).catch(() => {});
}
const money = (n, cur) => { const v = Number(n) || 0; const s = (cur === "som" ? Math.round(v) : Math.round(v * 100) / 100).toLocaleString("ru-RU"); return cur === "som" ? s + " сум" : (SIGN[cur] || "") + s; };
const norm = (s) => (String(s || "").replace(/\D/g, "")).slice(-9);
const dt = (d) => new Date(d).toLocaleDateString("ru-RU");

// ---------- переводы ----------
const T = {
  ru: { welcome: "GENERAL MODERN\nДетали для шитья. Одежда для работы.\n\nЧтобы найти вас среди клиентов, поделитесь номером телефона — кнопка внизу.", share: "📱 Поделиться номером", notFound: "📱 Номер не найден среди наших клиентов.\nМенеджер свяжется с вами в ближайшее время.", found: n => `✅ Нашли вас: ${n}.`, menu: n => `Здравствуйте, ${n}.\nGENERAL MODERN — детали для шитья и одежда для работы.\n\nВыберите раздел:`, advYou: "Ваш аванс (мы вам должны): ", bOrder: "🛒 Заказать товары", bCat: "🌐 Каталог товаров", bDebt: "💰 Мой оборот и долг", bInv: "🧾 Мои накладные", catMsg: u => `🌐 Каталог GENERAL MODERN — все товары и наличие:\n${u}`, debtMsg: (n, t, d) => `💰 Расчёты · *${n}*\n\nОборот за всё время: ${t}\nТекущий долг: *${d}*`, noInv: "🧾 Накладных пока нет — они появятся здесь после первой покупки.", invList: "🧾 Ваши накладные. Нажмите на нужную — пришлю PDF.", invListOf: (n, всего) => `🧾 Ваши накладные: последние ${n} из ${всего}. Нажмите на нужную — пришлю PDF.`, invAll: (n) => "📂 Все накладные — " + n, invCap: d => `🧾 Накладная от ${d} · GENERAL MODERN` },
  uz: { welcome: "GENERAL MODERN\nTikuv uchun ehtiyot qismlar. Ish uchun kiyim.\n\nMijozlar ro‘yxatidan topishimiz uchun telefon raqamingizni yuboring — tugma pastda.", share: "📱 Raqamni yuborish", notFound: "📱 Raqamingiz mijozlarimiz orasida topilmadi.\nMenejer tez orada siz bilan bog‘lanadi.", found: n => `✅ Topdik: ${n}.`, menu: n => `Assalomu alaykum, ${n}.\nGENERAL MODERN — tikuv uchun ehtiyot qismlar va ish kiyimlari.\n\nBo‘limni tanlang:`, advYou: "Avansingiz (sizga qarzdormiz): ", bOrder: "🛒 Buyurtma berish", bCat: "🌐 Mahsulotlar katalogi", bDebt: "💰 Aylanma va qarzim", bInv: "🧾 Mening nakladnoylarim", catMsg: u => `🌐 GENERAL MODERN katalogi — barcha mahsulotlar va mavjudligi:\n${u}`, debtMsg: (n, t, d) => `💰 Hisob-kitob · *${n}*\n\nUmumiy aylanma: ${t}\nJoriy qarz: *${d}*`, noInv: "🧾 Hozircha nakladnoy yo‘q — birinchi xariddan keyin shu yerda paydo bo‘ladi.", invList: "🧾 Nakladnoylaringiz. Keraklisini bosing — PDF yuboraman.", invListOf: (n, всего) => `🧾 Nakladnoylaringiz: oxirgi ${n} ta, jami ${всего}. Keraklisini bosing — PDF yuboraman.`, invAll: (n) => "📂 Barcha nakladnoylar — " + n, invCap: d => `🧾 ${d} sanadagi nakladnoy · GENERAL MODERN` },
  en: { welcome: "GENERAL MODERN\nParts for sewing. Clothing for work.\n\nShare your phone number so we can find you among our customers — the button is below.", share: "📱 Share number", notFound: "📱 We couldn't find this number among our customers.\nA manager will contact you shortly.", found: n => `✅ Found you: ${n}.`, menu: n => `Hello, ${n}.\nGENERAL MODERN — sewing parts and workwear.\n\nChoose a section:`, advYou: "Your advance (we owe you): ", bOrder: "🛒 Order products", bCat: "🌐 Product catalog", bDebt: "💰 My turnover & debt", bInv: "🧾 My invoices", catMsg: u => `🌐 GENERAL MODERN catalog — all products and stock:\n${u}`, debtMsg: (n, t, d) => `💰 Account · *${n}*\n\nTotal turnover: ${t}\nCurrent debt: *${d}*`, noInv: "🧾 No invoices yet — they will appear here after your first purchase.", invList: "🧾 Your invoices. Tap one and I'll send the PDF.", invListOf: (n, всего) => `🧾 Your invoices: latest ${n} of ${всего}. Tap one and I'll send the PDF.`, invAll: (n) => "📂 All invoices — " + n, invCap: d => `🧾 Invoice ${d} · GENERAL MODERN` },
};
// Уведомление о данных + тексты лида и выбора города — отдельно от T,
// чтобы не трогать строки, которыми бот сверяет нажатия кнопок.
const T2 = {
  ru: { consent: u => `\n\nНажимая кнопку, вы передаёте нам номер телефона, имя и @username из Telegram — только чтобы узнать вас и обслуживать заказы. Город — по желанию. Подробнее: ${u}`,
        lead: "✅ Спасибо! Вы зарегистрированы. Менеджер свяжется с вами.", review: "✅ Номер получен. Менеджер проверит и подключит вас.",
        askCity: "Из какого вы города? Это необязательно — помогает с доставкой.", other: "✏️ Другой город", geo: "📍 Отправить геопозицию", skip: "Пропустить",
        typeCity: "Напишите название города одним сообщением.", geoKb: "Нажмите кнопку ниже — Telegram спросит разрешение. Мы сохраним только ближайший город, без координат.",
        sendGeo: "📍 Поделиться местоположением", cancel: "Отмена", thanks: c => `Спасибо! Записали: ${c}.`, noCity: "Не удалось определить город по геопозиции. Напишите его, пожалуйста." },
  uz: { consent: u => `\n\nTugmani bosib, siz telefon raqamingiz, ismingiz va Telegram @username'ingizni faqat sizni tanish va buyurtmalarga xizmat qilish uchun berasiz. Shahar — ixtiyoriy. Batafsil: ${u}`,
        lead: "✅ Rahmat! Siz ro‘yxatdan o‘tdingiz. Menejer siz bilan bog‘lanadi.", review: "✅ Raqam qabul qilindi. Menejer tekshirib, ulaydi.",
        askCity: "Qaysi shahardansiz? Ixtiyoriy — yetkazib berishga yordam beradi.", other: "✏️ Boshqa shahar", geo: "📍 Joylashuvni yuborish", skip: "O‘tkazib yuborish",
        typeCity: "Shahar nomini bitta xabarda yozing.", geoKb: "Quyidagi tugmani bosing. Faqat eng yaqin shaharni saqlaymiz, koordinatalarni emas.",
        sendGeo: "📍 Joylashuvni ulashish", cancel: "Bekor qilish", thanks: c => `Rahmat! Yozib oldik: ${c}.`, noCity: "Joylashuv bo‘yicha shaharni aniqlab bo‘lmadi. Iltimos, yozib yuboring." },
  en: { consent: u => `\n\nBy tapping the button you share your phone number, name and Telegram @username with us — only to recognise you and serve your orders. City is optional. Details: ${u}`,
        lead: "✅ Thank you! You are registered. A manager will contact you.", review: "✅ Number received. A manager will check and connect you.",
        askCity: "Which city are you from? Optional — it helps with delivery.", other: "✏️ Other city", geo: "📍 Send location", skip: "Skip",
        typeCity: "Type your city name in one message.", geoKb: "Tap the button below. We keep only the nearest city, not coordinates.",
        sendGeo: "📍 Share location", cancel: "Cancel", thanks: c => `Thanks! Saved: ${c}.`, noCity: "Could not detect a city from the location. Please type it." },
};
const L2 = (L) => T2[Object.keys(T).find(k => T[k] === L) || "ru"] || T2.ru;
function askCity(chatId, L) {
  const M = L2(L);
  const rows = [];
  for (let i = 0; i < CITY_BUTTONS.length; i += 4) rows.push(CITY_BUTTONS.slice(i, i + 4).map(c => ({ text: c, callback_data: "city:" + c })));
  rows.push([{ text: M.other, callback_data: "city:other" }, { text: M.geo, callback_data: "city:geo" }]);
  rows.push([{ text: M.skip, callback_data: "city:skip" }]);
  return tg("sendMessage", { chat_id: chatId, text: M.askCity, reply_markup: { inline_keyboard: rows } });
}
const CHOOSE_LANG = "Выберите язык / Tilni tanlang / Choose language:";
const langKb = { inline_keyboard: [[{ text: "🇷🇺 Русский", callback_data: "lang:ru" }, { text: "🇺🇿 O‘zbek", callback_data: "lang:uz" }, { text: "🇬🇧 English", callback_data: "lang:en" }]] };

async function getLang(chatId, customer) {
  if (customer?.tg_lang) return customer.tg_lang;
  try { const s = await sget(`bot_sessions?chat_id=eq.${eid(chatId)}&select=lang`); if (s[0]?.lang) return s[0].lang; } catch {}
  return "ru";
}
async function setLang(chatId, lang, customer) {
  try { await supsert("bot_sessions", { chat_id: String(chatId), lang, updated_at: new Date().toISOString() }); } catch {}
  if (customer) { try { await spatch(`customers?id=eq.${eid(customer.id)}`, { tg_lang: lang }); } catch {} }
}

// все номера клиента: основной contact + дополнительные phones[]
function custNumbers(c) { return [c.contact, ...(Array.isArray(c.phones) ? c.phones : [])].filter(Boolean); }
async function findByChat(chatId) {
  const id = String(chatId);
  const byMain = (await sget(`customers?tg_chat_id=eq.${encodeURIComponent(id)}&select=*`))[0];
  if (byMain) return byMain;
  // также среди дополнительных привязанных Telegram-аккаунтов клиента (tg_chat_ids)
  try { const byArr = (await sget(`customers?tg_chat_ids=cs.${encodeURIComponent(JSON.stringify([id]))}&select=*`))[0]; if (byArr) return byArr; } catch {}
  return null;
}
// Идентификаторы уходят прямо в фильтр PostgREST — пропускаем только безопасные символы
const okId = (v) => /^[\w-]{1,64}$/.test(String(v || ""));
const eid = (v) => encodeURIComponent(String(v || ""));
async function clientSales(custId) {
  if (!okId(custId)) return [];
  return sget(`sales?customer_id=eq.${eid(custId)}&select=*&order=date.desc`);
}
// Долг и оборот — ТОЛЬКО по выданным накладным, как на сайте (js/debt.js, NOT_ISSUED).
// Раньше сюда шли все строки: заказ с выставленной ценой, который клиент ещё
// не подтвердил, и даже отменённый уже числились долгом, и цифра в боте
// расходилась с кабинетом на сайте.
const НЕ_ВЫДАНО = ["order", "pending_confirm", "confirmed", "draft", "canceled"];
function debtAndTurnover(sales, payments, customer) {
  const debt = { som: 0, usd: 0, yuan: 0 }, turn = { som: 0, usd: 0, yuan: 0 };
  sales.filter(s => !НЕ_ВЫДАНО.includes(String(s.status || ""))).forEach(s => (s.items || []).forEach(it => { const c = it.currency || s.currency; if (turn[c] === undefined) return; turn[c] += it.qty * it.unit_price; debt[c] += it.qty * it.unit_price; }));
  const od = (customer && customer.opening_debt) || {};
  ["som", "usd", "yuan"].forEach(c => debt[c] += Number(od[c]) || 0); // старый долг
  payments.forEach(p => { if (debt[p.currency] !== undefined) debt[p.currency] -= Number(p.amount) || 0; }); // оплаты вычитаются из долга
  const advance = { som: 0, usd: 0, yuan: 0 };
  ["som", "usd", "yuan"].forEach(c => { if (debt[c] < 0) { advance[c] = -debt[c]; debt[c] = 0; } }); // переплата = аванс
  return { debt, turn, advance };
}
const curStr = (o) => { const a = []; ["som", "usd", "yuan"].forEach(c => { if (Math.abs(o[c]) >= (c === "som" ? 1 : 0.01)) a.push(money(o[c], c)); }); return a.length ? a.join(" + ") : "0"; };
// иконка статуса накладной по реальным оплатам (а не по флагу)
const stIcon = (st) => st === "paid" ? "✅" : st === "partial" ? "🟡" : "🔴";

// PDF накладной в чат — общая часть с мини-приложением (api/lib/invoicesend.js).
const sendPDFto = (chatId, saleId, cap) => отправитьНакладнуюPDF(TOKEN, chatId, saleId, cap);

// ---------- Акт сверки (PDF) для владельца ----------
// собрать PDF акта по клиенту: только оформленные накладные (final) + оплаты
async function buildActBytes(custId) {
  if (!okId(custId)) return null;
  const customer = (await sget(`customers?id=eq.${eid(custId)}&select=*`))[0];
  if (!customer) return null;
  const [sales, payments] = await Promise.all([
    sget(`sales?customer_id=eq.${eid(custId)}&status=eq.final&select=id,date,currency,items&order=date.asc`),
    sget(`payments?customer_id=eq.${eid(custId)}&select=amount,currency,date&order=date.asc`),
  ]);
  const bytes = await buildReconciliationPDF({ customer, sales, payments });
  return { customer, bytes };
}
async function sendActTo(chatId, custId) {
  await tg("sendChatAction", { chat_id: chatId, action: "upload_document" });
  const a = await buildActBytes(custId);
  if (!a) return false;
  const fd = new FormData();
  fd.append("chat_id", String(chatId));
  fd.append("caption", `📋 Акт сверки — ${a.customer.name}\nна ${dt(Date.now())}`);
  fd.append("document", new Blob([a.bytes], { type: "application/pdf" }), `akt-sverki-${new Date().toISOString().slice(0, 10)}.pdf`);
  await fetch(api("sendDocument"), { method: "POST", body: fd });
  return true;
}
// меню выбора: «Все клиенты» + список клиентов
async function adminActs(chatId) {
  const cs = await sget("customers?select=id,name&order=name.asc");
  if (!cs.length) return tg("sendMessage", { chat_id: chatId, text: "Клиентов нет." });
  const kb = [[{ text: "📚 Все клиенты — прислать все PDF", callback_data: "act_all" }], ...cs.map(c => [{ text: "📋 " + c.name, callback_data: "act:" + c.id }])];
  return tg("sendMessage", { chat_id: chatId, text: "📋 Акт сверки — выберите клиента или «Все клиенты»:", reply_markup: { inline_keyboard: kb } });
}
// прислать акты по ВСЕМ клиентам с движением (по одному PDF на клиента)
async function adminActAll(chatId) {
  try {
    const [cs, sales, pays] = await Promise.all([
      sget("customers?select=id,name&order=name.asc"),
      sget("sales?status=eq.final&select=customer_id"),
      sget("payments?select=customer_id"),
    ]);
    const active = new Set([...sales.map(s => s.customer_id), ...pays.map(p => p.customer_id)].filter(Boolean));
    const list = cs.filter(c => active.has(c.id));
    if (!list.length) { await tg("sendMessage", { chat_id: chatId, text: "Нет клиентов с движением для акта." }); return; }
    await tg("sendMessage", { chat_id: chatId, text: `📋 Готовлю акты сверки по ${list.length} клиентам… пришлю по одному PDF.` });
    let ok = 0;
    for (const c of list) { try { if (await sendActTo(chatId, c.id)) ok++; } catch (e) { console.error("act_all", c.id, e); } }
    await tg("sendMessage", { chat_id: chatId, text: `✅ Готово. Отправлено актов: ${ok} из ${list.length}.` });
  } catch (e) { console.error("adminActAll error", e); await tg("sendMessage", { chat_id: chatId, text: "Не удалось сформировать акты. Попробуйте позже." }); }
}

// Одни и те же действия клиента: их вызывают и inline-кнопки, и нижняя клавиатура.
const sendCatalogLink = (chatId, L) =>
  tg("sendMessage", { chat_id: chatId, text: L.catMsg(PUBLIC_URL + "/catalog") });

async function sendClientDebt(chatId, c, L) {
  const [sales, pays] = await Promise.all([clientSales(c.id), sget(`payments?customer_id=eq.${eid(c.id)}&select=*`)]);
  const { debt, turn, advance } = debtAndTurnover(sales, pays, c);
  let txt = L.debtMsg(c.name, curStr(turn), curStr(debt));
  // переплата — мы должны клиенту (🟢)
  if (["som", "usd", "yuan"].some(k => advance[k] > (k === "som" ? 1 : 0.01))) txt += "\n\n" + L.advYou + "*" + curStr(advance) + "*";
  return tg("sendMessage", { chat_id: chatId, parse_mode: "Markdown", text: txt });
}

// Накладные клиента в чате: только оформленные, последние В_ЧАТЕ штук,
// на кнопке дата, сумма и остаток долга. Полный список — в приложении
// (вкладка «Накладные»): в чат 50 кнопок не влезают и читать их неудобно.
const В_ЧАТЕ = 10;
async function sendClientInvoices(chatId, c, L) {
  const lang = Object.keys(T).find(k => T[k] === L) || "ru";
  const [sales, ipays] = await Promise.all([clientSales(c.id), sget(`payments?customer_id=eq.${eid(c.id)}&select=amount,currency`)]);
  const все = накладныеКлиента(sales, ipays, c.opening_debt);
  if (!все.length) return tg("sendMessage", { chat_id: chatId, text: L.noInv });
  const rows = все.slice(0, В_ЧАТЕ).map(inv => [{ text: подписьКнопки(inv, lang), callback_data: "inv:" + inv.id }]);
  if (все.length > В_ЧАТЕ) rows.push([{ text: L.invAll(все.length), web_app: { url: PUBLIC_URL + "/order#invoices" } }]);
  const text = все.length > В_ЧАТЕ ? L.invListOf(В_ЧАТЕ, все.length) : L.invList;
  return tg("sendMessage", { chat_id: chatId, text, reply_markup: { inline_keyboard: rows } });
}

function clientMenu(chatId, c, L) {
  return tg("sendMessage", { chat_id: chatId, text: L.menu(c.name), reply_markup: { inline_keyboard: [
    [{ text: L.bOrder, web_app: { url: PUBLIC_URL + "/order" } }],
    [{ text: L.bCat, callback_data: "cat" }],
    [{ text: L.bDebt, callback_data: "debt" }],
    [{ text: L.bInv, callback_data: "inv" }],
  ] } });
}
const askContact = (chatId, L) => tg("sendMessage", { chat_id: chatId, text: L.welcome + L2(L).consent(PRIVACY()), disable_web_page_preview: true, reply_markup: { keyboard: [[{ text: L.share, request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } });
const askLang = (chatId) => tg("sendMessage", { chat_id: chatId, text: CHOOSE_LANG, reply_markup: langKb });
// Заставка-логотип при входе (анимация GENERAL MODERN). Не блокирует /start, если файл недоступен.
const sendIntro = (chatId) => tg("sendAnimation", { chat_id: chatId, animation: PUBLIC_URL + "/brand/bot-intro.gif" }).catch(() => {});

// Все клиенты склада с этим номером (основной + дополнительные номера).
async function customersByPhone(phone) {
  const ph = norm(phone);
  if (ph.length < 7) return [];
  const all = await sget("customers?select=*");
  return all.filter(x => custNumbers(x).some(n => norm(n) === ph));
}
// quiet — уведомление владельцу шлёт CRM (единый формат), старое молчит.
// Номер у двух и более клиентов — НЕ привязываем ни к кому: это решает
// владелец вручную в «Клиенты и безопасность» (раньше брался первый попавшийся).
async function linkByPhone(phone, chatId, fromUser, username, { quiet = false, matches = null } = {}) {
  const list = matches || await customersByPhone(phone);
  if (list.length > 1) {
    if (!quiet) await notifyAdmin(`⚠️ Номер ${phone} есть у ${list.length} клиентов склада (${list.map(x => x.name).join(", ")}). Telegram ${fromUser || "—"} (chat_id ${chatId}) не привязан — проверьте вручную.`);
    return null;
  }
  const c = list[0];
  if (c) {
    const cid = String(chatId);
    const ids = Array.isArray(c.tg_chat_ids) ? c.tg_chat_ids.map(String) : [];
    const accs = Array.isArray(c.tg_accounts) ? c.tg_accounts : [];
    const isNewLink = !ids.includes(cid) && String(c.tg_chat_id || "") !== cid; // этот Telegram привязывается ВПЕРВЫЕ
    const patch = {};
    if (!c.tg_chat_id) patch.tg_chat_id = cid;          // основной получатель накладных — первый привязавшийся
    if (!ids.includes(cid)) patch.tg_chat_ids = [...ids, cid]; // все привязанные аккаунты (для входа в бот)
    // запоминаем, КАКОЙ номер привязал ЭТОТ Telegram → потом владелец выбирает получателя по телефону
    if (!accs.some(a => String(a.chat_id) === cid)) patch.tg_accounts = [...accs, { phone: String(phone), chat_id: cid, name: fromUser || "" }];
    if (Object.keys(patch).length) {
      const tryPatch = async (obj) => { try { await spatch(`customers?id=eq.${eid(c.id)}`, obj); return true; } catch { return false; } };
      // полный патч → без tg_accounts → только tg_chat_id (фолбэк, если новых колонок ещё нет)
      if (!(await tryPatch(patch))) {
        const { tg_accounts, ...noAcc } = patch;
        if (!(await tryPatch(noAcc)) && patch.tg_chat_id) await tryPatch({ tg_chat_id: patch.tg_chat_id });
      }
    }
    // владельцу — уведомление, что клиент ПОДКЛЮЧИЛСЯ к боту (только при первой привязке этого Telegram)
    if (isNewLink && !quiet) {
      await notifyAdmin(
        `✅ Клиент подключился к Telegram-боту\n\n` +
        `Клиент: ${c.name}\n` +
        `Номер: ${phone}\n` +
        `Имя в Telegram: ${fromUser || "—"}\n` +
        `Username: ${username ? "@" + username : "—"}\n` +
        `chat_id: ${cid}`
      );
    }
    return c;
  }
  if (!quiet) await notifyAdmin(`🔔 Клиент пишет боту, номер не найден:\nТел: ${phone}\nchat_id: ${chatId}\nTG: ${fromUser || "—"}`);
  return null;
}

// ---------- постоянные клавиатуры внизу экрана ----------
// Обычные (reply) кнопки, а не inline: они висят под полем ввода всё время,
// не теряются в переписке и нажимаются в одно касание. Нажатие присылает
// боту ровно тот текст, что написан на кнопке — поэтому тексты сведены
// в константы и разбираются в обработчике до всего остального.
const AK = {
  pay:    "💰 Оплата клиента",
  debts:  "📉 Долги клиентов",
  clients:"👥 Клиенты",
  stock:  "📦 Остатки",
  totals: "📊 Итоги",
  more:   "🛠 Ещё",
};
const adminKb = {
  keyboard: [
    [{ text: AK.pay }, { text: AK.debts }],
    [{ text: AK.clients }, { text: AK.stock }],
    [{ text: AK.totals }, { text: AK.more }],
  ],
  resize_keyboard: true, is_persistent: true,
};
const CK = { cat: "🌐 Каталог", debt: "💰 Мой долг", inv: "🧾 Накладные", lang: "🌐 Язык" };
const clientKb = (L) => ({
  keyboard: [
    [{ text: L.bCat }, { text: L.bDebt }],
    [{ text: L.bInv }, { text: CK.lang }],
  ],
  resize_keyboard: true, is_persistent: true,
});
// показать клавиатуру владельцу (одним коротким сообщением)
const showAdminKb = (chatId) =>
  tg("sendMessage", { chat_id: chatId, text: "Кнопки внизу — самое частое под рукой.", reply_markup: adminKb });

// ---------- админ-панель (русский) ----------
function adminMenu(chatId) {
  return tg("sendMessage", { chat_id: chatId, text: "🛠 Панель владельца:", reply_markup: { inline_keyboard: [
    [{ text: "📦 Склад (мини-приложение)", web_app: { url: skladUrl() } }],
    [{ text: "🛒 Заказать (как клиент — для демо)", web_app: { url: PUBLIC_URL + "/order" } }],
    [{ text: "🌐 Каталог", callback_data: "a_cat" }],
    [{ text: "👥 Клиенты", callback_data: "a_clients" }],
    [{ text: "💸 Долги", callback_data: "a_debts" }],
    [{ text: "🔔 Напомнить должникам", callback_data: "a_remind" }],
    [{ text: "💵 Оплаты клиентов", callback_data: "a_pays" }],
    [{ text: "📦 Остатки и что заказать", callback_data: "a_stock" }],
    [{ text: "📊 Итоги дня / месяца", callback_data: "a_totals" }],
    [{ text: "📋 Акты сверки", callback_data: "a_acts" }],
    [{ text: "📘 Инструкция клиентам", callback_data: "a_guide" }],
  ] } });
}

// Способы оплаты — тот же список, что и в складе (js/payment.js)
const PAY_METHODS = [
  { value: "cash", label: "💵 Наличные" },
  { value: "card_transfer", label: "📲 Перевод на карту" },
  { value: "card", label: "💳 Пластиковая карта" },
  { value: "transfer", label: "🏦 Перечисление" },
];
const methodText = (v) => (PAY_METHODS.find(m => m.value === v) || {}).label || "— не указан";

// Последние оплаты клиентов: кто, сколько, когда и каким способом
async function adminPayments(chatId) {
  const [pays, cs] = await Promise.all([
    sget("payments?select=customer_id,amount,currency,date,method&order=date.desc&limit=20"),
    sget("customers?select=id,name"),
  ]);
  if (!pays.length) return tg("sendMessage", { chat_id: chatId, text: "Оплат пока нет." });
  const nameOf = Object.fromEntries(cs.map(c => [c.id, c.name]));
  const lines = pays.map(p => `${dt(p.date)} · *${nameOf[p.customer_id] || "—"}* — ${money(p.amount, p.currency)}\n   ${methodText(p.method)}`);
  // сколько каким способом за эти оплаты
  const by = {};
  pays.forEach(p => { const k = p.method || ""; by[k] = by[k] || {}; by[k][p.currency] = (by[k][p.currency] || 0) + (Number(p.amount) || 0); });
  const summary = Object.entries(by).map(([k, v]) => `${methodText(k)}: ${curStr(v)}`).join("\n");
  return tg("sendMessage", { chat_id: chatId, parse_mode: "Markdown",
    text: `💵 *Последние оплаты*\n\n${lines.join("\n")}\n\n— — —\n${summary}` });
}

// Остатки: что в минусе и что заканчивается при живом спросе (правила как в js/advice.js)
async function adminStock(chatId) {
  const [products, sales] = await Promise.all([
    sget("products?select=id,name,stock_qty"),
    sget("sales?select=date,items,status&order=date.desc&limit=400"),
  ]);
  const since = Date.now() - 30 * 86400000;
  const sold30 = {};
  sales.forEach(s => {
    if (s.status && s.status !== "final") return;
    if (new Date(s.date).getTime() < since) return;
    (s.items || []).forEach(it => { sold30[it.product_id] = (sold30[it.product_id] || 0) + (Number(it.qty) || 0); });
  });
  const neg = products.filter(p => (Number(p.stock_qty) || 0) < 0).sort((a, b) => a.stock_qty - b.stock_qty);
  const low = products.filter(p => { const q = Number(p.stock_qty) || 0; return q >= 0 && q <= 5 && (sold30[p.id] || 0) > 0; })
    .sort((a, b) => (sold30[b.id] || 0) - (sold30[a.id] || 0));
  let text = "📦 *Склад*\n";
  text += neg.length ? `\n🔴 *В минусе (${neg.length}):*\n` + neg.slice(0, 15).map(p => `• ${p.name} — ${p.stock_qty}`).join("\n") + "\n" : "\n✅ Минусов нет\n";
  text += low.length ? `\n⚠️ *Заканчивается, но продаётся (${low.length}):*\n` + low.slice(0, 15).map(p => `• ${p.name} — ост. ${p.stock_qty}, продано ${sold30[p.id]} шт за 30 дн`).join("\n") : "\n✅ Ничего не заканчивается";
  return tg("sendMessage", { chat_id: chatId, parse_mode: "Markdown", text });
}

// Короткая сводка: сегодня и текущий месяц
async function adminTotals(chatId) {
  const [sales, pays] = await Promise.all([
    sget("sales?status=eq.final&select=date,currency,items&order=date.desc&limit=800"),
    sget("payments?select=date,amount,currency&order=date.desc&limit=800"),
  ]);
  const now = new Date();
  const sameDay = (d) => { const x = new Date(d); return x.toDateString() === now.toDateString(); };
  const sameMonth = (d) => { const x = new Date(d); return x.getMonth() === now.getMonth() && x.getFullYear() === now.getFullYear(); };
  const turn = (list) => { const o = { som: 0, usd: 0, yuan: 0 };
    list.forEach(s => (s.items || []).forEach(it => { const c = it.currency || s.currency; if (o[c] !== undefined) o[c] += (Number(it.qty) || 0) * (Number(it.unit_price) || 0); })); return o; };
  const paid = (list) => { const o = { som: 0, usd: 0, yuan: 0 };
    list.forEach(p => { if (o[p.currency] !== undefined) o[p.currency] += Number(p.amount) || 0; }); return o; };
  const dS = sales.filter(s => sameDay(s.date)), mS = sales.filter(s => sameMonth(s.date));
  const dP = pays.filter(p => sameDay(p.date)), mP = pays.filter(p => sameMonth(p.date));
  const text = `📊 *Итоги*\n\n*Сегодня*\nОборот: ${curStr(turn(dS))}\nОплаты: ${curStr(paid(dP))}\nНакладных: ${dS.length}\n\n*Этот месяц*\nОборот: ${curStr(turn(mS))}\nОплаты: ${curStr(paid(mP))}\nНакладных: ${mS.length}`;
  return tg("sendMessage", { chat_id: chatId, parse_mode: "Markdown", text });
}

// Видео-инструкция по регистрации: себе или всем клиентам
function adminGuideMenu(chatId) {
  return tg("sendMessage", { chat_id: chatId, text: "📘 Инструкция по регистрации — кому отправить?", reply_markup: { inline_keyboard: [
    [{ text: "👀 Прислать мне (проверить)", callback_data: "guide:me:ru" }],
    [{ text: "📢 Всем клиентам (рус)", callback_data: "guide:all:ru" }],
    [{ text: "📢 Всем клиентам (o'zbek)", callback_data: "guide:all:uz" }],
  ] } });
}
async function adminSendGuide(chatId, who, lang) {
  const url = `${PUBLIC_URL}/guide/guide-${lang === "uz" ? "uz" : "ru"}.gif`;
  const caption = lang === "uz"
    ? "📘 Saytda va Telegram-botda qanday ro'yxatdan o'tish"
    : "📘 Как зарегистрироваться на сайте и в Telegram-боте";
  if (who === "me") {
    await tg("sendAnimation", { chat_id: chatId, animation: url, caption });
    return;
  }
  const cs = await sget("customers?select=id,name,tg_chat_id");
  const targets = cs.filter(c => c.tg_chat_id);
  await tg("sendMessage", { chat_id: chatId, text: `Отправляю инструкцию ${targets.length} клиентам…` });
  let sent = 0, failed = 0;
  for (const c of targets) {
    try {
      const r = await fetch(api("sendAnimation"), { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: c.tg_chat_id, animation: url, caption }) });
      const j = await r.json(); j.ok ? sent++ : failed++;
    } catch { failed++; }
  }
  await tg("sendMessage", { chat_id: chatId, text: `📘 Инструкция отправлена: ${sent}` + (failed ? ` · не дошло: ${failed}` : "") });
}
// Разослать должникам напоминание об оплате в их Telegram (через клиентского бота)
async function adminRemindDebtors(chatId) {
  try {
    const [cs, sales, pays] = await Promise.all([
      sget("customers?select=id,name,opening_debt,tg_chat_id"),
      sget("sales?select=customer_id,currency,items,status"),
      sget("payments?select=customer_id,amount,currency"),
    ]);
    let sent = 0, noTg = 0;
    for (const c of cs) {
      const { debt } = debtAndTurnover(sales.filter(s => s.customer_id === c.id), pays.filter(p => p.customer_id === c.id), c);
      if (!["som", "usd", "yuan"].some(k => debt[k] > (k === "som" ? 1 : 0.01))) continue; // нет долга
      if (!c.tg_chat_id) { noTg++; continue; }
      try {
        await tg("sendMessage", { chat_id: c.tg_chat_id, parse_mode: "Markdown", text: `🔔 GENERAL MODERN · напоминание\n\nЗдравствуйте, ${c.name}.\nТекущая задолженность: *${curStr(debt)}*.\n\nПожалуйста, погасите её, когда будет удобно. Спасибо.` });
        sent++;
      } catch {}
    }
    await tg("sendMessage", { chat_id: chatId, text: `🔔 Напоминания отправлены: ${sent}.${noTg ? ` Без Telegram (не привязаны): ${noTg}.` : ""}` });
  } catch (e) { console.error("remind error", e); await tg("sendMessage", { chat_id: chatId, text: "Не удалось разослать напоминания." }); }
}
async function adminClients(chatId) {
  const cs = await sget("customers?select=id,name&order=name.asc");
  if (!cs.length) return tg("sendMessage", { chat_id: chatId, text: "Клиентов нет." });
  return tg("sendMessage", { chat_id: chatId, text: "👥 Клиенты:", reply_markup: { inline_keyboard: cs.map(c => [{ text: c.name, callback_data: "cust:" + c.id }]) } });
}
async function adminClientCard(chatId, custId) {
  if (!okId(custId)) return;
  const c = (await sget(`customers?id=eq.${eid(custId)}&select=*`))[0];
  if (!c) return;
  const [sales, pays] = await Promise.all([clientSales(custId), sget(`payments?customer_id=eq.${eid(custId)}&select=*`)]);
  const { debt, turn, advance } = debtAndTurnover(sales, pays, c);
  const inv = sales.slice(0, 20).map(s => { const t = (s.items || []).reduce((a, i) => a + i.qty * i.unit_price, 0); const st = invoiceCoverageStatus(s.id, sales, pays, c.opening_debt); return [{ text: `${dt(s.date)} · ${money(t, s.currency)} ${stIcon(st)}`, callback_data: "ainv:" + s.id }]; });
  const hasAdv = ["som", "usd", "yuan"].some(k => advance[k] > (k === "som" ? 1 : 0.01));
  let body = `👤 *${c.name}*\n${c.contact ? "📞 " + c.contact + "\n" : ""}\nОборот: ${curStr(turn)}\nДолг: *${curStr(debt)}*`;
  if (hasAdv) body += `\n🔴 Аванс (мы должны): *${curStr(advance)}*`; // наша задолженность клиенту
  const kb = [[{ text: "📋 Акт сверки (PDF)", callback_data: "act:" + custId }], ...(inv.length ? inv : [[{ text: "Нет накладных", callback_data: "noop" }]])];
  await tg("sendMessage", { chat_id: chatId, parse_mode: "Markdown", text: body, reply_markup: { inline_keyboard: kb } });
}
async function adminDebts(chatId) {
  const [cs, sales, pays] = await Promise.all([sget("customers?select=id,name,opening_debt"), sget("sales?select=customer_id,currency,items,status"), sget("payments?select=customer_id,amount,currency")]);
  const total = { som: 0, usd: 0, yuan: 0 };
  const rows = [];
  cs.forEach(c => {
    const { debt } = debtAndTurnover(sales.filter(s => s.customer_id === c.id), pays.filter(p => p.customer_id === c.id), c);
    if (["som", "usd", "yuan"].some(k => debt[k] > (k === "som" ? 1 : 0.01))) {
      ["som", "usd", "yuan"].forEach(k => total[k] += debt[k]);
      const key = (debt.som || 0) + (debt.usd || 0) * 13000 + (debt.yuan || 0) * 1800; // для сортировки
      rows.push({ name: c.name, id: c.id, s: curStr(debt), key });
    }
  });
  if (!rows.length) return tg("sendMessage", { chat_id: chatId, text: "🎉 Должников нет." });
  rows.sort((a, b) => b.key - a.key);
  // текстовый список (разбиваем на части под лимит Telegram)
  const lines = rows.map((r, i) => `${i + 1}. ${r.name} — ${r.s}`);
  const chunks = []; let buf = `💸 Должники: ${rows.length}\n\n`;
  for (const ln of lines) { if ((buf + ln).length > 3500) { chunks.push(buf); buf = ""; } buf += ln + "\n"; }
  buf += `\nИтого долгов: ${curStr(total)}`; chunks.push(buf);
  for (const ch of chunks) await tg("sendMessage", { chat_id: chatId, text: ch });
  // кнопки для открытия карточки (топ-30 по сумме)
  await tg("sendMessage", { chat_id: chatId, text: "Открыть карточку клиента:", reply_markup: { inline_keyboard: rows.slice(0, 30).map(r => [{ text: `${r.name} — ${r.s}`, callback_data: "cust:" + r.id }]) } });
}

// Регистрация оплаты владельцем текстом: «Имя сумма [валюта]» → создаёт оплату.
async function tryAdminPayment(chatId, raw) {
  let s = (raw || "").trim(); if (!s) return false;
  let currency = "som";
  if (/¥|cny|юан|yuan/i.test(s)) { currency = "yuan"; s = s.replace(/¥|cny|юань?|yuan/ig, " "); }
  else if (/\$|usd|долл/i.test(s)) { currency = "usd"; s = s.replace(/\$|usd|долл\w*/ig, " "); }
  else { s = s.replace(/сум|som|uzs/ig, " "); }
  const m = s.match(/([\d][\d\s.,]*)\s*$/); if (!m) return false;
  const amount = parseFloat(m[1].replace(/[\s,]/g, "")); if (!(amount > 0)) return false;
  const name = s.slice(0, m.index).trim(); if (name.length < 2) return false;
  const all = await sget("customers?select=id,name,opening_debt");
  const nLow = name.toLowerCase().trim();
  // 1) ТОЧНОЕ совпадение имени (чтобы «Илхом Ака» не уходил в «Илхом Ака (Андижон)»)
  let matches = all.filter(x => (x.name || "").trim().toLowerCase() === nLow);
  // 2) иначе — частичное (имя содержится)
  if (!matches.length) matches = all.filter(x => (x.name || "").toLowerCase().includes(nLow));
  if (!matches.length) { await tg("sendMessage", { chat_id: chatId, text: `❌ Клиент «${name}» не найден.` }); return true; }
  if (matches.length === 1) { await askPayMethod(chatId, matches[0], amount, currency); return true; }
  // 3) несколько подходящих → спрашиваем, кому записать (оплату запоминаем во временном состоянии)
  try { await supsert("bot_sessions", { chat_id: String(chatId), state: { pending_payment: { amount, currency } }, updated_at: new Date().toISOString() }); } catch {}
  const kb = matches.slice(0, 16).map(c => [{ text: c.name, callback_data: "paysel:" + c.id }]);
  await tg("sendMessage", { chat_id: chatId, text: `🔎 Под «${name}» подходит несколько клиентов. Кому записать оплату ${money(amount, currency)}?`, reply_markup: { inline_keyboard: kb } });
  return true;
}

// записать оплату конкретному клиенту + показать новый долг
// Спросить способ оплаты кнопками. Сумму и клиента держим в сессии бота,
// чтобы после нажатия кнопки записать оплату уже со способом.
async function askPayMethod(chatId, c, amount, currency) {
  try {
    await supsert("bot_sessions", { chat_id: String(chatId), state: { pending_payment: { cust_id: c.id, amount, currency } }, updated_at: new Date().toISOString() });
  } catch { }
  return tg("sendMessage", { chat_id: chatId, parse_mode: "Markdown",
    text: `Оплата *${money(amount, currency)}* от *${c.name}*.\nКаким способом пришли деньги?`,
    reply_markup: { inline_keyboard: PAY_METHODS.map(m => [{ text: m.label, callback_data: "paym:" + m.value }]) } });
}

async function recordPayment(chatId, c, amount, currency, method) {
  const row = { customer_id: c.id, amount, currency, date: new Date().toISOString(), note: "Оплата (из бота)" };
  // колонки method может ещё не быть в базе — тогда пишем без неё
  try { await supsert("payments", { ...row, method: method || null }); }
  catch { await supsert("payments", row); }
  const [sales, pays] = await Promise.all([clientSales(c.id), sget(`payments?customer_id=eq.${eid(c.id)}&select=*`)]);
  const { debt } = debtAndTurnover(sales, pays, c);
  await tg("sendMessage", { chat_id: chatId, parse_mode: "Markdown", text: `✅ Оплата *${money(amount, currency)}* записана клиенту *${c.name}*.\nТекущий долг: *${curStr(debt)}*` });
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(200).send("ok");
  // Подлинность вебхука: Telegram присылает заголовок с секретом, заданным при setWebhook.
  // Без совпадения секрета запрос отвергается — иначе любой может подделать update
  // (в т.ч. message.chat.id = ADMIN_CHAT_ID) и получить права владельца.
  if (!WEBHOOK_SECRET || req.headers["x-telegram-bot-api-secret-token"] !== WEBHOOK_SECRET) {
    return res.status(401).send("unauthorized");
  }
  let u = req.body; if (typeof u === "string") { try { u = JSON.parse(u); } catch { u = {}; } }
  try {
    // --- бот остаётся только там, где владелец админ/создатель ---
    if (u.my_chat_member) {
      const cm = u.my_chat_member, chat = cm.chat, status = cm.new_chat_member?.status;
      if ((status === "member" || status === "administrator") && ["channel", "group", "supergroup"].includes(chat.type)) {
        let ownerOk = isAdmin(cm.from?.id);
        if (!ownerOk) { try { const r = await tg("getChatAdministrators", { chat_id: chat.id }); if (r.ok) ownerOk = r.result.some(m => String(m.user?.id) === String(ADMIN_CHAT)); } catch {} }
        if (ownerOk) await notifyAdmin(`✅ Бот добавлен в «${chat.title || chat.id}» (id: ${chat.id}).`);
        else { await tg("leaveChat", { chat_id: chat.id }); await notifyAdmin(`🚫 Бота добавили в чужой чат «${chat.title || chat.id}» — он вышел.`); }
      }
      return res.status(200).send("ok");
    }

    // --- сообщения ---
    if (u.message) {
      const chatId = u.message.chat.id;
      const dedupKey = u.update_id != null ? "tg:" + u.update_id : null;

      // --- CRM: первое обращение, точка входа, защита от флуда (только личные чаты клиентов) ---
      if (u.message.chat.type === "private" && !isAdmin(chatId) && !u.message.from?.is_bot) {
        const вМинуту = botRate(chatId);
        if (вМинуту === 30) await recordEvent(null, { kind: "bot_flood", channel: "telegram", ok: false, botMsgsPerMin: вМинуту, dedup_key: dedupKey });
        // больше 40 сообщений в минуту — молча пропускаем: это не человек
        if (вМинуту > 40) return res.status(200).send("ok");
        const entry = parseStartPayload(u.message.text);
        const crm = await touchTelegram(u.message.from, { entry });
        if (entry || /^\/start(@\w+)?$/.test((u.message.text || "").trim()))
          await recordEvent(null, { kind: "bot_start", channel: "telegram", ok: true, crm_client_id: crm?.id, customer_id: crm?.customer_id, dedup_key: dedupKey });
      }

      // --- Регистрация на сайте идёт РАНЬШЕ админ-меню (чтобы работала и для владельца бота) ---
      const rawMsg0 = (u.message.text || "").trim();
      const verifyStartMatch = rawMsg0.match(/^\/start verify_([a-f0-9]{48})$/i);
      let pendingVerifyToken = null;
      if (verifyStartMatch || (u.message.contact && u.message.contact.phone_number)) {
        try { const s = await sget(`bot_sessions?chat_id=eq.${eid(chatId)}&select=state`); pendingVerifyToken = s[0]?.state?.verify_token || null; } catch {}
      }
      // 1) /start verify_TOKEN — начать верификацию (даже для админа/владельца)
      if (verifyStartMatch) {
        const token = verifyStartMatch[1].toLowerCase();
        const vrows = await sget(`site_verifications?token=eq.${encodeURIComponent(token)}&select=phone,verified,expires_at`);
        const v = vrows[0];
        if (!v || new Date(v.expires_at) < new Date()) { await tg("sendMessage", { chat_id: chatId, text: "Ссылка недействительна или истекла. Вернитесь на сайт и начните регистрацию заново." }); return res.status(200).send("ok"); }
        if (v.verified) { await verifiedGoSetPassword(chatId, token); return res.status(200).send("ok"); }
        try { await supsert("bot_sessions", { chat_id: String(chatId), state: { verify_token: token }, updated_at: new Date().toISOString() }); } catch {}
        await tg("sendMessage", { chat_id: chatId, text: "Для подтверждения регистрации на generalmodern.uz нажмите кнопку ниже и поделитесь номером телефона.", reply_markup: { keyboard: [[{ text: "Поделиться номером", request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } });
        return res.status(200).send("ok");
      }
      // 2) шаринг контакта при активной верификации (даже для админа/владельца)
      if (u.message.contact && u.message.contact.phone_number && pendingVerifyToken) {
        const vrows = await sget(`site_verifications?token=eq.${encodeURIComponent(pendingVerifyToken)}&select=phone,verified,expires_at`);
        const v = vrows[0];
        if (v && !v.verified && new Date(v.expires_at) > new Date()) {
          const sharedOwn = String(u.message.contact.user_id || "") === String(u.message.from?.id || "");
          if (u.message.from?.is_bot || !sharedOwn) {
            await alertImpersonation(u.message.from, u.message.contact.phone_number, "регистрация на сайте");
            await tg("sendMessage", { chat_id: chatId, text: "Поделитесь СВОИМ контактом кнопкой ниже — пересланный чужой номер не подходит для регистрации.", reply_markup: { keyboard: [[{ text: "Поделиться номером", request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } });
            return res.status(200).send("ok");
          }
          if (norm(u.message.contact.phone_number) === norm(v.phone)) {
            await spatch(`site_verifications?token=eq.${encodeURIComponent(pendingVerifyToken)}`, { verified: true, chat_id: String(chatId), tg_username: u.message.from?.username || null });
            try { await supsert("bot_sessions", { chat_id: String(chatId), state: {}, updated_at: new Date().toISOString() }); } catch {}
            await verifiedGoSetPassword(chatId, pendingVerifyToken);
          } else {
            await tg("sendMessage", { chat_id: chatId, text: "Номер не совпадает с тем, что вы указали при регистрации. Попробуйте снова.", reply_markup: { remove_keyboard: true } });
          }
          return res.status(200).send("ok");
        }
      }

      if (isAdmin(chatId)) {
        const raw = (u.message.text || "").trim();
        const t = raw.toLowerCase();
        // Кнопки нижней клавиатуры приходят как обычный текст — разбираем их
        // ПЕРЕД разбором «Имя сумма», иначе «💰 Оплата клиента» уйдёт в оплату.
        if (raw === AK.pay) {
          await tg("sendMessage", { chat_id: chatId, parse_mode: "Markdown",
            text: "💰 Напишите одним сообщением: *имя клиента и сумма*.\nНапример: `Азиз 500000` или `Азиз 200$`.\nПотом бот спросит способ оплаты." });
        }
        else if (raw === AK.debts) await adminDebts(chatId);
        else if (raw === AK.clients) await adminClients(chatId);
        else if (raw === AK.stock) await adminStock(chatId);
        else if (raw === AK.totals) await adminTotals(chatId);
        else if (raw === AK.more) await adminMenu(chatId);
        else if (t === "/clients") await adminClients(chatId);
        else if (t === "/debts") await adminDebts(chatId);
        else if (t === "/akt" || t === "/act" || t === "/sverka") await adminActs(chatId);
        else if (t === "/remind" || t === "/dolg") await adminRemindDebtors(chatId);
        else if (t === "/catalog") await tg("sendMessage", { chat_id: chatId, text: `🌐 ${PUBLIC_URL}/catalog` });
        else if (t === "/start" || t === "/menu") { await showAdminKb(chatId); await adminMenu(chatId); }
        else if (t === "/kb") await showAdminKb(chatId);
        else { const handled = await tryAdminPayment(chatId, raw); if (!handled) await adminMenu(chatId); }
        return res.status(200).send("ok");
      }
      // --- география: геопозиция или город текстом (всё добровольно) ---
      if (u.message.location || (ждёмГород.get(String(chatId)) > Date.now() && u.message.text && !u.message.text.startsWith("/"))) {
        const клиент = await findByChat(chatId);
        const L = T[await getLang(chatId, клиент)] || T.ru, M = L2(L);
        const kb = клиент ? clientKb(L) : { remove_keyboard: true };
        ждёмГород.delete(String(chatId));
        if (u.message.location) {
          // координаты НЕ сохраняем — только ближайший город из встроенного списка
          const hit = nearestCity(u.message.location.latitude, u.message.location.longitude);
          if (!hit) { ждёмГород.set(String(chatId), Date.now() + 10 * 60e3); await tg("sendMessage", { chat_id: chatId, text: M.noCity, reply_markup: kb }); return res.status(200).send("ok"); }
          await setTelegramGeo(u.message.from, { ...hit, geo_source: "location", geo_accuracy: "coords~10km" }, { dedupKey });
          await tg("sendMessage", { chat_id: chatId, text: M.thanks([hit.city, hit.country].filter(Boolean).join(", ")), reply_markup: kb });
        } else {
          const name = u.message.text.trim().replace(/\s+/g, " ").slice(0, 40);
          if (!/^[\p{L}][\p{L}\s.'’-]{1,39}$/u.test(name)) { await tg("sendMessage", { chat_id: chatId, text: M.typeCity }); ждёмГород.set(String(chatId), Date.now() + 10 * 60e3); return res.status(200).send("ok"); }
          // знаем город — знаем и страну; незнакомый город — страну не угадываем
          const known = cityByName(name);
          await setTelegramGeo(u.message.from, known ? { ...known, geo_source: "user_city", geo_accuracy: "city" } : { city: name, geo_source: "user_city", geo_accuracy: "city" }, { dedupKey });
          await tg("sendMessage", { chat_id: chatId, text: M.thanks(known ? `${known.city}, ${known.country}` : name), reply_markup: kb });
        }
        return res.status(200).send("ok");
      }
      const fromName = [u.message.from?.first_name, u.message.from?.last_name].filter(Boolean).join(" ");
      // поделился контактом
      if (u.message.contact && u.message.contact.phone_number) {
        const phone = u.message.contact.phone_number;
        let verifiedSite = false;
        try {
          const sess = await sget(`bot_sessions?chat_id=eq.${eid(chatId)}&select=state`);
          const verifyToken = sess[0]?.state?.verify_token;
          if (verifyToken) {
            const ph = norm(phone);
            const vrows = await sget(`site_verifications?token=eq.${encodeURIComponent(verifyToken)}&select=phone,verified,expires_at`);
            const v = vrows[0];
            if (v && !v.verified && new Date(v.expires_at) > new Date()) {
              // антифрод: контакт должен быть СВОИМ (user_id == from.id) и не бот-аккаунт
              const sharedOwn = String(u.message.contact.user_id || "") === String(u.message.from?.id || "");
              if (u.message.from?.is_bot || !sharedOwn) {
                await alertImpersonation(u.message.from, u.message.contact.phone_number, "регистрация на сайте");
                await tg("sendMessage", { chat_id: chatId, text: "Поделитесь СВОИМ контактом кнопкой ниже — пересланный чужой номер не подходит для регистрации.", reply_markup: { keyboard: [[{ text: "Поделиться номером", request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } });
                return res.status(200).send("ok");
              }
              if (ph && ph === norm(v.phone)) {
                await spatch(`site_verifications?token=eq.${encodeURIComponent(verifyToken)}`, { verified: true, chat_id: String(chatId), tg_username: u.message.from?.username || null });
                try { await supsert("bot_sessions", { chat_id: String(chatId), state: {}, updated_at: new Date().toISOString() }); } catch {}
                await verifiedGoSetPassword(chatId, verifyToken);
                verifiedSite = true;
              } else {
                await tg("sendMessage", { chat_id: chatId, text: "Номер не совпадает с тем, что вы указали при регистрации. Попробуйте снова.", reply_markup: { remove_keyboard: true } });
                return res.status(200).send("ok");
              }
            }
          }
        } catch (e) { console.error("site verify contact error", e); }
        if (!verifiedSite) {
          // АНТИФРОД: привязка к аккаунту клиента — ТОЛЬКО по СВОЕМУ контакту (request_contact),
          // а не по пересланной чужой карточке. Иначе любой, переслав контакт клиента, войдёт в его аккаунт.
          const sharedOwn = String(u.message.contact.user_id || "") === String(u.message.from?.id || "");
          if (u.message.from?.is_bot || !sharedOwn) {
            await alertImpersonation(u.message.from, u.message.contact.phone_number, "вход в бота");
            await tg("sendMessage", { chat_id: chatId, text: "Поделитесь СВОИМ контактом кнопкой ниже. Пересланный чужой номер для входа не подходит.", reply_markup: { keyboard: [[{ text: "📱 Поделиться номером", request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } });
            return res.status(200).send("ok");
          }
          // директория контактов бота — чтобы владелец мог ПРИВЯЗАТЬ клиента вручную, если авто-match не сработал
          try { await supsert("bot_sessions", { chat_id: String(chatId), phone: String(phone), tg_name: fromName || "", tg_username: u.message.from?.username || "", updated_at: new Date().toISOString() }); } catch {}
          // CRM-карточка: создаётся/обновляется по Telegram ID (повторный /start дубль не создаёт).
          // Если таблиц CRM ещё нет — crm = null, и работает прежняя логика с прежними уведомлениями.
          const matches = await customersByPhone(phone);
          const reg = await registerTelegramContact(u.message.from, phone, matches, { dedupKey });
          const crmOn = !!reg?.crm;
          const c = await linkByPhone(phone, chatId, fromName, u.message.from?.username, { quiet: crmOn, matches });
          const L = T[await getLang(chatId, c)] || T.ru;
          // клавиатуру «Поделиться номером» заменяем на постоянные кнопки клиента
          if (c) { await setLang(chatId, await getLang(chatId, null), c); await tg("sendMessage", { chat_id: chatId, text: L.found(c.name), reply_markup: clientKb(L) }); await clientMenu(chatId, c, L); }
          else if (crmOn) await tg("sendMessage", { chat_id: chatId, text: matches.length > 1 ? L2(L).review : L2(L).lead, reply_markup: { remove_keyboard: true } });
          else await tg("sendMessage", { chat_id: chatId, text: L.notFound, reply_markup: { remove_keyboard: true } });
          // город — добровольно и только один раз (если ещё не указан)
          if (crmOn && !reg.crm.city && !reg.crm.geo_source) await askCity(chatId, L);
        }
        return res.status(200).send("ok");
      }
      const raw = (u.message.text || "").trim();
      const text = raw.toLowerCase();
      const existing = await findByChat(chatId);
      if (text === "/lang") { await askLang(chatId); return res.status(200).send("ok"); }
      // /start phone — из кабинета на сайте: подтвердить новый номер. Нужна только
      // кнопка «Поделиться номером»: свой контакт бот запишет в bot_sessions.phone,
      // и сайт отправит код смены номера в этот чат (api/client/phone-code.js).
      if (text === "/start phone") {
        const Lp = T[await getLang(chatId, existing)] || T.ru;
        const подсказка = { ru: "Чтобы подтвердить номер для кабинета на сайте, нажмите кнопку ниже.", uz: "Saytdagi kabinet uchun raqamni tasdiqlash — quyidagi tugmani bosing.", en: "To confirm the number for your account on the website, tap the button below." };
        await tg("sendMessage", { chat_id: chatId, text: подсказка[Object.keys(T).find(k => T[k] === Lp)] || подсказка.ru, reply_markup: { keyboard: [[{ text: Lp.share, request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } });
        return res.status(200).send("ok");
      }
      // /start verify_TOKEN — верификация номера при регистрации на сайте
      const verifyMatch = raw.match(/^\/start verify_([a-f0-9]{48})$/i);
      if (verifyMatch) {
        const token = verifyMatch[1].toLowerCase();
        const vrows = await sget(`site_verifications?token=eq.${encodeURIComponent(token)}&select=phone,verified,expires_at`);
        const v = vrows[0];
        if (!v || new Date(v.expires_at) < new Date()) {
          await tg("sendMessage", { chat_id: chatId, text: "Ссылка недействительна или истекла. Вернитесь на сайт и начните регистрацию заново." });
          return res.status(200).send("ok");
        }
        if (v.verified) {
          await verifiedGoSetPassword(chatId, token);
          return res.status(200).send("ok");
        }
        try { await supsert("bot_sessions", { chat_id: String(chatId), state: { verify_token: token }, updated_at: new Date().toISOString() }); } catch {}
        await tg("sendMessage", { chat_id: chatId, text: "Для подтверждения регистрации на generalmodern.uz нажмите кнопку ниже и поделитесь номером телефона.", reply_markup: { keyboard: [[{ text: "Поделиться номером", request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } });
        return res.status(200).send("ok");
      }
      // /start wait_<КОД> — «Сообщить, когда появится» со страницы товара.
      // Работает и для тех, кто ещё не регистрировался: храним только номер
      // этого чата, сам клиент его и открыл. Сверяем по raw: код товара
      // в верхнем регистре, а text уже приведён к нижнему.
      const мОжид = raw.match(/^\/start(?:@\w+)?\s+(wait_[A-Za-z]{1,6}-\d{1,6})$/);
      if (мОжид) {
        const { ждать, разобратьПараметр, текстВНаличии } = await import("./lib/stockwait.js");
        let lang = await getLang(chatId, existing);
        if (!existing && lang === "ru" && /^uz/i.test(u.message.from?.language_code || "")) lang = "uz";
        if (lang !== "uz") lang = "ru";
        const р = await ждать({ chatId, код: разобратьПараметр(мОжид[1]), source: "site", lang });
        const имя = р.товар ? `${р.товар.name} (${р.товар.code})` : "";
        const Т = lang === "uz"
          ? { есть: `✅ ${имя} hozir sotuvda bor!`, уже: `Siz allaqachon ${имя} ni kutyapsiz. Kelishi bilan yozaman.`, ок: `🔔 Yaxshi! ${имя} omborga kelishi bilan shu yerga yozaman. Boshqa hech narsa yubormayman.`, нет: "Bunday mahsulot topilmadi. Katalog: " + PUBLIC_URL, сбой: "Hozircha bu imkoniyat ishlamayapti. Bizga yozing — qo‘lda xabar beramiz.", отказ: "Kutmaslik" }
          : { есть: `✅ ${имя} уже есть в наличии!`, уже: `Вы уже ждёте ${имя}. Как только появится — напишу.`, ок: `🔔 Хорошо! Как только ${имя} снова будет на складе, я напишу сюда. Больше ничего присылать не буду.`, нет: "Такого товара не нашёл. Каталог: " + PUBLIC_URL, сбой: "Сейчас подписка недоступна. Напишите нам — сообщим вручную.", отказ: "Не ждать" };
        if (р.ок && р.вНаличии) {
          const { кнопки } = текстВНаличии(р.товар, { lang, сайт: PUBLIC_URL });
          await tg("sendMessage", { chat_id: chatId, text: Т.есть, reply_markup: { inline_keyboard: кнопки } });
        } else if (р.ок && р.уже) {
          await tg("sendMessage", { chat_id: chatId, text: Т.уже });
        } else if (р.ок) {
          await tg("sendMessage", {
            chat_id: chatId, text: Т.ок,
            ...(р.id ? { reply_markup: { inline_keyboard: [[{ text: Т.отказ, callback_data: `wt:no:${р.id}` }]] } } : {}),
          });
        } else {
          await tg("sendMessage", { chat_id: chatId, text: р.нетТовара ? Т.нет : Т.сбой });
        }
        return res.status(200).send("ok");
      }

      if (text === "/start" || !existing) {
        if (text === "/start") await sendIntro(chatId);   // показать логотип-анимацию при входе
        await askLang(chatId);
        return res.status(200).send("ok");
      }
      const L = T[await getLang(chatId, existing)] || T.ru;
      // нажатия нижней клавиатуры приходят обычным текстом — сверяем с подписями кнопок
      if (raw === L.bCat) { await sendCatalogLink(chatId, L); return res.status(200).send("ok"); }
      if (raw === L.bDebt) { await sendClientDebt(chatId, existing, L); return res.status(200).send("ok"); }
      if (raw === L.bInv) { await sendClientInvoices(chatId, existing, L); return res.status(200).send("ok"); }
      if (raw === CK.lang) { await askLang(chatId); return res.status(200).send("ok"); }
      await clientMenu(chatId, existing, L);
      return res.status(200).send("ok");
    }

    // --- кнопки ---
    if (u.callback_query) {
      const cq = u.callback_query, chatId = cq.message.chat.id, data = cq.data || "";
      await tg("answerCallbackQuery", { callback_query_id: cq.id });

      // ---------- кнопки ИИ-агентов: ✅ ✏️ ❌ 📅 ----------
      // Разбираются ТОЛЬКО у владельца. Карточки приходят лишь в его чат,
      // но callback можно подделать — поэтому проверяем и чат, и того,
      // кто нажал. Сам вебхук уже защищён секретом (выше по файлу).
      // Одобрение применяется, только если предложение ещё ждёт:
      // двойное нажатие безопасно и второй раз ничего не делает.
      if (data.startsWith("ag:")) {
        if (!isAdmin(chatId) || !isAdmin(cq.from?.id)) return res.status(200).send("ok");
        const [, действие, id] = data.split(":");
        if (!/^[0-9a-f-]{36}$/i.test(id || "")) return res.status(200).send("ok");

        const { решить, записатьРезультат, отправитьВКанал } = await import("./lib/agents/core.js");
        const { исполнить, итогСловами } = await import("./lib/agents/исполнение.js");
        const уже = "Это предложение уже решено — повторно ничего не сделано.";
        let ответ = null;
        let кнопки = null;

        if (действие === "ok") {
          const строка = await решить(id, "approved", { кто: "владелец (Telegram)", через: "telegram" });
          if (!строка) ответ = уже;
          else {
            const итог = await исполнить(строка).catch((e) => ({ ок: false, причина: e.message }));
            await записатьРезультат(id, итог).catch(() => {});
            ответ = "✅ Одобрено. " + итогСловами(итог);
            // Ушло в личку (тестовый режим) — сразу предлагаем отправить
            // этот же пост в канал, когда владелец посмотрит его.
            if (итог?.ок && /тестов/i.test(String(итог.что || ""))) {
              ответ += "\n\nПосмотрите посты выше. Если всё верно — отправьте их в канал:";
              кнопки = [[{ text: "📢 Отправить в канал", callback_data: `ag:ch:${id}` }]];
            }
          }
        } else if (действие === "ch") {
          const итог = await отправитьВКанал(id, { кто: "владелец (Telegram)" }).catch((e) => ({ ок: false, причина: e.message }));
          ответ = итог.ок
            ? `📢 Отправлено в канал ${итог.канал}: ${итог.успешно} из ${итог.всего}` + (итог.ошибки?.length ? `\nНе ушло: ${итог.ошибки.slice(0, 3).join("; ")}` : "")
            : итог.уже ? "Этот пост уже в канале — второй раз не отправляю." : "Не отправлено: " + String(итог.причина || "ошибка").slice(0, 200);
        } else if (действие === "no") {
          const строка = await решить(id, "rejected", { кто: "владелец (Telegram)", через: "telegram" });
          ответ = строка ? "❌ Отклонено. Ничего не опубликовано." : уже;
        } else if (действие === "later") {
          // Завтра в 10:00 по Ташкенту (UTC+5, перехода на летнее время нет).
          const т = new Date(Date.now() + 5 * 3600e3);
          const когда = Date.UTC(т.getUTCFullYear(), т.getUTCMonth(), т.getUTCDate() + 1, 10, 0) - 5 * 3600e3;
          const строка = await решить(id, "scheduled", { кто: "владелец (Telegram)", через: "telegram", когда });
          ответ = строка ? "📅 Запланировано на завтра, 10:00 по Ташкенту." : уже;
        } else if (действие === "ed") {
          // Править текст в переписке с ботом неудобно и ненадёжно — для
          // этого есть раздел в складе, где виден весь черновик.
          ответ = "✏️ Откройте в складе «ИИ-Агенты» → Согласования → «Изменить» у этого черновика. "
            + "Там можно поправить текст каждого товара и убрать лишние. Кнопки здесь потом одобрят уже исправленный вариант.\n"
            + PUBLIC_URL + "/admin#/agents";
        }
        if (!ответ) return res.status(200).send("ok");

        // Кнопки убираем после решения — чтобы не нажать второй раз.
        if (действие !== "ed") {
          try { await tg("editMessageReplyMarkup", { chat_id: chatId, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [] } }); } catch {}
        }
        await tg("sendMessage", {
          chat_id: chatId, text: ответ, disable_web_page_preview: true,
          ...(кнопки ? { reply_markup: { inline_keyboard: кнопки } } : {}),
        });
        return res.status(200).send("ok");
      }

      // «Не ждать» — отказ от «Сообщить, когда появится». Только своё
      // ожидание: номер чата стоит в условии записи (api/lib/stockwait.js).
      if (data.startsWith("wt:no:")) {
        const id = data.slice(6);
        const { неЖдать } = await import("./lib/stockwait.js");
        const снято = await неЖдать(id, chatId);
        const lang = (await getLang(chatId, await findByChat(chatId))) === "uz" ? "uz" : "ru";
        const ответ = lang === "uz"
          ? (снято ? "Xo‘p, endi kutmayman va yozmayman." : "Bu kutish allaqachon yopilgan.")
          : (снято ? "Хорошо, больше не жду и не напишу." : "Это ожидание уже закрыто.");
        try { await tg("editMessageReplyMarkup", { chat_id: chatId, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [] } }); } catch {}
        await tg("sendMessage", { chat_id: chatId, text: ответ });
        return res.status(200).send("ok");
      }

      // город (необязательный вопрос после регистрации)
      if (data.startsWith("city:")) {
        const v = data.slice(5);
        const клиент = await findByChat(chatId);
        const L = T[await getLang(chatId, клиент)] || T.ru, M = L2(L);
        if (v === "skip") { try { await tg("deleteMessage", { chat_id: chatId, message_id: cq.message.message_id }); } catch {} return res.status(200).send("ok"); }
        if (v === "other") { ждёмГород.set(String(chatId), Date.now() + 10 * 60e3); await tg("sendMessage", { chat_id: chatId, text: M.typeCity }); return res.status(200).send("ok"); }
        if (v === "geo") {
          await tg("sendMessage", { chat_id: chatId, text: M.geoKb, reply_markup: { keyboard: [[{ text: M.sendGeo, request_location: true }], [{ text: M.cancel }]], resize_keyboard: true, one_time_keyboard: true } });
          return res.status(200).send("ok");
        }
        const known = cityByName(v);           // только из нашего списка кнопок
        if (known) {
          await setTelegramGeo(cq.from, { ...known, geo_source: "user_city", geo_accuracy: "city" }, { dedupKey: u.update_id != null ? "tg:" + u.update_id : null });
          try { await tg("editMessageText", { chat_id: chatId, message_id: cq.message.message_id, text: M.thanks(`${known.city}, ${known.country}`) }); } catch {}
        }
        return res.status(200).send("ok");
      }

      // выбор языка
      if (data.startsWith("lang:")) {
        // язык берём только из известного списка — значение приходит из callback_data
        const lang = T[data.slice(5)] ? data.slice(5) : "ru";
        const c = await findByChat(chatId);
        await setLang(chatId, lang, c);
        const L = T[lang];
        if (c) {
          // постоянные кнопки внизу — на выбранном языке
          await tg("sendMessage", { chat_id: chatId, text: L.menu(c.name), reply_markup: clientKb(L) });
          await clientMenu(chatId, c, L);
        } else await askContact(chatId, L);
        return res.status(200).send("ok");
      }

      // подтверждение / отказ по заказу (после того как владелец проставил цены)
      if (data.startsWith("ocf:") || data.startsWith("ocd:")) {
        const sid = data.slice(4);
        const sale = (await sget(`sales?id=eq.${encodeURIComponent(sid)}&select=*`))[0];
        if (!sale) { await tg("sendMessage", { chat_id: chatId, text: "Заказ не найден." }); return res.status(200).send("ok"); }
        let owns = String(sale.order_from?.chat_id || "") === String(chatId);
        // подтвердить может ЛЮБОЙ привязанный к клиенту Telegram-аккаунт (несколько номеров клиента)
        if (!owns && sale.customer_id) {
          const cu = (await sget(`customers?id=eq.${eid(sale.customer_id)}&select=tg_chat_id,tg_chat_ids`))[0];
          const ids = Array.isArray(cu?.tg_chat_ids) ? cu.tg_chat_ids.map(String) : [];
          owns = String(cu?.tg_chat_id || "") === String(chatId) || ids.includes(String(chatId));
        }
        if (!owns) { await tg("sendMessage", { chat_id: chatId, text: "Этот заказ не привязан к вам." }); return res.status(200).send("ok"); }
        const confirm = data.startsWith("ocf:");

        // Кнопки живут в переписке вечно, и нажать их можно когда угодно.
        // Отвечать ими имеет смысл только пока мы ждём ответа по цене.
        // Без этой проверки нажатие по старому сообщению ОТКАТЫВАЛО уже
        // оформленную накладную обратно в «подтверждён»: заказ снова
        // всплывал в «Заказах», а товар был уже списан — повторное
        // оформление списало бы его второй раз.
        if (sale.status !== "pending_confirm") {
          const что = sale.status === "final" ? "Этот заказ уже оформлен — накладная у вас."
            : sale.status === "confirmed" ? "Вы уже подтвердили этот заказ, спасибо."
              : sale.status === "canceled" ? "Этот заказ отменён."
                : "Мы ещё считаем цену по этому заказу — дождитесь нового сообщения.";
          await tg("sendMessage", { chat_id: chatId, text: что });
          return res.status(200).send("ok");
        }

        await spatch(`sales?id=eq.${encodeURIComponent(sid)}`, { status: confirm ? "confirmed" : "order" });
        await tg("sendMessage", { chat_id: chatId, text: confirm ? "✅ Заказ подтверждён. Спасибо — готовим накладную." : "Заказ отклонён. Менеджер свяжется с вами." });
        // владельцу — КТО и КАКОЙ клиент подтвердил/отменил
        const custName = sale.customer_id ? ((await sget(`customers?id=eq.${eid(sale.customer_id)}&select=name`))[0]?.name || "Клиент") : (sale.order_from?.name || "Клиент");
        const who = ([cq.from?.first_name, cq.from?.last_name].filter(Boolean).join(" ") || "—") + (cq.from?.username ? " (@" + cq.from.username + ")" : "");
        const nPos = (sale.items || []).length;
        await notifyAdmin(confirm
          ? `✅ Заказ ПОДТВЕРЖДЁН\nЗаказ № ${номер(sale)}\nКлиент: ${custName}\nПодтвердил: ${who}\nПозиций: ${nPos}`
          : `❌ Заказ ОТМЕНЁН клиентом\nЗаказ № ${номер(sale)}\nКлиент: ${custName}\nОтменил: ${who}\nПозиций: ${nPos}`);
        return res.status(200).send("ok");
      }

      if (isAdmin(chatId)) {
        if (data === "a_cat") await tg("sendMessage", { chat_id: chatId, text: `🌐 ${PUBLIC_URL}/catalog` });
        else if (data === "a_clients") await adminClients(chatId);
        else if (data === "a_debts") await adminDebts(chatId);
        else if (data === "a_remind") { adminRemindDebtors(chatId); } // рассылка — без await, чтобы вебхук не таймаутил
        else if (data.startsWith("paym:")) {
          // выбран способ оплаты → теперь записываем саму оплату.
          // Способ берём только из известного списка: значение приходит из callback_data.
          const raw = data.slice(5);
          const method = PAY_METHODS.some(m => m.value === raw) ? raw : null;
          const sess = await sget(`bot_sessions?chat_id=eq.${encodeURIComponent(chatId)}&select=state`);
          const pp = sess[0]?.state?.pending_payment;
          if (!pp || !(Number(pp.amount) > 0) || !pp.cust_id) {
            await tg("sendMessage", { chat_id: chatId, text: "Оплата устарела — введите заново «Имя сумма»." });
            return res.status(200).send("ok");
          }
          const cust = (await sget(`customers?id=eq.${encodeURIComponent(pp.cust_id)}&select=id,name,opening_debt`))[0];
          if (!cust) { await tg("sendMessage", { chat_id: chatId, text: "Клиент не найден." }); return res.status(200).send("ok"); }
          await recordPayment(chatId, cust, Number(pp.amount), pp.currency || "som", method);
          try { await supsert("bot_sessions", { chat_id: String(chatId), state: {}, updated_at: new Date().toISOString() }); } catch {}
        }
        else if (data === "a_pays") await adminPayments(chatId);
        else if (data === "a_stock") await adminStock(chatId);
        else if (data === "a_totals") await adminTotals(chatId);
        else if (data === "a_guide") await adminGuideMenu(chatId);
        else if (data.startsWith("guide:")) {
          const [, who, lang] = data.split(":");
          if (who === "all") adminSendGuide(chatId, who, lang);   // рассылка — без await
          else await adminSendGuide(chatId, who, lang);
        }
        else if (data === "a_acts") await adminActs(chatId);
        else if (data === "act_all") { adminActAll(chatId); } // длинная рассылка — без await, чтобы вебхук не таймаутил
        else if (data.startsWith("act:")) await sendActTo(chatId, data.slice(4));
        else if (data.startsWith("cust:")) await adminClientCard(chatId, data.slice(5));
        else if (data.startsWith("ainv:")) await sendPDFto(chatId, data.slice(5));
        else if (data.startsWith("paysel:")) {
          // выбор клиента для оплаты, когда имя подходило нескольким
          const custId = data.slice(7);
          const sess = await sget(`bot_sessions?chat_id=eq.${eid(chatId)}&select=state`);
          const pp = sess[0]?.state?.pending_payment;
          if (!pp || !(Number(pp.amount) > 0)) { await tg("sendMessage", { chat_id: chatId, text: "Оплата устарела — введите заново «Имя сумма»." }); return res.status(200).send("ok"); }
          const cust = (await sget(`customers?id=eq.${encodeURIComponent(custId)}&select=id,name,opening_debt`))[0];
          if (!cust) { await tg("sendMessage", { chat_id: chatId, text: "Клиент не найден." }); return res.status(200).send("ok"); }
          await askPayMethod(chatId, cust, Number(pp.amount), pp.currency || "som");
        }
        return res.status(200).send("ok");
      }

      const c = await findByChat(chatId);
      const L = T[await getLang(chatId, c)] || T.ru;
      if (!c) { await askLang(chatId); return res.status(200).send("ok"); }
      if (data === "cat") await sendCatalogLink(chatId, L);
      else if (data === "debt") await sendClientDebt(chatId, c, L);
      else if (data === "inv") await sendClientInvoices(chatId, c, L);
      else if (data.startsWith("inv:")) {
        const invId = data.slice(4);
        if (!okId(invId)) return res.status(200).send("ok");
        // Данные кнопки можно подделать — отдаём PDF только своей оформленной накладной.
        const sale = (await sget(`sales?id=eq.${eid(invId)}&select=id,date,status,customer_id`))[0];
        if (!своя(sale, c)) return res.status(200).send("ok");
        await sendPDFto(chatId, invId, L.invCap(dt(sale.date)));
      }
      return res.status(200).send("ok");
    }
    return res.status(200).send("ok");
  } catch (e) { console.error("bot error", e); return res.status(200).send("ok"); }
}
