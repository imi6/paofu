import "server-only";
import { beijing, stockLabel } from "./catalog";
import { getSiteSettings } from "./db";
import { displayContent, displayTier, displayUnit, localizeEvent, translate, type Locale } from "./i18n";
import { getMarket } from "./market";
import type { MarketEvent } from "./portal-types";

// Telegram 自动识别纯文本中的网址；只通过固定的本站按钮提供链接。
function plain(value: string, limit = 80): string {
  const text = value.replace(/(?:https?:\/\/|tg:\/\/|(?:[a-z0-9-]+\.)+[a-z]{2,}\b)\S*/gi, "…")
    .replace(/\s+/g, " ").trim();
  const chars = Array.from(text);
  return chars.length > limit ? chars.slice(0, limit - 1).join("") + "…" : text;
}

function eventLine(source: MarketEvent, locale: Locale): string {
  const event = localizeEvent(source, locale);
  const notice = event.kind === "notice";
  const title = notice ? `${event.stationName} · ${event.title}` : event.title;
  const kind = notice ? translate(locale, "公告", "Notice") : translate(locale, "调价", "Price change");
  return `${beijing(event.publishedAt, locale)} ${kind}${translate(locale, "｜", " | ")}${plain(title, 160)}\n${plain(event.body, 180)}`;
}

export async function telegramMenu(command: string, chatId: number, origin: string | null, locale: Locale = "zh-CN"): Promise<object> {
  const t = (zh: string, en: string) => translate(locale, zh, en);
  const pages = {
    "/me": t("登录 / 个人中心", "Sign in / My account"),
    "/platforms": t("平台报价", "Platform prices"),
    "/claim": t("网页领号", "Claim on the website"),
    "/bills": t("我的账单", "My Bills"),
    "/updates": t("调价与公告", "Price changes & notices"),
  };
  type Keyboard = (keyof typeof pages)[][];
  const menu: Keyboard = [["/platforms", "/updates"], ["/claim", "/bills"], ["/me"]];
  const { settings, stations, events } = ["market", "stock", "updates"].includes(command)
    ? await getMarket()
    : { settings: await getSiteSettings(), stations: [], events: [] };

  function send(title: string, lines: string[], buttons: Keyboard = menu) {
    let text = `${plain(displayContent(settings.siteName, locale))} · ${title}`;
    for (const line of lines) {
      if (text.length + line.length > 4000) {
        text += t("\n…更多内容请在网页查看。", "\n…See the website for more.");
        break;
      }
      text += `\n${line}`;
    }
    const message = {
      method: "sendMessage", chat_id: chatId, protect_content: true, text,
      link_preview_options: { is_disabled: true },
    };
    if (!origin) return message;
    const inline_keyboard = buttons.map(row => row.map(path => ({
      text: pages[path], url: new URL(path, origin).href,
    })));
    return { ...message, reply_markup: { inline_keyboard } };
  }

  switch (command) {
    case "start":
    case "help":
      return send(t("命令菜单", "Command menu"), [
        t("/start 工作台　/keyboard 底部快捷键", "/start Workbench  /keyboard Shortcuts"),
        t("/bind 绑定已有账号　/open 选线路领号", "/bind Link existing account  /open Claim a seat"),
        t("/progress 已领账号　/guide 上号教程　/language 切换语言", "/progress My seats  /guide Tutorial  /language Switch language"),
        t("/market 平台报价　/stock 领号库存", "/market Platform prices  /stock Availability"),
        t("/updates 最近调价与公告", "/updates Recent price changes and notices"),
        t("/login 网页登录　/me 个人中心", "/login Sign in on the website  /me My account"),
        t("/claim 网页领号　/bills 我的账单", "/claim Claim on the website  /bills My Bills"),
        t("个人信息仅在网页登录后查看。", "Sign in on the website to view your personal information."),
      ]);
    case "market": {
      const quotes = stations.flatMap(station => station.quotes.map(quote => {
        const name = plain(displayContent(station.name, locale));
        const tier = plain(displayTier(quote.label, locale)) || t("统一价", "Flat rate");
        const price = t(`：${quote.amount} 元`, `: CNY ${quote.amount}`);
        return `${name} · ${tier}${price}/${plain(displayUnit(quote.unitText, locale))}`;
      }));
      return send(pages["/platforms"], quotes.length ? quotes : [t("暂无公开报价。", "No public prices yet.")], [["/platforms", "/updates"]]);
    }
    case "stock":
      return send(t("领号库存", "Availability"), stations.length
        ? stations.map(station => `${plain(displayContent(station.name, locale))}${t("：", ": ")}${stockLabel(station.stock, locale)}`)
        : [t("暂无公开库存。", "No public stock information yet.")], [["/claim", "/platforms"]]);
    case "updates":
      return send(t("最近调价与公告（北京时间）", "Recent price changes and notices (Beijing time)"), events.length
        ? events.slice(0, 5).map(event => eventLine(event, locale))
        : [t("暂无调价或公告。", "No price changes or notices yet.")], [["/updates"]]);
    case "login":
    case "me":
      return send(t("个人中心", "My account"), [t("请在网站登录后查看个人信息。", "Sign in on the website to view your personal information.")], [["/me"]]);
    case "claim":
      return send(pages["/claim"], [t("可在 Telegram 使用 /open 自动领取账号，或登录网站前往领号页领取。", "Use /open in Telegram to claim a seat automatically, or sign in on the website and go to the claim page.")], [["/claim", "/me"]]);
    case "bills":
      return send(pages["/bills"], [t("请在网站登录后查看账单。", "Sign in on the website to view your bills.")], [["/bills", "/me"]]);
    default:
      return send(t("未识别的命令", "Unknown command"), [t("发送 /help 查看菜单，或用 /market 查看报价。", "Send /help for the menu or /market for prices.")]);
  }
}
