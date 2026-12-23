const test = require("node:test");
const assert = require("node:assert/strict");
const { readApiHubKnife, ApiHubKnifeError } = require("../lib/apihub-knife.ts");
const { knifeUnitsToFour, formatKnifeUsd, roundUsdToFour } = require("../lib/knife-usd.ts");
const { localizeMessage } = require("../lib/i18n-messages.ts");
const adminAccess = require("../lib/admin-access.ts");
const core = require("../lib/apihub-knife.ts");
const { queryApiHubKnifeAction } = require("../app/admin/apihub/actions.ts");

const urls = {
  login: "https://apihub.nicoai.store/api/v1/auth/login",
  statements: "https://apihub.nicoai.store/api/v1/statements?settlement=downstream",
};
const username = "fixture_supplier";
const password = "fixture-password-only";
const token = "fixture.jwt.token-not-a-real-secret";
const at = new Date("2026-12-21T03:04:05.000Z");
const headers = { "Content-Type": "application/json; charset=utf-8" };
const json = (body, status = 200) => new Response(body, { status, headers });
const login = (role = "supplier") => json(JSON.stringify({ token, user: { username, role } }));
const statement = items => json(JSON.stringify({ items }));
const api = (t, statementsBody = statement([]), loginResponse = login()) => t.mock.fn(async url => (
  url === urls.login ? loginResponse : statementsBody
));

async function expectCode(promise, code) {
  await assert.rejects(promise, error => error instanceof ApiHubKnifeError && error.code === code && !String(error.message).includes(password));
}

test("logs in with the fixed APIHub endpoint, keeps credentials out of the result, and reads My bills", async t => {
  const timeout = t.mock.method(AbortSignal, "timeout");
  const fetch = api(t);
  const result = await readApiHubKnife(` ${username} `, password, fetch, () => at);

  assert.deepEqual(result, {
    username, totalUsd: "0.0000", settledUsd: "0.0000", unsettledUsd: "0.0000", entryCount: 0, fetchedAt: at.toISOString(),
  });
  assert.equal(fetch.mock.callCount(), 2);
  const [loginUrl, loginInit] = fetch.mock.calls[0].arguments;
  assert.equal(loginUrl, urls.login);
  assert.deepEqual({ method: loginInit.method, redirect: loginInit.redirect, cache: loginInit.cache }, { method: "POST", redirect: "error", cache: "no-store" });
  assert.deepEqual(JSON.parse(loginInit.body), { username, password });
  const loginHeaders = new Headers(loginInit.headers);
  assert.equal(loginHeaders.get("content-type"), "application/json");
  assert.equal(loginHeaders.get("authorization"), null);

  const [statementsUrl, statementsInit] = fetch.mock.calls[1].arguments;
  assert.equal(statementsUrl, urls.statements);
  assert.deepEqual({ method: statementsInit.method, redirect: statementsInit.redirect, cache: statementsInit.cache, body: statementsInit.body }, { method: "GET", redirect: "error", cache: "no-store", body: undefined });
  const statementsHeaders = new Headers(statementsInit.headers);
  assert.equal(statementsHeaders.get("authorization"), `Bearer ${token}`);
  assert.deepEqual(timeout.mock.calls[0].arguments, [15000]);
  assert.equal(loginInit.signal, timeout.mock.calls[0].result);
  assert.equal(statementsInit.signal, timeout.mock.calls[0].result);

  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes(password), false);
  assert.equal(serialized.includes(token), false);
});

test("keeps password spacing, trims the username and rejects malformed credentials before any request", async t => {
  const fetch = api(t);
  const spaced = "  pass with spaces  ";
  await readApiHubKnife("  fixture_supplier  ", spaced, fetch, () => at);
  assert.deepEqual(JSON.parse(fetch.mock.calls[0].arguments[1].body), { username, password: spaced });

  const blocked = t.mock.fn();
  for (const bad of [null, undefined, 42, "", "   ", "two words", "line\nbreak", "a".repeat(129)]) {
    await expectCode(readApiHubKnife(bad, password, blocked), "invalidUsername");
  }
  for (const bad of [null, undefined, 42, "", "line\nbreak", "tab\tpassword", "x".repeat(257)]) {
    await expectCode(readApiHubKnife(username, bad, blocked), "invalidPassword");
  }
  assert.equal(blocked.mock.callCount(), 0);
});

test("sums own non-expanded entries exactly, includes null settled as zero, and excludes descendant detail rows", async t => {
  const fetch = api(t, statement([
    { knife_usd: 10.12345, settled_knife_usd: 2.5 },
    { knife_usd: "3.0001", settled_knife_usd: null, is_subtree_detail: false },
    { knife_usd: 0, settled_knife_usd: 0 },
    { knife_usd: 1000, settled_knife_usd: 500, is_subtree_detail: true },
  ]));
  const result = await readApiHubKnife(username, password, fetch, () => at);
  assert.deepEqual(
    { total: result.totalUsd, settled: result.settledUsd, unsettled: result.unsettledUsd, entries: result.entryCount },
    { total: "13.1236", settled: "2.5000", unsettled: "10.6236", entries: 3 },
  );
});

test("sums downstream rollup entries from an org_admin account without double-counting subtree contributors", async t => {
  const fetch = api(t, json(JSON.stringify({
    items: [
      {
        supplier_username: "down_a", knife_usd: 29.5933, knife_own_usd: 29.5933, settled_knife_usd: 0,
        settlement: "downstream", knife_rollup: true,
        subtree_contributors: [{ username: "down_a", knife_usd: 29.5933, subtree_knife_usd: 29.5933, is_self: true }],
      },
      {
        supplier_username: "down_b", knife_usd: 10.5, knife_own_usd: 4.25, settled_knife_usd: 2.0001,
        settlement: "downstream", knife_rollup: true,
        subtree_contributors: [
          { username: "down_b", knife_usd: 4.25, subtree_knife_usd: 4.25, is_self: true },
          { username: "sub_c", knife_usd: 6.25, subtree_knife_usd: 6.25, is_self: false },
        ],
      },
    ],
    scope_role: "org_admin", settlement: "downstream", hierarchy: "org_admin",
    visibility: "full_tree_hang_under", settle_scope: "direct_only",
  })), login("org_admin"));
  const result = await readApiHubKnife(username, password, fetch, () => at);
  assert.equal(fetch.mock.calls[1].arguments[0], urls.statements);
  assert.deepEqual(
    { total: result.totalUsd, settled: result.settledUsd, unsettled: result.unsettledUsd, entries: result.entryCount },
    { total: "40.0933", settled: "2.0001", unsettled: "38.0932", entries: 2 },
  );
});

test("rounds to at most four decimal places, clamps negative unsettled to zero and formats with grouping", async t => {
  assert.equal(knifeUnitsToFour(50_000_000_000_000n), "0.0001");
  assert.equal(knifeUnitsToFour(1_999_950_000_000_000_000_000n), "1999.9500");
  assert.equal(knifeUnitsToFour(-50_000_000_000_000n), "-0.0001");
  assert.equal(knifeUnitsToFour(-1n), "0.0000");
  for (const [input, expected] of [
    ["0.0000", "$0.00"], ["12.3400", "$12.34"], ["1234.5000", "$1,234.50"],
    ["0.1234", "$0.1234"], ["1234567890.0001", "$1,234,567,890.0001"],
    ["-1.2000", "-$1.20"], ["-0.0000", "$0.00"], ["not-money", "—"],
  ]) assert.equal(formatKnifeUsd(input), expected, input);
  assert.equal(formatKnifeUsd(roundUsdToFour("162531.148774525")), "$162,531.1488");
  assert.equal(roundUsdToFour("0.00005"), "0.0001");
  assert.equal(roundUsdToFour("-0.00005"), "-0.0001");
  assert.equal(roundUsdToFour("bad"), null);

  const result = await readApiHubKnife(username, password,
    api(t, statement([{ knife_usd: 1.25, settled_knife_usd: 2.75 }])), () => at);
  assert.deepEqual([result.totalUsd, result.settledUsd, result.unsettledUsd], ["1.2500", "2.7500", "0.0000"]);

  const exact = api(t, json('{"items":[{"knife_usd":999999999999.123456789012345678,"settled_knife_usd":0.00005}]}'));
  const large = await readApiHubKnife(username, password, exact, () => at);
  assert.deepEqual([large.totalUsd, large.settledUsd, large.unsettledUsd], ["999999999999.1235", "0.0001", "999999999999.1234"]);
});

test("wrong password and forbidden supplier bills fail without exposing upstream data", async t => {
  for (const status of [401, 403]) {
    const body = JSON.stringify({ detail: `denied ${password}` });
    const fetch = t.mock.fn(async () => json(body, status));
    await expectCode(readApiHubKnife(username, password, fetch), "auth");
    assert.equal(fetch.mock.callCount(), 1);
  }
  for (const role of ["org_admin", "admin", "super_admin", "retail"]) {
    const fetch = t.mock.fn(async url => url === urls.login ? login(role) : statement([]));
    const result = await readApiHubKnife(username, password, fetch);
    assert.equal(result.entryCount, 0);
    assert.equal(fetch.mock.callCount(), 2);
  }
  const forbidden = t.mock.fn(async url => url === urls.login ? login() : json("forbidden", 403));
  await expectCode(readApiHubKnife(username, password, forbidden), "notSupplier");
  assert.equal(forbidden.mock.callCount(), 2);
  // Malformed login replies still fail before requesting statements.
  const malformed = t.mock.fn(async () => json(JSON.stringify({ token: `${token}\n`, user: { role: "supplier" } })));
  await expectCode(readApiHubKnife(username, password, malformed), "invalidResponse");
  assert.equal(malformed.mock.callCount(), 1);
});

test("network errors and HTTP errors fail closed instead of becoming zero", async t => {
  const passwordLeak = `socket closed password=${password}`;
  const network = t.mock.fn(async () => { throw Error(passwordLeak); });
  await expectCode(readApiHubKnife(username, password, network), "unavailable");

  for (const status of [400, 429, 500, 503]) {
    const fetch = t.mock.fn(async () => json(JSON.stringify({ error: password }), status));
    await expectCode(readApiHubKnife(username, password, fetch), "unavailable");
    assert.equal(fetch.mock.callCount(), 1);
  }
});

test("redirected, non-JSON, malformed or oversized login responses fail closed", async t => {
  for (const malformed of [
    "", "not json", "null", "[]", JSON.stringify({ user: { role: "supplier" } }),
    JSON.stringify({ token: "short", user: { role: "supplier" } }),
    JSON.stringify({ token, user: { role: "supplier" } }) + password,
  ]) {
    const fetch = t.mock.fn(async () => json(malformed));
    await expectCode(readApiHubKnife(username, password, fetch), "invalidResponse");
    assert.equal(fetch.mock.callCount(), 1);
  }
  const html = t.mock.fn(async () => new Response("<html>login</html>", { headers: { "Content-Type": "text/html" } }));
  await expectCode(readApiHubKnife(username, password, html), "invalidResponse");

  const guard = t.mock.fn(async () => new Response('<script src="/_guard/html.js?js=click_html"></script>', {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  }));
  await expectCode(readApiHubKnife(username, password, guard), "verification");

  const redirectedResponse = Object.defineProperty(login(), "redirected", { value: true });
  const redirect = t.mock.fn(async () => redirectedResponse);
  await expectCode(readApiHubKnife(username, password, redirect), "invalidResponse");

  const declared = new Response(JSON.stringify({ token, user: { role: "supplier" } }), {
    headers: { ...headers, "Content-Length": "65537" },
  });
  const headerFetch = t.mock.fn(async () => declared);
  await expectCode(readApiHubKnife(username, password, headerFetch), "invalidResponse");

  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(Buffer.alloc(65_536, 0x20));
      controller.enqueue(Buffer.from("{"));
    },
    cancel() { cancelled = true; },
  });
  const streamFetch = t.mock.fn(async () => new Response(stream, { headers }));
  await expectCode(readApiHubKnife(username, password, streamFetch), "invalidResponse");
  assert.equal(cancelled, true);
});

test("missing or malformed statement rows and amounts fail closed, while no entries is a real zero", async t => {
  for (const payload of [
    "not json", "[]", "{}", '{"items":{}}', '{"items":[null]}', '{"items":[{"settled_knife_usd":1}]}',
    '{"items":[{"knife_usd":null}]}', '{"items":[{"knife_usd":"NaN"}]}', '{"items":[{"knife_usd":"+1"}]}',
    '{"items":[{"knife_usd":""}]}', '{"items":[{"knife_usd":true}]}',
    '{"items":[{"knife_usd":1,"settled_knife_usd":"1.2.3"}]}', '{"items":[{"knife_usd":1000000000000001}]}',
  ]) {
    await expectCode(readApiHubKnife(username, password, api(t, json(payload))), "invalidResponse");
  }
  const result = await readApiHubKnife(username, password, api(t), () => at);
  assert.equal(result.unsettledUsd, "0.0000");
  assert.equal(result.entryCount, 0);
});

test("the admin action requires an admin session before reading input or fetching APIHub", async t => {
  t.mock.method(adminAccess, "adminAccessRedirect", async () => "/console/team/login");
  const read = t.mock.method(core, "readApiHubKnife", async () => { throw Error("should not read"); });
  const data = new FormData();
  data.set("username", username);
  data.set("password", password);
  const result = await queryApiHubKnifeAction(data);
  assert.equal(result.ok, false);
  assert.equal(result.message, "");
  assert.equal(result.redirectTo, "/console/team/login");
  assert.equal(typeof result.seq, "number");
  assert.equal(read.mock.callCount(), 0);
});

test("the admin action returns only summary fields and maps failures to safe messages", async t => {
  t.mock.method(adminAccess, "adminAccessRedirect", async () => null);
  const read = t.mock.method(core, "readApiHubKnife", async (name, pass) => {
    assert.equal(name, username);
    assert.equal(pass, password);
    return { username, totalUsd: "9.5000", settledUsd: "4.0000", unsettledUsd: "5.5000", entryCount: 2, fetchedAt: at.toISOString() };
  });
  const data = new FormData();
  data.set("username", username);
  data.set("password", password);
  const result = await queryApiHubKnifeAction(data);
  assert.equal(result.ok, true);
  assert.equal(result.result.unsettledUsd, "5.5000");
  assert.equal(JSON.stringify(result).includes(password), false);
  assert.equal(JSON.stringify(result).includes(token), false);
  assert.deepEqual(Object.keys(result.result).sort(), ["entryCount", "fetchedAt", "settledUsd", "totalUsd", "unsettledUsd", "username"]);

  for (const code of ["invalidUsername", "invalidPassword", "auth", "notSupplier", "unavailable", "verification", "invalidResponse"]) {
    read.mock.mockImplementation(async () => { throw new core.ApiHubKnifeError(code); });
    const failed = await queryApiHubKnifeAction(data);
    assert.equal(failed.ok, false);
    assert.ok(failed.message);
    assert.equal(failed.message.includes(password), false);
    assert.equal(failed.message.includes(token), false);
    assert.doesNotMatch(localizeMessage(failed.message, "en"), /[\p{Script=Han}]/u, "English error translation");
  }
  read.mock.mockImplementation(async () => { throw Error(`database leaked ${password} and ${token}`); });
  const unknown = await queryApiHubKnifeAction(data);
  assert.deepEqual(unknown, { ok: false, message: "APIHub 查询失败，请稍后重试。" });
});

test("reads, sends and rotates the APIHub _ok3_ cookie across login and statements", async t => {
  const writes = [];
  const jar = { read: async () => "cookie-before", write: async value => { writes.push(value); } };
  const fetched = [];
  const fetch = t.mock.fn(async (url, init) => {
    fetched.push({ url, cookie: new Headers(init.headers).get("cookie") });
    const response = url === urls.login ? login() : statement([]);
    const next = url === urls.login ? "cookie-from-login" : "cookie-from-statements";
    response.headers.append("set-cookie", `_ok3_=${next}; Path=/; Max-Age=604800; HttpOnly; Secure`);
    return response;
  });
  const result = await readApiHubKnife(username, password, fetch, () => at, jar);
  assert.equal(result.unsettledUsd, "0.0000");
  assert.deepEqual(fetched, [
    { url: urls.login, cookie: "_ok3_=cookie-before" },
    { url: urls.statements, cookie: "_ok3_=cookie-from-login" },
  ]);
  assert.deepEqual(writes, ["cookie-from-login", "cookie-from-statements"]);
  assert.equal(writes.some(value => value.includes(token)), false);
});

test("omits the cookie header when none is stored and ignores empty or invalid rotations", async t => {
  const writes = [];
  const jar = { read: async () => null, write: async value => { writes.push(value); } };
  const seen = [];
  const fetch = t.mock.fn(async (url, init) => {
    seen.push(new Headers(init.headers).get("cookie"));
    const response = url === urls.login ? login() : statement([]);
    if (url === urls.login) {
      response.headers.append("set-cookie", "guard=abc; Path=/");
      response.headers.append("set-cookie", "_ok3_=; Max-Age=0; Path=/");
      response.headers.append("set-cookie", "_ok3_=bad value; Path=/");
    } else {
      response.headers.append("set-cookie", "guardret=xyz; Path=/");
      response.headers.append("set-cookie", "_ok3_=cookie-later; Path=/");
    }
    return response;
  });
  const result = await readApiHubKnife(username, password, fetch, () => at, jar);
  assert.equal(result.entryCount, 0);
  assert.deepEqual(seen, [null, null]);
  assert.deepEqual(writes, ["cookie-later"]);
});

test("a failure to persist a rotated cookie fails closed without leaking secrets", async t => {
  const jar = { read: async () => "cookie-before", write: async () => { throw new Error(`database leaked ${password}`); } };
  const fetch = t.mock.fn(async url => {
    const response = url === urls.login ? login() : statement([]);
    response.headers.append("set-cookie", "_ok3_=cookie-next; Path=/");
    return response;
  });
  await expectCode(readApiHubKnife(username, password, fetch, () => at, jar), "unavailable");
  assert.equal(fetch.mock.callCount(), 1);
});

test("serializes concurrent APIHub queries so each one uses the latest rotated cookie", async t => {
  let stored = null;
  let reads = 0;
  const jar = {
    read: async () => { reads++; return stored; },
    write: async value => { stored = value; },
  };
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let startedResolve;
  const started = new Promise(resolve => { startedResolve = resolve; });
  let first = true;
  const seen = [];
  const fetch = t.mock.fn(async (url, init) => {
    if (first) { first = false; startedResolve(); await gate; }
    seen.push({ url, cookie: new Headers(init.headers).get("cookie") });
    const response = url === urls.login ? login() : statement([]);
    response.headers.append("set-cookie", `_ok3_=rotated-${seen.length}; Path=/`);
    return response;
  });

  const one = readApiHubKnife(username, password, fetch, () => at, jar);
  const two = readApiHubKnife(username, password, fetch, () => at, jar);
  await started;
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(reads, 1);
  release();
  await Promise.all([one, two]);

  const logins = seen.filter(entry => entry.url === urls.login);
  assert.equal(logins.length, 2);
  assert.equal(logins[0].cookie, null);
  assert.equal(logins[1].cookie, "_ok3_=rotated-2");
  assert.equal(stored, "rotated-4");
});

test("all new admin query messages have English translations without leaking Chinese", () => {
  for (const zh of [
    "请填写有效的 APIHub 账号。", "请填写有效的 APIHub 密码。", "APIHub 账号或密码不正确。",
    "APIHub 登录成功，但当前账号没有读取供应商账单的权限。请确认使用的是供货账号。", "暂时无法从 APIHub 获取数据，请稍后重试。",
    "APIHub 当前要求完成人机验证，请先在供应商查询页配置有效的验证 Cookie 后重试。",
    "APIHub 返回的数据不完整，暂时无法确认未结算刀数。", "APIHub 查询失败，请稍后重试。",
    "请粘贴有效的 APIHub 验证 Cookie（_ok3_）。", "APIHub 验证 Cookie 保存失败，请稍后重试。",
  ]) {
    const en = localizeMessage(zh, "en");
    assert.notEqual(en, zh);
    assert.doesNotMatch(en, /[\p{Script=Han}]/u);
  }
});
