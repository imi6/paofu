import "server-only";
import { getDatabase } from "./db";
import { i18n, type Locale } from "./i18n";

function localeDatabase() {
  const db = getDatabase();
  db.exec(`CREATE TABLE IF NOT EXISTS telegram_bot_locales (
    telegram_id TEXT PRIMARY KEY NOT NULL,
    locale TEXT NOT NULL CHECK (locale IN ('zh-CN', 'en'))
  )`);
  return db;
}

export function getBotLocale(telegramId: string, fallback: Locale): Locale {
  const row = localeDatabase().prepare("SELECT locale FROM telegram_bot_locales WHERE telegram_id = ?")
    .get(telegramId) as { locale: Locale } | undefined;
  return row?.locale ?? fallback;
}

export function setBotLocale(telegramId: string, locale: Locale): void {
  localeDatabase().prepare(`INSERT INTO telegram_bot_locales (telegram_id, locale) VALUES (?, ?)
    ON CONFLICT(telegram_id) DO UPDATE SET locale = excluded.locale`).run(telegramId, locale);
}

function send(chatId: number, text: string, reply_markup: object) {
  return {
    method: "sendMessage" as const, chat_id: chatId, text, protect_content: true,
    link_preview_options: { is_disabled: true }, reply_markup,
  };
}

function action(text: string, name: string) {
  return { text, callback_data: `desk:${name}` };
}

function link(text: string, origin: string, path: string) {
  return { text, url: new URL(path, origin).href };
}

function language(locale: Locale) {
  return locale === "en" ? action("🌐 中文", "zh") : action("🌐 English", "en");
}

export function workbench(chatId: number, origin: string | null, locale: Locale, bound: boolean): object {
  const { t } = i18n(locale);
  const welcome = bound
    ? t("👋 欢迎回来！已识别你的本站身份，Telegram 已绑定。", "👋 Welcome back! Your site account is linked to Telegram.")
    : t("👋 欢迎！已识别你的 Telegram 身份，尚未绑定本站账号。", "👋 Welcome! We recognize your Telegram profile. No site account is linked yet.");
  const prompt = bound
    ? t("工作台 · 选择线路或查看申请进度。", "Workbench · Choose a route or check your application status.")
    : t("工作台\n\n已有网页账号？点「已有账号·绑定 TG」，在本站登录后确认绑定，即可选择接收实时通知。\n\n新伙伴开户？点「选线路一键开户」提交申请。",
        "Workbench\n\nHave an account? Choose “Link existing account”, sign in on the site and confirm the link to manage notifications.\n\nNew here? Choose a route to apply.");
  const account = bound ? t("✅ 已绑定账号", "✅ Linked account") : t("🔗 已有账号·绑定 TG", "🔗 Link existing account");
  const inline_keyboard = [
    [origin ? link(account, origin, bound ? "/me" : "/me?bind=1#telegram") : action(account, "bind"),
      action(t("🚀 选线路一键开户", "🚀 Choose route & apply"), "open")],
    [action(t("📖 上号教程", "📖 Getting started"), "guide"), language(locale)],
  ];
  if (bound) {
    const status = action(t("📋 申请进度", "📋 Application status"), "status");
    inline_keyboard.push(origin ? [status, link(t("🔔 通知管理", "🔔 Notifications"), origin, "/me#telegram")] : [status]);
  }
  return send(chatId, `${welcome}\n\n${prompt}`, { inline_keyboard });
}

export function quickKeyboard(chatId: number, locale: Locale) {
  const { t } = i18n(locale);
  return send(chatId, t("使用下方快捷键，随时打开工作台功能。", "Use the shortcuts below to access your workbench anytime."), {
    keyboard: [
      [{ text: t("🔗 绑定已有账号", "🔗 Link account") }, { text: t("🚀 一键开户", "🚀 Open account") }],
      [{ text: t("📖 上号教程", "📖 Guide") }, { text: language(locale).text }],
    ],
    resize_keyboard: true, is_persistent: true, one_time_keyboard: false,
  });
}

export function quickAction(text: string): "bind" | "open" | "guide" | "en" | "zh" | null {
  const label = text.trim().replace(/^(?:🔗|🚀|📖|🌐)\uFE0F?\s*/u, "").replace(/\s+/g, " ").toLowerCase();
  switch (label) {
    case "绑定已有账号": case "已有账号·绑定 tg": case "已有账号·绑定tg":
    case "link account": case "link existing account": case "bind existing account": return "bind";
    case "一键开户": case "选线路一键开户":
    case "open account": case "open an account": case "choose route & apply": return "open";
    case "上号教程": case "guide": case "getting started": case "tutorial": return "guide";
    case "english": return "en";
    case "中文": case "简体中文": return "zh";
    default: return null;
  }
}

export function tutorial(chatId: number, origin: string | null, locale: Locale): object {
  const { t } = i18n(locale);
  const text = [
    t("📖 上号教程 · 本站入门", "📖 Getting started on this site"),
    t("1. 绑定：已有本站账号？在工作台点「已有账号·绑定 TG」，登录网页后确认绑定。新用户从第 2 步开始。",
      "1. Link: If you have a site account, tap “Link existing account” in the workbench, sign in on the website and confirm. New users can start at step 2."),
    t("2. 申请：点「选线路一键开户」，选择线路，核对要求后提交申请。",
      "2. Apply: Tap “Choose route & apply”, select a route, review its requirements and submit your application."),
    t("3. 查询进度：点下方「申请进度」查看审核结果。审核中无需重复提交。",
      "3. Check progress: Tap “Application status” below to see the review result. No need to reapply while it’s pending."),
    t("4. 查看席位：审核通过后登录本站网页，在「我的账号」→「已领号台」查看席位。",
      "4. View your seat: Once approved, sign in on the website and open My Account → My Platforms to see your seats."),
    t("5. 账单与帮助：在「我的账单」核对金额和状态。如需帮助，请查看网站页脚的「联系咨询」。",
      "5. Bills and help: Review amounts and payment status in My Bills. For help, look for “Contact us” in the website footer."),
  ].join("\n\n");
  const inline_keyboard = [
    ...(origin ? [[link(t("我的账号", "My Account"), origin, "/me"), link(t("我的账单", "My Bills"), origin, "/bills")]] : []),
    [action(t("📋 申请进度", "📋 Application status"), "status"), action(t("↩️ 返回工作台", "↩️ Back to workbench"), "home")],
  ];
  return send(chatId, text, { inline_keyboard });
}
