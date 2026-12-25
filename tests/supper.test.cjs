"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  SupperError,
  openSupperProvisionClient,
  parseSupperAccountReading,
  parseSupperSummary,
  readSupperAccount,
  readSupperSummary,
} = require("../lib/supper.ts");

const fetchedAt = "2026-12-25T03:31:30.000Z";
const username = "fixture_supper_admin";
const password = "fixture-supper-password-only";
const token = "fixture_access_token_not_real";
const base = "https://supper.ccgateways.com";
const loginUrl = `${base}/api/auth/admin-login`;
const vendorsUrl = `${base}/api/admin/vendors`;

function loginResponse() {
  return Response.json({
    user: { id: "user_root", username, email: `${username}@example.test`, role: "vendor", vendor_role: "admin", parent_vendor_id: null },
    password_reminder: false,
    accessToken: token,
  });
}

function summaryPayload() {
  return {
    items: [
      { id: "v1", username: "supper001", email: "s1@example.test", status: "active", vendor_role: "standard",
        parent_vendor_id: "user_root", usage: { today_cost: 0.5, cost_7d: 2, cost_30d: 5.25 } },
      { id: "v2", username: "supper002", email: "s2@example.test", status: "active", vendor_role: "standard",
        parent_vendor_id: "user_root", usage: { today_cost: 0, cost_7d: 0, cost_30d: "3.25" } },
    ],
    usage_totals: { today_cost: 0.5, cost_7d: 2, cost_30d: 8.5 },
  };
}

test("parses Supper 30-day usage total and child vendor amounts", () => {
  const result = parseSupperSummary(summaryPayload(), username, fetchedAt);
  assert.deepEqual(result, {
    username,
    totalUsd: "8.5000",
    fetchedAt,
    users: [
      { username: "supper001", totalUsd: "5.2500" },
      { username: "supper002", totalUsd: "3.2500" },
    ],
  });
});

test("sums child usage when usage_totals is absent and rounds to four decimals", () => {
  const payload = summaryPayload();
  delete payload.usage_totals;
  payload.items[0].usage.cost_30d = "5.12345";
  const result = parseSupperSummary(payload, username, fetchedAt);
  assert.equal(result.totalUsd, "8.3735");
  assert.equal(result.users[0].totalUsd, "5.1235");
});

test("reads Supper summary with Bearer auth and never leaks secrets", async t => {
  const fetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) {
      assert.equal(init.method, "POST");
      assert.deepEqual(JSON.parse(init.body), {
        identifier: username, email: username, password, captcha_token: "",
      });
      return loginResponse();
    }
    assert.equal(url, `${vendorsUrl}?include_usage=true`);
    assert.equal(init.method, "GET");
    assert.equal(init.headers.Authorization, `Bearer ${token}`);
    return Response.json(summaryPayload());
  });
  const result = await readSupperSummary(username, password, fetch, () => new Date(fetchedAt));
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(result.totalUsd, "8.5000");
  assert.equal(result.users[0].totalUsd, "5.2500");
  assert.equal(JSON.stringify(result).includes(password), false);
  assert.equal(JSON.stringify(result).includes(token), false);
});

test("maps Supper auth and malformed responses to safe errors", async t => {
  const denied = t.mock.fn(async () => new Response("denied", { status: 401 }));
  await assert.rejects(readSupperSummary(username, password, denied), error => {
    assert.equal(error instanceof SupperError, true);
    assert.equal(error.code, "auth");
    assert.equal(error.message, "Supper query failed");
    return true;
  });

  const noToken = t.mock.fn(async () => Response.json({ user: { id: "u" } }));
  await assert.rejects(readSupperSummary(username, password, noToken), { code: "invalidResponse" });

  const bad = t.mock.fn(async url => url === loginUrl
    ? loginResponse()
    : Response.json({ items: [{ username: "supper001", usage: { cost_30d: -1 } }] }));
  await assert.rejects(readSupperSummary(username, password, bad), { code: "invalidResponse" });

  const odd = t.mock.fn(async url => url === loginUrl
    ? loginResponse()
    : Response.json({ items: [{ username: "bad user", usage: { cost_30d: 1 } }] }));
  await assert.rejects(readSupperSummary(username, password, odd), { code: "invalidResponse" });
});

test("validates Supper credentials before calling upstream", async t => {
  const fetch = t.mock.fn(async () => loginResponse());
  await assert.rejects(readSupperSummary("bad user", password, fetch), { code: "invalidUsername" });
  await assert.rejects(readSupperSummary(username, "", fetch), { code: "invalidPassword" });
  assert.equal(fetch.mock.callCount(), 0);
});

test("parses Supper member account using own username or totals fallback", () => {
  const own = parseSupperAccountReading(summaryPayload(), "supper001", fetchedAt);
  assert.deepEqual(own, {
    username: "supper001",
    totalUsd: "5.2500",
    settledUsd: "0.0000",
    unsettledUsd: "5.2500",
    entryCount: 0,
    fetchedAt,
  });
  const fallback = parseSupperAccountReading(summaryPayload(), username, fetchedAt);
  assert.equal(fallback.totalUsd, "8.5000");
  assert.equal(fallback.unsettledUsd, "8.5000");
});

test("reads Supper member account without leaking secrets", async t => {
  const fetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) return loginResponse();
    assert.equal(url, `${vendorsUrl}?include_usage=true`);
    assert.equal(init.headers.Authorization, `Bearer ${token}`);
    return Response.json(summaryPayload());
  });
  const result = await readSupperAccount("supper002", password, fetch, () => new Date(fetchedAt));
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(result.totalUsd, "3.2500");
  assert.equal(JSON.stringify(result).includes(password), false);
  assert.equal(JSON.stringify(result).includes(token), false);
});

test("lists and creates Supper child vendors under the signed-in vendor", async t => {
  const fetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) return loginResponse();
    if (url === vendorsUrl && init.method === "GET") {
      assert.equal(init.headers.Authorization, `Bearer ${token}`);
      return Response.json({ items: [{ username: "supper001" }, { username: "supper002" }] });
    }
    if (url === vendorsUrl && init.method === "POST") {
      const body = JSON.parse(init.body);
      assert.deepEqual(body, {
        username: "supper003", email: "supper003@paofu.one", password: "fixture-child-pass",
        account_policy_access: null,
      });
      assert.equal(init.headers.Authorization, `Bearer ${token}`);
      return Response.json({ id: "v3", username: "supper003", status: "active" });
    }
    assert.fail(`Unexpected URL ${url}`);
  });
  const client = await openSupperProvisionClient(username, password, fetch);
  const listing = await client.listChildren();
  assert.deepEqual(listing.usernames, ["supper001", "supper002"]);
  const created = await client.createChild({ username: "supper003", password: "fixture-child-pass" });
  assert.deepEqual(created, { username: "supper003" });
});

test("maps Supper create conflict and rejection statuses", async t => {
  const fetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) return loginResponse();
    if (init.method === "GET") return Response.json({ items: [] });
    return new Response("conflict", { status: 409 });
  });
  const client = await openSupperProvisionClient(username, password, fetch);
  await assert.rejects(client.createChild({ username: "supper001", password: "fixture-child-pass" }), { code: "conflict" });
});
