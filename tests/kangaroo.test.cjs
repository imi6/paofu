"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  KangarooError,
  openKangarooProvisionClient,
  parseKangarooAccountReading,
  parseKangarooSummary,
  readKangarooAccount,
  readKangarooSummary,
} = require("../lib/kangaroo.ts");

const fetchedAt = "2026-12-24T07:33:06.000Z";
const username = "fixture_vendor_account";
const password = "fixture-kangaroo-password-only";
const session = "sess_fixture_cookie_not_real";
const base = "https://d1ogpuv0mrjjvp.cloudfront.net";
const loginUrl = `${base}/api/admin-login`;
const meUrl = `${base}/api/me`;
const vendorsUrl = `${base}/api/vendor/vendors`;
const usageSummaryUrl = `${base}/api/vendor/vendors/usage-summary?window=30d`;
const billingSummaryUrl = `${base}/api/vendor/billing-summary`;

function loginResponse() {
  return new Response(JSON.stringify({ role: "vendor", id: "session_fixture", admin_id: "vendor_fixture", username }), {
    status: 200,
    headers: { "content-type": "application/json", "set-cookie": `sub_club_session=${session}; Path=/; HttpOnly; SameSite=Lax` },
  });
}

function summaryPayload() {
  return {
    from: "2026-01-01T00:00:00.000Z",
    until: fetchedAt,
    currency: "USD",
    totals: { requests: 12, estimated_amount: "10.00", vendor_amount: "8.5000" },
    self_direct: { estimated_amount: "0", vendor_amount: "0" },
    items: [
      { vendor_id: "v1", username: "dsmt001", name: "dsmt001", level: "standard", settlement_rate: "0.8",
        subtree: { estimated_amount: "5.2500", vendor_amount: "0" }, direct: { estimated_amount: "5.2500", vendor_amount: "0" } },
      { vendor_id: "v2", username: "dsmt002", name: "dsmt002", level: "standard", settlement_rate: "0.8",
        subtree: { estimated_amount: "3.25", vendor_amount: "0" }, direct: { estimated_amount: "3.25", vendor_amount: "0" } },
    ],
  };
}

test("parses Kangaroo usage summary original amount total and sub-supplier amounts", () => {
  const result = parseKangarooSummary(summaryPayload(), username, fetchedAt);
  assert.deepEqual(result, {
    username,
    totalUsd: "10.0000",
    fetchedAt,
    users: [
      { username: "dsmt001", totalUsd: "5.2500" },
      { username: "dsmt002", totalUsd: "3.2500" },
    ],
  });
});

test("reads Kangaroo summary using the session cookie and never leaks secrets", async t => {
  const fetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) {
      assert.equal(init.method, "POST");
      assert.deepEqual(JSON.parse(init.body), { username, password });
      return loginResponse();
    }
    assert.equal(url, usageSummaryUrl);
    assert.equal(init.method, "GET");
    assert.equal(init.headers.Cookie, `sub_club_session=${session}`);
    return Response.json(summaryPayload());
  });
  const result = await readKangarooSummary(username, password, fetch, () => new Date(fetchedAt));
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(result.totalUsd, "10.0000");
  assert.equal(result.users[0].totalUsd, "5.2500");
  assert.equal(JSON.stringify(result).includes(password), false);
  assert.equal(JSON.stringify(result).includes(session), false);
  assert.equal(result.users.some(user => user.username.includes(password)), false);
});

test("maps Kangaroo auth and malformed responses to safe errors", async t => {
  const denied = t.mock.fn(async () => new Response("denied", { status: 401 }));
  await assert.rejects(readKangarooSummary(username, password, denied), error => {
    assert.equal(error instanceof KangarooError, true);
    assert.equal(error.code, "auth");
    assert.equal(error.message, "Kangaroo query failed");
    return true;
  });

  const noCookie = t.mock.fn(async () => Response.json({ role: "vendor", username }));
  await assert.rejects(readKangarooSummary(username, password, noCookie), { code: "invalidResponse" });

  const bad = t.mock.fn(async url => url === loginUrl
    ? loginResponse()
    : Response.json({ totals: { estimated_amount: "-1" }, items: [] }));
  await assert.rejects(readKangarooSummary(username, password, bad), { code: "invalidResponse" });

  const odd = t.mock.fn(async url => url === loginUrl
    ? loginResponse()
    : Response.json({ totals: { estimated_amount: "1.0000" }, items: [{ username: "bad user", subtree: { estimated_amount: "1" } }] }));
  await assert.rejects(readKangarooSummary(username, password, odd), { code: "invalidResponse" });
});

test("validates Kangaroo credentials before calling upstream", async t => {
  const fetch = t.mock.fn(async () => loginResponse());
  await assert.rejects(readKangarooSummary("bad user", password, fetch), { code: "invalidUsername" });
  await assert.rejects(readKangarooSummary(username, "", fetch), { code: "invalidPassword" });
  assert.equal(fetch.mock.callCount(), 0);
});

test("parses Kangaroo billing summary into settled, pending and unsettled USD", () => {
  const result = parseKangarooAccountReading({
    currency: "USD",
    settlement_rate: "0.8",
    unsettled_amount: "2.5000",
    pending_amount: "1.2500",
    paid_amount: "4.0000",
  }, username, fetchedAt);
  assert.deepEqual(result, {
    username,
    totalUsd: "7.7500",
    settledUsd: "4.0000",
    unsettledUsd: "3.7500",
    entryCount: 0,
    fetchedAt,
  });
});

test("reads Kangaroo member account from login and billing summary without leaking secrets", async t => {
  const fetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) return loginResponse();
    assert.equal(url, billingSummaryUrl);
    assert.equal(init.method, "GET");
    assert.equal(init.headers.Cookie, `sub_club_session=${session}`);
    return Response.json({ currency: "USD", settlement_rate: "0.8", unsettled_amount: "2.5000", pending_amount: "0", paid_amount: "4.0000" });
  });
  const result = await readKangarooAccount(username, password, fetch, () => new Date(fetchedAt));
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(result.totalUsd, "6.5000");
  assert.equal(result.settledUsd, "4.0000");
  assert.equal(result.unsettledUsd, "2.5000");
  assert.equal(JSON.stringify(result).includes(password), false);
  assert.equal(JSON.stringify(result).includes(session), false);
});

test("lists and creates Kangaroo child vendors using the signed-in vendor settings", async t => {
  const fetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) return loginResponse();
    if (url === meUrl) {
      assert.equal(init.headers.Cookie, `sub_club_session=${session}`);
      return Response.json({
        vendor: { id: "vendor_root", username, name: "Root", groups: ["反重力蒸馏"], settlement_rate: "0.8", onboarding_paused: false },
        vendor_onboarding: { paused_all: false },
      });
    }
    if (url.startsWith(`${vendorsUrl}?`)) {
      assert.equal(url, `${vendorsUrl}?page=1&limit=100&parent_id=root`);
      return Response.json({ items: [{ username: "dsmt001" }, { username: "dsmt002" }], total: 2, page: 1, limit: 100 });
    }
    if (url === vendorsUrl && init.method === "POST") {
      const body = JSON.parse(init.body);
      assert.deepEqual(body, {
        revision: 0, username: "dsmt003", name: "dsmt003", password: "fixture-child-pass",
        enabled: true, level: "standard", parent_id: "vendor_root",
        groups: ["反重力蒸馏"], settlement_rate: "0.8000",
      });
      assert.equal(init.headers.Cookie, `sub_club_session=${session}`);
      return Response.json({ username: "dsmt003" });
    }
    assert.fail(`Unexpected URL ${url}`);
  });
  const client = await openKangarooProvisionClient(username, password, fetch);
  const listing = await client.listChildren();
  assert.deepEqual(listing.usernames, ["dsmt001", "dsmt002"]);
  assert.equal(listing.self.id, "vendor_root");
  assert.equal(listing.self.paused, false);
  const created = await client.createChild({ username: "dsmt003", password: "fixture-child-pass" });
  assert.deepEqual(created, { username: "dsmt003" });
});

test("refuses to create Kangaroo children while onboarding is paused", async t => {
  const fetch = t.mock.fn(async url => {
    if (url === loginUrl) return loginResponse();
    if (url === meUrl) {
      return Response.json({
        vendor: { id: "vendor_root", username, groups: [], settlement_rate: "0", onboarding_paused: true },
        vendor_onboarding: { paused_all: true },
      });
    }
    return Response.json({ items: [], total: 0 });
  });
  const client = await openKangarooProvisionClient(username, password, fetch);
  await assert.rejects(client.createChild({ username: "dsmt001", password: "fixture-child-pass" }), { code: "paused" });
});
