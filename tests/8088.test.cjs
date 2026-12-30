"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { Gateway8088Error, readGateway8088Summary, readGateway8088Account, openGateway8088ProvisionClient } = require("../lib/8088.ts");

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

function member(overrides = {}) {
  return {
    id: 1,
    username: "admin-01",
    display_name: "Admin",
    role: "admin",
    active: true,
    allow_fast_brush: false,
    allowed_providers: null,
    can_create_user: true,
    parent_id: null,
    depth: 0,
    account_count: 1,
    account_count_total: 2,
    cost_usd: 1.25,
    cost_usd_total: 12.5,
    descendant_count: 1,
    created_at: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

function login() {
  return response({ user: { id: 1, username: "admin-01" }, expires_at: "2027-01-01T00:00:00.000Z" }, 200, {
    "set-cookie": "account_gateway_session=fixture-session; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400",
  });
}

test("8088 logs in with a session cookie and reads members plus overview", async () => {
  const calls = mockFetch((url) => {
    if (url.endsWith("/api/login")) return login();
    if (url.endsWith("/api/users")) {
      return response({ users: [
        member(),
        member({ id: 2, username: "sub-01", cost_usd: 2.5, cost_usd_total: 3.75, active: false }),
      ] });
    }
    if (url.includes("/api/overview?days=7")) {
      return response({
        days: [{ date: "2026-12-29", cost_cny: 1.5 }, { date: "2026-12-30", cost_cny: 2.25 }],
        today: { cost_cny: 2.25 },
        totals: { cost_before_cutover: 100, cost_from_cutover: 20.5 },
      });
    }
    throw new Error(`unexpected URL ${url}`);
  });

  const result = await readGateway8088Summary("admin-01", "fixture-pass");
  assert.equal(result.username, "admin-01");
  assert.equal(result.memberCount, 2);
  assert.equal(result.activeCount, 1);
  assert.equal(result.totalUsd, "12.5000");
  assert.equal(result.unsettledUsd, "12.5000");
  assert.equal(result.settledUsd, "0.0000");
  assert.equal(result.members[1].costUsdTotal, "3.7500");
  assert.equal(result.overview.todayCostCny, "2.2500");
  assert.equal(result.overview.weekCostCny, "3.7500");

  const loginCall = calls.find(call => call.url.endsWith("/api/login"));
  assert.deepEqual(JSON.parse(loginCall.init.body), { username: "admin-01", password: "fixture-pass" });
  for (const call of calls.filter(item => !item.url.endsWith("/api/login"))) {
    assert.equal(call.init.headers.cookie, "account_gateway_session=fixture-session");
  }
});

test("8088 reads one member account for binding", async () => {
  mockFetch((url) => {
    if (url.endsWith("/api/login")) return login();
    if (url.endsWith("/api/users")) return response({ users: [member(), member({ id: 2, username: "sub-01", cost_usd_total: 3.75 })] });
    throw new Error(`unexpected URL ${url}`);
  });
  const reading = await readGateway8088Account("sub-01", "fixture-pass");
  assert.equal(reading.username, "sub-01");
  assert.equal(reading.totalUsd, "3.7500");
  assert.equal(reading.unsettledUsd, "3.7500");
  assert.equal(reading.settledUsd, "0.0000");
});

test("8088 creates a member and reports duplicate usernames as conflicts", async () => {
  const calls = mockFetch((url, init) => {
    if (url.endsWith("/api/login")) return login();
    if (url.endsWith("/api/users") && init.method === "POST") {
      return response({ user: member({ id: 3, username: "foo001" }) }, 201);
    }
    if (url.endsWith("/api/users")) return response({ users: [member()] });
    throw new Error(`unexpected URL ${url}`);
  });
  const client = await openGateway8088ProvisionClient("admin-01", "fixture-pass");
  assert.deepEqual(await client.listMembers(), { usernames: ["admin-01"] });
  assert.deepEqual(await client.createMember({ username: "foo001", password: "fixture-pass-1" }), { username: "foo001" });
  const createCall = calls.find(call => call.url.endsWith("/api/users") && call.init.method === "POST");
  assert.equal(JSON.parse(createCall.init.body).allowed_providers.length, 1);
  assert.deepEqual(JSON.parse(createCall.init.body).allowed_providers, ["copilot"]);

  mockFetch((url, init) => {
    if (url.endsWith("/api/login")) return login();
    if (url.endsWith("/api/users") && init.method === "POST") return response({ error: "username already exists" }, 400);
    throw new Error(`unexpected URL ${url}`);
  });
  const duplicate = await openGateway8088ProvisionClient("admin-01", "fixture-pass");
  await assert.rejects(duplicate.createMember({ username: "foo001", password: "fixture-pass-1" }), error => {
    assert.ok(error instanceof Gateway8088Error);
    assert.equal(error.code, "conflict");
    return true;
  });
});
