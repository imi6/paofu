require("./register.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { linkedAccountSummary, billStationOptions, selectBillStation, totalUnsettledUsd } = require("../app/bills/statement.ts");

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


test("119 平台绑定摘要附带 provider 供账单页使用不同文案", () => {
  const one19Summary = { ...summary, provider: "119", masked: "on***19" };
  const binding = { id: "b-119", stationId: "desk119", status: "approved", masked: "on***19", provider: "119" };
  const snapshots119 = [{ bindingId: "b-119", stationId: "desk119", summary: one19Summary }];
  assert.deepEqual(linkedAccountSummary("desk119", [binding], snapshots119), {
    masked: "on***19", summary: one19Summary, provider: "119",
  });
  assert.deepEqual(linkedAccountSummary("desk119", [binding], []), {
    masked: "on***19", summary: null, provider: "119",
  });
});

test("账单页按各号台生成可切换的额度选项与默认选中号台", () => {
  const options = billStationOptions({
    assignments: [
      { stationId: "desk", stationName: "Gemini-Never" },
      { stationId: "empty", stationName: "Empty Platform" },
    ],
    bindings: [
      ...bindings,
      { id: "b-extra", stationId: "extra", stationName: "Extra Platform", status: "approved", masked: "ex***ra" },
      { id: "b-unapproved", stationId: "missing", stationName: "Missing", status: "pending", masked: "no***pe" },
    ],
    snapshots,
    settlements: new Map([["desk", { settledUsd: "5.1234" }]]),
  });
  assert.deepEqual(options.map(option => option.id), ["desk", "empty", "other", "extra"]);
  assert.equal(options[0].availableUsd, "25.3766");
  assert.equal(options[0].withdrawableUsd, "25.0000");
  assert.equal(options[1].masked, null);
  assert.equal(options[1].availableUsd, null);
  assert.equal(options[2].masked, "ab***yz");
  assert.equal(options[2].availableUsd, "30.5000");
  assert.equal(options[2].withdrawableUsd, "30.0000");
  assert.equal(options[3].masked, "ex***ra");
  assert.equal(options[3].summary, null);

  assert.equal(selectBillStation(options, "other"), "other");
  assert.equal(selectBillStation(options, "unknown"), "desk");
  assert.equal(selectBillStation(options, ""), "desk");
  assert.equal(selectBillStation([], "desk"), "");
});

test("首页汇总所有已绑定平台的未结算金额，忽略没有摘要的号台", () => {
  assert.deepEqual(totalUnsettledUsd([
    { availableUsd: "25.3766" },
    { availableUsd: null },
    { availableUsd: "30.5000" },
  ]), { usd: "55.8766", platforms: 2 });
  assert.deepEqual(totalUnsettledUsd([{ availableUsd: "0.0000" }]), { usd: "0.0000", platforms: 1 });
  assert.equal(totalUnsettledUsd([{ availableUsd: null }]), null);
  assert.equal(totalUnsettledUsd([]), null);
  assert.equal(totalUnsettledUsd([{ availableUsd: "bad" }]), null);
});

