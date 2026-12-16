"use strict";

// Shared by the Next server and the dependency-free provisioning CLI. Never read a bot token here.
const menu = [
  ["start", "打开自助服务菜单", "Open the self-service menu"],
  ["bind", "绑定已有本站账号", "Link an existing site account"],
  ["open", "选线路一键开户", "Choose a route and apply"],
  ["progress", "查看开户申请进度", "Check application status"],
  ["guide", "上号教程", "Getting started"],
  ["language", "切换中文与 English", "Switch between English and Chinese"],
  ["keyboard", "显示底部快捷键", "Show the shortcut keyboard"],
  ["login", "前往网站发起会员登录", "Sign in on the website"],
  ["market", "查看团队结算价", "Check current rates"],
  ["stock", "查看可领席位和开放状态", "Check seat availability"],
  ["updates", "查看近期调价与号台公告", "Read rate changes and platform announcements"],
  ["claim", "前往网站自助领号", "Claim a seat on the website"],
  ["me", "进入个人中心", "Open your account"],
  ["bills", "前往网站核对我的账单", "Review your bills on the website"],
  ["help", "查看命令和登录说明", "Get help with commands and sign-in"],
];
const commands = menu.map(([command, description]) => ({ command, description }));
const commandsEn = menu.map(([command, , description]) => ({ command, description }));

function siteOrigin(value) {
  const raw = value?.trim();
  if (!raw || !/^https:\/\/[^/\s?#@\\]+\/?$/i.test(raw)) return null;
  try {
    const url = new URL(raw);
    // Deploy at the root of a public DNS name. Never trust a request Host header for links.
    const host = url.hostname;
    if (!["", "80", "88", "8443"].includes(url.port) || host.length > 253 || !host.includes(".") ||
        /\.(?:localhost|local|internal|\d+)$/.test(host) || host.split(".").some(label =>
          !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
    return url.origin;
  } catch { return null; }
}

function readTelegramConfig(env) {
  const name = env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, "") ?? "";
  const secret = env.TELEGRAM_WEBHOOK_SECRET ?? "";
  const origin = siteOrigin(env.TELEGRAM_PUBLIC_URL);
  return {
    username: /^[a-z][a-z0-9_]{1,28}bot$/i.test(name) ? name : null,
    secret: /^[A-Za-z0-9_-]{32,256}$/.test(secret) ? secret : null,
    origin,
    webhookUrl: origin ? `${origin}/api/telegram/webhook` : null,
  };
}

module.exports = { commands, commandsEn, readTelegramConfig };
