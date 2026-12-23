const { test } = require("node:test");
const assert = require("node:assert/strict");
const { resolveAccountTab, isAccountTab } = require("../lib/me-tab.ts");

test("my account defaults to the seats tab", () => {
  assert.equal(resolveAccountTab(undefined, false), "seats");
  for (const tab of ["seats", "account", "payout"]) {
    assert.equal(isAccountTab(tab), true);
    assert.equal(resolveAccountTab(tab, false), tab);
    assert.equal(resolveAccountTab(tab, true), tab);
  }
});

test("invalid my account tabs safely fall back to seats", () => {
  for (const tab of ["", "overview", "seats2", "SEATS", "seats ", "../admin", "constructor", "__proto__"]) {
    assert.equal(isAccountTab(tab), false);
    assert.equal(resolveAccountTab(tab, false), "seats");
    assert.equal(resolveAccountTab(tab, true), "seats");
  }
});

test("telegram bind link without a tab keeps the account settings tab", () => {
  assert.equal(resolveAccountTab(undefined, true), "account");
});
