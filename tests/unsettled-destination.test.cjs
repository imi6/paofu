const { test } = require("node:test");
const assert = require("node:assert/strict");
const { memberDestination } = require("../lib/members.ts");
const { getAdminPath, isValidAdminPath } = require("../lib/admin-path.ts");

test("member redirects preserve unsettled station and section across login and onboarding", () => {
  for (const query of ["", "?station=A", "?station=st-2_3", `?station=${"a".repeat(128)}`]) {
    for (const fragment of ["", "#apihub", "#bykey"]) {
      const next = `/unsettled${query}${fragment}`;
      assert.equal(memberDestination(next), next);
    }
  }
  for (const next of [
    "/me", "/me?tab=overview", "/me?tab=seats", "/me?tab=account", "/me?tab=payout",
    "/me?bind=1#telegram", "/bills", "/claim", "/claim?station=st-2_3",
  ]) {
    assert.equal(memberDestination(next), next);
  }
});

test("member redirects reject external, malformed and credential-bearing destinations", () => {
  for (const next of [
    "https://example.org/unsettled", "//example.org/unsettled", "/\\example.org/unsettled",
    "/unsettled/../me", "/unsettled?station=", `/unsettled?station=${"a".repeat(129)}`,
    "/unsettled?station=a&station=b", "/unsettled?station=a%2Fb", "/unsettled?station=a\n",
    "/unsettled?account=x", "/unsettled?station=a&password=x", "/unsettled?station=a%26password=x",
    "/unsettled#other", "/unsettled#apihub#bykey", "/unsettled#bykey?station=a", "/claim#bykey",
    "/me?tab=admin", "/me?tab=", "/me?tab=overview&next=/", "/me?tab=overview#x", "/me?bind=1",
  ]) assert.equal(memberDestination(next), "/me", next);
});

test("ADMIN_PATH cannot shadow unsettled or its descendants", () => {
  for (const path of ["unsettled", "/unsettled/", "/unsettled/admin"]) {
    assert.equal(isValidAdminPath(path), false);
    assert.equal(getAdminPath(path), "/manage");
  }
  assert.equal(isValidAdminPath("/unsettled-admin"), true);
});
