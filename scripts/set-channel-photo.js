// ========================================================================
//  Аватар Telegram-канала → фирменный знак 2026 (Bot API setChatPhoto).
//  Бот должен быть АДМИНОМ канала с правом менять профиль канала.
//
//    node scripts/set-channel-photo.js <канал> [--light]
//      <канал>  — @username или числовой id (-100…)
//      --light  — светлый вариант (brand/bot-avatar-light.png)
//
//  Токен: TELEGRAM_BOT_TOKEN из окружения или .env в корне проекта.
//  Ничего не меняет без явного запуска с аргументом-каналом.
// ========================================================================
import { readFileSync, existsSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const [канал, ...флаги] = process.argv.slice(2);
if (!канал || !/^(@[A-Za-z0-9_]{4,}|-?\d{5,})$/.test(канал)) {
  console.error("Укажите канал: node scripts/set-channel-photo.js @username|-100… [--light]");
  process.exit(1);
}
if (!process.env.TELEGRAM_BOT_TOKEN && existsSync(join(ROOT, ".env"))) {
  for (const line of readFileSync(join(ROOT, ".env"), "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*TELEGRAM_BOT_TOKEN\s*=\s*"?([^"\s]+)"?/);
    if (m) process.env.TELEGRAM_BOT_TOKEN = m[1];
  }
}
const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
if (!TOKEN) { console.error("Нет TELEGRAM_BOT_TOKEN"); process.exit(1); }

const файл = join(ROOT, "brand", флаги.includes("--light") ? "bot-avatar-light.png" : "bot-avatar.png");
const form = new FormData();
form.append("chat_id", канал);
form.append("photo", new Blob([readFileSync(файл)], { type: "image/png" }), "gm-avatar.png");

const r = await fetch(`https://api.telegram.org/bot${TOKEN}/setChatPhoto`, { method: "POST", body: form });
const j = await r.json().catch(() => ({}));
if (j.ok) console.log(`✓ Аватар канала ${канал} обновлён (${файл.split(/[\/]/).pop()})`);
else { console.error("✗ Telegram:", j.description || r.status); process.exit(1); }
