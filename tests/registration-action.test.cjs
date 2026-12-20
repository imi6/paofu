const { test } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

class DataValidationError extends Error {}
class VersionConflictError extends Error {}

function fixture(t, { admin = true, english = false, ready = false } = {}) {
  const parse = t.mock.fn(raw => raw ? [raw.toLowerCase()] : []);
  const mail = t.mock.fn(() => ready);
  const save = t.mock.fn(async input => ({ ...input, revision: input.revision + 1 }));
  const refresh = t.mock.fn();
  const imports = {
    "next/cache": { revalidatePath: refresh },
    "@/lib/auth": { hasAdminSession: async () => admin },
    "@/lib/request-admin-path": { getRequestAdminPath: async () => "/ops" },
    "@/lib/i18n-server": { getI18n: async () => ({ t: (zh, en) => english ? en : zh }) },
    "@/lib/db": { DataValidationError, VersionConflictError },
    "@/lib/email-policy": { parseDomains: parse },
    "@/lib/registration-mail": { registrationMailReady: mail },
    "@/lib/registration-settings": { saveRegistrationPolicy: save },
  };
  // Use the project's TS loader with local imports only; never load the database or SMTP client.
  const filename = require.resolve("../app/admin/settings/registration-actions.ts");
  const action = new Module(filename);
  action.require = name => {
    assert.ok(Object.hasOwn(imports, name), `Unexpected import: ${name}`);
    return imports[name];
  };
  require.extensions[".ts"](action, filename);
  return { submit: action.exports.saveRegistrationAction, parse, mail, save, refresh };
}

function form(overrides = {}) {
  const data = new FormData();
  const fields = {
    revision: "7", localEnabled: "on", registrationOpen: "on", blockDisposable: "on",
    emailMode: "verified", allowDomains: "Example.COM", denyDomains: "Bad.ORG", ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) if (value !== null) data.set(key, value);
  return data;
}

test("only admins can validate and save registration settings", async t => {
  const { submit, parse, mail, save, refresh } = fixture(t, { admin: false });
  assert.deepEqual(await submit(form()), { redirectTo: "/ops/login" });
  for (const fn of [parse, mail, save, refresh]) assert.equal(fn.mock.callCount(), 0);
});

test("rejects malformed, oversized, missing and duplicate fields before parsing domains", async t => {
  const { submit, parse, mail, save, refresh } = fixture(t, { ready: true });
  const invalid = [null, {}, new FormData(), form({ emailMode: "other" }), form({ actor: "guest" })];
  for (const revision of ["", "-1", "1.5", "1e2", " 7", "2147483648", "9007199254740992"]) invalid.push(form({ revision }));
  for (const name of form().keys()) {
    const duplicate = form();
    duplicate.append(name, duplicate.get(name));
    invalid.push(duplicate, form({ [name]: new File([], "input.txt") }), form({ [name]: " ".repeat(30000) }));
    const checkbox = ["localEnabled", "registrationOpen", "blockDisposable"].includes(name);
    invalid.push(form({ [name]: checkbox ? "true" : null }));
  }
  for (const data of invalid) assert.match((await submit(data)).error, /注册设置无效/);
  for (const fn of [parse, mail, save, refresh]) assert.equal(fn.mock.callCount(), 0);
});

test("domain validation and SMTP readiness errors are localized and never persisted", async t => {
  for (const english of [false, true]) {
    const { submit, parse, mail, save, refresh } = fixture(t, { english });
    parse.mock.mockImplementationOnce(() => { throw new Error("internal details"); });
    const invalid = await submit(form());
    assert.match(invalid.error, english ? /domains/ : /域名/);
    assert.doesNotMatch(invalid.error, /internal details/);
    assert.equal(mail.mock.callCount(), 0);
    assert.match((await submit(form())).error, english ? /Configure SMTP/ : /配置 SMTP/);
    assert.equal(mail.mock.callCount(), 1);
    assert.equal(save.mock.callCount(), 0);
    assert.equal(refresh.mock.callCount(), 0);
  }
});

test("only open local registrations with email verification need SMTP", async t => {
  const { submit, mail, save } = fixture(t);
  for (const change of [{ localEnabled: null }, { registrationOpen: null }, { emailMode: "optional" }, { emailMode: "required" }]) {
    const { policy } = await submit(form({ ...change, revision: "0", allowDomains: "", denyDomains: "", blockDisposable: null }));
    assert.equal(policy.revision, 1);
    assert.equal(policy.localEnabled, change.localEnabled !== null);
    assert.equal(policy.registrationOpen, change.registrationOpen !== null);
    assert.equal(policy.blockDisposable, false);
    assert.deepEqual(policy.allowDomains, []);
    assert.deepEqual(policy.denyDomains, []);
  }
  assert.equal(mail.mock.callCount(), 0);
  assert.equal(save.mock.callCount(), 4);
});

test("persists parsed domains and admin identity, returns the saved revision and revalidates pages", async t => {
  const { submit, parse, mail, save, refresh } = fixture(t, { ready: true });
  t.after(() => { delete process.env.ADMIN_USERNAME; });
  process.env.ADMIN_USERNAME = "  operator  ";
  const input = {
    localEnabled: true, registrationOpen: true, blockDisposable: true, emailMode: "verified",
    allowDomains: ["example.com"], denyDomains: ["bad.org"], revision: 7,
  };
  assert.deepEqual(await submit(form()), { policy: { ...input, revision: 8 } });
  assert.deepEqual(parse.mock.calls.map(call => call.arguments), [["Example.COM"], ["Bad.ORG"]]);
  assert.equal(mail.mock.callCount(), 1);
  assert.deepEqual(save.mock.calls.map(call => call.arguments), [[input, "operator"]]);
  assert.deepEqual(refresh.mock.calls.map(call => call.arguments[0]), ["/", "/me", "/admin/settings"]);
});

test("conflicts prompt a refresh, other save failures hide internal details", async t => {
  const { submit, save, refresh } = fixture(t, { english: true, ready: true });
  save.mock.mockImplementationOnce(async () => { throw new VersionConflictError(); });
  assert.match((await submit(form())).error, /Refresh/);
  save.mock.mockImplementationOnce(async () => { throw new DataValidationError(); });
  assert.match((await submit(form())).error, /allowed domains/);
  save.mock.mockImplementationOnce(async () => { throw new Error("internal details"); });
  const result = await submit(form());
  assert.match(result.error, /Could not save/);
  assert.doesNotMatch(result.error, /internal details/);
  assert.equal(refresh.mock.callCount(), 0);
});
