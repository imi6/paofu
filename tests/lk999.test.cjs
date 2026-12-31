"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { URL } = require("node:url");
const { Lk999Error, readLk999Summary, readLk999Account, openLk999ProvisionClient } = require("../lib/lk999.ts");

const KEY = Buffer.from("fafab89281b9d486d29ecd1e77dfb870399c80853d12ff7b93e9320764bf7326", "hex");
const originalFetch = global.fetch;

function encryptResponse(method, pathname, body) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", KEY, iv);
  cipher.setAAD(Buffer.from(`RES ${method} ${pathname}`));
  const plain = Buffer.concat([Buffer.from([0]), Buffer.from(JSON.stringify(body), "utf8")]);
  const out = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  return Buffer.concat([iv, out]).toString("base64url");
}

function decryptRequest(method, pathname, text) {
  const buf = Buffer.from(text.trim(), "base64url");
  const iv = buf.subarray(0, 12);
  const data = buf.subarray(12);
  const decipher = crypto.createDecipheriv("aes-256-gcm", KEY, iv);
  decipher.setAAD(Buffer.from(`REQ ${method} ${pathname}`));
  decipher.setAuthTag(data.subarray(data.length - 16));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]).toString("utf8"));
}

function response(method, pathname, body, status = 200) {
  return new Response(encryptResponse(method, pathname, body), {
    status,
    headers: { "content-type": "text/plain" },
  });
}

function ok(method, pathname, data) {
  return response(method, pathname, { code: 0, message: "操作成功", data });
}

function mockFetch(handler) {
  const calls = [];
  global.fetch = async (url, init = {}) => {
    const parsed = new URL(String(url));
    const method = init.method || "GET";
    const pathname = parsed.pathname;
    let payload = null;
    if (method === "GET") {
      const enc = parsed.searchParams.get("_e");
      if (enc) payload = decryptRequest(method, pathname, enc);
    } else if (typeof init.body === "string") {
      payload = decryptRequest(method, pathname, init.body);
    }
    const call = { url: String(url), pathname, method, init, payload };
    calls.push(call);
    return handler(call);
  };
  return calls;
}

test.afterEach(() => { global.fetch = originalFetch; });

function captchaDisabled(call) {
  return ok("GET", call.pathname, { click: false, enabled: false, turnstile: "0x4AAAAAAG_kzCsIYVC6InP0" });
}

function login(call) {
  return ok("POST", call.pathname, { token: "fixture.jwt.token", id: 1, login_name: "lk9admin", role: "supplier" });
}

function member(overrides = {}) {
  return {
    id: 1,
    login_name: "lk9zzs001",
    status: 1,
    admin_locked: false,
    contact: "",
    remark: "",
    no_discount: true,
    balance: 12.5,
    account_total: 3,
    account_online: 2,
    account_rows: 4,
    cost_total_usd: 25.5,
    cost_total_cny: 170,
    cost_7d_usd: 3.25,
    cost_7d_cny: 22,
    priced_models: 1,
    created_at: "2026-12-01 00:00:00",
    last_login_at: "2026-12-30 12:00:00",
    ...overrides,
  };
}

test("lk999 logs in with an encrypted transport and reads sub-accounts plus withdrawal balance", async () => {
  const calls = mockFetch((call) => {
    if (call.pathname === "/api/v1/auth/captcha") return captchaDisabled(call);
    if (call.pathname === "/api/v1/auth/login") return login(call);
    if (call.pathname === "/api/v1/supplier/sub-accounts") {
      return ok("GET", call.pathname, { list: [member(), member({ login_name: "lk9zzs002", status: 0, cost_total_usd: 4.5, balance: 0 })] });
    }
    if (call.pathname === "/api/v1/withdrawals/balance") {
      return ok("GET", call.pathname, { balance: 8.75, open_settlements: 2 });
    }
    throw new Error(`unexpected ${call.method} ${call.pathname}`);
  });

  const result = await readLk999Summary("lk9admin", "fixture-pass", fetch, null);
  assert.equal(result.username, "lk9admin");
  assert.equal(result.memberCount, 2);
  assert.equal(result.activeCount, 1);
  assert.equal(result.totalUsd, "30.0000");
  assert.equal(result.settledUsd, "0.0000");
  assert.equal(result.unsettledUsd, "30.0000");
  assert.equal(result.members[0].balanceUsd, "12.5000");
  assert.equal(result.members[0].weekUsd, "3.2500");
  assert.equal(result.members[0].accountOnline, 2);
  assert.equal(result.members[1].enabled, false);
  assert.equal(result.withdraw.balanceUsd, "8.7500");
  assert.equal(result.withdraw.openSettlements, 2);

  const loginCall = calls.find(call => call.pathname === "/api/v1/auth/login");
  assert.equal(loginCall.init.headers["x-enc"], "1");
  assert.equal(loginCall.init.headers["content-type"], "text/plain");
  assert.deepEqual(loginCall.payload.b, {
    login_name: "lk9admin", password: "fixture-pass", turnstile_token: "", remember: true,
  });
  for (const call of calls.filter(item => item.pathname !== "/api/v1/auth/captcha" && item.pathname !== "/api/v1/auth/login")) {
    assert.equal(call.init.headers.authorization, "Bearer fixture.jwt.token");
  }
});

test("lk999 reads one account's lifetime usage from 60-day bill windows and its balance", async () => {
  const calls = mockFetch((call) => {
    if (call.pathname === "/api/v1/auth/captcha") return captchaDisabled(call);
    if (call.pathname === "/api/v1/auth/login") return login(call);
    if (call.pathname === "/api/v1/withdrawals/balance") {
      return ok("GET", call.pathname, { balance: 1.5, open_settlements: 0 });
    }
    if (call.pathname === "/api/v1/supply/bills") {
      const from = call.payload.q.includes("from=20240101") ? "20240101" : "other";
      const cost = from === "20240101" ? 1.25 : 0.5;
      return ok("GET", call.pathname, { from: from === "20240101" ? "20240101" : "20240229", to: "20240428", totals: { cost_usd: cost } });
    }
    throw new Error(`unexpected ${call.method} ${call.pathname}`);
  });

  const reading = await readLk999Account("lk9zzs001", "fixture-pass", fetch, null);
  assert.equal(reading.username, "lk9zzs001");
  assert.equal(reading.settledUsd, "0.0000");
  assert.equal(reading.balanceUsd, "1.5000");
  assert.equal(reading.openSettlements, 0);
  const billCalls = calls.filter(call => call.pathname === "/api/v1/supply/bills");
  assert.ok(billCalls.length >= 2);
  assert.match(billCalls[0].payload.q, /^from=20240101&to=\d{8}$/);
  assert.equal(reading.totalUsd, `${(1.25 + 0.5 * (billCalls.length - 1)).toFixed(4)}`);
  assert.equal(reading.unsettledUsd, reading.totalUsd);
});

test("lk999 creates a sub-account and reports duplicate usernames as conflicts", async () => {
  const calls = mockFetch((call) => {
    if (call.pathname === "/api/v1/auth/captcha") return captchaDisabled(call);
    if (call.pathname === "/api/v1/auth/login") return login(call);
    if (call.pathname === "/api/v1/supplier/sub-accounts" && call.method === "GET") {
      return ok("GET", call.pathname, { list: [member()] });
    }
    if (call.pathname === "/api/v1/supplier/sub-accounts" && call.method === "POST") {
      return ok("POST", call.pathname, { login_name: call.payload.b.login_name });
    }
    throw new Error(`unexpected ${call.method} ${call.pathname}`);
  });
  const client = await openLk999ProvisionClient("lk9admin", "fixture-pass", fetch, null);
  assert.deepEqual(await client.listMembers(), { usernames: ["lk9zzs001"] });
  assert.deepEqual(await client.createMember({ username: "foo001", password: "fixture-pass-1" }), { username: "foo001" });
  const createCall = calls.find(call => call.method === "POST" && call.pathname === "/api/v1/supplier/sub-accounts");
  assert.deepEqual(createCall.payload.b, {
    login_name: "foo001", password: "fixture-pass-1", contact: "", remark: "", no_discount: true,
  });

  mockFetch((call) => {
    if (call.pathname === "/api/v1/auth/captcha") return captchaDisabled(call);
    if (call.pathname === "/api/v1/auth/login") return login(call);
    if (call.pathname === "/api/v1/supplier/sub-accounts" && call.method === "POST") {
      return response("POST", call.pathname, { code: 40001, message: "账号已存在", data: null });
    }
    throw new Error(`unexpected ${call.method} ${call.pathname}`);
  });
  const duplicate = await openLk999ProvisionClient("lk9admin", "fixture-pass", fetch, null);
  await assert.rejects(duplicate.createMember({ username: "foo001", password: "fixture-pass-1" }), error => {
    assert.ok(error instanceof Lk999Error);
    assert.equal(error.code, "conflict");
    return true;
  });
});

test("lk999 maps rejected sign-in, captcha requirements and bad tokens to safe errors", async () => {
  mockFetch((call) => {
    if (call.pathname === "/api/v1/auth/captcha") return captchaDisabled(call);
    return response("POST", call.pathname, { code: 40100, message: "账号或密码错误", data: null }, 401);
  });
  await assert.rejects(readLk999Summary("lk9admin", "fixture-pass", fetch, null), error => {
    assert.ok(error instanceof Lk999Error);
    assert.equal(error.code, "auth");
    return true;
  });

  mockFetch((call) => {
    if (call.pathname === "/api/v1/auth/captcha") {
      return ok("GET", call.pathname, { click: false, enabled: true, turnstile: "0x4AAAAAAG_kzCsIYVC6InP0" });
    }
    if (call.pathname === "/api/v1/auth/login") {
      return response("POST", call.pathname, { code: 40001, message: "请完成人机验证", data: null }, 400);
    }
    throw new Error(`unexpected ${call.method} ${call.pathname}`);
  });
  await assert.rejects(readLk999Summary("lk9admin", "fixture-pass", fetch, null), error => {
    assert.ok(error instanceof Lk999Error);
    assert.equal(error.code, "captcha_not_configured");
    return true;
  });

  mockFetch((call) => {
    if (call.pathname === "/api/v1/auth/captcha") return captchaDisabled(call);
    if (call.pathname === "/api/v1/auth/login") return ok("POST", call.pathname, { login_name: "lk9admin" });
    throw new Error(`unexpected ${call.method} ${call.pathname}`);
  });
  await assert.rejects(readLk999Summary("lk9admin", "fixture-pass", fetch, null), error => {
    assert.ok(error instanceof Lk999Error);
    assert.equal(error.code, "invalidResponse");
    return true;
  });
});
