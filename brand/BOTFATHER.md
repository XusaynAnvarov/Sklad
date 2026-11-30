# GENERAL MODERN — фирменный знак 2026 в Telegram

Бот: **@generalmodernbot**. Аватар бота **нельзя поменять кодом** — только руками в @BotFather.
Все файлы готовы в папке `brand/` (исходники — `brand/gm-2026/`).

## 1. Аватар бота — обязательно

1. Откройте **@BotFather**, отправьте `/setuserpic`.
2. Выберите **@generalmodernbot**.
3. Отправьте **фото** (не файлом) `brand/bot-avatar.png` (640×640, щит-шеврон на тёмно-синем).
   Telegram обрежет его в круг — знак стоит в безопасной зоне.

Другой путь: `/mybots` → @generalmodernbot → **Edit Bot → Edit Botpic**.

## 2. Картинка до «Start» (если пункт есть)

`/mybots` → бот → **Edit Bot → Edit Description Picture** → загрузите `brand/bot-intro.gif`
(320×320, 2,4 с, ≈210 КБ). Если пункта нет — ничего страшного: эта же анимация
уходит клиенту сразу после «Start» (`api/bot.js`, `sendAnimation`). После деплоя
она подхватится сама.

## 3. Аватары каналов

| Файл | Куда |
|---|---|
| `brand/bot-avatar.png` (= `gm-2026/png/tg-avatar-640.png`) | основной канал |
| `brand/bot-avatar-light.png` (= `gm-2026/png/tg-avatar-light-640.png`) | второй канал или светлый вариант |

**Руками:** канал → ✏️ Изменить → «Выбрать фото» → нужный файл.

**Скриптом** (бот должен быть админом канала с правом «Изменение профиля канала»):

```
node scripts/set-channel-photo.js @имя_канала
node scripts/set-channel-photo.js -1001234567890 --light
```

Токен берётся из `.env` (`TELEGRAM_BOT_TOKEN`) или переменной окружения.
Есть и кнопка в складе: действие `set_channel_photo` (`api/telegram.js`) ставит
`brand/bot-avatar.png` каналу из `TELEGRAM_CHANNEL_ID`.

## Файлы

| Файл | Назначение |
|---|---|
| `brand/bot-avatar.png` | аватар бота и основного канала |
| `brand/bot-avatar-light.png` | светлый аватар |
| `brand/bot-intro.gif` | анимация знака (собирает `node brand/render-intro.cjs`) |
| `brand/gm-2026/` | фирменный пакет: BRAND.md, svg, png |
| `brand/_old-logo/` | старый логотип (золотое кольцо) — архив, не использовать |
