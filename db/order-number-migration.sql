-- ========================================================================
--  СКВОЗНОЙ НОМЕР ЗАКАЗА (1050, 1051, …) — колонка sales.order_no.
--
--  Что делает. В таблице sales лежат и накладные, и заказы клиентов. Сейчас
--  номер для клиента — последние 6 символов id («1234AB»). Файл выдаёт
--  каждой строке человеческий сквозной номер, начиная с 1050:
--    • добавляет колонку order_no (bigint) и счётчик sales_order_no_seq;
--    • РАЗДАЁТ номера уже существующим строкам — и старым тоже (решение
--      владельца) — по порядку coalesce(created_at, date), затем по id;
--    • ставит счётчик на «максимум + 1» и делает его значением по
--      умолчанию: новые заказы получают номер от базы сами;
--    • уникальный индекс sales_order_no_uidx — два одинаковых номера
--      невозможны;
--    • триггер sales_no_keep: если у строки номер уже есть, любой UPDATE
--      возвращает прежнее значение (ошибку НЕ бросает, чтобы не ломать
--      живые правки заказов). Так код и склад в браузере физически не
--      перезапишут номер, даже если пришлют прочитанное значение обратно.
--
--  Код уже выложен и читает order_no, если колонка есть (js/orderno.js,
--  api/lib/schemacaps.js); пока файл не применён — показывает прежний
--  6-символьный номер. Сам код order_no никогда не пишет.
--
--  ПЕРЕД ЗАПУСКОМ — СНАЧАЛА ВЫГРУЗИТЬ КОПИЮ ТАБЛИЦЫ sales
--  (Supabase → Table Editor → sales → Export to CSV; либо на сервере
--  _tools/backup-db.sh). Номера раздаются массовым UPDATE; копия нужна,
--  чтобы можно было сверить результат.
--
--  Как применить: Supabase → SQL Editor → вставить файл целиком → Run.
--  Свою базу на сервере (DB_MODE=local): psql -f db/order-number-migration.sql
--  Всё в одной транзакции: на любой ошибке не меняется ничего. На время
--  запуска таблица sales закрыта для записи (чтение работает) — это секунды.
--
--  Повторный запуск безопасен: всё через «if not exists» и проверки; уже
--  выданные номера не перераздаются и не меняются.
--
--  Своя база (DB_MODE=local): файл работает и там — обычный PostgreSQL, ни
--  Supabase-ролей, ни расширений не нужно. Строка «notify pgrst» там не
--  нужна (PostgREST нет, сообщение уходит в пустоту), но безвредна — оставлена.
--  Если переносите данные скриптом _tools/migrate-to-local.mjs, а в
--  db/local-schema.sql колонки order_no ещё нет — сначала примените этот
--  файл к своей базе (или добавьте колонку в схему), иначе перенос строк
--  sales упадёт на неизвестной колонке.
--
--  ОТКАТ (если нужно остановить выдачу номеров):
--    drop trigger if exists sales_no_keep on sales;
--    alter table sales alter column order_no drop default;
--  КОЛОНКУ order_no НЕ УДАЛЯТЬ: номера уже могли уйти клиентам в PDF и в
--  Telegram, а выложенный код её читает.
-- ========================================================================

begin;

-- Закрыть запись в sales на время раздачи номеров: никто не вставит строку
-- «между». Чтение при этом не блокируется.
lock table sales in exclusive mode;

-- ---------- 1. Колонка и счётчик ----------
alter table sales add column if not exists order_no bigint;

create sequence if not exists sales_order_no_seq start with 1050 minvalue 1050;
alter sequence sales_order_no_seq owned by sales.order_no;

-- ---------- 2. Раздача номеров существующим строкам ----------
-- Только тем, у кого номера ещё нет: при повторном запуске ничего не
-- меняется. Продолжаем от наибольшего уже выданного (или с 1050).
-- Порядок устойчивый: дата создания (если нет — дата документа), затем id.
update sales s
set order_no = n.base + n.rn
from (
  select id,
         row_number() over (order by coalesce(created_at, date), id::text) as rn,
         (select coalesce(max(order_no), 1049) from sales) as base
  from sales
  where order_no is null
) n
where s.id = n.id;

-- Страховка: не должно остаться строк без номера (иначе откатываем всё).
do $$
begin
  if exists (select 1 from sales where order_no is null) then
    raise exception 'order-number-migration: остались строки sales без order_no — откат';
  end if;
end $$;

-- ---------- 3. Счётчик — на «максимум + 1» (назад не двигаем) ----------
do $$
declare
  цель bigint;
  тек  bigint;
  вызван boolean;
begin
  select greatest(coalesce(max(order_no), 1049) + 1, 1050) into цель from sales;
  select last_value, is_called into тек, вызван from sales_order_no_seq;
  if цель > case when вызван then тек + 1 else тек end then
    perform setval('sales_order_no_seq', цель, false);
  end if;
end $$;

-- ---------- 4. Номер ставит база ----------
alter table sales alter column order_no set default nextval('sales_order_no_seq');

-- Вставлять строки через API (anon / authenticated / service_role) может не
-- владелец таблицы: им нужно право на счётчик. Только роли, которые есть
-- (в своей базе их нет — блок ничего не делает).
do $$
declare р text;
begin
  foreach р in array array['anon', 'authenticated', 'service_role'] loop
    if exists (select 1 from pg_roles where rolname = р) then
      execute format('grant usage, select on sequence sales_order_no_seq to %I', р);
    end if;
  end loop;
end $$;

-- ---------- 5. Уникальность ----------
create unique index if not exists sales_order_no_uidx on sales (order_no);

-- ---------- 6. Номер нельзя изменить ----------
-- Уже выданный номер при любом UPDATE остаётся прежним. Ошибки нет: правка
-- остальных полей заказа проходит как обычно.
create or replace function sales_no_keep_fn() returns trigger
language plpgsql as $$
begin
  if old.order_no is not null then
    new.order_no := old.order_no;
  end if;
  return new;
end;
$$;

drop trigger if exists sales_no_keep on sales;
create trigger sales_no_keep
  before update on sales
  for each row execute function sales_no_keep_fn();

-- ---------- 7. Supabase сразу увидит колонку ----------
notify pgrst, 'reload schema';

commit;

-- Проверка (после Run): без_номера должно быть 0, повторов 0,
-- следующий_номер — на единицу больше наибольшего.
select count(*)                                  as всего,
       count(*) filter (where order_no is null)  as без_номера,
       min(order_no)                             as первый,
       max(order_no)                             as последний,
       count(*) - count(distinct order_no)       as повторов
from sales;
