require("./register.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { linkedAccountSummary } = require("../app/bills/statement.ts");

const summary = {
  provider: "apihub", masked: "xa***26", totalUsd: "30.5000", settledUsd: "5.1234",
  unsettledUsd: "25.3766", entryCount: 2, fetchedAt: "2026-12-21T03:00:00.000Z",
};
const bindings = [
  { id: "b-desk", stationId: "desk", status: "approved", masked: "xa***26" },
  { id: "b-pending", stationId: "pending-desk", status: "pending", masked: "xa***26" },
  { id: "b-other", stationId: "other", status: "approved", masked: "ab***yz" },
];
const snapshots = [
  { bindingId: "b-desk", stationId: "desk", summary },
  { bindingId: "b-other", stationId: "other", summary: { ...summary, masked: "ab***yz", unsettledUsd: "3.0000" } },
];

test("号台筛选命中已批准绑定时返回该绑定在数据库中的 APIHub 摘要", () => {
  assert.deepEqual(linkedAccountSummary("desk", bindings, snapshots), { masked: "xa***26", summary });
  assert.deepEqual(linkedAccountSummary("other", bindings, snapshots), {
    masked: "ab***yz", summary: { ...summary, masked: "ab***yz", unsettledUsd: "3.0000" },
  });
  assert.deepEqual(linkedAccountSummary("desk", bindings, []), { masked: "xa***26", summary: null });
});

test("未选号台、没有已批准绑定或摘要不属于该绑定账号时不展示外部账单", () => {
  assert.equal(linkedAccountSummary("", bindings, snapshots), null);
  assert.equal(linkedAccountSummary("pending-desk", bindings, snapshots), null);
  assert.equal(linkedAccountSummary("missing", bindings, snapshots), null);
  assert.equal(linkedAccountSummary("desk", bindings, [snapshots[1]]).summary, null);
  assert.equal(linkedAccountSummary("desk", bindings, [
    { bindingId: "b-desk", stationId: "other", summary },
  ]).summary, null);
  assert.equal(linkedAccountSummary("desk", bindings, [
    { bindingId: "b-desk", stationId: "desk", summary: { ...summary, masked: "ab***yz" } },
  ]).summary, null);
});
