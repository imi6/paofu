const { test } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

class DataValidationError extends Error {}

function fixture(t, redirect = null, handlers = {}) {
  const review = t.mock.fn(handlers.review ?? (async () => {}));
  const unbind = t.mock.fn(handlers.unbind ?? (async () => {}));
  const deleteBinding = t.mock.fn(handlers.deleteBinding ?? (async () => {}));
  const deleteSnapshot = t.mock.fn(handlers.deleteSnapshot ?? (async () => {}));
  const refresh = t.mock.fn();
  const adminPath = t.mock.fn(async () => "/ops");
  const imports = {
    "next/cache": { revalidatePath: refresh },
    "@/lib/admin-access": { adminAccessRedirect: async () => redirect },
    "@/lib/binding-types": require("../lib/binding-types.ts"),
    "@/lib/db": { DataValidationError },
    "@/lib/request-admin-path": { getRequestAdminPath: adminPath },
    "@/lib/station-bindings": {
      reviewBinding: review, adminUnbindBinding: unbind,
      adminDeleteBinding: deleteBinding, adminDeleteBykeySnapshot: deleteSnapshot,
    },
  };
  const filename = require.resolve("../app/admin/openings/binding-actions.ts");
  const action = new Module(filename);
  action.require = name => {
    assert.ok(Object.hasOwn(imports, name), `Unexpected import: ${name}`);
    return imports[name];
  };
  require.extensions[".ts"](action, filename);
  return {
    submit: action.exports.reviewBindingAction,
    unbindAction: action.exports.unbindBindingAction,
    deleteAction: action.exports.deleteBindingAction,
    review, unbind, deleteBinding, deleteSnapshot, refresh, adminPath,
  };
}

function form(fields) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ id: " b-7 ", decision: "reject", ...fields })) {
    for (const item of [].concat(value)) data.append(key, item);
  }
  return data;
}

function assertRefreshed(refresh) {
  assert.deepEqual(refresh.mock.calls.map(call => call.arguments[0]).sort(),
    ["/admin/openings", "/claim", "/me", "/ops/openings", "/unsettled"]);
}

test("login and security setup redirects take precedence over form validation", async t => {
  for (const target of ["/ops/login", "/ops/settings?securityRequired=1"]) {
    const { submit, review, refresh, adminPath } = fixture(t, target);
    for (const input of [null, form({ reason: "account" }), form({ decision: "approve", confirmed: "on" })]) {
      assert.deepEqual(await submit(input), { redirectTo: target, scroll: true });
    }
    for (const fn of [adminPath, review, refresh]) assert.equal(fn.mock.callCount(), 0);
  }
});

for (const reason of ["account", "station", "ownership", "other"]) {
  test(`reject forwards the exact ${reason} reason and refreshes all affected pages`, async t => {
    const { submit, review, refresh } = fixture(t);
    assert.deepEqual(await submit(form({ reason, actor: "guest" })), { redirectTo: "/ops/openings?binding=rejected" });
    assert.deepEqual(review.mock.calls.map(call => call.arguments), [["b-7", false, "管理员", reason]]);
    assertRefreshed(refresh);
  });
}

test("confirmed approval uses the configured admin and no rejection reason", async t => {
  const previous = process.env.ADMIN_USERNAME;
  t.after(() => {
    if (previous === undefined) delete process.env.ADMIN_USERNAME;
    else process.env.ADMIN_USERNAME = previous;
  });
  process.env.ADMIN_USERNAME = "  reviewer  ";
  const { submit, review, refresh } = fixture(t);
  const input = form({ decision: "approve", confirmed: "on", actor: "guest" });
  assert.deepEqual(await submit(input), { redirectTo: "/ops/openings?binding=approved" });
  assert.deepEqual(review.mock.calls.map(call => call.arguments), [["b-7", true, "reviewer", undefined]]);
  assertRefreshed(refresh);
});

async function assertInvalid(t, inputs) {
  const { submit, review, refresh } = fixture(t);
  for (const input of inputs) {
    const label = input instanceof FormData ? JSON.stringify([...input]) : String(input);
    assert.deepEqual(await submit(input), { error: "invalid", redirectTo: "/ops/openings?binding=invalid" }, label);
    assert.equal(review.mock.callCount(), 0, label);
    assert.equal(refresh.mock.callCount(), 0, label);
  }
}

test("reject requires one exact allowlisted reason", async t => {
  const reasons = [[], "", "unknown", "ACCOUNT", " account ", new File([], "account"),
    ["account", "account"], ["account", "station"], ["other", "unknown"]];
  await assertInvalid(t, reasons.map(reason => form({ reason })));
});

test("approve requires exactly one confirmed=on", async t => {
  const confirmations = [[], "", "true", "off", ["on", "on"], ["on", "off"]];
  await assertInvalid(t, confirmations.map(confirmed => form({ decision: "approve", confirmed })));
});

test("malformed forms and missing, invalid or duplicate review fields never reach the service", async t => {
  const fields = [
    { id: [] }, { id: "   " }, { id: new File([], "id") }, { id: ["b-7", "b-8"] },
    { decision: [] }, { decision: "pending" }, { decision: ["reject", "approve"] },
  ];
  await assertInvalid(t, [null, {}, ...fields.map(values => form({ reason: "other", ...values }))]);
});

for (const [error, code] of [[new DataValidationError("stale review"), "invalid"], [new Error("internal detail"), "failed"]]) {
  test(`review error maps to ${code} without leaking details or refreshing`, async t => {
    const { submit, review, refresh } = fixture(t);
    review.mock.mockImplementation(async () => { throw error; });
    assert.deepEqual(await submit(form({ reason: "ownership" })), {
      error: code, redirectTo: `/ops/openings?binding=${code}`,
    });
    assert.equal(review.mock.callCount(), 1);
    assert.equal(refresh.mock.callCount(), 0);
  });
}

test("review action preserves status and pagination when provided", async t => {
  const { submit, review } = fixture(t);
  const input = form({ decision: "approve", confirmed: "on", status: "all", page: "2", bindingPage: "3" });
  assert.deepEqual(await submit(input), {
    redirectTo: "/ops/openings?status=all&page=2&bindingPage=3&binding=approved",
  });
  assert.equal(review.mock.callCount(), 1);
  const bad = await submit(form({ reason: "other", status: "unknown", page: "0", bindingPage: "x" }));
  assert.deepEqual(bad, { redirectTo: "/ops/openings?binding=rejected" });
});

test("unbind action calls the service and preserves filters and pagination", async t => {
  const { unbindAction, unbind, refresh, adminPath } = fixture(t);
  const input = form({ status: "approved", page: "2", bindingPage: "4" });
  assert.deepEqual(await unbindAction(input), {
    redirectTo: "/ops/openings?status=approved&page=2&bindingPage=4&binding=unbound",
  });
  assert.deepEqual(unbind.mock.calls.map(call => call.arguments), [["b-7", "管理员"]]);
  assert.deepEqual(refresh.mock.calls.map(call => call.arguments[0]).sort(),
    ["/admin/openings", "/bills", "/claim", "/me", "/ops/openings", "/unsettled"]);
  assert.equal(adminPath.mock.callCount(), 1);

  for (const bad of [null, {}, form({ id: "" }), form({ id: ["b-7", "b-8"] }), form({ id: new File([], "id") })]) {
    const { unbindAction: action, unbind: service, refresh: r } = fixture(t);
    assert.deepEqual(await action(bad), { error: "invalid", redirectTo: "/ops/openings?binding=invalid" });
    assert.equal(service.mock.callCount(), 0);
    assert.equal(r.mock.callCount(), 0);
  }
  const invalid = fixture(t, null, { unbind: async () => { throw new DataValidationError("gone"); } });
  assert.deepEqual(await invalid.unbindAction(form({ status: "all" })), {
    error: "invalid", redirectTo: "/ops/openings?status=all&binding=invalid",
  });
  const failed = fixture(t, null, { unbind: async () => { throw new Error("database detail"); } });
  assert.deepEqual(await failed.unbindAction(form({ bindingPage: "2" })), {
    error: "failed", redirectTo: "/ops/openings?bindingPage=2&binding=failed",
  });
  for (const target of ["/ops/login", "/ops/settings?securityRequired=1"]) {
    const { unbindAction, unbind: service } = fixture(t, target);
    assert.deepEqual(await unbindAction(form()), { redirectTo: target, scroll: true });
    assert.equal(service.mock.callCount(), 0);
  }
});

test("delete action deletes bindings or bykey snapshots and preserves filters", async t => {
  const binding = fixture(t);
  assert.deepEqual(await binding.deleteAction(form({ kind: "binding", status: "rejected", page: "3", bindingPage: "2" })), {
    redirectTo: "/ops/openings?status=rejected&page=3&bindingPage=2&binding=deleted",
  });
  assert.deepEqual(binding.deleteBinding.mock.calls.map(call => call.arguments), [["b-7", "管理员"]]);
  assert.equal(binding.deleteSnapshot.mock.callCount(), 0);
  assert.deepEqual(binding.refresh.mock.calls.map(call => call.arguments[0]).sort(),
    ["/admin/openings", "/bills", "/claim", "/me", "/ops/openings", "/unsettled"]);

  const snapshot = fixture(t);
  assert.deepEqual(await snapshot.deleteAction(form({ kind: "bykey_snapshot", status: "all" })), {
    redirectTo: "/ops/openings?status=all&binding=deleted",
  });
  assert.deepEqual(snapshot.deleteSnapshot.mock.calls.map(call => call.arguments), [["b-7", "管理员"]]);
  assert.equal(snapshot.deleteBinding.mock.callCount(), 0);

  for (const bad of [null, {}, form({ kind: "other" }), form({ kind: ["binding", "bykey_snapshot"] }), form({ id: "" })]) {
    const { deleteAction, deleteBinding, deleteSnapshot } = fixture(t);
    assert.deepEqual(await deleteAction(bad), { error: "invalid", redirectTo: "/ops/openings?binding=invalid" });
    assert.equal(deleteBinding.mock.callCount(), 0);
    assert.equal(deleteSnapshot.mock.callCount(), 0);
  }
  const invalid = fixture(t, null, { deleteBinding: async () => { throw new DataValidationError("gone"); } });
  assert.deepEqual(await invalid.deleteAction(form({ kind: "binding", status: "pending" })), {
    error: "invalid", redirectTo: "/ops/openings?status=pending&binding=invalid",
  });
  const failed = fixture(t, null, { deleteSnapshot: async () => { throw new Error("database detail"); } });
  assert.deepEqual(await failed.deleteAction(form({ kind: "bykey_snapshot" })), {
    error: "failed", redirectTo: "/ops/openings?binding=failed",
  });
  const redirected = fixture(t, "/ops/login");
  assert.deepEqual(await redirected.deleteAction(form({ kind: "binding" })), { redirectTo: "/ops/login", scroll: true });
  assert.equal(redirected.deleteBinding.mock.callCount(), 0);
});
