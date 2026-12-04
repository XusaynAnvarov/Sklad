// Fetch-хелперы для публичного сайта (JWT клиента)
const BASE = "/api";

function getToken() { return localStorage.getItem("gm_client_token"); }
export function saveToken(t) { localStorage.setItem("gm_client_token", t); }
export function clearToken() { localStorage.removeItem("gm_client_token"); }
export function isLoggedIn() { return !!getToken(); }

// постоянный идентификатор устройства — код из Telegram спрашиваем только с нового устройства
export function getDeviceId() {
  let d = localStorage.getItem("gm_device_id");
  if (!d) {
    d = (self.crypto && crypto.randomUUID) ? crypto.randomUUID() : (Date.now().toString(36) + Math.random().toString(36).slice(2));
    localStorage.setItem("gm_device_id", d);
  }
  return d;
}

export async function req(method, path, body) {
  const token = getToken();
  const headers = { "Content-Type": "application/json" };
  if (token) headers["Authorization"] = "Bearer " + token;
  const r = await fetch(BASE + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (r.status === 204) return null;
  const json = await r.json().catch(() => null);
  if (!r.ok) { const e = new Error((json && json.error) || r.statusText); e.data = json; e.status = r.status; throw e; }
  return json;
}

export const api = {
  // каталог
  catalog: () => req("GET", "/catalog"),

  // видео (только для вошедших клиентов)
  videos: () => req("GET", "/videos"),
  videoUrl: (id) => req("GET", `/video-url?id=${encodeURIComponent(id)}`),

  // верификация и регистрация
  verifyStart: (phone) => req("POST", "/client/verify-start", { phone }),
  verifyStatus: (token) => req("GET", `/client/verify-status?token=${encodeURIComponent(token)}`),
  register: (verif_token, password) => req("POST", "/client/register", { verif_token, password }),
  // вход: шаг 1 — код в Telegram (только с нового устройства), шаг 2 — код + пароль
  loginStart: (phone) => req("POST", "/client/login-start", { phone, device_id: getDeviceId() }),
  login: (phone, code, password) => req("POST", "/client/login", { phone, code, password, device_id: getDeviceId() }),

  // кабинет
  cabinet: () => req("GET", "/client/cabinet"),
  ask: (text, product_id) => req("POST", "/client/ask", { text, product_id }),
  me: () => req("GET", "/client/me"),
  orders: () => req("GET", "/client/orders"),
  invoices: () => req("GET", "/client/invoices"),
  payments: () => req("GET", "/client/payments"),
  invoicePdfUrl: (id) => BASE + `/client/invoice-pdf?id=${encodeURIComponent(id)}`,

  // профиль
  updateProfile: (data) => req("POST", "/client/update-profile", data),
  phoneCode: (phone) => req("POST", "/client/phone-code", { phone }),
  favorites: () => req("GET", "/client/favorites"),
  favorite: (product_id, on) => req("POST", "/client/favorites", { product_id, on: !!on }),
  favoritesMerge: (ids) => req("POST", "/client/favorites", { merge: ids }),
  changePassword: (current, newPass) => req("POST", "/client/change-password", { current, new: newPass }),

  // заказ
  // idem — ключ попытки (см. js/site/idem.js): повтор с тем же ключом не создаёт второй заказ
  placeOrder: (items, idem) => req("POST", "/site-order", idem ? { items, idem } : { items }),

  // Excel в браузере (client-side)
  exportInvoiceExcel: null, // реализован в cabinet.js
};
