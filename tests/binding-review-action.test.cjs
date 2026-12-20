const { test } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

class DataValidationError extends Error {}

function fixture(t, redirect = null) {
  const review = t.mock.fn(async () => {});
  const refresh = t.mock.fn();
  const adminPath = t.mock.fn(async () => "/ops");
  const imports = {
    "next/cache": { revalidatePath: refresh },
    "@/lib/admin-access": { adminAccessRedirect: async () => redirect },
    "@/lib/binding-types": require("../lib/binding-types.ts"),
    "@/lib/db": { DataValidationError },
    "@/lib/request-admin-path": { getRequestAdminPath: adminPath },
    "@/lib/station-bindings": { reviewBinding: review },
  };
  const filename = require.resolve("../app/admin/openings/binding-actions.ts");
  const action = new Module(filename);
  action.require = name => {
    assert.ok(Object.hasOwn(imports, name), `Unexpected import: ${name}`);
    return imports[name];
  };
  require.extensions[".ts"](action, filename);
  return { submit: action.exports.reviewBindingAction, review, refresh, adminPath };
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
