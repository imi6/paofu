"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { XlinkError, readXlinkSummary, readXlinkAccount, openXlinkProvisionClient } = require("../lib/xlink.ts");

const originalFetch = global.fetch;

function response(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function mockFetch(handler) {
  const calls = [];
  global.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init);
  };
  return calls;
}

test.afterEach(() => { global.fetch = originalFetch; });

function login() {
  return response({ ok: true, active_username: "admin-01" }, 200, {
    "set-cookie": "xlink_relay_sid=fixture-session; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400",
  });
}

function child(overrides = {}) {
  return {
    username: "sub-01",
    display_name: "Sub 01",
    role: "agent",
    enabled: true,
    max_children: 0,
    active_accounts: 1,
    total_accounts: 2,
    self_amount: 1.25,
    subtree_amount: 3.75,
    created_at: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

function withdraw(overrides = {}) {
  return {
    summary: {
      total_usage_usd: 10.5,
      settled_usage_usd: 4.25,
      pending_usage_usd: 1.25,
      available_usage_usd: 5,
      available_payout_usd: 4.5,
      min_withdraw_usd: 5,
      withdraw_enabled: true,
      has_pending_order: false,
      customer_rate: 1.8,
      fx_rate: 6.8,
      ...overrides,
    },
    wallet: { bsc_address: "", eth_address: "" },
  };
}

test("Xlink logs in with a session cookie and reads children plus withdrawal summary", async () => {
  const calls = mockFetch((url) => {
    if (url.endsWith("/api/admin-login")) return login();
    if (url.includes("/api/relay-hierarchy/overview")) {
      return response({ children: [child(), child({ username: "sub-02", enabled: false, subtree_amount: 0 })] });
    }
    if (url.endsWith("/api/relay-withdraw/overview")) return response(withdraw());
    throw new Error(`unexpected URL ${url}`);
  });

  const result = await readXlinkSummary("admin-01", "fixture-pass", fetch, null);
  assert.equal(result.username, "admin-01");
  assert.equal(result.memberCount, 2);
  assert.equal(result.activeCount, 1);
  assert.equal(result.totalUsd, "10.5000");
  assert.equal(result.settledUsd, "4.2500");
  assert.equal(result.unsettledUsd, "6.2500");
  assert.equal(result.members[0].selfUsd, "1.2500");
  assert.equal(result.members[0].subtreeUsd, "3.7500");
  assert.equal(result.withdraw.availablePayoutUsd, "4.5000");
  assert.equal(result.withdraw.withdrawEnabled, true);

  const loginCall = calls.find(call => call.url.endsWith("/api/admin-login"));
  assert.deepEqual(JSON.parse(loginCall.init.body), { username: "admin-01", password: "fixture-pass", turnstile_token: "" });
  for (const call of calls.filter(item => !item.url.endsWith("/api/admin-login"))) {
    assert.equal(call.init.headers.cookie, "xlink_relay_sid=fixture-session");
  }
});

test("Xlink reads one member account from the withdrawal overview", async () => {
  mockFetch((url) => {
    if (url.endsWith("/api/admin-login")) return login();
    if (url.endsWith("/api/relay-withdraw/overview")) return response(withdraw({ total_usage_usd: 3.75, settled_usage_usd: 1 }));
    throw new Error(`unexpected URL ${url}`);
  });
  const reading = await readXlinkAccount("sub-01", "fixture-pass", fetch, null);
  assert.equal(reading.username, "sub-01");
  assert.equal(reading.totalUsd, "3.7500");
  assert.equal(reading.settledUsd, "1.0000");
  assert.equal(reading.unsettledUsd, "2.7500");
});

test("Xlink creates a child account and reports duplicate usernames as conflicts", async () => {
  const calls = mockFetch((url, init) => {
    if (url.endsWith("/api/admin-login")) return login();
    if (url.endsWith("/api/relay-hierarchy/children") && init.method === "POST") {
      return response({ ok: true, node: { username: "foo001" } });
    }
    if (url.includes("/api/relay-hierarchy/overview")) return response({ children: [child()] });
    throw new Error(`unexpected URL ${url}`);
  });
  const client = await openXlinkProvisionClient("admin-01", "fixture-pass", fetch, null);
  assert.deepEqual(await client.listMembers(), { usernames: ["sub-01"] });
  assert.deepEqual(await client.createMember({ username: "foo001", password: "fixture-pass-1" }), { username: "foo001" });
  const createCall = calls.find(call => call.url.endsWith("/api/relay-hierarchy/children"));
  const body = JSON.parse(createCall.init.body);
  assert.equal(body.username, "foo001");
  assert.equal(body.role, "agent");
  assert.equal(body.custom_customer_rate, 1.8);

  mockFetch((url, init) => {
    if (url.endsWith("/api/admin-login")) return login();
    if (url.endsWith("/api/relay-hierarchy/children") && init.method === "POST") {
      return response({ error: "username already exists" }, 400);
    }
    throw new Error(`unexpected URL ${url}`);
  });
  const duplicate = await openXlinkProvisionClient("admin-01", "fixture-pass", fetch, null);
  await assert.rejects(duplicate.createMember({ username: "foo001", password: "fixture-pass-1" }), error => {
    assert.ok(error instanceof XlinkError);
    assert.equal(error.code, "conflict");
    return true;
  });
});

test("Xlink maps a rejected sign-in and missing session cookie to safe errors", async () => {
  mockFetch(() => response({ ok: false }, 401));
  await assert.rejects(readXlinkSummary("admin-01", "fixture-pass", fetch, null), error => {
    assert.ok(error instanceof XlinkError);
    assert.equal(error.code, "auth");
    return true;
  });

  mockFetch((url) => {
    if (url.endsWith("/api/admin-login")) return response({ ok: true });
    throw new Error(`unexpected URL ${url}`);
  });
  await assert.rejects(readXlinkSummary("admin-01", "fixture-pass", fetch, null), error => {
    assert.ok(error instanceof XlinkError);
    assert.equal(error.code, "invalidResponse");
    return true;
  });
});

test("Xlink ignores removed request/token counters and requests the 30-day window", async () => {
  const calls = mockFetch((url) => {
    if (url.endsWith("/api/admin-login")) return login();
    if (url.includes("/api/relay-hierarchy/overview")) {
      return response({
        window: "30d",
        children: [child({ tokens: 358628117, requests: 63345, subtree_amount: 1276.83 })],
      });
    }
    if (url.endsWith("/api/relay-withdraw/overview")) return response(withdraw());
    throw new Error(`unexpected URL ${url}`);
  });
  const result = await readXlinkSummary("admin-01", "fixture-pass", fetch, null);
  assert.equal(result.members[0].subtreeUsd, "1276.8300");
  assert.equal("tokens" in result.members[0], false);
  assert.equal("requests" in result.members[0], false);
  const overviewCall = calls.find(call => call.url.includes("/api/relay-hierarchy/overview"));
  assert.ok(overviewCall.url.endsWith("/api/relay-hierarchy/overview?window=30d"));
});

test("Xlink falls back to the plain overview URL when the 30-day window is rejected", async () => {
  const calls = mockFetch((url) => {
    if (url.endsWith("/api/admin-login")) return login();
    if (url.includes("/api/relay-hierarchy/overview")) {
      if (url.includes("window=30d")) return new Response("bad window", { status: 400 });
      return response({ children: [child()] });
    }
    if (url.endsWith("/api/relay-withdraw/overview")) return response(withdraw());
    throw new Error(`unexpected URL ${url}`);
  });
  const result = await readXlinkSummary("admin-01", "fixture-pass", fetch, null);
  assert.equal(result.memberCount, 1);
  assert.equal(calls.filter(call => call.url.includes("/api/relay-hierarchy/overview")).length, 2);
});

test("Xlink flattens nested sub accounts without double-counting subtree totals", async () => {
  mockFetch((url) => {
    if (url.endsWith("/api/admin-login")) return login();
    if (url.includes("/api/relay-hierarchy/overview")) {
      return response({
        window: "30d",
        children: [
          child({
            username: "agent-01",
            subtree_amount: 5,
            children: [
              child({ username: "sub-a", role: "sub", subtree_amount: 3, children: [
                child({ username: "sub-deep", role: "sub", subtree_amount: 1 }),
              ] }),
              child({ username: "sub-b", role: "sub", subtree_amount: 2 }),
            ],
          }),
          child({ username: "agent-02", subtree_amount: 4 }),
        ],
      });
    }
    if (url.endsWith("/api/relay-withdraw/overview")) return new Response("down", { status: 500 });
    throw new Error(`unexpected URL ${url}`);
  });
  const result = await readXlinkSummary("admin-01", "fixture-pass", fetch, null);
  assert.deepEqual(result.members.map(member => member.username), ["agent-01", "sub-a", "sub-deep", "sub-b", "agent-02"]);
  assert.equal(result.memberCount, 5);
  assert.equal(result.totalUsd, "9.0000");
});
