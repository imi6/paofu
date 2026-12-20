import { timingSafeEqual } from "node:crypto";
import { translate, type Locale } from "@/lib/i18n";
import { confirmTelegram, denyTelegram, pairTelegram } from "@/lib/members";
import { readLimitedText } from "@/lib/request-body";
import { telegramMenu } from "@/lib/telegram-menu";
import { handleTelegramUpdate, type TelegramResult } from "@/lib/telegram-ops";
import { deskCommand, deskReply, linkAnswer, linkReply } from "@/lib/telegram-desk";
import { getBotLocale, quickAction, quickKeyboard } from "@/lib/telegram-workbench";
import { notificationsConfiguredLive } from "@/lib/telegram-notifications";
import { getTelegramRuntimeConfig } from "@/lib/runtime-settings";

export const runtime = "nodejs";

type Chat = { type: string; id: number };
type Sender = { id: number; is_bot: boolean; language_code?: string };
type Update = {
  update_id: number;
  message?: { chat?: Chat; from?: Sender; text?: string; forward_origin?: unknown; via_bot?: unknown };
  callback_query?: { id?: string; from?: Sender; message?: { chat?: Chat }; data?: string };
};
type Config = NonNullable<Awaited<ReturnType<typeof getTelegramRuntimeConfig>>>;
const ignored: TelegramResult = { outcome: "ignored", body: { ok: true } };
const headers = { "Cache-Control": "no-store" };

function privateChat(chat?: Chat, from?: Sender): from is Sender {
  return chat?.type === "private" && from?.is_bot === false && Number.isSafeInteger(from.id)
    && from.id > 0 && chat.id === from.id;
}

async function senderLocale({ id, language_code }: Sender): Promise<Locale> {
  return getBotLocale(String(id), typeof language_code === "string" && /^en(?:-[a-z0-9]+)*$/i.test(language_code) ? "en" : "zh-CN");
}

async function dispatch(update: Update, config: Config): Promise<TelegramResult> {
  const cb = update.callback_query;
  if (cb) {
    if (!privateChat(cb.message?.chat, cb.from) || typeof cb.id !== "string" || !cb.id ||
        typeof cb.data !== "string" || Buffer.byteLength(cb.data) > 64) return ignored;
    const locale = await senderLocale(cb.from);
    if (cb.data.startsWith("desk:")) {
      return { outcome: "handled", body: await deskReply(cb.data.slice(5), cb.from.id, config.origin, locale) };
    }
    const answer = await linkAnswer(cb.data, cb.from.id, locale);
    if (answer) return { outcome: "handled", body: {
      method: "answerCallbackQuery", callback_query_id: cb.id, text: answer, show_alert: true,
    } };
    const match = /^(login|deny):([A-Za-z0-9_-]{43})$/.exec(cb.data);
    const deny = match?.[1] === "deny";
    const valid = match && await (deny ? denyTelegram : confirmTelegram)(match[2], String(cb.from.id));
    return {
      outcome: !valid ? "ignored" : deny ? "denied" : "confirmed",
      body: {
        method: "answerCallbackQuery", callback_query_id: cb.id, show_alert: true,
        text: !valid ? translate(locale, "此请求已失效或已处理。", "This request has expired or has already been handled.")
          : deny ? translate(locale, "已拒绝，本次登录请求已失效。", "Sign-in denied. This request is no longer valid.")
          : translate(locale, "已确认。请回到发起登录的网页完成验证。", "Confirmed. Return to the page where you started signing in to complete verification."),
      },
    };
  }

  const message = update.message;
  if (!message || !privateChat(message.chat, message.from) || message.forward_origin || message.via_bot ||
      typeof message.text !== "string") return ignored;
  const parsed = /^\/([a-z0-9_]{1,32})(?:@([a-z0-9_]{1,32}))?(?:\s+(.+))?$/i.exec(message.text.trim());
  if (parsed?.[2] && parsed[2].toLowerCase() !== config.username.toLowerCase()) return ignored;
  const command = parsed?.[1].toLowerCase();
  const shortcut = command ? null : quickAction(message.text);
  if (!command && !shortcut) return ignored;
  const chatId = message.from.id;
  const locale = await senderLocale(message.from);
  const payload = parsed?.[3];
  if (command !== "start" || !payload) {
    const desk = shortcut ?? deskCommand(command!);
    return { outcome: "handled", body: desk ? await deskReply(desk, chatId, config.origin, locale)
      : await telegramMenu(command!, chatId, config.origin, locale) };
  }
  if (/^link_[A-Za-z0-9_-]{43}$/.test(payload)) {
    return { outcome: "handled", body: await linkReply(payload.slice(5), chatId, locale) };
  }

  const pair = /^[A-Za-z0-9_-]{43}$/.test(payload) && await pairTelegram(payload, String(chatId), config.secret);
  const send = { method: "sendMessage", chat_id: chatId, protect_content: true, link_preview_options: { is_disabled: true } };
  if (!pair) return {
    outcome: "handled",
    body: { ...send, text: translate(locale,
      "登录链接已使用或失效。若已收到本站验证码，请使用原消息；否则请回到原网页重新发起。",
      "This sign-in link has already been used or has expired. If you received a verification code from this site, use the original message. Otherwise, start again on the original page.",
    ) },
  };
  return {
    outcome: "handled",
    body: {
      ...send,
      text: translate(locale,
        `本站会员登录 · 核对码 ${pair.ref}\nTelegram ID：${chatId}\n\n仅在你本人发起且核对码一致时，将本站验证码 ${pair.code} 填回原网页，再点击确认。\n\n请勿转发验证码。非本人操作请拒绝。`,
        `Member sign-in · Reference code ${pair.ref}\nTelegram ID: ${chatId}\n\nOnly if you started this sign-in and the reference codes match, enter verification code ${pair.code} on the original page, then tap Confirm.\n\nNever share your verification code. If you didn't request this sign-in, tap Deny.`,
      ),
      reply_markup: { inline_keyboard: [
        [{ text: translate(locale, `确认本人登录 · ${pair.ref}`, `Confirm sign-in · ${pair.ref}`), callback_data: `login:${pair.callback}` }],
        [{ text: translate(locale, "不是我，拒绝登录", "Deny sign-in · Not me"), callback_data: `deny:${pair.callback}` }],
      ] },
    },
  };
}

// Telegram accepts one method in a webhook result. Send only the extra UI messages
// through the optional sender, after the idempotent business transaction commits.
async function sendExtra(token: string, method: "sendMessage" | "answerCallbackQuery", body: object) {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(2500),
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    await response.body?.cancel();
  } catch { /* The main reply remains available even if the optional sender is offline. */ }
}

async function extraUi(update: Update, token: string) {
  const callback = update.callback_query;
  const sender = callback?.from ?? update.message?.from;
  if (!sender) return;
  const text = typeof update.message?.text === "string" ? update.message.text.trim() : "";
  const action = callback?.data?.slice(5) ?? quickAction(text);
  const tasks: Promise<void>[] = [];
  if (callback?.id) tasks.push(sendExtra(token, "answerCallbackQuery", { callback_query_id: callback.id }));
  if (action === "en" || action === "zh" || /^\/(?:start|menu|language)(?:@\w+)?$/i.test(text)) {
    const { method, ...keyboard } = quickKeyboard(sender.id, await senderLocale(sender));
    tasks.push(sendExtra(token, method, keyboard));
  }
  await Promise.all(tasks);
}

export async function POST(request: Request) {
  const config = await getTelegramRuntimeConfig();
  const fail = (status: number) => new Response(null, { status, headers });
  if (!config) return fail(503);
  const supplied = Buffer.from(request.headers.get("x-telegram-bot-api-secret-token") ?? "");
  const expected = Buffer.from(config.secret);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return fail(403);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return fail(415);
  let update: Update | null;
  try {
    update = JSON.parse(await readLimitedText(request, 1_048_576));
  } catch (error) {
    return fail(error instanceof RangeError ? 413 : 400);
  }
  if (!update || !Number.isSafeInteger(update.update_id) || update.update_id < 0) return fail(400);
  let result: object;
  try {
    result = await handleTelegramUpdate(config.username, update.update_id, () => dispatch(update, config));
  } catch {
    // No update contents, callback data or database diagnostics in logs or responses.
    return fail(503);
  }
  if ("method" in result && result.method === "sendMessage" && config.notifyToken && await notificationsConfiguredLive()) {
    try { await extraUi(update, config.notifyToken); } catch { /* The update is already committed. Keep the main reply. */ }
  }
  return Response.json(result, { headers });
}
