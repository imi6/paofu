const { test } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const root = "/console/team";
const setup = `${root}/settings?securityRequired=1`;
const stations = `${root}/stations`;

function load(path, imports) {
  const filename = require.resolve(path);
  const mod = new Module(filename);
  mod.require = name => {
    assert.ok(Object.hasOwn(imports, name), `Unexpected import: ${name}`);
    return imports[name];
  };
  require.extensions[".ts"](mod, filename);
  return mod.exports;
}

function fixture(t, mode, configured, result) {
  const previous = process.env.NODE_ENV;
  t.after(() => {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  });
  process.env.NODE_ENV = mode;

  let signedIn = false;
  const auth = {
    hasAdminSession: async () => signedIn,
    signInAdmin: t.mock.fn(async () => { signedIn = result === "ok"; return result; }),
  };
  const summary = t.mock.fn(async () => ({ adminTotpConfigured: configured }));
  const save = t.mock.fn(async () => 1);
  const refresh = t.mock.fn();
  const headers = { headers: async () => new Headers({ "x-internal-admin-path": root }) };
  const navigation = { redirect(url) { throw new Error(url); } };
  const requestPath = load("../lib/request-admin-path.ts", {
    "next/headers": headers, "./admin-path": require("../lib/admin-path.ts"),
  });
  const access = load("../lib/admin-access.ts", {
    "server-only": {}, "next/navigation": navigation, "./auth": auth,
    "./admin-security-settings": { getAdminSecuritySummary: summary }, "./request-admin-path": requestPath,
  });
  const { loginAction } = load("../app/admin/login/actions.ts", {
    "next/headers": headers, "next/navigation": navigation, "@/lib/auth": auth,
    "@/lib/admin-access": access, "@/lib/request-admin-path": requestPath,
    "@/lib/request-body": { clientAddress: () => "unknown" },
  });
  const { saveInventoryAction } = load("../app/admin/inventory/actions.ts", {
    "next/cache": { revalidatePath: refresh }, "@/lib/admin-access": access,
    "../../../lib/db": { DataValidationError: class extends Error {} },
    "../../../lib/inventory": { saveInventory: save }, "../../../lib/request-admin-path": requestPath,
  });
  return { access, auth, summary, loginAction, saveInventoryAction, save, refresh };
}

for (const [name, mode, configured, result, landing, blocked] of [
  ["failed login stays signed out", "production", false, "invalid", `${root}/login?error=invalid`, `${root}/login`],
  ["production without TOTP requires setup", "production", false, "ok", setup, setup],
  ["production with TOTP allows business access", "production", true, "ok", stations, null],
  ["development without TOTP allows business access", "development", false, "ok", stations, null],
]) {
  test(name, async t => {
    const { access, auth, summary, loginAction, saveInventoryAction, save, refresh } = fixture(t, mode, configured, result);
    await assert.rejects(loginAction(new FormData()), { message: landing });
    assert.equal(auth.signInAdmin.mock.callCount(), 1);
    assert.equal(await access.adminAccessRedirect(), blocked);
    if (result === "ok") {
      assert.equal(await access.needsAdminSetup(), landing === setup);
      assert.equal(await access.adminHome(root), landing);
    }

    const data = new FormData();
    const fields = { stationId: "demo", revision: "1", mode: "open", message: "", codes: "code-a" };
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    if (blocked) {
      await assert.rejects(access.requireAdminPage(), { message: blocked });
      const read = t.mock.method(data, "get");
      assert.deepEqual(await saveInventoryAction(data), { redirectTo: blocked, scroll: true });
      for (const fn of [read, save, refresh]) assert.equal(fn.mock.callCount(), 0);
      if (result === "invalid") assert.equal(summary.mock.callCount(), 0);
    } else {
      await access.requireAdminPage();
      assert.deepEqual(await saveInventoryAction(data), { redirectTo: `${root}/inventory?station=demo&added=1#inventory-editor` });
      assert.equal(save.mock.callCount(), 1);
    }
  });
}
