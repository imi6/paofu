const { test } = require("node:test");
const assert = require("node:assert/strict");
const { resolveAccountTab, isAccountTab } = require("../lib/me-tab.ts");

test("my account defaults to the overview tab", () => {
  assert.equal(resolveAccountTab(undefined, false), "overview");
  for (const tab of ["overview", "seats", "account", "payout"]) {
    assert.equal(isAccountTab(tab), true);
    assert.equal(resolveAccountTab(tab, false), tab);
    assert.equal(resolveAccountTab(tab, true), tab);
  }
});

test("invalid my account tabs safely fall back to overview", () => {
  for (const tab of ["", "seats2", "OVERVIEW", "overview ", "../admin", "constructor", "__proto__"]) {
    assert.equal(isAccountTab(tab), false);
    assert.equal(resolveAccountTab(tab, false), "overview");
    assert.equal(resolveAccountTab(tab, true), "overview");
  }
});

test("telegram bind link without a tab keeps the account settings tab", () => {
  assert.equal(resolveAccountTab(undefined, true), "account");
});
