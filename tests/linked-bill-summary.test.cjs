const { test } = require("node:test");
const assert = require("node:assert/strict");
const { linkedAccountSummary } = require("../app/bills/statement.ts");

const summary = {
  provider: "apihub", masked: "xa***26", totalUsd: "30.5000", settledUsd: "5.1234",
  unsettledUsd: "25.3766", entryCount: 2, fetchedAt: "2026-12-21T03:00:00.000Z",
};
const bindings = [
  { stationId: "desk", status: "approved", masked: "xa***26" },
  { stationId: "pending-desk", status: "pending", masked: "xa***26" },
  { stationId: "other", status: "approved", masked: "ab***yz" },
];

test("号台筛选命中已批准绑定时返回脱敏账号和对应 APIHub 摘要", () => {
  assert.deepEqual(linkedAccountSummary("desk", bindings, [summary]), { masked: "xa***26", summary });
  assert.deepEqual(linkedAccountSummary("other", bindings, [summary]), { masked: "ab***yz", summary: null });
  assert.deepEqual(linkedAccountSummary("desk", bindings, []), { masked: "xa***26", summary: null });
  assert.deepEqual(linkedAccountSummary("desk", bindings, [{ ...summary, provider: "bykey" }]), { masked: "xa***26", summary: null });
});

test("未选号台、没有已批准绑定或摘要属于其他账号时不展示外部账单", () => {
  assert.equal(linkedAccountSummary("", bindings, [summary]), null);
  assert.equal(linkedAccountSummary("pending-desk", bindings, [summary]), null);
  assert.equal(linkedAccountSummary("missing", bindings, [summary]), null);
  assert.equal(linkedAccountSummary("desk", bindings, [{ ...summary, masked: "ab***yz" }]).summary, null);
});
