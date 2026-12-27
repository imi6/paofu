const test = require("node:test");
const assert = require("node:assert/strict");
const { summarizeBykeyBills, readBykeyBills, readBykeyUsage, beijingUsageRange, validateBykeyUsage, BykeyError, bykeyErrorMessage } = require("../lib/bykey.ts");
const { BykeyTransportError } = require("../lib/bykey-transport.ts");
const { YesCaptchaError } = require("../lib/yescaptcha.ts");
const { localizeMessage } = require("../lib/i18n-messages.ts");
const adminAccess = require("../lib/admin-access.ts");
const yesSettings = require("../lib/yescaptcha-settings.ts");
const bykeyCore = require("../lib/bykey.ts");
const { queryBykeyAction } = require("../app/admin/bykey/actions.ts");

const config = { clientKey: "fixture-client-key", proxy: "http://fixture:fixture@proxy.example.test:8080", node: "intl" };
const username = "fixture_supplier";
const password = "fixture-password-only";
const at = new Date("2026-12-21T03:04:05.000Z");
const clearance = {
  cookies: { cf_clearance: "fixture-clearance-secret" },
  userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/146.0.0.0 Safari/537.36",
  requestHeaders: { "accept-language": "zh-CN,zh;q=0.9" },
};
const payload = { products: ["antigravity", "claude"], bills: { antigravity: [], claude: [] } };

async function expectCode(promise, code) {
  await assert.rejects(promise, error => {
    assert.ok(error instanceof BykeyError);
    assert.equal(error.code, code);
    for (const secret of [password, config.clientKey, config.proxy]) {
      assert.equal(String(error.message).includes(secret), false);
    }
    return true;
  });
}

test("summarizes Liangxu bills conservatively across explicit and status-based shapes", () => {
  const result = summarizeBykeyBills({
    products: ["antigravity", "claude"],
    bills: {
      antigravity: [
        { id: "1", amountUsd: "10.1000", status: "settled" },
        { id: "2", amountUsd: 4.25, status: "pending" },
        { id: "3", totalUsd: "12.3000", settledUsd: "2.3000" },
        { id: "4", amountUsd: "99", status: "cancelled" },
        { id: "5", amountUsd: "1.5", paidAt: "2026-12-20T00:00:00Z" },
      ],
      claude: [{ unsettledUsd: "0.12345", totalUsd: "0.22345" }],
    },
  });
  assert.deepEqual(result, {
    totalUsd: "28.3735", settledUsd: "14.0000", unsettledUsd: "14.3735", entryCount: 5,
    products: ["antigravity", "claude"],
  });
  assert.deepEqual(summarizeBykeyBills(payload), {
    totalUsd: "0.0000", settledUsd: "0.0000", unsettledUsd: "0.0000", entryCount: 0,
    products: ["antigravity", "claude"],
  });
  assert.deepEqual(summarizeBykeyBills({
    products: ["antigravity"], bills: { antigravity: [{ totalUsd: "3.0001", status: "待结算" }, { amountUsd: "0.2", status: "已支付" }] },
  }), { totalUsd: "3.2001", settledUsd: "0.2000", unsettledUsd: "3.0001", entryCount: 2, products: ["antigravity"] });
  assert.deepEqual(summarizeBykeyBills({
    products: ["antigravity"], bills: { antigravity: [
      { knife_usd: "4.5000", settled_knife_usd: "1.5000" },
      { knife_usd: "999", settled_knife_usd: "0", is_subtree_detail: true },
      { knife_usd: "1.0000", settled_knife_usd: "0", is_subtree_detail: false },
    ] },
  }), { totalUsd: "5.5000", settledUsd: "1.5000", unsettledUsd: "4.0000", entryCount: 2, products: ["antigravity"] });
});

test("rejects unknown, incomplete or contradictory bill data instead of reporting a false zero", async () => {
  for (const bad of [
    { products: ["antigravity"], bills: { antigravity: [{ foo: 1 }] } },
    { products: ["antigravity"], bills: { antigravity: [{ amountUsd: "1", status: "mystery" }] } },
    { products: ["antigravity"], bills: { antigravity: [{ amountUsd: "NaN", status: "pending" }] } },
    { products: ["antigravity"], bills: { antigravity: [{ amountUsd: "1", unsettledUsd: "2" }] } },
    { products: ["antigravity"], bills: { antigravity: [{ amount: "1", currency: "CNY", status: "pending" }] } },
    { products: ["antigravity"], bills: { antigravity: [{ amountUsd: "1", settledUsd: "2" }] } },
    { products: ["antigravity"], bills: { antigravity: [{ amountUsd: "1", status: "settled", settledUsd: "0.5" }] } },
    { products: ["antigravity"], bills: { antigravity: [{ amountUsd: "1", settledUsd: "0.5", paidAt: 123 }] } },
    { products: ["antigravity"], bills: { antigravity: [{ amountUsd: "1", paidAt: 123 }] } },
    { products: ["antigravity"], bills: { antigravity: [{ knife_usd: "1", is_subtree_detail: "yes" }] } },
  ]) {
    await assert.rejects(async () => summarizeBykeyBills(bad), error => error instanceof BykeyError && error.code === "invalidBillShape");
  }
  for (const bad of [
    { products: ["antigravity"], bills: {} },
    { products: ["antigravity"], bills: { antigravity: "not-array" } },
    { products: ["antigravity"], bills: { antigravity: [null] } },
  ]) {
    await assert.rejects(async () => summarizeBykeyBills(bad), error => error instanceof BykeyError && error.code === "invalidResponse");
  }
});

test("requests Liangxu directly first and never calls YesCaptcha when no challenge is returned", async t => {
  const solve = t.mock.fn(async () => clearance);
  const transport = t.mock.fn(async input => {
    assert.deepEqual(input, { username, password, proxy: config.proxy });
    return payload;
  });
  const result = await readBykeyBills(` ${username} `, password, config, { solve, transport, now: () => at });
  assert.equal(solve.mock.callCount(), 0);
  assert.equal(transport.mock.callCount(), 1);
  assert.deepEqual(result, {
    username, totalUsd: "0.0000", settledUsd: "0.0000", unsettledUsd: "0.0000",
    entryCount: 0, products: ["antigravity", "claude"], fetchedAt: at.toISOString(),
  });
  const serialized = JSON.stringify(result);
  for (const secret of [password, config.clientKey, config.proxy, clearance.cookies.cf_clearance, clearance.userAgent]) {
    assert.equal(serialized.includes(secret), false);
  }
});

test("solves Cloudflare with YesCaptcha only after a direct request is challenged, then retries with clearance", async t => {
  const order = [];
  const solve = t.mock.fn(async received => {
    order.push("solve");
    assert.deepEqual(received, config);
    return clearance;
  });
  const transport = t.mock.fn(async input => {
    order.push("transport");
    if (order.length === 1) {
      assert.deepEqual(input, { username, password, proxy: config.proxy });
      throw new BykeyTransportError("challenge");
    }
    assert.deepEqual(input, { username, password, proxy: config.proxy, clearance });
    return payload;
  });
  const result = await readBykeyBills(username, password, config, { solve, transport, now: () => at });
  assert.deepEqual(order, ["transport", "solve", "transport"]);
  assert.equal(result.username, username);
});

test("validates credentials before any request and allows direct queries without YesCaptcha config", async t => {
  const solve = t.mock.fn(async () => clearance);
  const transport = t.mock.fn(async () => payload);
  for (const [name, pass] of [[null, password], ["", password], ["two words", password], [username, ""], [username, "line\nbreak"]]) {
    await assert.rejects(readBykeyBills(name, pass, config, { solve, transport }), error => error instanceof BykeyError);
  }
  assert.equal(solve.mock.callCount(), 0);
  assert.equal(transport.mock.callCount(), 0);

  const direct = await readBykeyBills(username, password, null, { solve, transport, now: () => at });
  assert.equal(direct.username, username);
  assert.equal(solve.mock.callCount(), 0);
  assert.equal(transport.mock.callCount(), 1);

  const challenged = t.mock.fn(async () => { throw new BykeyTransportError("challenge"); });
  await expectCode(readBykeyBills(username, password, null, { solve, transport: challenged }), "captcha_not_configured");
  assert.equal(solve.mock.callCount(), 0);
});

test("maps solver and transport failures to safe codes", async t => {
  for (const [reason, code] of [
    ["config", "captcha_config"], ["balance", "captcha_balance"], ["proxy", "captcha_proxy"],
    ["challenge", "captcha_challenge"], ["timeout", "captcha_timeout"],
    ["unavailable", "captcha_unavailable"], ["invalidResponse", "captcha_invalidResponse"],
  ]) {
    const transport = t.mock.fn(async () => { throw new BykeyTransportError("challenge"); });
    const solve = t.mock.fn(async () => { throw new YesCaptchaError(reason); });
    await expectCode(readBykeyBills(username, password, config, { solve, transport }), code);
    assert.equal(transport.mock.callCount(), 1);
    assert.equal(solve.mock.callCount(), 1);
  }
  for (const [reason, code] of [
    ["auth", "auth"], ["transport_missing", "transportMissing"],
    ["invalid", "invalidResponse"], ["unavailable", "unavailable"],
    ["captcha_required", "captchaRequired"], ["rate_limit", "rateLimit"],
    ["proxy", "proxy"], ["timeout", "timeout"], ["network", "network"],
    ["session", "session"], ["upstream", "upstream"],
  ]) {
    const solve = t.mock.fn(async () => clearance);
    const transport = t.mock.fn(async () => { throw new BykeyTransportError(reason); });
    await expectCode(readBykeyBills(username, password, config, { solve, transport }), code);
    assert.equal(solve.mock.callCount(), 0);
  }
  {
    const solve = t.mock.fn(async () => clearance);
    let calls = 0;
    const transport = t.mock.fn(async () => {
      calls++;
      if (calls === 1) throw new BykeyTransportError("challenge");
      throw new BykeyTransportError("challenge");
    });
    await expectCode(readBykeyBills(username, password, config, { solve, transport }), "challenge");
    assert.equal(solve.mock.callCount(), 2);
    assert.equal(transport.mock.callCount(), 3);
  }
  {
    // A sticky proxy session can rotate its exit IP during solving; the first clearance is then
    // rejected with a challenge and a second solve on the new IP must recover the query.
    let solves = 0;
    const solve = t.mock.fn(async () => {
      solves++;
      return solves === 1 ? clearance : { ...clearance, cookies: { cf_clearance: "second-clearance" } };
    });
    let calls = 0;
    const transport = t.mock.fn(async input => {
      calls++;
      if (calls === 1) throw new BykeyTransportError("challenge");
      if (calls === 2) {
        assert.deepEqual(input.clearance, clearance);
        throw new BykeyTransportError("challenge");
      }
      assert.equal(input.clearance.cookies.cf_clearance, "second-clearance");
      return payload;
    });
    const recovered = await readBykeyBills(username, password, config, { solve, transport, now: () => at });
    assert.equal(solve.mock.callCount(), 2);
    assert.equal(transport.mock.callCount(), 3);
    assert.equal(recovered.username, username);
  }
  {
    const solve = t.mock.fn(async () => clearance);
    let calls = 0;
    const transport = t.mock.fn(async () => {
      calls++;
      if (calls === 1) throw new BykeyTransportError("challenge");
      throw new BykeyTransportError("auth");
    });
    await expectCode(readBykeyBills(username, password, config, { solve, transport }), "auth");
    assert.equal(solve.mock.callCount(), 1);
    assert.equal(transport.mock.callCount(), 2);
  }
  await expectCode(readBykeyBills(username, password, config, {
    solve: async () => clearance, transport: async () => { throw Error(`leak ${password}`); },
  }), "unavailable");
});

test("admin action requires an admin session before reading settings or querying", async t => {
  t.mock.method(adminAccess, "adminAccessRedirect", async () => "/console/team/login");
  const configFn = t.mock.method(yesSettings, "getYesCaptchaConfig", async () => config);
  const query = t.mock.method(bykeyCore, "readBykeyBills", async () => { throw Error("must not query"); });
  const data = new FormData();
  data.set("username", username);
  data.set("password", password);
  const result = await queryBykeyAction(data);
  assert.equal(result.ok, false);
  assert.equal(result.redirectTo, "/console/team/login");
  assert.equal(result.message, "");
  assert.equal(configFn.mock.callCount(), 0);
  assert.equal(query.mock.callCount(), 0);
});

test("admin action returns only summary fields and safe error messages", async t => {
  t.mock.method(adminAccess, "adminAccessRedirect", async () => null);
  t.mock.method(yesSettings, "getYesCaptchaConfig", async () => config);
  const query = t.mock.method(bykeyCore, "readBykeyBills", async (name, pass, settings) => {
    assert.equal(name, username);
    assert.equal(pass, password);
    assert.deepEqual(settings, config);
    return {
      username, totalUsd: "13.1236", settledUsd: "2.5000", unsettledUsd: "10.6236",
      entryCount: 3, products: ["antigravity"], fetchedAt: at.toISOString(),
    };
  });
  const data = new FormData();
  data.set("username", username);
  data.set("password", password);
  const result = await queryBykeyAction(data);
  assert.equal(result.ok, true);
  assert.equal(result.result.unsettledUsd, "10.6236");
  assert.equal(JSON.stringify(result).includes(password), false);
  assert.equal(JSON.stringify(result).includes(config.clientKey), false);
  assert.equal(JSON.stringify(result).includes(config.proxy), false);
  assert.deepEqual(Object.keys(result.result).sort(), ["entryCount", "fetchedAt", "products", "settledUsd", "totalUsd", "unsettledUsd", "username"]);

  const codes = [
    "invalidUsername", "invalidPassword", "captcha_not_configured", "captcha_config", "captcha_balance",
    "captcha_proxy", "captcha_challenge", "captcha_timeout", "captcha_unavailable", "captcha_invalidResponse",
    "auth", "challenge", "unavailable", "rateLimit", "captchaRequired", "proxy",
    "timeout", "network", "session", "upstream", "invalidResponse", "transportMissing", "invalidBillShape",
  ];
  for (const code of codes) {
    query.mock.mockImplementation(async () => { throw new BykeyError(code); });
    const failed = await queryBykeyAction(data);
    assert.equal(failed.ok, false);
    assert.ok(failed.message);
    assert.equal(failed.message.includes(password), false);
    assert.doesNotMatch(localizeMessage(failed.message, "en"), /[\p{Script=Han}]/u, code);
  }
  query.mock.mockImplementation(async () => { throw Error(`private ${password} ${config.proxy}`); });
  assert.deepEqual(await queryBykeyAction(data), { ok: false, message: "量序查询失败，请稍后重试。" });
});

const usagePayload = {
  product: "antigravity",
  from: "2026-11-22",
  to: "2026-12-21",
  total: { accounts: 380, requests: 1807806, tokens: 138395038289, usd: "161860.550665925", cny: "0" },
  uncertainTokens: true,
  personRows: 2,
  people: [
    {
      username: "zzslx34", name: "zzslx34", team: "aiff01", uiRole: "user",
      accounts: 47, requests: 488624, tokens: 25533415538, usd: "42577.13460245", cny: "0", hasData: true,
    },
    {
      username: "aiff01", name: "aiff01", team: "aiff01", uiRole: "supplier",
      accounts: 0, requests: 0, tokens: 0, usd: "0", cny: "0", hasData: false,
    },
  ],
};

test("computes the inclusive Beijing-time 30-day range", () => {
  assert.deepEqual(beijingUsageRange(new Date("2026-12-21T15:59:59.999Z")), { from: "2026-11-22", to: "2026-12-21" });
  assert.deepEqual(beijingUsageRange(new Date("2026-12-21T16:00:00.000Z")), { from: "2026-11-23", to: "2026-12-22" });
});

test("reads Liangxu person usage with direct request, challenge retry, and raw decimal usd", async t => {
  const solve = t.mock.fn(async () => clearance);
  const transport = t.mock.fn(async input => {
    assert.deepEqual(input, {
      username, password, proxy: config.proxy, product: "antigravity", from: "2026-11-22", to: "2026-12-21",
    });
    return usagePayload;
  });
  const result = await readBykeyUsage(` ${username} `, password, config, { solve, transport, now: () => at });
  assert.equal(solve.mock.callCount(), 0);
  assert.equal(transport.mock.callCount(), 1);
  assert.equal(result.fetchedAt, at.toISOString());
  assert.equal(result.people[0].usd, "42577.13460245");
  assert.equal(result.total.usd, "161860.550665925");
  assert.equal(result.people[1].hasData, false);
  assert.equal(JSON.stringify(result).includes(password), false);
  assert.equal(JSON.stringify(result).includes(config.proxy), false);

  const order = [];
  const challengedTransport = t.mock.fn(async input => {
    order.push("transport");
    if (order.length === 1) throw new BykeyTransportError("challenge");
    assert.deepEqual(input.clearance, clearance);
    return usagePayload;
  });
  const challenged = await readBykeyUsage(username, password, config, {
    solve: async () => { order.push("solve"); return clearance; },
    transport: challengedTransport, now: () => at,
  });
  assert.deepEqual(order, ["transport", "solve", "transport"]);
  assert.equal(challenged.people.length, 2);

  // Clearance replay challenged once (proxy exit IP rotated during solving), then recovered.
  const retryOrder = [];
  let transportCalls = 0;
  const rotatedTransport = t.mock.fn(async input => {
    retryOrder.push("transport");
    transportCalls++;
    if (transportCalls === 1) throw new BykeyTransportError("challenge");
    if (transportCalls === 2) {
      assert.equal(input.clearance.cookies.cf_clearance, clearance.cookies.cf_clearance);
      throw new BykeyTransportError("challenge");
    }
    assert.equal(input.clearance.cookies.cf_clearance, "second-clearance");
    return usagePayload;
  });
  let solves = 0;
  const recovered = await readBykeyUsage(username, password, config, {
    solve: async () => {
      solves++;
      retryOrder.push("solve");
      return solves === 1 ? clearance : { ...clearance, cookies: { cf_clearance: "second-clearance" } };
    },
    transport: rotatedTransport, now: () => at,
  });
  assert.deepEqual(retryOrder, ["transport", "solve", "transport", "solve", "transport"]);
  assert.equal(recovered.people.length, 2);

  await expectCode(readBykeyUsage(username, password, config, {
    transport: async () => { throw new BykeyTransportError("auth"); },
  }), "auth");
  await expectCode(readBykeyUsage(username, password, null, {
    transport: async () => { throw new BykeyTransportError("challenge"); },
  }), "captcha_not_configured");
});

test("validates Liangxu usage shape strictly before acceptance", () => {
  assert.equal(validateBykeyUsage(usagePayload).people[0].usd, "42577.13460245");
  const clone = () => JSON.parse(JSON.stringify(usagePayload));
  const badPayloads = [];
  let item = clone(); item.product = "claude"; badPayloads.push(item);
  item = clone(); item.people.pop(); badPayloads.push(item);
  item = clone(); item.personRows = -1; badPayloads.push(item);
  item = clone(); item.people[0].usd = 42.5; badPayloads.push(item);
  item = clone(); item.people[0].usd = "1e3"; badPayloads.push(item);
  item = clone(); item.people[0].username = "bad name"; badPayloads.push(item);
  item = clone(); item.people[0].accounts = -1; badPayloads.push(item);
  item = clone(); item.people[0].hasData = "true"; badPayloads.push(item);
  item = clone(); item.people[1].username = item.people[0].username; badPayloads.push(item);
  item = clone(); item.total.usd = null; badPayloads.push(item);
  item = clone(); item.uncertainTokens = null; badPayloads.push(item);
  item = clone(); item.from = "2026-12-22"; item.to = "2026-11-22"; badPayloads.push(item);
  const expected = { product: "antigravity", from: "2026-11-22", to: "2026-12-21" };
  for (const bad of badPayloads) {
    assert.throws(() => validateBykeyUsage(bad, expected), error => error instanceof BykeyError && error.code === "invalidResponse");
  }
  const nullTotal = clone(); nullTotal.total = null;
  assert.equal(validateBykeyUsage(nullTotal, expected).total, null);
  // Upstream usage responses omit from/to; the requested range is used instead.
  const upstreamShape = clone();
  delete upstreamShape.from;
  delete upstreamShape.to;
  const validated = validateBykeyUsage(upstreamShape, expected);
  assert.equal(validated.from, expected.from);
  assert.equal(validated.to, expected.to);
  assert.equal(validated.total.usd, "161860.550665925");
  assert.throws(() => validateBykeyUsage(upstreamShape), error => error instanceof BykeyError && error.code === "invalidResponse");
});

test("all Liangxu and YesCaptcha messages have English translations", () => {
  for (const zh of [
    "请填写有效的量序账号。", "请填写有效的量序密码。", "请先配置 YesCaptcha Client Key。",
    "YesCaptcha 密钥无效、已过期或被限制。", "YesCaptcha 余额或额度不足。",
    "YesCaptcha 过盾代理不可用，请检查过盾配置或稍后重试。", "Cloudflare 过盾失败，请稍后重试或切换 YesCaptcha 接口节点。",
    "Cloudflare 过盾超时，请重试。", "YesCaptcha 服务暂时不可用，请稍后重试。",
    "YesCaptcha 返回的数据不完整，无法完成过盾。", "量序账号或密码不正确。",
    "过盾后仍被 Cloudflare 拦截，请稍后重试或切换 YesCaptcha 接口节点。",
    "量序要求 Cloudflare 验证，请稍后重试或切换 YesCaptcha 接口节点。",
    "量序账号密码保存失败，请稍后重试。", "删除已保存的量序账号失败，请稍后重试。",
    "还没有保存量序账号密码，请先填写并保存。", "请同时填写量序账号和密码，或使用已保存的账号。",
    "量序数据已拉取，但保存到数据库失败，请稍后重试。",
    "量序账号密码已加密保存，后台会定时查询。", "已删除保存的量序账号密码。",
    "暂时无法从量序获取数据，请稍后重试。",
    "量序登录请求过于频繁，请稍后重试。",
    "量序登录要求图形验证码，请稍后重试或更换登录环境。",
    "量序代理连接失败，请检查过盾代理配置。",
    "量序请求超时，请稍后重试。",
    "无法连接量序服务器，请检查网络或代理。",
    "量序登录后未返回会话，可能被网站验证拦截，请稍后重试。",
    "量序上游接口返回异常，请稍后重试。",
    "量序返回的数据不完整，暂时无法确认未结算刀数。", "服务器缺少量序查询组件，请联系管理员。",
    "量序账单字段格式无法识别，暂时无法确认未结算刀数。", "量序查询失败，请稍后重试。",
    "YesCaptcha Client Key 格式无效。", "请填写过盾代理：YesCaptcha 过盾必须使用公网 http:// 或 socks5:// 代理。",
    "尚未完整配置 YesCaptcha（Client Key 与过盾代理）：直接请求通常可用，但遇到 Cloudflare 验证时将无法自动过盾。",
    "过盾代理格式无效，应为 http:// 或 socks5:// 公网代理地址。",
    "过盾代理只支持 http:// 或 socks5://。", "过盾代理必须是带端口的公网代理地址。",
    "带账号密码的代理请使用 http://，socks5:// 不支持认证。", "请选择有效的 YesCaptcha 接口节点。",
    "过盾配置保存失败，请稍后重试。",
  ]) {
    const en = localizeMessage(zh, "en");
    assert.notEqual(en, zh, zh);
    assert.doesNotMatch(en, /[\p{Script=Han}]/u, zh);
  }
});

test("opens Liangxu provision client for member listing and creation without touching YesCaptcha on direct success", async t => {
  const { openBykeyProvisionClient } = bykeyCore;
  const solve = t.mock.fn(async () => clearance);
  const listTransport = t.mock.fn(async input => {
    assert.deepEqual(input, { username, password, proxy: config.proxy, query: "bykey", limit: 50 });
    return { usernames: ["bykey001", "bykey002"], total: 2, truncated: false };
  });
  const createTransport = t.mock.fn(async input => {
    assert.deepEqual(input, {
      username, password, proxy: config.proxy,
      name: "bykey003", memberUsername: "bykey003", memberPassword: "fixture-member-password-16",
    });
    return { username: "bykey003" };
  });
  const client = openBykeyProvisionClient(username, password, config, { solve, listTransport, createTransport });
  assert.deepEqual(await client.listMembers("bykey"), { usernames: ["bykey001", "bykey002"], total: 2, truncated: false });
  assert.deepEqual(await client.createMember({ name: "bykey003", username: "bykey003", password: "fixture-member-password-16" }), { username: "bykey003" });
  assert.equal(solve.mock.callCount(), 0);
  assert.equal(listTransport.mock.callCount(), 1);
  assert.equal(createTransport.mock.callCount(), 1);
});

test("retries Liangxu member operations with YesCaptcha clearance after a Cloudflare challenge", async t => {
  const { openBykeyProvisionClient } = bykeyCore;
  const solve = t.mock.fn(async () => clearance);
  let listCalls = 0;
  const listTransport = t.mock.fn(async input => {
    listCalls++;
    if (listCalls === 1) { assert.equal(input.clearance, undefined); throw new BykeyTransportError("challenge"); }
    assert.deepEqual(input.clearance, clearance);
    return { usernames: [], total: 0, truncated: false };
  });
  let createCalls = 0;
  const createTransport = t.mock.fn(async input => {
    createCalls++;
    if (createCalls === 1) throw new BykeyTransportError("challenge");
    assert.deepEqual(input.clearance, clearance);
    return { username: "bykey004" };
  });
  const client = openBykeyProvisionClient(username, password, config, { solve, listTransport, createTransport });
  assert.deepEqual(await client.listMembers(), { usernames: [], total: 0, truncated: false });
  assert.deepEqual(await client.createMember({ name: "bykey004", username: "bykey004", password: "fixture-member-password-16" }), { username: "bykey004" });
  assert.equal(solve.mock.callCount(), 2);
  assert.equal(listTransport.mock.callCount(), 2);
  assert.equal(createTransport.mock.callCount(), 2);
});

test("maps Liangxu member creation conflicts, permission errors and validation failures safely", async t => {
  const { openBykeyProvisionClient } = bykeyCore;
  const solve = t.mock.fn(async () => clearance);
  for (const [reason, code] of [["conflict", "conflict"], ["forbidden", "forbidden"], ["rejected", "rejected"], ["rate_limit", "rateLimit"], ["upstream", "upstream"]]) {
    const client = openBykeyProvisionClient(username, password, config, {
      solve,
      createTransport: async () => { throw new BykeyTransportError(reason); },
    });
    await expectCode(client.createMember({ name: "bykey005", username: "bykey005", password: "fixture-member-password-16" }), code);
  }
  const transport = t.mock.fn(async () => ({ username: "bykey005" }));
  const client = openBykeyProvisionClient(username, password, config, { solve, createTransport: transport });
  for (const bad of [
    { name: "", username: "bykey005", password: "fixture-member-password-16" },
    { name: "bad\nname", username: "bykey005", password: "fixture-member-password-16" },
    { name: "bykey005", username: "bad user", password: "fixture-member-password-16" },
    { name: "bykey005", username: "bykey005", password: "short" },
    { name: "bykey005", username: "bykey005", password: "fixture-member-password-16".padEnd(129, "x") },
    { name: "bykey005bykey005", username: "bykey005bykey005", password: "bykey005bykey005" },
  ]) {
    await assert.rejects(client.createMember(bad), error => error instanceof BykeyError && ["rejected", "invalidUsername", "invalidPassword"].includes(error.code));
  }
  assert.equal(transport.mock.callCount(), 0);
  await assert.rejects(client.listMembers("bad query"), error => error instanceof BykeyError && error.code === "invalidUsername");
  await assert.rejects(async () => openBykeyProvisionClient("bad user", password, config, { solve }), error => error instanceof BykeyError && error.code === "invalidUsername");
  await assert.rejects(async () => openBykeyProvisionClient(username, "", config, { solve }), error => error instanceof BykeyError && error.code === "invalidPassword");
});

test("generates a 16-character Liangxu member password meeting upstream rules", () => {
  const { generateAutoProvisionPassword } = require("../lib/auto-provision-names.ts");
  for (let index = 0; index < 50; index++) {
    const password = generateAutoProvisionPassword(16);
    assert.equal(password.length, 16);
    assert.match(password, /[a-z]/);
    assert.match(password, /[A-Z]/);
    assert.match(password, /\d/);
    assert.equal(password.trim(), password);
  }
  assert.throws(() => generateAutoProvisionPassword(11), RangeError);
  assert.throws(() => generateAutoProvisionPassword(129), RangeError);
});
