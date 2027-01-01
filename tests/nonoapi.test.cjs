"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  NonoapiError,
  openNonoapiProvisionClient,
  parseNonoapiAccountReading,
  parseNonoapiSummary,
  readNonoapiAccount,
  readNonoapiSummary,
} = require("../lib/nonoapi.ts");

const fetchedAt = "2026-12-25T03:31:30.000Z";
const username = "fixture_nono_admin";
const password = "fixture-nono-password-only";
const token = "fixture_access_token_not_real";
const base = "https://nonoai.ai";
const loginUrl = `${base}/api/auth/login`;
const treeUrl = `${base}/api/subsite/tree`;
const usersUrl = `${base}/api/subsite/users`;

function productAccess(rate) {
  return [
    { product_key: "vertex:series3", enabled: true, settlement_rate: rate },
    { product_key: "vertex:series2", enabled: false, settlement_rate: 100 },
  ];
}

function loginResponse() {
  return Response.json({
    access_token: token,
    token_type: "bearer",
    user: { id: 1, username, display_name: "Fixture", role: "root", is_active: true },
  });
}

function treePayload() {
  return {
    items: [
      { id: 1, user_id: 1, username, display_name: "Fixture", tier_depth: 0, parent_id: null,
        commission_rate: 0, can_create_subsite: true, default_settlement_rate: 45,
        product_access: productAccess(38), token_cost_usd: "12.3456", is_active: true },
      { id: 2, user_id: 2, username: "nono001", display_name: "nono001", tier_depth: 1, parent_id: 1,
        commission_rate: 0, can_create_subsite: true, default_settlement_rate: 45,
        product_access: productAccess(34), token_cost_usd: "5.2500", is_active: true },
      { id: 3, user_id: 3, username: "nono002", display_name: "nono002", tier_depth: 1, parent_id: 1,
        commission_rate: 0, can_create_subsite: true, default_settlement_rate: 45,
        product_access: productAccess(34), token_cost_usd: "3.25", is_active: true },
    ],
  };
}

test("parses NonoAPI summary from downstream subsite users only", () => {
  const result = parseNonoapiSummary(treePayload(), username, fetchedAt);
  assert.deepEqual(result, {
    username,
    totalUsd: "8.5000",
    fetchedAt,
    users: [
      { username: "nono001", totalUsd: "5.2500" },
      { username: "nono002", totalUsd: "3.2500" },
    ],
  });
});

test("reads NonoAPI summary with Bearer auth and never leaks secrets", async t => {
  const fetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) {
      assert.equal(init.method, "POST");
      assert.deepEqual(JSON.parse(init.body), { username, password });
      return loginResponse();
    }
    assert.equal(url, treeUrl);
    assert.equal(init.method, "GET");
    assert.equal(init.headers.Authorization, `Bearer ${token}`);
    return Response.json(treePayload());
  });
  const result = await readNonoapiSummary(username, password, fetch, () => new Date(fetchedAt));
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(result.totalUsd, "8.5000");
  assert.equal(result.users[0].totalUsd, "5.2500");
  assert.equal(JSON.stringify(result).includes(password), false);
  assert.equal(JSON.stringify(result).includes(token), false);
});

test("maps NonoAPI auth and malformed responses to safe errors", async t => {
  const denied = t.mock.fn(async () => new Response("denied", { status: 401 }));
  await assert.rejects(readNonoapiSummary(username, password, denied), error => {
    assert.equal(error instanceof NonoapiError, true);
    assert.equal(error.code, "auth");
    assert.equal(error.message, "NonoAPI query failed");
    return true;
  });

  const noToken = t.mock.fn(async () => Response.json({ user: { id: 1 } }));
  await assert.rejects(readNonoapiSummary(username, password, noToken), { code: "invalidResponse" });

  const bad = t.mock.fn(async url => url === loginUrl
    ? loginResponse()
    : Response.json({ items: [{ id: 1, username: "nono001", tier_depth: 1, token_cost_usd: -1 }] }));
  await assert.rejects(readNonoapiSummary(username, password, bad), { code: "invalidResponse" });

  const odd = t.mock.fn(async url => url === loginUrl
    ? loginResponse()
    : Response.json({ items: [{ id: 1, username: "bad user", tier_depth: 1, token_cost_usd: "1.0000" }] }));
  await assert.rejects(readNonoapiSummary(username, password, odd), { code: "invalidResponse" });
});

test("validates NonoAPI credentials before calling upstream", async t => {
  const fetch = t.mock.fn(async () => loginResponse());
  await assert.rejects(readNonoapiSummary("bad user", password, fetch), { code: "invalidUsername" });
  await assert.rejects(readNonoapiSummary(username, "", fetch), { code: "invalidPassword" });
  assert.equal(fetch.mock.callCount(), 0);
});

test("parses NonoAPI member account from the signed-in root item", () => {
  const own = parseNonoapiAccountReading(treePayload(), "nono001", fetchedAt);
  assert.deepEqual(own, {
    username: "nono001",
    totalUsd: "5.2500",
    settledUsd: "0.0000",
    unsettledUsd: "5.2500",
    entryCount: 0,
    fetchedAt,
  });
  const root = parseNonoapiAccountReading(treePayload(), username, fetchedAt);
  assert.equal(root.totalUsd, "12.3456");
  assert.equal(root.unsettledUsd, "12.3456");
});

test("reads NonoAPI member account without leaking secrets", async t => {
  const fetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) {
      return Response.json({
        access_token: token,
        user: { id: 3, username: "nono002", role: "subsite", is_active: true },
      });
    }
    assert.equal(url, treeUrl);
    assert.equal(init.headers.Authorization, `Bearer ${token}`);
    return Response.json({
      items: [
        { id: 3, username: "nono002", tier_depth: 0, token_cost_usd: "3.25", is_active: true },
        { id: 9, username: "nono009", tier_depth: 1, token_cost_usd: "1.0000", is_active: true },
      ],
    });
  });
  const result = await readNonoapiAccount("nono002", password, fetch, () => new Date(fetchedAt));
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(result.totalUsd, "3.2500");
  assert.equal(JSON.stringify(result).includes(password), false);
  assert.equal(JSON.stringify(result).includes(token), false);
});

test("lists and creates NonoAPI children using the existing child settlement rate", async t => {
  const fetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) return loginResponse();
    if (url === treeUrl && init.method === "GET") {
      assert.equal(init.headers.Authorization, `Bearer ${token}`);
      return Response.json(treePayload());
    }
    if (url === usersUrl && init.method === "POST") {
      assert.deepEqual(JSON.parse(init.body), {
        display_name: "nono003",
        default_settlement_rate: 45,
        product_access: [
          { product_key: "vertex:series3", enabled: true, settlement_rate: 34 },
          { product_key: "vertex:series2", enabled: false, settlement_rate: 100 },
          { product_key: "google_ai_studio:default", enabled: true, settlement_rate: 76 },
        ],
        can_create_subsite: true,
        is_active: true,
        username: "nono003",
        password: "fixture-child-pass",
      });
      assert.equal(init.headers.Authorization, `Bearer ${token}`);
      return Response.json({ id: 4, username: "nono003", display_name: "nono003" });
    }
    assert.fail(`Unexpected URL ${url}`);
  });
  const client = await openNonoapiProvisionClient(username, password, fetch);
  const listing = await client.listChildren();
  assert.deepEqual(listing.children.map(child => child.username), [username, "nono001", "nono002"]);
  const created = await client.createChild({ username: "nono003", password: "fixture-child-pass" });
  assert.deepEqual(created, { username: "nono003", password: "fixture-child-pass" });
});

test("falls back to a 4-point child spread when there is no existing child rate", async t => {
  const fetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) return loginResponse();
    if (url === treeUrl && init.method === "GET") return Response.json({ items: [treePayload().items[0]] });
    if (url === usersUrl && init.method === "POST") {
      const body = JSON.parse(init.body);
      assert.equal(body.product_access[0].settlement_rate, 34);
      assert.equal(body.product_access[1].settlement_rate, 100);
      assert.deepEqual(body.product_access[2],
        { product_key: "google_ai_studio:default", enabled: true, settlement_rate: 76 });
      return Response.json({ id: 4, username: "nono003" });
    }
    assert.fail(`Unexpected URL ${url}`);
  });
  const client = await openNonoapiProvisionClient(username, password, fetch);
  await client.createChild({ username: "nono003", password: "fixture-child-pass" });
});

test("derives the child rate from deeper descendants when direct children equal the parent", async t => {
  const root = treePayload().items[0];
  const direct = { ...treePayload().items[1], username: "zhilu", product_access: productAccess(38) };
  const deeper = { ...treePayload().items[2], username: "gcpzzs001", tier_depth: 2, product_access: productAccess(34) };
  const fetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) return loginResponse();
    if (url === treeUrl && init.method === "GET") return Response.json({ items: [root, direct, deeper] });
    if (url === usersUrl && init.method === "POST") {
      const body = JSON.parse(init.body);
      assert.equal(body.product_access[0].settlement_rate, 34);
      return Response.json({ id: 4, username: "nono003" });
    }
    assert.fail(`Unexpected URL ${url}`);
  });
  const client = await openNonoapiProvisionClient(username, password, fetch);
  await client.createChild({ username: "nono003", password: "fixture-child-pass" });
});

test("maps NonoAPI create conflict and rejection statuses", async t => {
  const conflictFetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) return loginResponse();
    if (init.method === "GET") return Response.json(treePayload());
    return new Response("conflict", { status: 409 });
  });
  const conflictClient = await openNonoapiProvisionClient(username, password, conflictFetch);
  await assert.rejects(conflictClient.createChild({ username: "nono001", password: "fixture-child-pass" }), { code: "conflict" });

  const rejectedFetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) return loginResponse();
    if (init.method === "GET") return Response.json(treePayload());
    return new Response("rejected", { status: 422 });
  });
  const rejectedClient = await openNonoapiProvisionClient(username, password, rejectedFetch);
  await assert.rejects(rejectedClient.createChild({ username: "nono003", password: "fixture-child-pass" }), { code: "rejected" });
});

test("rejects mismatched created username from NonoAPI", async t => {
  const fetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) return loginResponse();
    if (init.method === "GET") return Response.json(treePayload());
    return Response.json({ id: 4, username: "someoneelse" });
  });
  const client = await openNonoapiProvisionClient(username, password, fetch);
  await assert.rejects(client.createChild({ username: "nono003", password: "fixture-child-pass" }), { code: "invalidResponse" });
});

test("applies configured AS and GCP settlement rates to new NonoAPI children", async t => {
  const fetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) return loginResponse();
    if (url === treeUrl && init.method === "GET") return Response.json(treePayload());
    if (url === usersUrl && init.method === "POST") {
      const body = JSON.parse(init.body);
      assert.deepEqual(body.product_access, [
        { product_key: "vertex:series3", enabled: true, settlement_rate: 30 },
        { product_key: "vertex:series2", enabled: false, settlement_rate: 100 },
        { product_key: "google_ai_studio:default", enabled: true, settlement_rate: 70 },
      ]);
      return Response.json({ id: 4, username: "nono003" });
    }
    assert.fail(`Unexpected URL ${url}`);
  });
  const client = await openNonoapiProvisionClient(username, password, fetch, { gasRate: 70, gcpRate: 30 });
  await client.createChild({ username: "nono003", password: "fixture-child-pass" });
});

test("caps configured rates at the parent rate and keeps defaults when unset", async t => {
  const fetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) return loginResponse();
    if (url === treeUrl && init.method === "GET") return Response.json(treePayload());
    if (url === usersUrl && init.method === "POST") {
      const body = JSON.parse(init.body);
      assert.deepEqual(body.product_access, [
        { product_key: "vertex:series3", enabled: true, settlement_rate: 38 },
        { product_key: "vertex:series2", enabled: false, settlement_rate: 100 },
        { product_key: "google_ai_studio:default", enabled: true, settlement_rate: 76 },
      ]);
      return Response.json({ id: 4, username: "nono003" });
    }
    assert.fail(`Unexpected URL ${url}`);
  });
  const client = await openNonoapiProvisionClient(username, password, fetch, { gcpRate: 50 });
  await client.createChild({ username: "nono003", password: "fixture-child-pass" });
});
