const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { compileFunction } = require("node:vm");
const ts = require("typescript");

// Exercise the menu and webhook in memory, without a database or a Telegram connection.
function load(file, imports) {
  const filename = join(__dirname, "..", file);
  const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  compileFunction(outputText, ["exports", "require"], { filename })(exports, name => {
    assert.ok(Object.hasOwn(imports, name), `Unexpected dependency: ${name}`);
    return imports[name];
  });
  return exports;
}

const settings = { siteName: "Demo" };
const origin = "https://example.test";
const i18n = {
  translate: (locale, zh, en) => locale === "en" ? en : zh,
  displayContent: value => value,
  displayTier: (value, locale) => locale === "en" ? "Standard" : value,
  displayUnit: (value, locale) => locale === "en" ? "Seat" : value,
  localizeEvent: (event, locale) => locale === "en" ? { ...event, title: "New price" } : event,
};
const menu = load("lib/telegram-menu.ts", {
  "server-only": {}, "./i18n": i18n, "./db": { getSiteSettings: async () => settings },
  "./catalog": { beijing: (_, locale) => `08:00 ${locale}`, stockLabel: (_, locale) => `Stock ${locale}` },
  "./market": { getMarket: async () => ({
    settings,
    stations: [{ name: "Demo", stock: 2, quotes: [{ label: "标准", amount: 10, unitText: "账号" }] }],
    events: [{ kind: "price", title: "新价格", body: "Demo https://example.test" }],
  }) },
});
const token = "x".repeat(43);
const { POST } = load("app/api/telegram/webhook/route.ts", {
  "node:crypto": require("node:crypto"), "@/lib/i18n": i18n, "@/lib/telegram-menu": menu,
  "@/lib/request-body": load("lib/request-body.ts", { "server-only": {}, "node:net": require("node:net") }),
  "@/lib/telegram-ops": { handleTelegramUpdate: async (_, __, run) => (await run()).body },
  "@/lib/telegram-workbench": { getBotLocale: async (_, fallback) => fallback, quickAction: () => null },
  "@/lib/telegram-desk": { deskCommand: () => undefined, linkAnswer: async () => null },
  "@/lib/telegram-notifications": {notificationsConfiguredLive: async () => false},
  "@/lib/runtime-settings": {getTelegramRuntimeConfig: async () => ({ username: "demo_bot", secret: "test", origin, webhookUrl: `${origin}/api/telegram/webhook`, notifyToken: null })},
  "@/lib/members": {
    pairTelegram: async () => ({ ref: "ABCD", code: "012345", callback: token }),
    confirmTelegram: async () => true, denyTelegram: async () => true,
  },
});

async function send(language_code, data, callback = false) {
  const from = { id: 7, is_bot: false, language_code };
  const chat = { type: "private", id: from.id };
  const update = callback ? { callback_query: { from, data, id: "cb", message: { chat } } }
    : { message: { from, chat, text: data } };
  const response = await POST(new Request(origin, {
    method: "POST", body: JSON.stringify({ update_id: 1, ...update }),
    headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": "test" },
  }));
  assert.equal(response.status, 200);
  return response.json();
}

test("menu defaults to Chinese; English changes text but not button URLs", async () => {
  for (const cmd of ["start", "help", "market", "stock", "updates", "login", "me", "claim", "bills", "unknown"]) {
    const zh = await menu.telegramMenu(cmd, 7, origin);
    const en = await menu.telegramMenu(cmd, 7, origin, "en");
    const links = msg => msg.reply_markup.inline_keyboard.flat().map(button => button.url);
    assert.deepEqual(zh, await menu.telegramMenu(cmd, 7, origin, "zh-CN"));
    assert.match(zh.text, /\p{Script=Han}/u);
    assert.doesNotMatch(JSON.stringify(en), /\p{Script=Han}/u);
    assert.deepEqual(links(en), links(zh));
  }
  assert.equal((await menu.telegramMenu("help", 7, null, "en")).reply_markup, undefined);
});

test("localized market data uses the selected locale and still strips links", async () => {
  const text = async cmd => (await menu.telegramMenu(cmd, 7, origin, "en")).text;
  assert.match(await text("market"), /Standard: CNY 10\/Seat/);
  assert.match(await text("stock"), /Stock en/);
  const updates = await text("updates");
  assert.match(updates, /08:00 en Price change \| New price/);
  assert.doesNotMatch(updates, /example\.test/);
});

test("sender language selects English only for English tags", async () => {
  for (const code of ["en", "en-US", "EN-gb"]) assert.match((await send(code, "/help")).text, /Command menu/);
  for (const code of [undefined, "zh-CN", "fr", "eng", 7]) assert.match((await send(code, "/help")).text, /命令菜单/);
});

test("private sign-in and callbacks localize independently without changing callback data", async () => {
  const en = await send("en-US", `/start ${token}`);
  const zh = await send(undefined, `/start ${token}`);
  assert.match(en.text, /ABCD[\s\S]+012345/);
  assert.match(zh.text, /核对码 ABCD/);
  const buttons = en.reply_markup.inline_keyboard.flat();
  assert.match(buttons[0].text, /Confirm/);
  assert.match(buttons[1].text, /Deny/);
  assert.deepEqual(buttons.map(b => b.callback_data), [`login:${token}`, `deny:${token}`]);
  assert.match((await send("en", "/start invalid")).text, /expired/);
  assert.match((await send("en-GB", buttons[0].callback_data, true)).text, /Confirmed/);
  assert.match((await send("en", buttons[1].callback_data, true)).text, /denied/);
  assert.match((await send("fr", buttons[1].callback_data, true)).text, /已拒绝/);
  assert.match((await send("en", "invalid", true)).text, /expired/);
});
