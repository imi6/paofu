const test = require("node:test");
const assert = require("node:assert/strict");
const {
  validateYesCaptchaClientKey, validateYesCaptchaProxy, validateYesCaptchaNode, yesCaptchaBase, YesCaptchaConfigError,
} = require("../lib/yescaptcha-config.ts");
const { solveYesCaptchaCloudflare, YesCaptchaError } = require("../lib/yescaptcha.ts");

const key = "fixture-yescaptcha-client-key";
const proxy = "http://fixture-user:fixture-pass@proxy.example.test:8080";
const config = { clientKey: key, proxy, node: "intl" };
const clearance = {
  cookies: { cf_clearance: "fixture-clearance-value", __cf_bm: "fixture-bm" },
  user_agent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/155.0.0.0 Safari/537.36",
  request_headers: { "accept-language": "zh-CN,zh;q=0.9", "sec-ch-ua-platform": '"Linux"', cookie: "must-not-forward", "user-agent": "must-not-forward" },
};
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });

async function expectReason(promise, reason) {
  await assert.rejects(promise, error => {
    assert.ok(error instanceof YesCaptchaError);
    assert.equal(error.reason, reason);
    for (const secret of [key, proxy, "fixture-pass"]) assert.equal(String(error.message).includes(secret), false);
    return true;
  });
}

test("validates YesCaptcha keys, required public HTTP/SOCKS5 proxies and nodes", () => {
  assert.equal(validateYesCaptchaClientKey(` ${key} `), key);
  assert.throws(() => validateYesCaptchaProxy(""), YesCaptchaConfigError);
  assert.throws(() => validateYesCaptchaProxy("   "), YesCaptchaConfigError);
  assert.equal(validateYesCaptchaProxy(` ${proxy} `), proxy);
  assert.equal(validateYesCaptchaProxy("socks5://proxy.example.test:1080"), "socks5://proxy.example.test:1080");
  assert.equal(validateYesCaptchaNode("cn"), "cn");
  assert.equal(yesCaptchaBase("intl"), "https://api.yescaptcha.com");
  assert.equal(yesCaptchaBase("cn"), "https://cn.yescaptcha.com");
  for (const bad of ["", " ", "contains space", "line\nbreak", "x".repeat(501)]) {
    assert.throws(() => validateYesCaptchaClientKey(bad), YesCaptchaConfigError);
  }
  for (const bad of [
    "proxy.example.test:8080", "https://proxy.example.test:8080", "http://proxy.example.test",
    "http://localhost:8080", "http://127.0.0.1:8080", "http://10.1.2.3:8080", "http://192.168.1.2:8080",
    "http://172.20.1.2:8080", "http://198.18.0.4:8080", "socks5://user:pass@proxy.example.test:1080",
    "http://proxy.example.test:8080/#hash", "http://proxy.example.test:8080\nx", `http://${"a".repeat(1001)}.test:80`,
  ]) assert.throws(() => validateYesCaptchaProxy(bad), YesCaptchaConfigError, bad);
  for (const bad of ["", "global", "http://api.yescaptcha.com", null]) assert.throws(() => validateYesCaptchaNode(bad), YesCaptchaConfigError);
});

test("creates CloudFlareTaskS3 with required cf_clearance and polls until ready without leaking inputs", async t => {
  const timeout = t.mock.method(AbortSignal, "timeout");
  let calls = 0;
  const fetcher = t.mock.fn(async (url, init) => {
    calls++;
    assert.equal(url.startsWith("https://api.yescaptcha.com/"), true);
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert.equal(new Headers(init.headers).get("content-type"), "application/json");
    if (calls === 1) return json({ errorId: 0, taskId: "fixture-task-123456" });
    if (calls === 2) return json({ errorId: 0, status: "processing" });
    return json({ errorId: 0, status: "ready", solution: clearance });
  });
  const sleep = t.mock.fn(async () => {});
  const result = await solveYesCaptchaCloudflare(config, { fetcher, sleep });
  assert.equal(fetcher.mock.callCount(), 3);
  assert.deepEqual(sleep.mock.calls.map(call => call.arguments), [[5000], [5000]]);
  assert.equal(fetcher.mock.calls[0].arguments[0], "https://api.yescaptcha.com/createTask");
  const create = JSON.parse(fetcher.mock.calls[0].arguments[1].body);
  assert.deepEqual(create, {
    clientKey: key,
    task: {
      type: "CloudFlareTaskS3", websiteURL: "https://agy.bykey.ai/", proxy,
      requiredCookies: ["cf_clearance"], blockImage: true,
    },
  });
  assert.equal(fetcher.mock.calls[1].arguments[0], "https://api.yescaptcha.com/getTaskResult");
  assert.deepEqual(JSON.parse(fetcher.mock.calls[1].arguments[1].body), { clientKey: key, taskId: "fixture-task-123456" });
  assert.deepEqual(timeout.mock.calls[0].arguments, [20000]);
  assert.equal(result.userAgent, clearance.user_agent);
  assert.deepEqual(result.cookies, clearance.cookies);
  assert.deepEqual(result.requestHeaders, { "accept-language": "zh-CN,zh;q=0.9", "sec-ch-ua-platform": '"Linux"' });
  assert.equal(JSON.stringify(result).includes(key), false);
  assert.equal(JSON.stringify(result).includes(proxy), false);
});

test("merges companion Cloudflare cookies from the solver Cookie header without overriding returned cookies", async t => {
  const solution = {
    ...clearance,
    cookies: { cf_clearance: "fixture-clearance-value" },
    request_headers: {
      cookie: "__cf_bm=bm-from-header; cf_clearance=ignored; bad name=1; __proto__=x; extra=a=b",
      "accept-language": "zh-CN,zh;q=0.9",
    },
  };
  const fetcher = t.mock.fn(async url => url.endsWith("/createTask")
    ? json({ errorId: 0, taskId: "fixture-task-123456" })
    : json({ errorId: 0, status: "ready", solution }));
  const result = await solveYesCaptchaCloudflare(config, { fetcher, sleep: async () => {} });
  assert.deepEqual(result.cookies, {
    cf_clearance: "fixture-clearance-value",
    __cf_bm: "bm-from-header",
    extra: "a=b",
  });
  assert.deepEqual(result.requestHeaders, { "accept-language": "zh-CN,zh;q=0.9" });
  assert.equal(JSON.stringify(result).includes("must-not-forward"), false);
});

test("requires a proxy and never calls YesCaptcha without one", async t => {
  for (const emptyProxy of ["", "   "]) {
    const fetcher = t.mock.fn(async () => json({ errorId: 0, taskId: "fixture-task-123456" }));
    await expectReason(solveYesCaptchaCloudflare({ ...config, proxy: emptyProxy }, { fetcher, sleep: async () => {} }), "proxy");
    assert.equal(fetcher.mock.callCount(), 0);
  }
});

test("uses the China node when selected", async t => {
  const fetcher = t.mock.fn(async () => json({ errorId: 1, errorCode: "ERROR_TASKID_INVALID", errorDescription: "fixture" }));
  const sleep = t.mock.fn(async () => {});
  await expectReason(solveYesCaptchaCloudflare({ ...config, node: "cn" }, { fetcher, sleep }), "invalidResponse");
  assert.equal(fetcher.mock.calls[0].arguments[0], "https://cn.yescaptcha.com/createTask");
  assert.equal(sleep.mock.callCount(), 0);
});

test("maps YesCaptcha error codes to safe failure categories", async t => {
  const cases = [
    ["ERROR_ZERO_BALANCE", "balance"],
    ["ERROR_KEY_QUOTA_EXCEEDED", "balance"],
    ["ERROR_KEY_DOES_NOT_EXIST", "config"],
    ["ERROR_KEY_EXPIRED", "config"],
    ["ERROR_KEY_IP_NOT_ALLOWED", "config"],
    ["ERROR_REQUIRED_FIELDS", "config"],
    ["ERROR_PROXY_CONNECT_REFUSED", "proxy"],
    ["ERROR_PROXY_BANNED", "proxy"],
    ["ERROR_CAPTCHA_UNSOLVABLE", "challenge"],
    ["ERROR_TASK_TIMEOUT", "timeout"],
    ["ERROR_NO_SLOT_AVAILABLE", "unavailable"],
    ["ERROR_INTERNAL_SERVER_ERROR", "unavailable"],
    ["ERROR_TASKID_INVALID", "invalidResponse"],
  ];
  for (const [errorCode, reason] of cases) {
    const fetcher = t.mock.fn(async () => json({ errorId: 1, errorCode, errorDescription: `private ${key} ${proxy}` }));
    await expectReason(solveYesCaptchaCloudflare(config, { fetcher, sleep: async () => {} }), reason);
    assert.equal(fetcher.mock.callCount(), 1);
  }
});

test("rejects incomplete clearance, forbidden headers, HTTP errors and oversized replies", async t => {
  const noClearance = { ...clearance, cookies: { __cf_bm: "only-bm" } };
  let fetcher = t.mock.fn(async url => url.endsWith("/createTask") ? json({ errorId: 0, taskId: "fixture-task-123456" }) : json({ errorId: 0, status: "ready", solution: noClearance }));
  await expectReason(solveYesCaptchaCloudflare(config, { fetcher, sleep: async () => {} }), "invalidResponse");

  const newlineHeader = {
    ...clearance,
    request_headers: {
      "accept-language": "ok\r\nX-Injected: 1", "x-number": 5, cookie: "must-not-forward",
      "sec-ch-ua-platform": '"Linux"',
    },
  };
  fetcher = t.mock.fn(async url => url.endsWith("/createTask") ? json({ errorId: 0, taskId: "fixture-task-123456" }) : json({ errorId: 0, status: "ready", solution: newlineHeader }));
  const filtered = await solveYesCaptchaCloudflare(config, { fetcher, sleep: async () => {} });
  assert.deepEqual(filtered.requestHeaders, { "sec-ch-ua-platform": '"Linux"' });
  assert.deepEqual(filtered.cookies, clearance.cookies);
  assert.equal(filtered.userAgent, clearance.user_agent);

  const failed = t.mock.fn(async () => json({ errorId: 0 }, 500));
  await expectReason(solveYesCaptchaCloudflare(config, { fetcher: failed, sleep: async () => {} }), "unavailable");
  for (const response of [
    new Response("not json", { headers: { "Content-Type": "application/json" } }),
    new Response("{}", { headers: { "Content-Type": "text/html" } }),
    new Response(JSON.stringify({ errorId: 0, padding: "x".repeat(300_000) }), { headers: { "Content-Type": "application/json" } }),
  ]) {
    fetcher = t.mock.fn(async () => response);
    await expectReason(solveYesCaptchaCloudflare(config, { fetcher, sleep: async () => {} }), "invalidResponse");
  }

  const redirected = Object.defineProperty(json({ errorId: 0, taskId: "fixture-task-123456" }), "redirected", { value: true });
  fetcher = t.mock.fn(async () => redirected);
  await expectReason(solveYesCaptchaCloudflare(config, { fetcher, sleep: async () => {} }), "invalidResponse");

  const networkError = t.mock.fn(async () => { throw Error(`socket ${proxy}`); });
  await expectReason(solveYesCaptchaCloudflare(config, { fetcher: networkError, sleep: async () => {} }), "unavailable");
});

test("times out after the configured polling window", async t => {
  let calls = 0;
  const fetcher = t.mock.fn(async url => {
    calls++;
    if (url.endsWith("/createTask")) return json({ errorId: 0, taskId: "fixture-task-123456" });
    return json({ errorId: 0, status: "processing" });
  });
  await expectReason(solveYesCaptchaCloudflare(config, { fetcher, sleep: async () => {} }), "timeout");
  assert.equal(calls, 37);
});
