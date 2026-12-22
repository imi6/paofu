"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

function load(filename, imports) {
  const mod = new Module(filename);
  mod.require = name => {
    assert.ok(Object.hasOwn(imports, name), `Unexpected import: ${name}`);
    return imports[name];
  };
  require.extensions[".ts"](mod, filename);
  return mod.exports;
}

function cleanupFixture(t, counts, { auditChanges = 1 } = {}) {
  const tables = { ...counts };
  const statements = [];
  const db = {
    transaction: t.mock.fn(async (work) => work()),
    prepare: t.mock.fn((sql) => {
      const normalized = sql.replace(/\s+/g, " ").trim();
      if (/^SELECT COUNT\(\*\) AS total FROM (change_logs|security_events)$/.test(normalized)) {
        const table = normalized.split(" ").at(-1);
        return { get: async () => ({ total: tables[table] }) };
      }
      if (/^DELETE FROM (change_logs|security_events)$/.test(normalized)) {
        const table = normalized.split(" ").at(-1);
        return {
          run: async () => {
            statements.push({ kind: "delete", table });
            tables[table] = 0;
            return { changes: 1, lastInsertRowid: 0 };
          },
        };
      }
      if (/^INSERT INTO change_logs/.test(normalized)) {
        return {
          run: async (...params) => {
            statements.push({ kind: "insert", table: "change_logs", params });
            return { changes: auditChanges, lastInsertRowid: 1 };
          },
        };
      }
      throw new Error(`Unexpected SQL: ${normalized}`);
    }),
  };
  const cleanup = load(require.resolve("../lib/audit-cleanup.ts"), {
    "server-only": {},
    "./mysql": { getDatabase: () => db },
  });
  return { cleanup, db, tables, statements };
}

test("clearing change history removes only change_logs and keeps one audit row", async (t) => {
  const { cleanup, db, tables, statements } = cleanupFixture(t, { change_logs: 5, security_events: 7 });
  assert.equal(await cleanup.clearChangeHistory(), 5);
  assert.equal(db.transaction.mock.callCount(), 1);
  assert.equal(tables.change_logs, 0);
  assert.equal(tables.security_events, 7);
  assert.deepEqual(statements.map(({ kind, table }) => [kind, table]), [
    ["delete", "change_logs"],
    ["insert", "change_logs"],
  ]);
  const [stationId, stationName, action, actor, changesJson, createdAt] = statements[1].params;
  assert.equal(stationId, null);
  assert.equal(stationName, "修改记录");
  assert.equal(action, "清理修改记录");
  assert.equal(actor, "管理员");
  assert.deepEqual(JSON.parse(changesJson), { clearedCount: { oldValue: 5, newValue: null } });
  assert.ok(!Number.isNaN(Date.parse(createdAt)));
});

test("clearing security events removes only security_events and never touches bans or honeypot hits", async (t) => {
  const { cleanup, tables, statements } = cleanupFixture(t, { change_logs: 2, security_events: 9 });
  assert.equal(await cleanup.clearSecurityEventHistory(), 9);
  assert.equal(tables.security_events, 0);
  assert.equal(tables.change_logs, 2);
  assert.deepEqual(statements.map(({ kind, table }) => [kind, table]), [
    ["delete", "security_events"],
    ["insert", "change_logs"],
  ]);
  const [stationId, stationName, action, actor, changesJson] = statements[1].params;
  assert.equal(stationId, null);
  assert.equal(stationName, "安全事件");
  assert.equal(action, "清理安全事件");
  assert.equal(actor, "管理员");
  assert.deepEqual(JSON.parse(changesJson), { clearedCount: { oldValue: 9, newValue: null } });
  // No statement in this module can touch honeypot_hits, ip_bans, member_bans or
  // write a fresh security_events row that would contradict the cleared history.
  for (const call of statements.slice(0, 2)) {
    assert.ok(call.table === "security_events" || call.table === "change_logs");
  }
});

test("missing audit write fails the clearing transaction instead of silently succeeding", async (t) => {
  const { cleanup, db } = cleanupFixture(t, { change_logs: 3, security_events: 0 }, { auditChanges: 0 });
  await assert.rejects(cleanup.clearChangeHistory(), /Audit record not written/);
  assert.equal(db.transaction.mock.callCount(), 1);
});

function actionFixture(t, target, { verify = async () => true, clear = async () => 0 } = {}) {
  const revalidate = t.mock.fn();
  const verifyMock = t.mock.fn(verify);
  const clearMock = t.mock.fn(clear);
  const adminPath = t.mock.fn(async () => "/ops");
  const imports = {
    "next/cache": { revalidatePath: revalidate },
    "@/lib/admin-access": { adminAccessRedirect: async () => target },
    "@/lib/admin-totp-action": { verifyAdminActionTotp: verifyMock },
    "@/lib/audit-cleanup": { clearChangeHistory: clearMock, clearSecurityEventHistory: clearMock },
    "@/lib/honeypot": { unbanIp: t.mock.fn(), unbanMember: t.mock.fn() },
    "@/lib/request-admin-path": { getRequestAdminPath: adminPath },
  };
  const filename = require.resolve("../app/admin/changes/actions.ts");
  const changes = new Module(filename);
  changes.require = name => imports[name];
  require.extensions[".ts"](changes, filename);
  const securityFilename = require.resolve("../app/admin/security/actions.ts");
  const security = new Module(securityFilename);
  security.require = name => imports[name];
  require.extensions[".ts"](security, securityFilename);
  return {
    clearChanges: changes.exports.clearChangeHistoryAction,
    clearSecurity: security.exports.clearSecurityEventsAction,
    verifyMock, clearMock, revalidate, adminPath,
  };
}

function form(code) {
  const data = new FormData();
  if (code !== undefined) data.set("code", code);
  return data;
}

for (const [name, key, page, code] of [
  ["change history", "clearChanges", "changes", "changes"],
  ["security events", "clearSecurity", "security", "security"],
]) {
  test(`${name} cleanup requires an admin session before reading input or clearing`, async (t) => {
    for (const target of ["/ops/login", "/ops/settings?securityRequired=1"]) {
      const fixture = actionFixture(t, target);
      assert.deepEqual(await fixture[key](form("123456")), { redirectTo: target, scroll: true });
      assert.equal(fixture.verifyMock.mock.callCount(), 0);
      assert.equal(fixture.clearMock.mock.callCount(), 0);
      assert.equal(fixture.revalidate.mock.callCount(), 0);
      assert.equal(fixture.adminPath.mock.callCount(), 0);
    }
  });

  test(`${name} cleanup verifies the server-side TOTP code before clearing`, async (t) => {
    const fixture = actionFixture(t, null);
    assert.deepEqual(await fixture[key](form(" 123456 ")), {
      redirectTo: `/ops/${page}?cleared=${code}#clear-history`,
    });
    assert.equal(fixture.verifyMock.mock.callCount(), 1);
    assert.equal(fixture.verifyMock.mock.calls[0].arguments[0], " 123456 ");
    assert.equal(fixture.clearMock.mock.callCount(), 1);
    assert.deepEqual(fixture.revalidate.mock.calls.map(call => call.arguments[0]).sort(),
      [`/admin/${page}`, `/ops/${page}`]);
  });

  for (const [label, setup] of [
    ["rejected verification", { verify: async () => false }],
    ["verification error", { verify: async () => { throw new Error("database detail"); } }],
    ["clearing error", { clear: async () => { throw new Error("database detail"); } }],
  ]) {
    test(`${name} cleanup returns a masked error on ${label}`, async (t) => {
      const fixture = actionFixture(t, null, setup);
      assert.deepEqual(await fixture[key](form("123456")), {
        error: key === "clearChanges" ? "CLEAR_CHANGES_FAILED" : "CLEAR_SECURITY_FAILED",
        redirectTo: `/ops/${page}?clearError=${code}#clear-history`,
      });
      assert.equal(fixture.revalidate.mock.callCount(), 0);
      if (label !== "clearing error") assert.equal(fixture.clearMock.mock.callCount(), 0);
    });
  }

  test(`${name} cleanup handles malformed submissions without clearing`, async (t) => {
    const fixture = actionFixture(t, null);
    assert.deepEqual(await fixture[key](null), {
      error: key === "clearChanges" ? "CLEAR_CHANGES_FAILED" : "CLEAR_SECURITY_FAILED",
      redirectTo: `/ops/${page}?clearError=${code}#clear-history`,
    });
    assert.equal(fixture.verifyMock.mock.callCount(), 0);
    assert.equal(fixture.clearMock.mock.callCount(), 0);
    assert.equal(fixture.revalidate.mock.callCount(), 0);

    const missing = actionFixture(t, null);
    await missing[key](form());
    assert.equal(missing.verifyMock.mock.calls[0].arguments[0], null);
  });
}
