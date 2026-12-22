"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
require("./register.cjs");
const { readOne19Finance, summarizeOne19Html, One19Error } = require("../lib/one19.ts");

const actionId = "a".repeat(40);
const loginUrl = "https://119.29.194.239/login";
const financeUrl = "https://119.29.194.239/supplier/finance";

function amount(value) {
  return { value: Number(value), content: String(value), props: "$undefined" };
}

const overview = {
  label: "子账号财务概览",
  rowHeader: 0,
  columns: ["子账号", "模型账单 USD", "已计价应付 USD", "待处理明细", "预付款余额 USD"],
  rows: [
    { id: "1", cells: ["Alpha@Example.test", amount(12.5), null, 2, amount("0.000")] },
    { id: "2", cells: ["beta@example.test", null, null, 0, amount("1.250")] },
  ],
};

const ledgerColumns = [
  "业务日", "子账号", "号源 ID", "计费模型", "模型账单 USD", "输入 Token", "输出 Token",
  "缓存读 Token", "缓存写 Token", "采购折扣 %", "返佣 %", "应付 USD", "采集状态", "号源归属账号", "厂商",
];
function ledgerRow(day, account, id, bill) {
  return {
    id: String(id),
    cells: [day, account, String(id), "gemini", amount(bill), amount(100), amount(20), amount(0), amount(0),
      null, null, null, "已到齐", "owner@example.test", "agy"],
  };
}
const ledger = {
  label: "号源日台账",
  columns: ledgerColumns,
  rows: [
    ledgerRow("2026-12-11", "alpha@example.test", 1, "9.5"),
    ledgerRow("2026-12-12", "alpha@example.test", 2, "3.0"),
    ledgerRow("2026-12-13", "beta@example.test", 3, "0"),
  ],
};
const settlement = {
  label: "子账号结算",
  columns: ["子账号", "账期", "应付 USD", "未付 USD", "结算快照"],
  rows: [{ id: "s1", cells: ["Alpha@Example.test", "2026-12", amount(5), amount(2), "snapshot"] }],
};

function flightHtml(tables) {
  return tables.map(table => {
    const chunk = `1:${JSON.stringify(table)}\n`;
    return `<script>self.__next_f.push([1,${JSON.stringify(chunk)}])</script>`;
  }).join("");
}

const financeTableHtml = flightHtml([overview, ledger, settlement]);
const loginHtml = `<form><input type="hidden" name="$ACTION_1:0" value="{&quot;id&quot;:&quot;${actionId}&quot;,&quot;bound&quot;:&quot;$@1&quot;}"/><input name="username"/></form>`;

function headerOf(init, name) {
  const headers = init.headers;
  if (headers instanceof Headers) return headers.get(name);
  if (Array.isArray(headers)) {
    const pair = headers.find(([key]) => key.toLowerCase() === name.toLowerCase());
    return pair?.[1];
  }
  if (headers && typeof headers === "object") {
    const key = Object.keys(headers).find(item => item.toLowerCase() === name.toLowerCase());
    return key === undefined ? null : headers[key];
  }
  return null;
}

test("119 财务页解析子账号概览、日台账和结算，并按精确金额汇总", () => {
  const result = summarizeOne19Html(financeTableHtml);
  assert.equal(result.totalUsd, "12.5000");
  assert.equal(result.settledUsd, "3.0000");
  assert.equal(result.unsettledUsd, "9.5000");
  assert.equal(result.entryCount, 3);
  assert.deepEqual(result.children, [
    {
      username: "Alpha@Example.test", modelBillUsd: "12.5000", pricedPayableUsd: null,
      pendingCount: 2, prepaidUsd: "0.0000", settledUsd: "3.0000", unsettledUsd: "9.5000", entryCount: 2,
    },
    {
      username: "beta@example.test", modelBillUsd: "0.0000", pricedPayableUsd: null,
      pendingCount: 0, prepaidUsd: "1.2500", settledUsd: "0.0000", unsettledUsd: "0.0000", entryCount: 1,
    },
  ]);
});

test("119 解析拒绝缺失表格、非法金额和异常结算", () => {
  assert.throws(() => summarizeOne19Html(flightHtml([overview, ledger])), error =>
    error instanceof One19Error && error.code === "invalidResponse");
  assert.throws(() => summarizeOne19Html(flightHtml([overview, ledger, {
    ...settlement,
    rows: [{ id: "bad", cells: ["alpha@example.test", "2026-12", amount(5), amount(7), "snapshot"] }],
  }])), error => error instanceof One19Error && error.code === "invalidBillShape");
  assert.throws(() => summarizeOne19Html(flightHtml([
    { ...overview, rows: [{ id: "1", cells: ["alpha@example.test", amount("not-a-number"), null, 0, amount(0)] }] },
    ledger, settlement,
  ])), error => error instanceof One19Error && error.code === "invalidBillShape");
  assert.throws(() => summarizeOne19Html(flightHtml([
    { ...overview, columns: ["子账号", "模型账单 USD"], rows: [] }, ledger, settlement,
  ])), error => error instanceof One19Error && error.code === "invalidBillShape");
});

test("119 登录使用动态 action ID 和会话 Cookie，并拉取最小到最大日期范围", async () => {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    const target = String(url);
    calls.push({ url: target, init });
    if (target === loginUrl && (init.method ?? "GET") === "GET") {
      return new Response(loginHtml, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    }
    if (target === loginUrl && init.method === "POST") {
      assert.equal(headerOf(init, "next-action"), actionId);
      assert.equal(headerOf(init, "accept"), "text/x-component");
      const body = init.body;
      assert.ok(body instanceof FormData);
      assert.equal(body.get("_1_username"), "fixture-user");
      assert.equal(body.get("_1_password"), "fixture-pass word");
      assert.equal(body.get("0"), '[{},"$K1"]');
      return new Response("0:ok", {
        status: 200,
        headers: {
          "content-type": "text/x-component",
          "x-action-redirect": "/accounts;push",
          "set-cookie": "supplier_session=fixture-session-token; Path=/; HttpOnly; Secure",
        },
      });
    }
    if (target === financeUrl) {
      return new Response(
        '<input type="date" min="2026-11-18" max="2026-12-22" name="start" value="2026-12-01"/>' +
        '<input type="date" min="2026-11-18" max="2026-12-22" name="end" value="2026-12-22"/>',
        { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
      );
    }
    if (target === `${financeUrl}?child=&start=2026-11-18&end=2026-12-22`) {
      assert.equal(headerOf(init, "cookie"), "supplier_session=fixture-session-token");
      return new Response(financeTableHtml, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    }
    throw new Error(`Unexpected request: ${target}`);
  };
  const result = await readOne19Finance(" fixture-user ", "fixture-pass word", fetcher, () => new Date("2026-12-22T05:00:00.000Z"));
  assert.equal(result.username, "fixture-user");
  assert.equal(result.totalUsd, "12.5000");
  assert.equal(result.unsettledUsd, "9.5000");
  assert.equal(result.fetchedAt, "2026-12-22T05:00:00.000Z");
  assert.equal(calls.length, 4);
  assert.ok(calls.every(call => !call.url.includes("fixture-pass")));
  assert.equal(JSON.stringify(result).includes("fixture-pass"), false);
});

test("119 登录失败、缺失 action 或响应异常时返回安全错误", async () => {
  const authFetcher = async (url, init = {}) => {
    if (String(url) === loginUrl && (init.method ?? "GET") === "GET") {
      return new Response(loginHtml, { status: 200, headers: { "content-type": "text/html" } });
    }
    return new Response("0:bad", { status: 200, headers: { "content-type": "text/x-component" } });
  };
  await assert.rejects(readOne19Finance("fixture-user", "secret-password", authFetcher), error =>
    error instanceof One19Error && error.code === "auth" && !error.message.includes("secret-password"));

  const noAction = async () => new Response("<html>no form</html>", { status: 200, headers: { "content-type": "text/html" } });
  await assert.rejects(readOne19Finance("fixture-user", "secret-password", noAction), error =>
    error instanceof One19Error && error.code === "invalidResponse");

  await assert.rejects(readOne19Finance("fixture user", "secret-password", authFetcher), error =>
    error instanceof One19Error && error.code === "invalidUsername");
  await assert.rejects(readOne19Finance("fixture-user", "bad\npass", authFetcher), error =>
    error instanceof One19Error && error.code === "invalidPassword");
});
