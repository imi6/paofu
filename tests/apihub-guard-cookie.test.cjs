"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { db, resetDatabase } = require("./mysql-fixture.cjs");
const {
  ApiHubGuardCookieError,
  apiHubGuardCookieMaxLength,
  getApiHubGuardCookie,
  getApiHubGuardCookieSummary,
  normalizeApiHubGuardCookie,
  rotateApiHubGuardCookie,
  saveApiHubGuardCookie,
} = require("../lib/apihub-guard-cookie.ts");
const { open } = require("../lib/field-vault.cjs");
const { checkSecurity } = require("../lib/security-startup.ts");

const cookie = "ok3-fixture-cookie.value+/=";
const context = "apihub-guard-cookie:cookie";

test.beforeEach(resetDatabase);

test("accepts a raw cookie value or a pasted _ok3_ pair and rejects malformed values", () => {
  assert.equal(normalizeApiHubGuardCookie(cookie), cookie);
  assert.equal(normalizeApiHubGuardCookie(`  _ok3_=${cookie}; Path=/; HttpOnly  `), cookie);
  assert.equal(normalizeApiHubGuardCookie(` ${cookie}; other=ignored`), cookie);
  for (const bad of [
    null, undefined, 42, "", "   ", "two words", "line\nbreak", "a;b",
    "x".repeat(apiHubGuardCookieMaxLength + 1), "café",
  ]) {
    assert.throws(() => normalizeApiHubGuardCookie(bad), error => (
      error instanceof ApiHubGuardCookieError && error.message === "请粘贴有效的 APIHub 验证 Cookie（_ok3_）。"
    ));
  }
});

test("stores the cookie encrypted, never returns it from the summary, and supports keeping or clearing it", async () => {
  assert.equal(await getApiHubGuardCookie(), null);
  assert.deepEqual(await getApiHubGuardCookieSummary(), { configured: false, updatedAt: null });
  await assert.rejects(saveApiHubGuardCookie({ cookie: "", clear: false }), ApiHubGuardCookieError);
  assert.equal(await db.prepare("SELECT 1 FROM apihub_guard_cookie WHERE id=1").get(), undefined);

  await saveApiHubGuardCookie({ cookie: `_ok3_=${cookie}; Path=/`, clear: false });
  const row = await db.prepare("SELECT cookie_box, updated_at FROM apihub_guard_cookie WHERE id=1").get();
  assert.ok(Buffer.isBuffer(row.cookie_box));
  assert.equal(row.cookie_box.includes(cookie), false);
  assert.equal(row.cookie_box.includes("ok3"), false);
  assert.equal(open(row.cookie_box, context).toString("utf8"), cookie);
  assert.equal(await getApiHubGuardCookie(), cookie);
  const summary = await getApiHubGuardCookieSummary();
  assert.equal(summary.configured, true);
  assert.equal(typeof summary.updatedAt, "string");
  assert.equal(JSON.stringify(summary).includes(cookie), false);

  const before = await db.prepare("SELECT cookie_box FROM apihub_guard_cookie WHERE id=1").get();
  await saveApiHubGuardCookie({ cookie: "   ", clear: false });
  assert.deepEqual(await db.prepare("SELECT cookie_box FROM apihub_guard_cookie WHERE id=1").get(), before);
});

test("rejects an invalid replacement without changing the stored cookie", async () => {
  await saveApiHubGuardCookie({ cookie, clear: false });
  const before = await db.prepare("SELECT * FROM apihub_guard_cookie WHERE id=1").get();
  await assert.rejects(saveApiHubGuardCookie({ cookie: "bad value", clear: false }), ApiHubGuardCookieError);
  assert.deepEqual(await db.prepare("SELECT * FROM apihub_guard_cookie WHERE id=1").get(), before);
});

test("rotates the cookie on each write and clears it when requested", async () => {
  await rotateApiHubGuardCookie("rotated-one");
  assert.equal(await getApiHubGuardCookie(), "rotated-one");
  await rotateApiHubGuardCookie("rotated-two");
  assert.equal(await getApiHubGuardCookie(), "rotated-two");
  await assert.rejects(rotateApiHubGuardCookie("bad value"), ApiHubGuardCookieError);
  assert.equal(await getApiHubGuardCookie(), "rotated-two");

  await saveApiHubGuardCookie({ cookie: "", clear: true });
  assert.equal(await getApiHubGuardCookie(), null);
  assert.deepEqual(await getApiHubGuardCookieSummary(), { configured: false, updatedAt: null });
  assert.equal(await db.prepare("SELECT 1 FROM apihub_guard_cookie WHERE id=1").get(), undefined);
});

test("security startup treats an encrypted APIHub cookie row as protected data", async () => {
  await checkSecurity();
  await db.exec("DELETE FROM field_vault_binding");
  await saveApiHubGuardCookie({ cookie, clear: false });
  await assert.rejects(checkSecurity(), /Restore the original FIELD_ENCRYPTION_KEY/);
});
