"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  openApiHubProvisionClient, ApiHubProvisionError,
} = require("../lib/apihub-provision.ts");

const urls = {
  login: "https://apihub.nicoai.store/api/v1/auth/login",
  organizations: "https://apihub.nicoai.store/api/v1/organizations",
  users: "https://apihub.nicoai.store/api/v1/users",
};
const username = "fixture_org_admin";
const password = "fixture-admin-password-only";
const token = "fixture.jwt.token-not-a-real-secret";
const headers = { "Content-Type": "application/json; charset=utf-8" };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers });
const login = (role = "org_admin", orgId = undefined) => json({
  token, user: { username, role, ...(orgId ? { org_id: orgId } : {}) },
});
const organizations = items => json({ items });
const users = names => json({ items: names.map(name => ({ username: name })) });
const created = (id = "user-created-1") => json({ id, nevermore: { bound: false, staged: true, mode: "stage" } });

function api(t, options = {}) {
  const state = { calls: [], created: null, loginResponse: options.loginResponse ?? login(), orgs: options.orgs ?? organizations([{ id: "org-1", status: "active" }]), userList: options.userList ?? users(["existing001"]), createResponse: options.createResponse ?? created() };
  const fetch = t.mock.fn(async (url, init) => {
    state.calls.push({ url, init });
    if (url === urls.login) return state.loginResponse;
    if (url === urls.organizations) return state.orgs;
    if (url === urls.users && init.method === "GET") return state.userList;
    if (url === urls.users && init.method === "POST") {
      state.created = JSON.parse(init.body);
      return state.createResponse;
    }
    throw new Error(`unexpected url ${url}`);
  });
  return { fetch, state };
}

async function expectCode(promise, code) {
  await assert.rejects(promise, error => {
    assert.ok(error instanceof ApiHubProvisionError);
    assert.equal(error.code, code);
    assert.equal(error.message, "APIHub provisioning failed");
    assert.equal(String(error.message).includes(password), false);
    return true;
  });
}

test("logs in, selects the active organization, lists users and creates a staged supplier with the HAR payload", async t => {
  const { fetch, state } = api(t);
  const client = await openApiHubProvisionClient(` ${username} `, password, fetch);
  assert.deepEqual(await client.listUsernames(), ["existing001"]);
  assert.deepEqual(await client.createSupplier({ username: "apihub001", password: "Passw0rdAbcd" }), { id: "user-created-1" });

  assert.equal(state.calls.length, 4);
  assert.equal(state.calls[0].url, urls.login);
  assert.deepEqual(JSON.parse(state.calls[0].init.body), { username, password });
  for (const call of state.calls.slice(1)) {
    assert.equal(new Headers(call.init.headers).get("authorization"), `Bearer ${token}`);
  }
  assert.deepEqual(state.created, {
    username: "apihub001",
    name: "apihub001",
    password: "Passw0rdAbcd",
    role: "supplier",
    org_id: "org-1",
    price_multiplier: 1,
    nevermore_mode: "stage",
  });
  const createHeaders = new Headers(state.calls[3].init.headers);
  assert.equal(createHeaders.get("origin"), "https://apihub.nicoai.store");
  assert.equal(createHeaders.get("referer"), "https://apihub.nicoai.store/users");
  assert.equal(createHeaders.get("content-type"), "application/json");
});

test("prefers the login user's active organization and rejects ambiguous or missing organizations", async t => {
  const twoOrgs = [{ id: "org-1", status: "active" }, { id: "org-2", status: "active" }];
  const preferred = api(t, { loginResponse: login("org_admin", "org-2"), orgs: organizations(twoOrgs) });
  const client = await openApiHubProvisionClient(username, password, preferred.fetch);
  await client.createSupplier({ username: "apihub001", password: "Passw0rdAbcd" });
  assert.equal(preferred.state.created.org_id, "org-2");

  const ambiguous = api(t, { orgs: organizations(twoOrgs) });
  await expectCode(openApiHubProvisionClient(username, password, ambiguous.fetch), "organization");

  const inactive = api(t, { orgs: organizations([{ id: "org-1", status: "disabled" }]) });
  await expectCode(openApiHubProvisionClient(username, password, inactive.fetch), "organization");
});

test("maps auth, forbidden, conflict, rejected, rate-limit and guard-page responses without leaking secrets", async t => {
  for (const status of [400, 401, 403, 422]) {
    const failed = api(t, { loginResponse: json({ detail: `bad ${password}` }, status) });
    await expectCode(openApiHubProvisionClient(username, password, failed.fetch), "auth");
    assert.equal(failed.state.calls.length, 1);
  }

  const forbidden = api(t, { orgs: json({ detail: "no" }, 403) });
  await expectCode(openApiHubProvisionClient(username, password, forbidden.fetch), "forbidden");

  for (const [status, code] of [[409, "conflict"], [400, "rejected"], [422, "rejected"], [429, "rateLimited"], [500, "unavailable"]]) {
    const failed = api(t, { createResponse: json({}, status) });
    const client = await openApiHubProvisionClient(username, password, failed.fetch);
    await expectCode(client.createSupplier({ username: "apihub001", password: "Passw0rdAbcd" }), code);
  }

  const guard = t.mock.fn(async () => new Response(
    '<script src="/_guard/html.js?js=click_html"></script>',
    { headers: { "Content-Type": "text/html; charset=utf-8" } },
  ));
  await expectCode(openApiHubProvisionClient(username, password, guard), "verification");

  const guardAfterLogin = t.mock.fn(async url => url === urls.login ? login() : new Response(
    '<script src="/_guard/html.js?js=click_html"></script>',
    { headers: { "Content-Type": "text/html; charset=utf-8" } },
  ));
  await expectCode(openApiHubProvisionClient(username, password, guardAfterLogin), "verification");
});

test("reads, sends and rotates the _ok3_ cookie for every provisioning request", async t => {
  const writes = [];
  let stored = "cookie-before";
  const jar = { read: async () => stored, write: async value => { stored = value; writes.push(value); } };
  const seen = [];
  const fetch = t.mock.fn(async (url, init) => {
    seen.push(new Headers(init.headers).get("cookie"));
    const response = url === urls.login ? login()
      : url === urls.organizations ? organizations([{ id: "org-1", status: "active" }])
        : url === urls.users && init.method === "GET" ? users([]) : created();
    response.headers.append("set-cookie", `_ok3_=rotated-${seen.length}; Path=/`);
    return response;
  });
  const client = await openApiHubProvisionClient(username, password, fetch, jar);
  await client.listUsernames();
  await client.createSupplier({ username: "apihub001", password: "Passw0rdAbcd" });
  assert.deepEqual(seen, [
    "_ok3_=cookie-before", "_ok3_=rotated-1", "_ok3_=rotated-2", "_ok3_=rotated-3",
  ]);
  assert.deepEqual(writes, ["rotated-1", "rotated-2", "rotated-3", "rotated-4"]);
  assert.equal(writes.some(value => value.includes(token)), false);
});

test("rejects malformed credentials and create input before any request", async t => {
  const fetch = t.mock.fn();
  await expectCode(openApiHubProvisionClient("bad name", password, fetch), "invalidUsername");
  await expectCode(openApiHubProvisionClient(username, "", fetch), "invalidPassword");
  await expectCode(openApiHubProvisionClient(username, "line\nbreak", fetch), "invalidPassword");
  assert.equal(fetch.mock.callCount(), 0);

  const { fetch: goodFetch } = api(t);
  const client = await openApiHubProvisionClient(username, password, goodFetch);
  await expectCode(client.createSupplier({ username: "bad name", password: "Passw0rdAbcd" }), "invalidUsername");
  await expectCode(client.createSupplier({ username: "apihub001", password: "" }), "invalidPassword");
});
