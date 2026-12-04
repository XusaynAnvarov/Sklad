// ========================================================================
//  ЗОНД СХЕМЫ.   node _tools/tests/t-schemacaps.mjs
//
//  api/lib/schemacaps.js без живой базы: подменён globalThis.fetch (как в
//  t-fulfillment.mjs), sget идёт через него. Считаем вызовы, поэтому видно,
//  когда зонд спрашивает базу, а когда отвечает из памяти.
//  Время (5 минут) двигаем подменой Date.now. Ничего не пишется в базу.
// ========================================================================
process.env.SUPABASE_URL = "http://db.test";
process.env.SUPABASE_SERVICE_KEY = "k";
process.env.DB_MODE = "supabase";

const корень = new URL("../../", import.meta.url);
const { есть, выбор, убрать, сбросить } = await import(new URL("api/lib/schemacaps.js", корень));

let плохо = 0;
const ok = (имя, условие) => { if (условие) console.log("✅", имя); else { console.log("❌", имя); плохо++; } };

// ---------------- подмена базы ----------------
let вызовы = [];
let поведение = () => ({ ok: true, status: 200, text: async () => "[]", json: async () => [] });
const настоящийFetch = globalThis.fetch;
globalThis.fetch = (url) => { вызовы.push(String(url)); return Promise.resolve(поведение(String(url))); };
const нет42703 = () => ({ ok: false, status: 400, text: async () => '{"code":"42703","message":"column sales.order_no does not exist"}' });
const всегдаЕсть = () => ({ ok: true, status: 200, text: async () => "[]", json: async () => [] });

// «Миграция применена»: колонка order_no есть, a nope_col — нет.
const сКолонкой = (url) => (url.includes("select=order_no") ? всегдаЕсть() : url.includes("select=nope_col") ? нет42703() : всегдаЕсть());
const без = (url) => (url.includes("select=order_no") ? нет42703() : всегдаЕсть());

const чисто = () => { сбросить(); вызовы = []; };

// ---------------- 1. ответы базы ----------------
чисто(); поведение = нет42703;
ok("42703 / does not exist → false", await есть("sales", "order_no") === false);
ok("зонд ходил за колонкой одним запросом", вызовы.length === 1 && вызовы[0] === "http://db.test/rest/v1/sales?select=order_no&limit=1");

чисто(); поведение = всегдаЕсть;
ok("успешный ответ → true", await есть("sales", "order_no") === true);

чисто(); поведение = () => ({ ok: false, status: 404, text: async () => '{"code":"PGRST205","message":"Could not find the table \'public.order_idem\' in the schema cache"}' });
ok("таблицы нет (PGRST205) → false", await есть("order_idem") === false);
ok("для таблицы спрашивается select=*", вызовы[0].includes("order_idem?select=*&limit=1"));

чисто(); поведение = () => ({ ok: false, status: 503, text: async () => "upstream error" });
ok("5xx — «не знаем» → false (безопасно)", await есть("sales", "order_no") === false);
{
  // «Не знаем» помним полминуты, а не 5 минут: через минуту спросит снова.
  const было = Date.now;
  Date.now = () => было() + 60 * 1000;
  поведение = всегдаЕсть;
  ok("после сбоя через минуту зонд спрашивает снова и узнаёт true", await есть("sales", "order_no") === true && вызовы.length === 2);
  Date.now = было;
}

// ---------------- 2. выбор() ----------------
чисто(); поведение = без;
ok("выбор(): колонки нет — в select не попадает", await выбор("sales", "id,items,status", "order_no") === "id,items,status");
чисто(); поведение = сКолонкой;
ok("выбор(): колонка есть — добавляется", await выбор("sales", "id,items,status", "order_no") === "id,items,status,order_no");
чисто(); поведение = сКолонкой;
ok("выбор(): из двух допколонок берёт только существующую", await выбор("sales", "id", "order_no", "nope_col") === "id,order_no");

// ---------------- 3. таймаут ----------------
чисто(); поведение = null;
globalThis.fetch = (url) => { вызовы.push(String(url)); return new Promise(() => {}); };   // база не отвечает никогда
{
  const t0 = Date.now();
  const r = await есть("sales", "order_no");
  const мс = Date.now() - t0;
  ok("таймаут → false", r === false);
  ok(`зонд не ждёт дольше ~4 с (ждал ${мс} мс)`, мс >= 3500 && мс < 6000);
}
globalThis.fetch = (url) => { вызовы.push(String(url)); return Promise.resolve(поведение(String(url))); };

// ---------------- 4. память: 5 минут и сброс ----------------
чисто(); поведение = всегдаЕсть;
await есть("sales", "order_no"); await есть("sales", "order_no"); await есть("sales", "order_no");
ok("три вызова подряд — один запрос к базе", вызовы.length === 1);

{
  const было = Date.now;
  Date.now = () => было() + 4 * 60 * 1000;
  await есть("sales", "order_no");
  ok("через 4 минуты — всё ещё из памяти", вызовы.length === 1);
  Date.now = () => было() + 5 * 60 * 1000 + 1000;
  await есть("sales", "order_no");
  ok("через 5 минут с лишним — спрашивает заново", вызовы.length === 2);
  Date.now = было;
}

чисто(); поведение = всегдаЕсть;
await есть("sales", "order_no");
сбросить();
await есть("sales", "order_no");
ok("после сбросить() запрос делается заново", вызовы.length === 2);

// Параллельные вызовы не плодят запросов.
чисто(); поведение = всегдаЕсть;
await Promise.all([есть("sales", "order_no"), есть("sales", "order_no"), есть("sales", "order_no")]);
ok("три параллельных вызова — один запрос", вызовы.length === 1);

// Разные колонки помнятся отдельно.
чисто(); поведение = сКолонкой;
const [а, б] = await Promise.all([есть("sales", "order_no"), есть("sales", "nope_col")]);
ok("разные колонки не путаются: order_no=true, nope_col=false", а === true && б === false);

// ---------------- 5. небезопасные имена не уходят в адрес ----------------
чисто(); поведение = всегдаЕсть;
ok("имя с лишними символами → false без запроса", await есть("sales", "id;drop") === false && await есть("sa les") === false && вызовы.length === 0);

// ---------------- 6. убрать() ----------------
чисто(); поведение = без;
{
  const вход = { status: "order", order_no: 5 };
  const р = await убрать(вход, "sales.order_no");
  ok("убрать(): колонки нет — поле выброшено из копии", !("order_no" in р) && р.status === "order");
  ok("убрать(): исходный объект не тронут", вход.order_no === 5);
  const м = await убрать([{ a: 1, order_no: 1 }, { a: 2, order_no: 2 }], "sales.order_no");
  ok("убрать(): массив чистится целиком", м.length === 2 && м.every(o => !("order_no" in o)));
}
чисто(); поведение = сКолонкой;
{
  const вход = { status: "order", order_no: 5 };
  ok("убрать(): колонка есть — данные те же", (await убрать(вход, "sales.order_no")) === вход);
}
{
  let текст = "";
  try { await убрать({ a: 1 }, "order_no"); } catch (e) { текст = e.message; }
  ok("убрать(): имя без таблицы — ошибка, а не молчаливая потеря поля", /таблица\.колонка/.test(текст));
  let текст2 = "";
  try { await убрать({ a: 1 }, "a.b.c"); } catch (e) { текст2 = e.message; }
  ok("убрать(): три части в имени — ошибка", /таблица\.колонка/.test(текст2));
}

globalThis.fetch = настоящийFetch;
console.log(плохо ? `\nПровалено: ${плохо}` : "\nВсё в порядке.");
process.exit(плохо ? 1 : 0);
