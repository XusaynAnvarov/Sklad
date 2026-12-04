// ========================================================================
//  КЛЮЧ ПОПЫТКИ ОТПРАВКИ ЗАКАЗА (сайт). Защита от дубля заказа.
//
//  Тот же механизм, что в мини-аппе (js/order/cart.js, ключОтправки()):
//  • ключ создаётся один раз на попытку и хранится в localStorage —
//    переживает перезагрузку страницы;
//  • при ошибке (нет связи, 409, 429, 503…) ключ остаётся прежним:
//    повторное нажатие «Отправить» — это та же попытка, сервер узнает её
//    и не создаст второй заказ;
//  • сбрасывается только после успешной отправки (сбросить()).
//  Формат — как требует сервер: ^[A-Za-z0-9_-]{8,64}$ (UUID подходит).
// ========================================================================
const ХРАНИЛИЩЕ = "gm_site_order_idem_v1";
const ФОРМАТ = /^[A-Za-z0-9_-]{8,64}$/;
let вПамяти = "";

function новый() {
  try {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") return globalThis.crypto.randomUUID();
    if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === "function") {
      const b = globalThis.crypto.getRandomValues(new Uint8Array(16));
      return Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
    }
  } catch {}
  // совсем старый браузер: время + случайное (для защиты от повтора достаточно)
  return "k" + Date.now().toString(36) + Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 12);
}

export function ключОтправки() {
  if (вПамяти && ФОРМАТ.test(вПамяти)) return вПамяти;
  try {
    const был = localStorage.getItem(ХРАНИЛИЩЕ);
    if (был && ФОРМАТ.test(был)) return (вПамяти = был);
  } catch {}
  вПамяти = новый();
  try { localStorage.setItem(ХРАНИЛИЩЕ, вПамяти); } catch {}
  return вПамяти;
}

// Заказ ушёл успешно — следующая отправка получит новый ключ.
export function сбросить() {
  вПамяти = "";
  try { localStorage.removeItem(ХРАНИЛИЩЕ); } catch {}
}

// Понятный клиенту текст ошибки. Если сервер прислал свой текст (e.data.error —
// 409 / 429 / 503 и др.), показываем его как есть; иначе — понятная фраза вместо
// «Failed to fetch» или английского statusText от nginx/Cloudflare.
export function текстОшибки(e, запасной) {
  if (e && e.data && typeof e.data.error === "string" && e.data.error) return e.data.error;
  if (e && !e.status) return "Нет связи. Проверьте интернет и нажмите «Отправить» ещё раз — заказ не потерян.";
  if (e && e.status === 429) return "Слишком много попыток. Подождите минуту и нажмите «Отправить» ещё раз.";
  if (e && e.status >= 500) return "Сервер сейчас недоступен. Повторите отправку через минуту — заказ не потерян.";
  return запасной;
}
