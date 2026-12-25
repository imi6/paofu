"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  TmdError,
  openTmdProvisionClient,
  parseTmdAccountReading,
  parseTmdSummary,
  readTmdAccount,
  readTmdSummary,
  tmdDateRange,
} = require("../lib/tmd.ts");

const fetchedAt = "2026-12-25T03:31:30.000Z";
const username = "fixture_tmd_admin";
const password = "fixture-tmd-password-only";
const cookieValue = "fixture_session_cookie_not_real";
const csrf = "fixture_csrf_token_not_real";
const base = "https://tmdapi.com/vendor-portal/api/vendor/v1";
const loginUrl = `${base}/auth/login`;
const statsPrefix = `${base}/stats/subs?`;
const subsPrefix = `${base}/subs?`;
const subsUrl = `${base}/subs`;

function loginResponse() {
  return new Response(JSON.stringify({
    user: { login: username },
    vendor: { code: "tmd_root", name: "Fixture", can_create_sub: true },
    csrf_token: csrf,
  }), {
    status: 200,
    headers: {
      "content-type": "application/json",
      "set-cookie": `vp_vendor_sid=${cookieValue}; Path=/; HttpOnly; Secure; SameSite=Lax`,
    },
  });
}

function statsPayload() {
  return {
    from: "2026-11-26",
    to: "2026-12-25",
    items: [
      {
        vendor: { id: 101, code: "TMD-A", name: "Alpha", status: "active" },
        accounts: 3,
        cost_total: "99.000000",
        self: {
          accounts: 3,
          cost_total: "5.250000",
          range: { cost: "5.250000", onboarded: 3, in_service: 3, banned: 0, ban_rate: 0 },
        },
      },
      {
        vendor: { id: 102, code: "TMD-B", name: "Beta", status: "active" },
        accounts: 1,
        cost_total: "3.250000",
        self: { accounts: 1, range: { cost: "3.250000" } },
      },
    ],
  };
}

function childrenPayload() {
  return {
    items: [
      { id: 101, code: "TMD-A", name: "Alpha", login: "tmdlogin001", status: "active" },
      { id: 102, code: "TMD-B", name: "Beta", login: "tmdlogin002", status: "active" },
    ],
    total: 2,
    page: 1,
    page_size: 200,
  };
}

function routedFetch(t, options = {}) {
  return t.mock.fn(async (url, init) => {
    if (url === loginUrl) {
      assert.equal(init.method, "POST");
      assert.deepEqual(JSON.parse(init.body), { login: username, password });
      return loginResponse();
    }
    assert.equal(init.headers.Cookie, `vp_vendor_sid=${cookieValue}`);
    if (url.startsWith(statsPrefix)) {
      assert.equal(init.method, "GET");
      return Response.json(statsPayload());
    }
    if (url.startsWith(subsPrefix) && init.method === "GET") {
      return Response.json(options.children ?? childrenPayload());
    }
    if (url === subsUrl && init.method === "POST") {
      assert.equal(init.headers["x-csrf-token"], csrf);
      const body = JSON.parse(init.body);
      assert.equal(body.can_create_sub, false);
      return Response.json({
        id: 103,
        code: "TMD-C",
        name: body.name,
        login: "1234-567-89@tmd.example",
        initial_password: "fixture-initial-pass",
      });
    }
    assert.fail(`Unexpected URL ${url}`);
  });
}

test("computes the last 30 Asia/Shanghai days inclusive", () => {
  assert.deepEqual(tmdDateRange(new Date("2026-12-25T15:59:59.000Z")), { from: "2026-11-26", to: "2026-12-25" });
  assert.deepEqual(tmdDateRange(new Date("2026-12-25T16:00:00.000Z")), { from: "2026-11-27", to: "2026-12-26" });
});

test("parses TMD summary and maps stats vendors to logins", () => {
  const children = childrenPayload().items.map(item => ({ ...item, id: String(item.id) }));
  const result = parseTmdSummary(statsPayload(), username, fetchedAt, children);
  assert.deepEqual(result, {
    username,
    totalUsd: "8.5000",
    fetchedAt,
    users: [
      { username: "tmdlogin001", totalUsd: "5.2500" },
      { username: "tmdlogin002", totalUsd: "3.2500" },
    ],
  });
});

test("falls back to vendor code when child list lacks the vendor", () => {
  const result = parseTmdSummary(statsPayload(), username, fetchedAt, []);
  assert.equal(result.totalUsd, "8.5000");
  assert.deepEqual(result.users.map(user => user.username), ["TMD-A", "TMD-B"]);
});

test("parses TMD account reading from root self cost", () => {
  const payload = statsPayload();
  payload.self = { accounts: 4, range: { cost: "7.12345" } };
  assert.deepEqual(parseTmdAccountReading(payload, username, fetchedAt), {
    username,
    totalUsd: "7.1235",
    settledUsd: "0.0000",
    unsettledUsd: "7.1235",
    entryCount: 0,
    fetchedAt,
  });
});

test("reads TMD summary with cookie auth, stats range and child mapping", async t => {
  const fetch = routedFetch(t);
  const result = await readTmdSummary(username, password, fetch, () => new Date(fetchedAt));
  assert.equal(fetch.mock.callCount(), 3);
  const statsUrl = fetch.mock.calls[1].arguments[0];
  assert.equal(statsUrl.startsWith(statsPrefix), true);
  assert.equal(statsUrl.includes("from=2026-11-26"), true);
  assert.equal(statsUrl.includes("to=2026-12-25"), true);
  assert.equal(result.totalUsd, "8.5000");
  assert.equal(result.users[0].username, "tmdlogin001");
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes(password), false);
  assert.equal(serialized.includes(cookieValue), false);
  assert.equal(serialized.includes(csrf), false);
});

test("falls back to a smaller TMD page_size when the child list is rejected", async t => {
  const fetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) return loginResponse();
    if (url.startsWith(statsPrefix)) return Response.json(statsPayload());
    if (url.startsWith(subsPrefix) && init.method === "GET") {
      if (url.includes("page_size=100")) return new Response("invalid page_size", { status: 422 });
      return Response.json(childrenPayload());
    }
    assert.fail(`Unexpected URL ${url}`);
  });
  const result = await readTmdSummary(username, password, fetch, () => new Date(fetchedAt));
  assert.equal(result.users[0].username, "tmdlogin001");
  assert.equal(fetch.mock.calls.some(call => String(call.arguments[0]).includes("page_size=50")), true);
});

test("reads TMD member account without fetching child list", async t => {
  const fetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) return loginResponse();
    assert.equal(url.startsWith(statsPrefix), true);
    assert.equal(init.headers.Cookie, `vp_vendor_sid=${cookieValue}`);
    return Response.json({ ...statsPayload(), self: { accounts: 2, range: { cost: "2.500000" } } });
  });
  const result = await readTmdAccount(username, password, fetch, () => new Date(fetchedAt));
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(result.totalUsd, "2.5000");
  assert.equal(result.unsettledUsd, "2.5000");
});

test("maps TMD auth and malformed responses to safe errors", async t => {
  const denied = t.mock.fn(async () => new Response("denied", { status: 401 }));
  await assert.rejects(readTmdSummary(username, password, denied), error => {
    assert.equal(error instanceof TmdError, true);
    assert.equal(error.code, "auth");
    assert.equal(error.message, "TMD query failed");
    return true;
  });

  const noCookie = t.mock.fn(async () => Response.json({ user: { login: username }, csrf_token: csrf }));
  await assert.rejects(readTmdSummary(username, password, noCookie), { code: "invalidResponse" });

  const bad = t.mock.fn(async url => {
    if (url === loginUrl) return loginResponse();
    if (url.startsWith(statsPrefix)) {
      return Response.json({ items: [{ vendor: { id: 1, code: "A" }, self: { range: { cost: "-1" } } }] });
    }
    return Response.json({ items: [] });
  });
  await assert.rejects(readTmdSummary(username, password, bad), { code: "invalidResponse" });
});

test("validates TMD credentials before calling upstream", async t => {
  const fetch = t.mock.fn(async () => loginResponse());
  await assert.rejects(readTmdSummary("bad user", password, fetch), { code: "invalidUsername" });
  await assert.rejects(readTmdSummary(username, "", fetch), { code: "invalidPassword" });
  assert.equal(fetch.mock.callCount(), 0);
});

test("lists TMD children and creates a child with generated login and password", async t => {
  const fetch = routedFetch(t);
  const client = await openTmdProvisionClient(username, password, fetch);
  const listing = await client.listChildren();
  assert.deepEqual(listing.children, [
    { id: "101", name: "Alpha", login: "tmdlogin001" },
    { id: "102", name: "Beta", login: "tmdlogin002" },
  ]);
  const created = await client.createChild({ name: "tmdprefix003" });
  assert.deepEqual(created, { username: "1234-567-89@tmd.example", password: "fixture-initial-pass" });
  const postCall = fetch.mock.calls.find(call => call.arguments[1]?.method === "POST" && call.arguments[0] === subsUrl);
  assert.deepEqual(JSON.parse(postCall.arguments[1].body), { name: "tmdprefix003", can_create_sub: false });
});

test("maps TMD create conflict and rejection statuses", async t => {
  for (const [status, code] of [[409, "conflict"], [422, "rejected"], [403, "forbidden"], [429, "rateLimited"]]) {
    const fetch = t.mock.fn(async (url, init) => {
      if (url === loginUrl) return loginResponse();
      if (init.method === "GET") return Response.json({ items: [], total: 0, page: 1, page_size: 200 });
      return new Response("error", { status });
    });
    const client = await openTmdProvisionClient(username, password, fetch);
    await assert.rejects(client.createChild({ name: "tmdprefix003" }), { code });
  }
});

test("rejects invalid TMD child names before calling upstream", async t => {
  const fetch = routedFetch(t);
  const client = await openTmdProvisionClient(username, password, fetch);
  const before = fetch.mock.callCount();
  await assert.rejects(client.createChild({ name: "bad name" }), { code: "invalidUsername" });
  assert.equal(fetch.mock.callCount(), before);
});
