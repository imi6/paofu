"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { ApiHubKnifeError } = require("../lib/apihub-knife.ts");

const username = "org_admin_fixture";
const password = "fixture-admin-password-only";
const token = "fixture.jwt.token-not-a-real-secret";
const fetchedAt = "2026-12-21T03:04:05.000Z";

function fixture(t, overrides = {}) {
  const credentialsModule = require("../lib/admin-apihub-credentials.ts");
  const knifeModule = require("../lib/apihub-knife.ts");
  const read = t.mock.method(knifeModule, "readApiHubDownstream", overrides.read ?? (async () => ({
    summary: { username, totalUsd: "9.5000", settledUsd: "4.0000", unsettledUsd: "5.5000", entryCount: 2, fetchedAt },
    perSupplier: [
      { username: "supplier_b", totalUsd: "4.5000", settledUsd: "1.0000", unsettledUsd: "3.5000", entryCount: 1 },
      { username: "supplier_a", totalUsd: "5.0000", settledUsd: "3.0000", unsettledUsd: "2.0000", entryCount: 1 },
    ],
  })));
  const persist = t.mock.fn(overrides.persist ?? (async () => {}));
  const saved = t.mock.method(credentialsModule, "getSavedApiHubCredentials", async () => ({ username, password }));
  const imports = {
    "next/server": require("next/server"),
    "@/lib/admin-access": { adminAccessRedirect: async () => null },
    "@/lib/admin-apihub-credentials": credentialsModule,
    "@/lib/apihub-knife": knifeModule,
    "@/lib/apihub-guard-cookie": { apiHubGuardCookieJar: { read: async () => null, write: async () => {} } },
    "@/lib/apihub-sync-worker": { persistApiHubDownstream: persist },
  };
  const filename = require.resolve("../app/admin/apihub/query/route.ts");
  const route = new Module(filename);
  route.require = name => {
    assert.ok(Object.hasOwn(imports, name), `Unexpected import: ${name}`);
    return imports[name];
  };
  require.extensions[".ts"](route, filename);
  return { POST: route.exports.POST, read, persist, saved };
}

function request(body, headers = {}) {
  return new Request("https://paofu.example/ops/apihub/query", {
    method: "POST",
    headers: {
      origin: "https://paofu.example",
      host: "paofu.example",
      "content-type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

test("admin manual query saves the full supplier directory and binding snapshots, then returns every supplier", async t => {
  const { POST, read, persist, saved } = fixture(t);
  const response = await POST(request({ action: "query", useSaved: true }));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(saved.mock.callCount(), 1);
  assert.equal(read.mock.callCount(), 1);
  assert.equal(persist.mock.callCount(), 1);
  assert.equal(persist.mock.calls[0].arguments[0].perSupplier.length, 2);
  assert.equal(body.result.unsettledUsd, "5.5000");
  assert.equal(body.suppliers.length, 2);
  assert.equal(body.suppliers[0].username, "supplier_b");
  assert.equal(body.warning, undefined);
  const serialized = JSON.stringify(body);
  assert.equal(serialized.includes(password), false);
  assert.equal(serialized.includes(token), false);
});

test("a database save failure still returns the fetched supplier list with a safe warning", async t => {
  const warn = t.mock.method(console, "warn", () => {});
  const { POST, persist } = fixture(t, {
    persist: async () => { throw new Error(`database leaked ${password} and ${token}`); },
  });
  const response = await POST(request({ action: "query", username, password }));
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.suppliers.length, 2);
  assert.equal(body.warning, "APIHub 数据已拉取，但保存到数据库失败，请稍后重试。");
  assert.equal(persist.mock.callCount(), 1);
  assert.equal(JSON.stringify(body).includes(password), false);
  assert.equal(JSON.stringify(body).includes(token), false);
  assert.deepEqual(warn.mock.calls.map(call => call.arguments), [["APIHub query save failed"]]);
});

test("upstream query failures are returned without saving or leaking secrets", async t => {
  const { POST, persist } = fixture(t, {
    read: async () => { throw new ApiHubKnifeError("auth"); },
  });
  const response = await POST(request({ action: "query", username, password }));
  const body = await response.json();
  assert.equal(body.ok, false);
  assert.equal(body.message, "APIHub 账号或密码不正确。");
  assert.equal(persist.mock.callCount(), 0);
  assert.equal(JSON.stringify(body).includes(password), false);
  assert.equal(JSON.stringify(body).includes(token), false);
});
