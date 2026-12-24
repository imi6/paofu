"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  G1Error, openG1ProvisionClient, parseG1ChildrenListing, parseG1ScopeListing,
} = require("../lib/g1.ts");
const {
  formatG1ChildUsername, generateG1ChildPassword, nextG1ChildUsername,
} = require("../lib/g1-auto-provision.ts");

const username = "fixture_g1_supplier";
const password = "fixture-g1-password-only";
const token = "sess_fixture_token_not_real";
const loginUrl = "https://web.agentdata.vip/api/auth/login";
const childrenUrl = "https://web.agentdata.vip/api/supplier/children";
const scopeUrl = "https://web.agentdata.vip/api/supplier/scope";

const scopePayload = {
  blocked: "",
  ceiling: { platforms: ["antigravity"], methods: ["oauth", "refresh_token", "file"], groups: [1, 5] },
  groups: [{ id: 1, label: "coding" }, { id: 5, label: "distill" }],
  methods: [{ id: "oauth", label: "OAuth" }, { id: "refresh_token", label: "Token" }, { id: "file", label: "File" }],
  platforms: [{ id: "antigravity", label: "Antigravity" }],
  scope: { platforms: ["antigravity"], methods: ["oauth", "refresh_token", "file"], groups: [1, 5] },
};

function childrenPayload(usernames = []) {
  return {
    items: usernames.map((name, index) => ({ id: index + 1, username: name })),
    max_share_ratio: 1,
    quota: { enabled: true, max: 0, count: usernames.length, can_create: true },
  };
}

test("parses G1 child listing and quota without exposing unrelated fields", () => {
  const parsed = parseG1ChildrenListing({
    ...childrenPayload(["child-a", "child-b"]),
    quota: { enabled: true, max: 5, count: 2, can_create: true },
    secret: "ignored",
  });
  assert.deepEqual(parsed, {
    usernames: ["child-a", "child-b"],
    maxShareRatio: 1,
    quota: { enabled: true, max: 5, count: 2, canCreate: true },
  });
  for (const bad of [
    null, {},
    { ...childrenPayload(), quota: { enabled: "yes", max: 0, count: 0, can_create: true } },
    { ...childrenPayload(), max_share_ratio: 2 },
    { ...childrenPayload(), items: [{ username: "" }] },
  ]) {
    assert.throws(() => parseG1ChildrenListing(bad), { code: "invalidResponse" });
  }
});

test("parses G1 scope and reports blocked accounts", () => {
  assert.deepEqual(parseG1ScopeListing(scopePayload), {
    blocked: false,
    scope: { platforms: ["antigravity"], methods: ["oauth", "refresh_token", "file"], groups: [1, 5] },
  });
  assert.deepEqual(parseG1ScopeListing({ ...scopePayload, blocked: "disabled by admin" }), {
    blocked: true, scope: null,
  });
  for (const bad of [
    null,
    { blocked: "", scope: { platforms: [], methods: ["oauth"], groups: [1] } },
    { blocked: "", scope: { platforms: ["antigravity"], methods: ["oauth"], groups: [0] } },
    { blocked: 42, scope: scopePayload.scope },
  ]) {
    assert.throws(() => parseG1ScopeListing(bad), { code: "invalidResponse" });
  }
});

test("opens a G1 provisioning session and sends the expected create-child request", async t => {
  const calls = [];
  const fetch = t.mock.fn(async (url, init) => {
    calls.push([url, init.method, init.headers.Authorization ?? null, init.body ?? null]);
    if (url === loginUrl) {
      assert.deepEqual(JSON.parse(init.body), { username, password, captcha_token: "" });
      return Response.json({ token, user: { username, role: "supplier" } });
    }
    assert.equal(init.headers.Authorization, `Bearer ${token}`);
    if (url === childrenUrl && init.method === "GET") return Response.json(childrenPayload(["existing-1"]));
    if (url === scopeUrl) return Response.json(scopePayload);
    if (url === childrenUrl && init.method === "POST") {
      const body = JSON.parse(init.body);
      assert.deepEqual(body, {
        username: "pfnewchild1",
        password: "fixture-generated-password",
        name: "pfnewchild1",
        share_ratio: 1,
        note: "",
        status: "active",
        account_scope: { platforms: ["antigravity"], methods: ["oauth", "refresh_token", "file"], groups: [1, 5] },
      });
      return Response.json({ id: 10, username: "pfnewchild1", name: "pfnewchild1" });
    }
    throw new Error(`unexpected request ${init.method} ${url}`);
  });

  const client = await openG1ProvisionClient(username, password, fetch);
  const listing = await client.listChildren();
  assert.deepEqual(listing.usernames, ["existing-1"]);
  const scope = await client.readScope();
  assert.equal(scope.blocked, false);
  const created = await client.createChild({
    username: "pfnewchild1",
    password: "fixture-generated-password",
    shareRatio: listing.maxShareRatio,
    scope: scope.scope,
  });
  assert.deepEqual(created, { username: "pfnewchild1" });
  assert.equal(fetch.mock.callCount(), 4);
  assert.equal(JSON.stringify(calls).includes(token), true); // only in the request header
  assert.equal(JSON.stringify([listing, scope, created]).includes(password), false);
  assert.equal(JSON.stringify([listing, scope, created]).includes(token), false);
});

test("maps G1 provisioning HTTP failures to safe error codes", async t => {
  const makeFetch = status => t.mock.fn(async url => url === loginUrl
    ? Response.json({ token })
    : new Response("upstream body with secret", { status }));
  await assert.rejects(openG1ProvisionClient(username, password, makeFetch(401)).then(client => client.listChildren()),
    error => error instanceof G1Error && error.code === "auth" && !error.message.includes("secret"));
  await assert.rejects(openG1ProvisionClient(username, password, makeFetch(409)).then(client => client.listChildren()),
    { code: "unavailable" });
  await assert.rejects(openG1ProvisionClient(username, password, makeFetch(400)).then(client => client.listChildren()),
    { code: "rejected" });
  await assert.rejects(openG1ProvisionClient(username, password, makeFetch(429)).then(client => client.listChildren()),
    { code: "rateLimited" });
  await assert.rejects(openG1ProvisionClient(username, password, makeFetch(500)).then(client => client.listChildren()),
    { code: "unavailable" });

  const conflictFetch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) return Response.json({ token });
    if (init.method === "GET") return Response.json(childrenPayload());
    return new Response("duplicate", { status: 409 });
  });
  const conflictClient = await openG1ProvisionClient(username, password, conflictFetch);
  await assert.rejects(conflictClient.createChild({
    username: "pfconflict1", password: "fixture-generated-password", shareRatio: 1, scope: scopePayload.scope,
  }), { code: "conflict" });

  const mismatch = t.mock.fn(async (url, init) => {
    if (url === loginUrl) return Response.json({ token });
    if (init.method === "GET") return Response.json(childrenPayload());
    return Response.json({ username: "someone-else" });
  });
  const client = await openG1ProvisionClient(username, password, mismatch);
  await assert.rejects(client.createChild({
    username: "pfwanted01", password: "fixture-generated-password", shareRatio: 1, scope: scopePayload.scope,
  }), { code: "invalidResponse" });
});

test("G1 child usernames use a fixed prefix followed by an increasing sequence", () => {
  assert.equal(formatG1ChildUsername("xgzzs", 1), "xgzzs001");
  assert.equal(formatG1ChildUsername("xgzzs", 99), "xgzzs099");
  assert.equal(formatG1ChildUsername("xgzzs", 100), "xgzzs100");
  assert.equal(formatG1ChildUsername("xgzzs", 1000), "xgzzs1000");
  assert.equal(nextG1ChildUsername("xgzzs", []), "xgzzs001");
  assert.equal(nextG1ChildUsername("xgzzs", ["xgzzs001", "xgzzs007", "other009", "xgzzsabc"]), "xgzzs008");
  assert.equal(nextG1ChildUsername("xgzzs", ["XGZZS012"]), "xgzzs013");
  assert.equal(nextG1ChildUsername("a-b", ["a-b041"]), "a-b042");
  assert.equal(nextG1ChildUsername("xgzzs", ["xgzzs999999"]), null);
  for (const bad of ["", "1abc", "a b", "a".repeat(17), "a.b", "中文"]) {
    assert.throws(() => nextG1ChildUsername(bad, []), RangeError);
  }
  assert.throws(() => formatG1ChildUsername("xgzzs", 0), RangeError);
  assert.throws(() => formatG1ChildUsername("xgzzs", 1000000), RangeError);
});

test("generated G1 child passwords are random 12-character alphanumeric strings", () => {
  const seen = new Set();
  for (let index = 0; index < 50; index++) {
    const secret = generateG1ChildPassword();
    assert.match(secret, /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)[A-Za-z0-9]{12}$/);
    assert.equal(seen.has(secret), false);
    seen.add(secret);
  }
});
