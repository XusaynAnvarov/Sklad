// POST /api/site-order — заказ с сайта (source:"site")
// JWT клиента обязателен; unit_price:0 (владелец выставит цены в складе)
import { getValidClient } from "./lib/clientauth.js";
import { sget, sinsert, spatch, okId } from "./lib/supa.js";
import { слить, описание } from "./lib/mergeorder.js";
// Номер заказа: order_no из базы (если миграция применена), иначе короткий номер из id.
import { номер } from "./lib/orderno.js";
import { выбор } from "./lib/schemacaps.js";
// Повторная отправка того же заказа (двойной тап, обрыв связи) не создаёт второй.
import { ключКлиента, собратьКлюч, занять, завершить, освободить } from "./lib/idem.js";

// Не больше 20 заказов в час с одного клиента: каждый уходит владельцу
// в Telegram, и без предела им можно было бы засыпать чат.
const окно = new Map();
function можно(id) {
  const сейчас = Date.now();
  const было = (окно.get(id) || []).filter(t => сейчас - t < 3600e3);
  if (было.length >= 20) { окно.set(id, было); return false; }
  было.push(сейчас); окно.set(id, было);
  if (окно.size > 5000) окно.clear();
  return true;
}

// Товар — только настоящий UUID в виде СТРОКИ. Раньше хватало okId(), а он
// делает String(v), поэтому product_id: ["<uuid>"] (массив из одного элемента)
// проходил проверку и в sales.items уезжал сам массив.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function notifyAdmin(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.ADMIN_CHAT_ID;
  if (!token || !chatId) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
  } catch {}
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const client = await getValidClient(req);
  if (!client) return res.status(401).json({ error: "Не авторизован" });

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  const сырые = body?.items; // [{ product_id, qty }]
  if (!Array.isArray(сырые) || !сырые.length) return res.status(400).json({ error: "Корзина пуста" });
  if (сырые.length > 200) return res.status(400).json({ error: "Слишком много позиций в одном заказе" });
  // Только настоящие позиции: id в безопасном виде, количество — положительное
  // конечное число. Минус в заказе после расчёта превратился бы в «возврат».
  const items = сырые.filter(it => it && typeof it === "object");
  for (const it of items) {
    const q = Number(it.qty);
    if (typeof it.product_id !== "string" || !UUID.test(it.product_id)) return res.status(400).json({ error: "Неверный товар" });
    if (it.qty !== undefined && !(Number.isFinite(q) && q > 0 && q <= 100000)) return res.status(400).json({ error: "Неверное количество" });
  }
  if (!items.length) return res.status(400).json({ error: "Корзина пуста" });

  // Ключ повтора. Берём из запроса (idem), но в хранилище он попадает только
  // вместе с id аккаунта ИЗ ПРОВЕРЕННОГО токена и с отпечатком корзины: чужой
  // ключ другому клиенту ничего не даст. Не прислал — запасной ключ из
  // аккаунта и корзины на 5 секунд (подробности — в api/lib/idem.js).
  const от = ключКлиента(body && body.idem);
  if (от.плохой) return res.status(400).json({ error: "Неверный ключ повтора" });
  const { ключ: ключПовтора, мс, запасной, владелец } = собратьКлюч({
    область: "site-order", пользователь: client.sub, ключКлиента: от.ключ || null,
    позиции: items.map(it => [String(it.product_id), Number(it.qty) || 1]),
  });
  const занято = занять(ключПовтора, мс, владелец);
  if (!занято.новый) {
    // Места под ключ нет: отвечаем отказом, а не выбрасываем чужую обработку.
    if (занято.отказ === "пользователь") return res.status(429).json({ error: "Слишком много заказов подряд. Попробуйте позже." });
    if (занято.отказ) return res.status(503).json({ error: "Сервер сейчас перегружен. Повторите отправку через минуту." });
    // Запасной ключ (клиент idem не прислал): по нему «успех» НЕ повторяем.
    // Это может быть как двойной тап, так и осознанный второй такой же заказ —
    // отличить нельзя, а ответ 200 без нового заказа потерял бы его молча.
    // Честный ответ: «такой заказ только что ушёл»; корзина у клиента остаётся.
    if (запасной && занято.результат) return res.status(409).json({ error: "Такой же заказ только что отправлен — проверьте его в кабинете. Если нужен ещё один, повторите через несколько секунд." });
    // Ключ прислал клиент — это точно та же попытка: отдаём тот же ответ и НЕ трогаем заказ (и предел «20 в час» не тратим).
    if (занято.результат) return res.status(200).json(занято.результат);
    return res.status(409).json({ error: "Заказ уже отправляется, подождите несколько секунд." });
  }
  let готово = false;   // ответ сохранён — ключ освобождать нельзя

  if (client.customer_id && !можно(String(client.customer_id))) {
    освободить(ключПовтора, занято.метка);
    return res.status(429).json({ error: "Слишком много заказов подряд. Попробуйте позже." });
  }

  try {
    // проверяем наличие товаров
    const prodIds = [...new Set(items.map(i => String(i.product_id)))];
    const prods = await sget(`products?id=in.(${encodeURIComponent(prodIds.join(","))})&select=id,name,stock_qty`);
    const prodMap = Object.fromEntries(prods.map(p => [p.id, p]));

    // клиент может заказать любое количество (даже больше остатка); владелец увидит остаток при выставлении цен
    for (const it of items) {
      const p = prodMap[it.product_id];
      if (!p) return res.status(400).json({ error: "Товар не найден в каталоге" });
      if ((Number(p.stock_qty) || 0) <= 0) return res.status(400).json({ error: `Товар «${p.name}» отсутствует на складе` });
    }

    if (!client.customer_id || !okId(client.customer_id)) return res.status(400).json({ error: "Клиент не привязан к складу" });

    const saleItems = items.map(it => ({
      product_id: String(it.product_id),
      qty: Number(it.qty) || 1,
      unit_price: 0,
    }));

    // Если у клиента УЖЕ есть открытый заказ — ДОПИСЫВАЕМ товары в него,
    // иначе создаём новый. Раньше список тут ЗАМЕНЯЛСЯ, и первый заказ
    // терял содержимое.
    // Дописываем и в заказ с выставленными ценами: у новых товаров цены
    // нет, поэтому такой заказ возвращается владельцу на расчёт.
    let existing = null;
    try {
      // order_no читаем, только если миграция номеров уже применена.
      const поляЗаказа = await выбор("sales", "id,items,status", "order_no");
      const ex = await sget(`sales?status=in.(order,pending_confirm)&customer_id=eq.${encodeURIComponent(client.customer_id)}&select=${поляЗаказа}&order=date.desc&limit=1`);
      existing = ex[0] || null;
    } catch {}
    const existingId = existing?.id || null;
    const былиЦены = existing?.status === "pending_confirm";
    let добавлено = [];

    const SUPA = process.env.SUPABASE_URL;
    const KEY = process.env.SUPABASE_SERVICE_KEY;
    const H = { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json", Prefer: "return=representation" };
    let sale;
    if (existingId) {
      const слитые = слить(existing.items, saleItems);
      добавлено = описание(existing.items, слитые, Object.fromEntries(prods.map(p => [String(p.id), p.name])));
      let upd;
      try {
        upd = await spatch("sales?id=eq." + encodeURIComponent(existingId), былиЦены
          ? { items: слитые, date: new Date().toISOString(), status: "order" }   // новым товарам нужна цена
          : { items: слитые, date: new Date().toISOString() });
      } catch (e) {
        console.error("site-order patch error", e.message || e);
        return res.status(500).json({ error: "Не удалось обновить заказ" });
      }
      sale = Array.isArray(upd) ? upd[0] : upd;
      // spatch при совпадении НУЛЯ строк отвечает 200 и пустым массивом (заказ
      // успели закрыть или удалить между чтением и правкой). Это не запись:
      // успех не отдаём и ключ не занимаем (он освободится в finally),
      // чтобы клиент мог повторить — повтор создаст новый заказ.
      if (!sale?.id) {
        console.error("site-order patch: заказ не найден при правке", existingId);
        return res.status(409).json({ error: "Заказ только что изменился. Нажмите «Отправить» ещё раз — товары не потеряны." });
      }
    } else {
      let created;
      try {
        created = await sinsert("sales", {
          customer_id: client.customer_id,
          date: new Date().toISOString(), currency: "som",
          status: "order", source: "site",
          items: saleItems,
          order_from: { phone: client.phone, account_id: client.sub },
        });
      } catch (e) {
        console.error("site-order create error", e.message || e);
        return res.status(500).json({ error: "Не удалось создать заказ" });
      }
      sale = Array.isArray(created) ? created[0] : created;
    }

    // Заказ записан (вставка не бросила / правка вернула строку). Ответ
    // запоминаем сразу, до уведомления: повтор получит этот же ответ, а не
    // создаст второй заказ. У вставки sale может не быть: sinsert при 2xx с
    // нечитаемым телом отдаёт [] — строка в базе есть, и освобождать ключ нельзя
    // (повтор создал бы дубль).
    const ответ = { id: sale?.id || null, status: "order" };
    готово = завершить(ключПовтора, ответ, занято.метка);

    // уведомление владельцу
    const adminChatId = process.env.ADMIN_CHAT_ID;
    if (adminChatId) {
      const lines = existingId
        ? (добавлено.length ? добавлено : ["Без изменений"])
        : saleItems.map(it => { const p = prodMap[it.product_id]; return `• ${p?.name || it.product_id} × ${it.qty}`; });
      const шапка = !existingId ? "🛒 Новый заказ с сайта"
        : былиЦены ? "➕ Клиент ДОПОЛНИЛ заказ — нужна цена на новое (с сайта)"
          : "➕ Клиент ДОПОЛНИЛ заказ (с сайта)";
      // Строка заказа: после записи (там уже есть order_no), иначе та, что читали до правки.
      const номерЗаказа = номер(sale || existing || {});
      const строкаНомера = номерЗаказа ? `Заказ № ${номерЗаказа}\n` : "";
      const msg = `${шапка}\n${строкаНомера}\nКлиент: ${client.phone}\n\n${lines.join("\n")}`;
      try { await notifyAdmin(msg); } catch {}
    }

    return res.status(200).json(ответ);
  } catch (e) {
    console.error("site-order error", e);
    return res.status(500).json({ error: "Ошибка сервера" });
  } finally {
    // Любой выход без записанного заказа (ошибка, «нет в наличии») снимает ключ — клиент сможет повторить.
    if (!готово) освободить(ключПовтора, занято.метка);
  }
}
