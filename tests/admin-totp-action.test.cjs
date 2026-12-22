"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { fingerprint } = require("../lib/field-vault.cjs");
const { newTotpSecret, totpCode } = require("../lib/totp.ts");

function fixture(t, { secret, loginSteps = {}, steps = {} } = {}) {
  const store = new Map(Object.entries(steps).map(([key, value]) => [key, Number(value)]));
  for (const [key, value] of Object.entries(loginSteps)) store.set(key, Number(value));
  const prepareCalls = [];
  const db = {
    transaction: t.mock.fn(async (work) => work()),
    prepare: t.mock.fn((sql) => {
      prepareCalls.push(sql);
      if (/SELECT last_step FROM admin_totp_steps WHERE factor_hash = \?/.test(sql)) {
        return {
          get: async (factor) => store.has(factor) ? { last_step: store.get(factor) } : undefined,
        };
      }
      if (/INSERT INTO admin_totp_steps/.test(sql)) {
        return {
          run: async (factor, step, greatest) => {
            const previous = store.get(factor);
            // Match MySQL's changed-row count with FOUND_ROWS disabled.
            const next = previous === undefined ? Number(step) : Math.max(previous, Number(greatest));
            const changes = previous === undefined || next !== previous ? 1 : 0;
            store.set(factor, next);
            return { changes, lastInsertRowid: 0 };
          },
        };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    }),
  };
  const config = t.mock.fn(async () => ({ adminTotpSecret: secret ?? "" }));
  const filename = require.resolve("../lib/admin-totp-action.ts");
  const mod = new Module(filename);
  const imports = {
    "server-only": {},
    "./admin-security-settings": { getAdminSecurityConfig: config },
    "./field-vault.cjs": { fingerprint },
    "./mysql": { getDatabase: () => db },
    "./totp": require("../lib/totp.ts"),
  };
  mod.require = name => {
    assert.ok(Object.hasOwn(imports, name), `Unexpected import: ${name}`);
    return imports[name];
  };
  require.extensions[".ts"](mod, filename);
  return { verify: mod.exports.verifyAdminActionTotp, store, db, config, prepareCalls };
}

test("accepts a current code once and stores it under an action-only factor context", async (t) => {
  const secret = newTotpSecret();
  const now = 1_700_000_000_000;
  const { verify, store, db } = fixture(t, { secret });
  assert.equal(await verify(totpCode(secret, now), now), true);
  const step = Math.floor(now / 30_000);
  assert.equal(store.get(fingerprint("admin-totp-action", secret)), step);
  assert.equal(store.has(fingerprint("admin-totp", secret)), false);
  assert.notEqual(fingerprint("admin-totp-action", secret), fingerprint("admin-totp", secret));
  assert.equal(db.transaction.mock.callCount(), 1);

  // Same code/window cannot be replayed, across attempts or workers.
  assert.equal(await verify(totpCode(secret, now), now), false);
  assert.equal(store.get(fingerprint("admin-totp-action", secret)), step);
});

test("rejects codes that are older than the last accepted action step", async (t) => {
  const secret = newTotpSecret();
  const now = 1_700_000_000_000;
  const { verify, store } = fixture(t, { secret });
  assert.equal(await verify(totpCode(secret, now), now), true);
  const previousStepCode = totpCode(secret, now - 30_000);
  assert.equal(await verify(previousStepCode, now), false);
  // Still within matchTotp's ±1 window, but below the stored step.
  assert.equal(store.get(fingerprint("admin-totp-action", secret)), Math.floor(now / 30_000));
});

test("rejects expired, malformed, missing or unconfigured verification inputs", async (t) => {
  const secret = newTotpSecret();
  const now = 1_700_000_000_000;
  for (const code of [
    undefined, null, "", "12345", "1234567", "abcdef", ["123456"], { code: "123456" },
    new File([], "code"), ` ${totpCode(secret, now - 90_000)} `,
  ]) {
    const { verify, store } = fixture(t, { secret });
    assert.equal(await verify(code, now), false, String(code));
    assert.equal(store.size, 0, String(code));
  }
  const current = totpCode(secret, now);
  const wrong = current === "000000" ? "000001" : "000000";
  const wrongFixture = fixture(t, { secret });
  assert.equal(await wrongFixture.verify(wrong, now), false);
  assert.equal(wrongFixture.store.size, 0);
  const unconfigured = fixture(t, { secret: "" });
  assert.equal(await unconfigured.verify(totpCode(secret, now), now), false);
  assert.equal(unconfigured.config.mock.callCount(), 1);
  const invalidSecret = fixture(t, { secret: "not-a-valid-secret" });
  assert.equal(await invalidSecret.verify(totpCode(secret, now), now), false);
});

test("rejects a step that admin sign-in already consumed through the login factor row", async (t) => {
  const secret = newTotpSecret();
  const now = 1_700_000_000_000;
  const loginFactor = fingerprint("admin-totp", secret);
  const sameStep = fixture(t, { secret, loginSteps: { [loginFactor]: Math.floor(now / 30_000) } });
  assert.equal(await sameStep.verify(totpCode(secret, now), now), false);
  assert.equal(sameStep.store.has(fingerprint("admin-totp-action", secret)), false);
  // The login row was not overwritten.
  assert.equal(sameStep.store.get(loginFactor), Math.floor(now / 30_000));

  const olderLogin = fixture(t, { secret, loginSteps: { [loginFactor]: Math.floor(now / 30_000) - 1 } });
  assert.equal(await olderLogin.verify(totpCode(secret, now), now), true);
  assert.equal(olderLogin.store.get(loginFactor), Math.floor(now / 30_000) - 1);
});

test("action replay state is independent from login replay state", async (t) => {
  const secret = newTotpSecret();
  const now = 1_700_000_000_000;
  const { verify, store } = fixture(t, { secret });
  assert.equal(await verify(totpCode(secret, now), now), true);
  // A login update on the login factor row neither frees nor consumes the action row.
  store.set(fingerprint("admin-totp", secret), Math.floor(now / 30_000) - 1);
  assert.equal(await verify(totpCode(secret, now), now), false);
  const nextCode = totpCode(secret, now + 30_000);
  assert.equal(await verify(nextCode, now + 30_000), true);
});
