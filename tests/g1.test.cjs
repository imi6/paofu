"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { G1Error, parseG1AccountReading, parseG1Summary, readG1Account, readG1Summary } = require("../lib/g1.ts");

const fetchedAt = "2026-12-23T09:52:34.000Z";
const username = "fixture_g1_account";
const password = "fixture-g1-password-only";
const token = "sess_fixture_token_not_real";
const loginUrl = "https://web.agentdata.vip/api/auth/login";
const subSuppliersUrl = "https://web.agentdata.vip/api/supplier/sub-suppliers";
const meUrl = "https://web.agentdata.vip/api/me";

function payload() {
  return {
    summary: {
      vendor_count: 4,
      usage: { cost: 111698132879 },
    },
    items: [
      { id: 3876, name: "yuge-1", username: "yuge-1", usage: { cost: 234308814 } },
      { id: 3877, name: "yuge-2", username: "gys9cr28q", usage: { cost: 0 } },
      { id: 3879, name: "yuge-4", username: "yuge-4", usage: { cost: 1140335876 } },
    ],
  };
}

test("parses G1 usage total and keeps only username and total consumption", () => {
  const result = parseG1Summary(payload(), username, fetchedAt);
  assert.deepEqual(result, {
    username,
    totalUsd: "111698.1329",
    fetchedAt,
    users: [
      { username: "yuge-1", totalUsd: "234.3088" },
      { username: "gys9cr28q", totalUsd: "0.0000" },
      { username: "yuge-4", totalUsd: "1140.3359" },
    ],
  });
});

test("reads G1 sub-suppliers with the login token and never leaks secrets", async t => {
  const fetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) {
      assert.equal(init.method, "POST");
      assert.deepEqual(JSON.parse(init.body), { username, password, captcha_token: "" });
      return Response.json({ token, user: { username, role: "supplier" } });
    }
    assert.equal(url, subSuppliersUrl);
    assert.equal(init.method, "GET");
    assert.equal(init.headers.Authorization, `Bearer ${token}`);
    return Response.json(payload());
  });
  const result = await readG1Summary(username, password, fetch, () => new Date(fetchedAt));
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(result.totalUsd, "111698.1329");
  assert.equal(result.users[0].totalUsd, "234.3088");
  assert.equal(JSON.stringify(result).includes(password), false);
  assert.equal(JSON.stringify(result).includes(token), false);
});

test("maps G1 auth and malformed responses to safe errors", async t => {
  const denied = t.mock.fn(async () => new Response("denied", { status: 401 }));
  await assert.rejects(readG1Summary(username, password, denied), error => {
    assert.equal(error instanceof G1Error, true);
    assert.equal(error.code, "auth");
    assert.equal(error.message, "G1 query failed");
    return true;
  });

  const bad = t.mock.fn(async url => url === loginUrl
    ? Response.json({ token })
    : Response.json({ summary: {}, items: [] }));
  await assert.rejects(readG1Summary(username, password, bad), { code: "invalidResponse" });

  const missingToken = t.mock.fn(async () => Response.json({ user: {} }));
  await assert.rejects(readG1Summary(username, password, missingToken), { code: "invalidResponse" });
});

function accountPayload() {
  return {
    user: { id: 7, username, role: "supplier" },
    supplier: { id: 9, earned: 111698132879, settled: 20000000 },
  };
}

test("parses G1 member account earned and settled micro-USD", () => {
  const result = parseG1AccountReading(accountPayload(), username, fetchedAt);
  assert.deepEqual(result, {
    username,
    totalUsd: "111698.1329",
    settledUsd: "20.0000",
    unsettledUsd: "111678.1329",
    entryCount: 0,
    fetchedAt,
  });
});

test("reads G1 member account from login and /api/me without leaking secrets", async t => {
  const fetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) return Response.json({ token, user: { username, role: "supplier" } });
    assert.equal(url, meUrl);
    assert.equal(init.method, "GET");
    assert.equal(init.headers.Authorization, `Bearer ${token}`);
    return Response.json(accountPayload());
  });
  const result = await readG1Account(username, password, fetch, () => new Date(fetchedAt));
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(result.totalUsd, "111698.1329");
  assert.equal(result.settledUsd, "20.0000");
  assert.equal(result.unsettledUsd, "111678.1329");
  assert.equal(JSON.stringify(result).includes(password), false);
  assert.equal(JSON.stringify(result).includes(token), false);
});

test("G1 member account rejects auth failures and malformed balances", async t => {
  const denied = t.mock.fn(async () => new Response("denied", { status: 401 }));
  await assert.rejects(readG1Account(username, password, denied), { code: "auth" });
  const bad = t.mock.fn(async url => url === loginUrl
    ? Response.json({ token })
    : Response.json({ user: { username }, supplier: { earned: -1, settled: 0 } }));
  await assert.rejects(readG1Account(username, password, bad), { code: "invalidResponse" });
});
