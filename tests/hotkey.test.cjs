"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { displaySummary, parseExternalSummary } = require("../lib/external-summary.ts");
const { hotkeyAccountHash, bykeyAccountHash } = require("../lib/apihub-account.ts");
const { HotkeyError, readHotkeySummary, readHotkeyPrincipalSummary, openHotkeyProvisionClient } = require("../lib/hotkey.ts");

const at = "2026-12-28T05:00:00.000Z";
const originalFetch = global.fetch;

function response(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

function mockFetch(handler) {
  const calls = [];
  global.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init);
  };
  return calls;
}

test.afterEach(() => { global.fetch = originalFetch; });

test("Hotkey hashes use an independent namespace", () => {
  assert.notEqual(hotkeyAccountHash("ffgcp001"), bykeyAccountHash("ffgcp001"));
  assert.equal(hotkeyAccountHash("FFGCP001"), hotkeyAccountHash("ffgcp001"));
});

test("Hotkey usage summary maps total, today, yesterday, 14-day range and daily average", async () => {
  const calls = mockFetch(url => {
    if (url.endsWith("/api/login")) {
      return response({ ok: true, user: { id: 1, username: "ffgcp001", role: "supplier", manager_id: 9 } }, 200, {
        "set-cookie": "gcp_vertex_login=fixture-cookie; Path=/; HttpOnly",
      });
    }
    if (url.includes("/api/usage/summary")) {
      return response({
        generated_at: at, days: 14, tz_offset_min: 480,
        total_usage: 123.456789, today_usage: 1.25, yesterday_usage: 2.5,
        range_usage: 28.000001, total_accounts: 2, effective_accounts: 1,
        total_keys: 1, daily: [{ date: "2026-12-28", label: "今天", usage: 1.25 }],
      });
    }
    if (url.includes("/api/accounts")) {
      return response({ accounts: [], summary: { total: 2, active: 1 }, total: 2, page: 1, page_size: 1, total_pages: 1 });
    }
    throw new Error("unexpected URL");
  });
  const result = await readHotkeySummary("ffgcp001", "ffgcp-pass");
  assert.equal(result.username, "ffgcp001");
  assert.equal(result.totalUsd, "123.4568");
  assert.equal(result.todayUsd, "1.2500");
  assert.equal(result.yesterdayUsd, "2.5000");
  assert.equal(result.range14dUsd, "28.0000");
  assert.equal(result.dailyAvgUsd, "2.0000");
  assert.equal(result.entryCount, 1);
  assert.equal(result.accountCount, 2);
  assert.equal(result.activeCount, 1);
  const login = calls.find(call => call.url.endsWith("/api/login"));
  assert.deepEqual(JSON.parse(login.init.body), { username: "ffgcp001", password: "ffgcp-pass" });
  for (const call of calls.filter(item => !item.url.endsWith("/api/login"))) {
    assert.equal(call.init.headers.cookie, "gcp_vertex_login=fixture-cookie");
  }
});

test("Hotkey principal member list sums usage and settlement fields", async () => {
  mockFetch(url => {
    if (url.endsWith("/api/login")) {
      return response({ ok: true, user: { id: 1, username: "manager", role: "principal", manager_id: 0 } }, 200, {
        "set-cookie": "gcp_vertex_login=manager-cookie; Path=/; HttpOnly",
      });
    }
    if (url.endsWith("/api/principal/members")) {
      return response({ members: [
        { id: 1, username: "ffgcp001", alias: "a", account_count: 2, effective_account_count: 1,
          total_usage: 10.5, settled_amount: 3.25, settleable_amount: 7.25, disabled: false, created_at: at },
        { id: 2, username: "ffgcp002", alias: "", account_count: 0, effective_account_count: 0,
          total_usage: 0, settled_amount: 0, settleable_amount: 0, disabled: true, created_at: at },
      ] });
    }
    throw new Error("unexpected URL");
  });
  const result = await readHotkeyPrincipalSummary("manager", "manager-pass");
  assert.equal(result.username, "manager");
  assert.equal(result.totalUsd, "10.5000");
  assert.equal(result.settledUsd, "3.2500");
  assert.equal(result.unsettledUsd, "7.2500");
  assert.equal(result.entryCount, 2);
  assert.equal(result.members[0].username, "ffgcp001");
  assert.equal(result.members[1].disabled, true);
});

test("Hotkey errors never include credentials and reject invalid input", async () => {
  await assert.rejects(readHotkeySummary("bad user", "x"), error => error instanceof HotkeyError && error.code === "invalidUsername");
  await assert.rejects(readHotkeySummary("ok", ""), error => error instanceof HotkeyError && error.code === "invalidPassword");
  mockFetch(() => response({ ok: false }, 401));
  await assert.rejects(readHotkeySummary("ffgcp001", "secret-pass"), error => {
    assert.ok(error instanceof HotkeyError && error.code === "auth");
    assert.equal(error.message.includes("secret-pass"), false);
    return true;
  });
});

test("Hotkey external summaries preserve optional daily metrics and validate them", () => {
  const summary = displaySummary("hotkey", {
    username: "ffgcp001", totalUsd: "10.0000", settledUsd: "0.0000", unsettledUsd: "10.0000",
    entryCount: 14, fetchedAt: at, todayUsd: "1.0000", yesterdayUsd: "2.0000",
    range14dUsd: "7.0000", dailyAvgUsd: "0.5000",
  });
  assert.equal(summary.provider, "hotkey");
  assert.equal(summary.todayUsd, "1.0000");
  assert.deepEqual(parseExternalSummary(summary), summary);
  assert.throws(() => parseExternalSummary({ ...summary, todayUsd: "bad" }), TypeError);
});


test("Hotkey provision client lists and creates principal members with duplicate detection", async () => {
  const calls = mockFetch((url, init) => {
    if (url.endsWith("/api/login")) {
      return response({ ok: true, user: { id: 1, username: "manager", role: "principal" } }, 200, {
        "set-cookie": "gcp_vertex_login=provision-cookie; Path=/; HttpOnly",
      });
    }
    if (url.endsWith("/api/principal/members") && (init.method ?? "GET") === "GET") {
      return response({ members: [{ username: "hotkey001" }] });
    }
    if (url.endsWith("/api/principal/members") && init.method === "POST") {
      const body = JSON.parse(init.body);
      if (body.username === "hotkey002") {
        return response({ error: "member already exists" }, 400);
      }
      return response({ bgg_synced: true, member: { username: body.username, disabled: false } }, 201);
    }
    throw new Error("unexpected URL");
  });
  const client = await openHotkeyProvisionClient("manager", "manager-pass");
  assert.deepEqual(await client.listMembers(), { usernames: ["hotkey001"] });
  assert.deepEqual(await client.createMember({ username: "hotkey003", password: "Passw0rdPass" }), { username: "hotkey003" });
  await assert.rejects(client.createMember({ username: "hotkey002", password: "Passw0rdPass" }),
    error => error instanceof HotkeyError && error.code === "conflict");
  const post = calls.find(call => call.init.method === "POST" && call.url.endsWith("/api/principal/members"));
  assert.equal(post.init.headers.cookie, "gcp_vertex_login=provision-cookie");
  const body = JSON.parse(post.init.body);
  assert.equal(body.alias, "hotkey003");
  assert.equal(body.note, "");
});
