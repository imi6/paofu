const test = require("node:test");
const assert = require("node:assert/strict");
const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { getYesCaptchaConfig, getYesCaptchaSettingsForm, saveYesCaptchaSettings } = require("../lib/yescaptcha-settings.ts");
const { checkSecurity } = require("../lib/security-startup.ts");
const { seal, open } = require("../lib/field-vault.cjs");

const key = "synthetic-yescaptcha-key-only";
const proxy = "http://synthetic-user:synthetic-pass@proxy.example.invalid:8080";
const contextKey = "yescaptcha-settings:client-key";
const contextProxy = "yescaptcha-settings:proxy";

test.beforeEach(resetDatabase);

test("stores YesCaptcha key encrypted, ignores and clears any stored proxy, and supports partial updates", async () => {
  assert.equal(await getYesCaptchaConfig(), null);
  assert.deepEqual(await getYesCaptchaSettingsForm(), { configured: false, node: "intl" });
  await saveYesCaptchaSettings({ clientKey: ` ${key} `, proxy: ` ${proxy} `, node: "cn", clear: false });
  const row = await db.prepare("SELECT api_node, client_key_box, proxy_box FROM yescaptcha_settings WHERE id=1").get();
  assert.equal(row.api_node, "cn");
  for (const box of [row.client_key_box, row.proxy_box]) {
    assert.ok(Buffer.isBuffer(box));
    for (const secret of [key, proxy, "synthetic-pass"]) assert.equal(box.includes(secret), false);
    assert.equal(box.includes("yescaptcha"), false);
  }
  assert.equal(open(row.proxy_box, contextProxy).toString("utf8"), "");
  assert.deepEqual(await getYesCaptchaConfig(), { clientKey: key, proxy: "", node: "cn" });
  assert.deepEqual(await getYesCaptchaSettingsForm(), { configured: true, node: "cn" });
  assert.equal(JSON.stringify(await getYesCaptchaSettingsForm()).includes(key), false);

  await saveYesCaptchaSettings({ clientKey: "", proxy: "http://other.example.invalid:3128", node: "intl", clear: false });
  assert.deepEqual(await getYesCaptchaConfig(), { clientKey: key, proxy: "", node: "intl" });
  await saveYesCaptchaSettings({ clientKey: "second-yescaptcha-key", proxy: "", node: "cn", clear: false });
  assert.deepEqual(await getYesCaptchaConfig(), { clientKey: "second-yescaptcha-key", proxy: "", node: "cn" });
  const saved = await db.prepare("SELECT proxy_box FROM yescaptcha_settings WHERE id=1").get();
  assert.equal(open(saved.proxy_box, contextProxy).toString("utf8"), "");

  await saveYesCaptchaSettings({ clientKey: "", proxy: "", node: "cn", clear: true });
  assert.equal(await getYesCaptchaConfig(), null);
  assert.equal(await db.prepare("SELECT 1 FROM yescaptcha_settings WHERE id=1").get(), undefined);
});

test("ignores a legacy stored proxy on read without requiring a save", async () => {
  const keyBox = seal(key, contextKey);
  const legacyProxyBox = seal(proxy, contextProxy);
  await db.prepare(
    "INSERT INTO yescaptcha_settings (id, api_node, client_key_box, proxy_box, updated_at) VALUES (1, ?, ?, ?, ?)",
  ).run("intl", keyBox, legacyProxyBox, new Date().toISOString());
  assert.deepEqual(await getYesCaptchaConfig(), { clientKey: key, proxy: "", node: "intl" });
  assert.deepEqual(await getYesCaptchaSettingsForm(), { configured: true, node: "intl" });
});

test("rejects invalid settings without writing or partially replacing data", async () => {
  for (const input of [
    { clientKey: "", proxy: "", node: "intl", clear: false },
    { clientKey: "bad key", proxy, node: "intl", clear: false },
    { clientKey: key, proxy: "https://proxy.example.invalid:8080", node: "intl", clear: false },
    { clientKey: key, proxy: "http://127.0.0.1:8080", node: "intl", clear: false },
    { clientKey: key, proxy, node: "other", clear: false },
  ]) {
    await assert.rejects(saveYesCaptchaSettings(input));
    assert.equal(await db.prepare("SELECT 1 FROM yescaptcha_settings WHERE id=1").get(), undefined);
  }
  await saveYesCaptchaSettings({ clientKey: key, proxy, node: "intl", clear: false });
  const before = await db.prepare("SELECT * FROM yescaptcha_settings WHERE id=1").get();
  await assert.rejects(saveYesCaptchaSettings({ clientKey: "", proxy: "http://10.0.0.1:8080", node: "cn", clear: false }));
  assert.deepEqual(await db.prepare("SELECT * FROM yescaptcha_settings WHERE id=1").get(), before);
});

test("security startup treats encrypted YesCaptcha rows as protected data", async () => {
  await checkSecurity();
  await db.exec("DELETE FROM field_vault_binding");
  await saveYesCaptchaSettings({ clientKey: key, proxy, node: "intl", clear: false });
  await assert.rejects(checkSecurity(), /Restore the original FIELD_ENCRYPTION_KEY/);
});
