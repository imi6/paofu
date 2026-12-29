"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { OaiError, readOaiSummary } = require("../lib/oai.ts");

const originalFetch = global.fetch;

function response(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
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
    username: "sub-01",
    display_name: "Sub 01",
    principal_name: "principal",
    status: "active",
    enabled_key_types: ["oaix"],
    total_usage: 10,
    pending_usage: 4,
    paid_amount_by_currency: { RMB: 12.5 },
    ...overrides,
  };
}

test("OAI logs in with a bearer token and reads members plus settlements", async () => {
  const calls = mockFetch((url, init) => {
    if (url.endsWith("/api/auth/login")) return response({ token: "fixture-token", role: "supplier_admin" });
    if (url.includes("/api/suppliers/members")) {
      return response({ total: 2, page: 1, page_size: 100, items: [
        member(),
        member({ id: 2, username: "sub 02", status: "disabled", total_usage: 5.5, pending_usage: 1.25, paid_amount_by_currency: { USD: 2 } }),
      ] });
    }
    if (url.includes("/api/settlements")) {
      return response({ total: 1, items: [{
        id: 9, target_id: 1, target_name: "sub-01", principal_name: "principal",
        billing_mode: "usage", incremental_usage: 4, settled_amount: 8.5, currency_code: "RMB",
        batch_status: "confirmed", remark: "提现", created_at: "2026-12-28T05:00:00.000Z",
      }] });
    }
    throw new Error(`unexpected URL ${url}`);
  });

  const result = await readOaiSummary("admin-01", "fixture-pass");
  assert.equal(result.username, "admin-01");
  assert.equal(result.memberCount, 2);
  assert.equal(result.activeCount, 1);
  assert.equal(result.totalUsd, "15.5000");
  assert.equal(result.unsettledUsd, "5.2500");
  assert.equal(result.settledUsd, "10.2500");
  assert.deepEqual(result.paidByCurrency, { RMB: "12.5000", USD: "2.0000" });
  assert.equal(result.members[1].username, "sub 02");
  assert.equal(result.members[1].status, "disabled");
  assert.equal(result.settlements[0].settledAmount, "8.5000");
  assert.equal(result.settlements[0].currencyCode, "RMB");

  const login = calls.find(call => call.url.endsWith("/api/auth/login"));
  assert.deepEqual(JSON.parse(login.init.body), { username: "admin-01", password: "fixture-pass" });
  for (const call of calls.filter(item => !item.url.endsWith("/api/auth/login"))) {
    assert.equal(call.init.headers.authorization, "Bearer fixture-token");
  }
});

test("OAI keeps member data when settlement history is unavailable", async () => {
  mockFetch((url) => {
    if (url.endsWith("/api/auth/login")) return response({ token: "fixture-token" });
    if (url.includes("/api/suppliers/members")) {
      return response({ total: 1, page: 1, page_size: 100, items: [member()] });
    }
    return response({ detail: "forbidden" }, 403);
  });
  const result = await readOaiSummary("admin-01", "fixture-pass");
  assert.equal(result.memberCount, 1);
  assert.deepEqual(result.settlements, []);
});

test("OAI rejects missing tokens and malformed member rows", async () => {
  mockFetch(() => response({ role: "supplier_admin" }));
  await assert.rejects(readOaiSummary("admin-01", "fixture-pass"), error => error instanceof OaiError && error.code === "auth");

  mockFetch((url) => {
    if (url.endsWith("/api/auth/login")) return response({ token: "fixture-token" });
    if (url.includes("/api/suppliers/members")) {
      return response({ total: 1, items: [member({ username: "bad\u0007name" })] });
    }
    return response({ items: [] });
  });
  await assert.rejects(readOaiSummary("admin-01", "fixture-pass"), error => error instanceof OaiError && error.code === "invalidResponse");
});

test("OAI rejects invalid credentials before calling upstream", async () => {
  mockFetch(() => { throw new Error("should not be called"); });
  await assert.rejects(readOaiSummary("bad user", "x"), error => error instanceof OaiError && error.code === "invalidUsername");
});

test("OAI provision client creates a member under the signed-in supplier admin", async () => {
  const { openOaiProvisionClient } = require("../lib/oai.ts");
  const calls = mockFetch((url, init) => {
    if (url.endsWith("/api/auth/login")) return response({ token: "fixture-token", user_id: 4930 });
    if (url.includes("/api/suppliers/members") && init.method === "POST") {
      const body = JSON.parse(init.body);
      return response({ ...body, id: 9, status: "active" });
    }
    if (url.includes("/api/suppliers/members")) {
      return response({ total: 1, items: [{ id: 1, username: "existing01", status: "active", total_usage: 0, pending_usage: 0 }] });
    }
    throw new Error(`unexpected URL ${url}`);
  });
  const client = await openOaiProvisionClient("admin-01", "fixture-pass");
  assert.deepEqual(await client.listMembers(), { usernames: ["existing01"] });
  assert.deepEqual(await client.createMember({ username: "oaizzs001", password: "fixture-pass-1" }), { username: "oaizzs001" });
  const create = calls.find(call => call.init.method === "POST" && call.url.includes("/api/suppliers/members"));
  const payload = JSON.parse(create.init.body);
  assert.equal(payload.parent_id, 4930);
  assert.deepEqual(payload.enabled_key_types, ["oaix"]);
  assert.equal(payload.display_name, "oaizzs001");
  assert.equal(create.init.headers.authorization, "Bearer fixture-token");
});

test("OAI provision client maps duplicate usernames to conflict", async () => {
  const { openOaiProvisionClient, OaiError } = require("../lib/oai.ts");
  mockFetch((url, init) => {
    if (url.endsWith("/api/auth/login")) return response({ token: "fixture-token", user_id: 4930 });
    if (url.includes("/api/suppliers/members") && init.method === "POST") {
      return response({ detail: "username already exists" }, 422);
    }
    return response({ total: 0, items: [] });
  });
  const client = await openOaiProvisionClient("admin-01", "fixture-pass");
  await assert.rejects(
    client.createMember({ username: "oaizzs002", password: "fixture-pass-2" }),
    error => error instanceof OaiError && error.code === "conflict",
  );
});
