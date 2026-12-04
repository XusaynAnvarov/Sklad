// ========================================================================
//  Приём заказа из Telegram Mini App (каталог-корзина).
//  Публичный эндпоинт, но подлинность гарантируется подписью initData
//  (HMAC-SHA256 ключом из CLIENT_BOT_TOKEN). Создаёт «заказ» в sales
//  (status='order'), пишет клиенту подтверждение и уведомляет владельца.
//  ENV: CLIENT_BOT_TOKEN, TELEGRAM_BOT_TOKEN, ADMIN_CHAT_ID, SUPABASE_*
// ========================================================================
import { sget, sinsert, spatch } from "./lib/supa.js";
import { verifyInitData } from "./lib/tg.js";
import { слить, описание } from "./lib/mergeorder.js";
// Номер заказа: order_no из базы (если миграция применена), иначе короткий номер из id.
import { номер } from "./lib/orderno.js";
import { выбор } from "./lib/schemacaps.js";
// Повторная отправка того же заказа (двойной тап, обрыв связи) не создаёт второй.
import { ключКлиента, собратьКлюч, занять, завершить, освободить } from "./lib/idem.js";

const CLIENT_TOKEN = process.env.CLIENT_BOT_TOKEN;
const ADMIN_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const ADMIN_CHAT = process.env.ADMIN_CHAT_ID;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const OK_MSG = {
  ru: "📦 Заказ принят и передан менеджеру на проверку.\nКогда накладная будет готова, мы пришлём уведомление.",
  uz: "📦 Buyurtma qabul qilindi va menejerga tekshirish uchun yuborildi.\nNakladnoy tayyor bo‘lganda xabar beramiz.",
  en: "📦 Order received and passed to a manager for review.\nWe will notify you when the invoice is ready.",
};

async function tgSend(token, chatId, text) {
  if (!token || !chatId) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: String(chatId), text }),
    });
  } catch {}
}

async function clientLang(chatId, customer) {
  if (customer?.tg_lang) return customer.tg_lang;
  try { const s = await sget(`bot_sessions?chat_id=eq.${encodeURIComponent(chatId)}&select=lang`); if (s[0]?.lang) return s[0].lang; } catch {}
  return "ru";
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Только POST" });
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  const { initData, items } = body || {};

  const user = verifyInitData(initData, CLIENT_TOKEN);
  if (!user || !user.id) return res.status(401).json({ error: "Не удалось подтвердить Telegram" });

  if (!Array.isArray(items) || !items.length) return res.status(400).json({ error: "Пустой заказ" });
  // валидируем и нормализуем позиции
  const want = new Map();
  for (const it of items) {
    const id = String(it.id || "");
    const qty = Math.max(1, Math.min(100000, Math.floor(Number(it.qty) || 0)));
    if (UUID.test(id) && qty > 0) want.set(id, qty);
  }
  if (!want.size) return res.status(400).json({ error: "Нет валидных товаров" });

  // Ключ повтора. Берём из запроса (idem), но в хранилище он попадает только
  // вместе с id пользователя ИЗ ПРОВЕРЕННОГО initData и с отпечатком корзины:
  // чужой ключ другому клиенту ничего не даст. Не прислал — запасной ключ
  // из пользователя и корзины на 30 секунд.
  const от = ключКлиента(body && body.idem);
  if (от.плохой) return res.status(400).json({ error: "Неверный ключ повтора" });
  const { ключ: ключПовтора, мс } = собратьКлюч({ область: "tg-order", пользователь: user.id, ключКлиента: от.ключ || null, позиции: want });
  const занято = занять(ключПовтора, мс);
  if (!занято.новый) {
    // Уже было: отдаём тот же ответ и НЕ трогаем заказ.
    if (занято.результат) return res.status(200).json(занято.результат);
    return res.status(409).json({ error: "Заказ уже отправляется, подождите несколько секунд." });
  }
  let готово = false;   // ответ сохранён — ключ освобождать нельзя

  try {
    // подтверждаем, что товары существуют И в наличии (нет в наличии — заказать нельзя)
    const ids = [...want.keys()];
    const prods = await sget(`products?id=in.(${ids.join(",")})&select=id,name,stock_qty,status_override`);
    const inStock = (p) => p.status_override === "in_stock" || (p.status_override !== "on_order" && Number(p.stock_qty) > 0);
    const valid = new Set(prods.filter(inStock).map(p => String(p.id)));
    const saleItems = [...want.entries()]
      .filter(([id]) => valid.has(id))
      .map(([id, qty]) => ({ product_id: id, qty, unit_price: 0, currency: "som", paid: false }));
    if (!saleItems.length) return res.status(400).json({ error: "Выбранных товаров нет в наличии" });
    // Что не прошло: товар успели разобрать, пока клиент собирал корзину.
    // Раньше такие позиции пропадали молча — приложение теперь о них скажет.
    const пропущены = [...want.keys()]
      .filter(id => !valid.has(id))
      .map(id => (prods.find(p => String(p.id) === id) || {}).name)
      .filter(Boolean);

    const customer = (await sget(`customers?tg_chat_id=eq.${encodeURIComponent(user.id)}&select=id,name,tg_lang`))[0] || null;
    const tgName = [user.first_name, user.last_name].filter(Boolean).join(" ") || (user.username ? "@" + user.username : "Гость");

    // Если у клиента УЖЕ есть заказ, которому ещё не проставили цену
    // (status=order), — ДОПИСЫВАЕМ товары в него, а не плодим дубликаты.
    // Именно дописываем: раньше здесь список ЗАМЕНЯЛСЯ, и первый заказ
    // терял содержимое — клиент видел, что его заказ исчез.
    // Заказ, которому цену уже дали, не трогаем: он уйдёт отдельной строкой.
    // Дописываем и в заказ, которому цены УЖЕ выставлены: клиент, увидев
    // цены, часто добавляет ещё. У новых товаров цены нет, поэтому такой
    // заказ возвращается владельцу на расчёт — иначе клиент подтвердил бы
    // заказ, где половина позиций стоит ноль.
    // Подтверждённый заказ уже собирают — в него не дописываем, он уйдёт
    // отдельной строкой.
    const ОТКРЫТЫЕ = "(order,pending_confirm)";
    let existing = null;
    // order_no читаем, только если миграция номеров уже применена.
    const поляЗаказа = await выбор("sales", "id,items,status", "order_no");
    try {
      let ex = [];
      if (customer?.id) ex = await sget(`sales?customer_id=eq.${customer.id}&status=in.${ОТКРЫТЫЕ}&select=${поляЗаказа}&order=date.desc&limit=1`);
      else { const all = await sget(`sales?status=in.${ОТКРЫТЫЕ}&select=${поляЗаказа},order_from&order=date.desc&limit=30`); ex = (all || []).filter(r => String(r.order_from?.chat_id || "") === String(user.id)).slice(0, 1); }
      existing = ex[0] || null;
    } catch {}
    const existingId = existing?.id || null;
    const былиЦены = existing?.status === "pending_confirm";
    let добавлено = [];
    let заказДляНомера = existing;   // строка заказа — из неё берём номер для уведомления
    if (existingId) {
      const слитые = слить(existing.items, saleItems);
      добавлено = описание(existing.items, слитые, Object.fromEntries(prods.map(p => [String(p.id), p.name])));
      const правка = { items: слитые, date: new Date().toISOString() };
      if (былиЦены) правка.status = "order";      // новым товарам нужна цена
      await spatch(`sales?id=eq.${encodeURIComponent(existingId)}`, правка);
    } else {
      // sinsert, а не supsert: нужна созданная строка, чтобы назвать владельцу номер
      // заказа. order_no клиент не передаёт и код не пишет — его выдаёт база.
      const создано = await sinsert("sales", {
        customer_id: customer?.id || null,
        status: "order", source: "bot",
        date: new Date().toISOString(), currency: "som",
        items: saleItems,
        order_from: customer ? null : { chat_id: String(user.id), name: tgName, username: user.username || null },
      });
      заказДляНомера = Array.isArray(создано) ? создано[0] : создано;
    }

    // Заказ записан. Ответ запоминаем сразу, до уведомлений: если что-то
    // упадёт дальше, повтор получит этот же ответ, а не создаст второй заказ.
    const ответ = { ok: true, merged: !!existingId, repriced: !!былиЦены, skipped: пропущены };
    готово = завершить(ключПовтора, ответ, занято.метка);

    // подтверждение клиенту (на его языке) + уведомление владельцу
    const lang = await clientLang(user.id, customer);
    await tgSend(CLIENT_TOKEN, user.id, OK_MSG[lang] || OK_MSG.ru);
    const шапка = !existingId ? "🛒 Новый заказ из бота"
      : былиЦены ? "➕ Клиент ДОПОЛНИЛ заказ — нужна цена на новое (из бота)"
        : "➕ Клиент ДОПОЛНИЛ заказ (из бота)";
    const хвост = existingId
      ? (добавлено.length ? "\n" + добавлено.join("\n") : "\nБез изменений")
      : `\nПозиций: ${saleItems.length}`;
    const номерЗаказа = заказДляНомера ? номер(заказДляНомера) : "";
    const строкаНомера = номерЗаказа ? `Заказ № ${номерЗаказа}\n` : "";
    await tgSend(ADMIN_TOKEN, ADMIN_CHAT, `${шапка}\n${строкаНомера}От: ${customer?.name || tgName}${customer ? "" : " (не привязан)"}${хвост}`);

    // repriced — заказ вернулся владельцу на расчёт: приложение скажет об
    // этом клиенту, чтобы он не ждал кнопку «Подтвердить», которой пока нет.
    return res.status(200).json(ответ);
  } catch (e) {
    return res.status(500).json({ error: "Ошибка сервера" });
  } finally {
    // Любой выход без записанного заказа (ошибка, «нет в наличии») снимает ключ — клиент сможет повторить.
    if (!готово) освободить(ключПовтора, занято.метка);
  }
}
