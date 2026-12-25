const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { createHash, randomBytes } = require("node:crypto");
const nextHeaders = require("next/headers");
const auth = require("../lib/auth.ts");
const { adminLoginOptions, clearAdminSession, hasAdminSession, signInAdmin } = auth;
const { newTotpSecret, totpCode } = require("../lib/totp.ts");
const { saveAdminSecurityConfig } = require("../lib/admin-security-settings.ts");
const turnstile = require("../lib/turnstile.ts");
const audit = require("../lib/security-events.ts");

const adminPath = "/console/team";
const username = "demo";
const password = randomBytes(18).toString("hex");
const secret = randomBytes(16).toString("hex");
const config = { ADMIN_USERNAME: username, ADMIN_PASSWORD: password, SESSION_SECRET: secret, ADMIN_PATH: adminPath };
let jar;
let events;

async function configureTotp(adminTotpSecret, currentAdminTotpSecret = "") {
  await saveAdminSecurityConfig({
    turnstileSiteKey: "", turnstileSecret: "", turnstileHostname: "",
    adminTotpSecret, adminTotpCode: totpCode(adminTotpSecret),
    currentAdminTotpCode: currentAdminTotpSecret ? totpCode(currentAdminTotpSecret) : "",
    disableTurnstile: true,
  });
}

beforeEach(async (t) => {
  await resetDatabase();
  const previousMode = process.env.NODE_ENV;
  t.after(() => {
    if (previousMode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousMode;
  });
  process.env.NODE_ENV = "test";
  delete process.env.ADMIN_TOTP_SECRET;
  delete process.env.TURNSTILE_SITE_KEY;
  delete process.env.TURNSTILE_SECRET_KEY;
  delete process.env.TURNSTILE_HOSTNAME;
  Object.assign(process.env, config);
  jar = new Map();
  events = [];
  t.mock.method(audit, "securityEvent", async (...args) => { events.push(args); });
  t.mock.method(nextHeaders, "headers", async () => new Headers({ "x-internal-admin-path": adminPath }));
  t.mock.method(nextHeaders, "cookies", async () => ({
    get: (name) => jar.get(name),
    set: (name, value, options) => options.maxAge ? jar.set(name, { value, ...options }) : jar.delete(name),
  }));
});

test("admin sign-in and logout use the configured path and revoke the database session", async (t) => {
  // Under react-server the browser navigation module isn't available. Capture server redirects instead.
  const navigation = require.resolve("next/navigation");
  const previous = require.cache[navigation];
  require.cache[navigation] = { loaded: true, exports: { redirect(url) { throw new Error(url); } } };
  t.after(() => {
    if (previous) require.cache[navigation] = previous;
    else delete require.cache[navigation];
  });
  const { loginAction } = require("../app/admin/login/actions.ts");
  const { logoutAction } = require("../app/admin/actions.ts");
  process.env.NODE_ENV = "production";
  const factor = newTotpSecret();
  await configureTotp(factor);
  const verify = t.mock.method(turnstile, "verifyTurnstile", async (token) => token === "test-response");
  const form = new FormData();
  form.set("username", username);
  form.set("password", password);
  form.set("totp", totpCode(factor));
  await assert.rejects(loginAction(form), { message: `${adminPath}/login?error=invalid` });
  assert.equal(jar.size, 0);
  assert.equal(await db.prepare("SELECT 1 FROM admin_totp_steps").get(), undefined);
  form.set("cf-turnstile-response", "test-response");
  assert.equal(await hasAdminSession(), false);
  const startedAt = Date.now();
  await assert.rejects(loginAction(form), { message: `${adminPath}/stations` });
  assert.deepEqual(verify.mock.calls.map(({ arguments: args }) => args), [
    [null, "admin_login", "unknown"], ["test-response", "admin_login", "unknown"],
  ]);
  assert.equal(await hasAdminSession(), true);
  const cookie = jar.get("__Host-ccmax_admin_session");
  assert.equal(cookie.httpOnly, true);
  assert.equal(cookie.secure, process.env.NODE_ENV === "production");
  assert.equal(cookie.sameSite, "strict");
  assert.equal(cookie.maxAge, 3600);
  const session = await db.prepare("SELECT session_hash, expires_at FROM admin_sessions").get();
  assert.equal(session.session_hash, createHash("sha256").update(cookie.value).digest("hex"));
  assert.ok(session.expires_at >= startedAt + cookie.maxAge * 1000);
  assert.ok(session.expires_at <= Date.now() + cookie.maxAge * 1000);
  assert.equal(await db.prepare("SELECT 1 FROM admin_login_attempts").get(), undefined);

  await assert.rejects(logoutAction(), { message: `${adminPath}/login` });
  assert.equal(jar.size, 0);
  assert.equal(await db.prepare("SELECT 1 FROM admin_sessions").get(), undefined);
  assert.equal(await hasAdminSession(), false);
  assert.deepEqual(events, ["cf.reject", "admin.reject", "mfa.ok", "admin.ok", "admin.logout"].map((event) => [event, "admin"]));
});

test("admin sessions honor server-side expiry and configuration rotation", async () => {
  assert.equal(await signInAdmin(username, password, "unknown"), "ok");
  await db.prepare("UPDATE admin_sessions SET expires_at = ?").run(Date.now());
  assert.equal(await hasAdminSession(), false);
  assert.equal(await signInAdmin(username, password, "unknown"), "ok");
  assert.equal(await hasAdminSession(), true);
  process.env.SESSION_SECRET = randomBytes(32).toString("hex");
  assert.equal(await hasAdminSession(), false);
  await clearAdminSession();
  assert.equal(await db.prepare("SELECT 1 FROM admin_sessions").get(), undefined);
});

test("admin configuration accepts demo credentials and a 32-character key, rejects weak or incomplete values", async () => {
  assert.deepEqual(await adminLoginOptions(), { requiresTotp: false });
  assert.equal(auth.createAdminSession, undefined);
  assert.equal(auth.verifyAdminCredentials, undefined);
  for (const overrides of [
    { ADMIN_USERNAME: "  " },
    { ADMIN_PASSWORD: "too-short" },
    { ADMIN_PASSWORD: "a".repeat(30) },
    { ADMIN_PASSWORD: "replace-with-a-strong-password" },
    { SESSION_SECRET: secret.slice(1) },
    { SESSION_SECRET: " ".repeat(40) },
    { SESSION_SECRET: password },
  ]) {
    const candidate = { ...config, ...overrides };
    Object.assign(process.env, candidate);
    assert.equal(await adminLoginOptions(), null);
    assert.equal(await signInAdmin(candidate.ADMIN_USERNAME.trim(), candidate.ADMIN_PASSWORD, "unknown"), "invalid");
  }
  assert.equal(jar.size, 0);
});

test("production permits first password sign-in and validates TOTP secrets when configured", async (t) => {
  t.mock.method(turnstile, "verifyTurnstile", async () => true);
  process.env.NODE_ENV = "production";
  assert.deepEqual(await adminLoginOptions(), { requiresTotp: false });
  assert.equal(await signInAdmin(username, password, "unknown"), "ok");
  await clearAdminSession();
  for (const value of ["a".repeat(32), "A".repeat(31), "2".repeat(33), "0".repeat(32)]) {
    await assert.rejects(configureTotp(value));
    assert.deepEqual(await adminLoginOptions(), { requiresTotp: false });
  }
  assert.equal(jar.size, 0);
  assert.equal(await db.prepare("SELECT 1 FROM admin_sessions").get(), undefined);
});

test("production rejects a missing second factor, and TOTP rotation invalidates existing sessions", async (t) => {
  process.env.NODE_ENV = "production";
  const factor = newTotpSecret();
  await configureTotp(factor);
  assert.deepEqual(await adminLoginOptions(), { requiresTotp: true });
  t.mock.method(turnstile, "verifyTurnstile", async () => true);
  assert.equal(await signInAdmin(username, password, "unknown"), "invalid");
  assert.equal(await signInAdmin(username, password, "unknown", "12345"), "invalid");
  assert.equal(await signInAdmin(username, "wrong", "unknown", totpCode(factor)), "invalid");
  assert.equal(jar.size, 0);
  assert.equal(await db.prepare("SELECT 1 FROM admin_totp_steps").get(), undefined);
  assert.equal((await db.prepare("SELECT attempts FROM admin_login_attempts").get()).attempts, 3);
  assert.equal(await signInAdmin(username, password, "unknown", totpCode(factor)), "ok");
  assert.equal(await hasAdminSession(), true);
  const nextFactor = newTotpSecret();
  await configureTotp(nextFactor, factor);
  assert.equal(await hasAdminSession(), false);
  assert.equal(await signInAdmin(username, password, "unknown", totpCode(nextFactor)), "ok");
  assert.equal(await hasAdminSession(), true);
});

test("only one concurrent login consumes a step across addresses; later steps advance the same factor", async (t) => {
  const factor = newTotpSecret();
  await configureTotp(factor);
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const code = totpCode(factor);
  const results = await Promise.all([
    signInAdmin(username, password, "192.0.2.1", code),
    signInAdmin(username, password, "192.0.2.2", code),
  ]);
  assert.deepEqual(results.sort(), ["invalid", "ok"]);
  assert.equal((await db.prepare("SELECT session_hash FROM admin_sessions").all()).length, 1);
  assert.equal(events.filter(([event]) => event === "mfa.reject").length, 1);
  await clearAdminSession();
  process.env.SESSION_SECRET = randomBytes(32).toString("hex");
  assert.equal(await signInAdmin(username, password, "unknown", code), "invalid");
  assert.equal(jar.size, 0);
  now += 30_000;
  assert.equal(await signInAdmin(username, password, "unknown", totpCode(factor)), "ok");
  const rows = await db.prepare("SELECT factor_hash, last_step FROM admin_totp_steps").all();
  assert.equal(rows.length, 1);
  assert.match(rows[0].factor_hash, /^[a-f0-9]{64}$/);
  assert.equal(Number(rows[0].last_step), Math.floor(now / 30_000));
  await clearAdminSession();
  now -= 30_000;
  assert.equal(await signInAdmin(username, password, "unknown", code), "invalid");
  assert.equal(jar.size, 0);
});

test("Turnstile and TOTP failures share the eight-attempt limit and expiry", async (t) => {
  const factor = newTotpSecret();
  await configureTotp(factor);
  const verify = t.mock.method(turnstile, "verifyTurnstile", async (token) => token === "test-response");
  assert.equal(await signInAdmin(username, password, "unknown", "", "test-response"), "invalid");
  for (let i = 1; i < 8; i++) assert.equal(await signInAdmin(username, password, "unknown"), "invalid");
  assert.equal(await signInAdmin(username, password, "unknown", totpCode(factor), "test-response"), "locked");
  assert.equal(verify.mock.callCount(), 8);
  assert.deepEqual(events.at(-1), ["admin.locked", "admin"]);
  assert.equal(jar.size, 0);
  await db.prepare("UPDATE admin_login_attempts SET expires_at = ?").run(Date.now());
  assert.equal(await signInAdmin(username, password, "unknown", totpCode(factor), "test-response"), "ok");
  assert.equal(await db.prepare("SELECT 1 FROM admin_login_attempts").get(), undefined);
});
