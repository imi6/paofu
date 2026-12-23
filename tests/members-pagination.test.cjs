"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  memberFilters, memberList, memberPageHref, memberPaging, memberTime, membersPerPage,
} = require("../app/admin/members/member-list.ts");

test("会员资料每页 30 条，页码越界与非法值收敛", () => {
  assert.equal(membersPerPage, 30);
  assert.deepEqual(memberPaging(0, undefined), { page: 1, pages: 1, perPage: 30, start: 0, end: 30 });
  assert.deepEqual(memberPaging(30, "1"), { page: 1, pages: 1, perPage: 30, start: 0, end: 30 });
  assert.deepEqual(memberPaging(31, "1"), { page: 1, pages: 2, perPage: 30, start: 0, end: 30 });
  assert.deepEqual(memberPaging(31, "2"), { page: 2, pages: 2, perPage: 30, start: 30, end: 60 });
  assert.deepEqual(memberPaging(95, "4"), { page: 4, pages: 4, perPage: 30, start: 90, end: 120 });
  for (const value of [undefined, "", "0", "-3", "abc", "Infinity", "NaN", "1.9"]) {
    assert.equal(memberPaging(95, value).page, 1, `page=${value}`);
  }
  assert.equal(memberPaging(95, "2.9").page, 2);
  assert.equal(memberPaging(95, "999").page, 4);
});

test("分页链接保留筛选条件，首页省略 page 参数，附加参数正确编码", () => {
  const filters = memberFilters("Example User", "bound", "filled");
  const base = "/manage/members";
  assert.equal(memberPageHref(base, filters, 1), `${base}?q=Example+User&binding=bound&profile=filled`);
  assert.equal(memberPageHref(base, filters, 2), `${base}?q=Example+User&binding=bound&profile=filled&page=2`);
  assert.equal(
    memberPageHref(base, filters, 1, { seats: "a&b=c" }),
    `${base}?q=Example+User&binding=bound&profile=filled&seats=a%26b%3Dc`,
  );
  const empty = memberFilters("", "", "");
  assert.equal(memberPageHref(base, empty, 1), `${base}?q=&binding=all&profile=all`);
  assert.equal(memberPageHref(base, empty, 3, { seats: "m1" }), `${base}?q=&binding=all&profile=all&page=3&seats=m1`);
});

test("会员列表保持最近活跃倒序，且导出数据不受分页影响", async (t) => {
  const members = require("../lib/members.ts");
  const profiles = require("../lib/settlement-profile.ts");
  const all = Array.from({ length: 35 }, (_, index) => ({
    id: `member-${String(index).padStart(2, "0")}`,
    name: `Member ${index}`,
    telegramId: index === 0 ? "1234567890123" : null,
    lastActiveAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + index * 60_000).toISOString(),
  })).reverse();
  t.mock.method(members, "listMembers", async () => all);
  t.mock.method(profiles, "membersWithSettlementProfile", async () => new Set(["member-00"]));
  const { rows, total } = await memberList(memberFilters("", "all", "all"));
  assert.equal(total, 35);
  assert.equal(rows.length, 35);
  assert.deepEqual(rows.map((row) => row.id), all.map((member) => member.id));
  assert.equal(rows[0].filled, false);
  assert.equal(rows[34].filled, true);
  assert.equal(rows[34].telegram, "••••0123");
  assert.equal(rows[34].name.includes("1234567890123"), false);
  const page = memberPaging(rows.length, "2");
  assert.equal(rows.slice(page.start, page.end).length, 5);
});

test("listMembers 按最近活跃时间倒序查询", async (t) => {
  const mysql = require("../lib/mysql.ts");
  let statement = "";
  t.mock.method(mysql, "getDatabase", () => ({
    prepare(sql) {
      statement = sql;
      return { async all() { return []; } };
    },
  }));
  const { listMembers } = require("../lib/members.ts");
  await listMembers();
  assert.match(statement, /ORDER BY m\.last_active_at DESC, m\.id\b/);
});

test("会员时间统一显示为北京时间", () => {
  assert.match(memberTime("2026-03-12T08:30:00Z", "zh-CN"), /16:30:00/);
  assert.match(memberTime("2026-03-12T08:30:00Z", "en"), /16:30:00/);
  assert.match(memberTime("2026-03-12T16:30:00Z", "en"), /^03\/13\/2026/);
  assert.equal(memberTime("not-a-date", "zh-CN"), "暂无记录");
  assert.equal(memberTime("not-a-date", "en"), "No record");
});
