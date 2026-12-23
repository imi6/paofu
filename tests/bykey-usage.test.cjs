"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const mysql = require("../lib/mysql.ts");
const { saveBykeyUsage, getBykeyPersonUsage, getBykeyPersonUsagePage } = require("../lib/bykey-usage.ts");

const fetchedAt = "2026-12-22T05:00:00.000Z";
const person = (username, usd, overrides = {}) => ({
  username, name: username, team: "aiff01", uiRole: "user",
  accounts: 1, requests: 10, tokens: 100, usd, cny: "0", hasData: true, ...overrides,
});
const usage = (people, from = "2026-11-23", to = "2026-12-22") => ({
  product: "antigravity", from, to,
  total: { accounts: 380, requests: 1807806, tokens: 138395038289, usd: "161860.550665925", cny: "0" },
  uncertainTokens: true, personRows: people.length, people, fetchedAt,
});

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`CREATE TABLE bykey_person_usage (
    product TEXT NOT NULL, username TEXT NOT NULL, name TEXT NOT NULL, team TEXT NOT NULL, ui_role TEXT NOT NULL,
    accounts INTEGER NOT NULL, requests INTEGER NOT NULL, tokens INTEGER NOT NULL,
    usd TEXT NOT NULL, cny TEXT NOT NULL, has_data INTEGER NOT NULL,
    from_date TEXT NOT NULL, to_date TEXT NOT NULL, fetched_at TEXT NOT NULL,
    PRIMARY KEY (product, username)
  )`);
  db.exec(`CREATE TRIGGER reject_bad BEFORE INSERT ON bykey_person_usage
    WHEN NEW.username = 'bad' BEGIN SELECT RAISE(ABORT, 'rejected'); END`);
  const database = t.mock.method(mysql, "getDatabase", () => ({
    prepare: sql => db.prepare(sql),
    async transaction(work) {
      db.exec("BEGIN");
      try {
        const result = await work();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  }));
  return { database };
}

test("stores the person snapshot atomically, keeps raw usd strings, and sorts by exact decimal value", async t => {
  const { database } = fixture(t);
  const saved = await saveBykeyUsage(usage([
    person("zzslx34", "42577.13460245", { accounts: 47, requests: 488624, tokens: 25533415538 }),
    person("zzslx09", "20447.1555"),
    person("aiff01", "0", { hasData: false, uiRole: "supplier", accounts: 0, requests: 0, tokens: 0 }),
    person("tiny", "9.9999999999"),
    person("ten", "10"),
  ]));
  assert.equal(saved, 5);
  assert.equal(database.mock.callCount(), 1);
  const rows = await getBykeyPersonUsage();
  assert.deepEqual(rows.map(row => row.username), ["zzslx34", "zzslx09", "ten", "tiny", "aiff01"]);
  assert.equal(rows[0].usd, "42577.13460245");
  assert.equal(rows[0].tokens, 25533415538);
  assert.equal(rows[0].hasData, true);
  assert.equal(rows[0].fromDate, "2026-11-23");
  assert.equal(rows[0].toDate, "2026-12-22");
  assert.equal(rows[0].fetchedAt, fetchedAt);
  assert.equal(rows[4].hasData, false);
  assert.equal(rows[4].uiRole, "supplier");

  // A new snapshot fully replaces stale rows for the same product.
  await saveBykeyUsage(usage([person("newuser", "1.5000")], "2026-11-24", "2026-12-23"));
  assert.deepEqual((await getBykeyPersonUsage()).map(row => row.username), ["newuser"]);

  // A failure mid-write rolls back both the delete and earlier inserts.
  await assert.rejects(saveBykeyUsage(usage([person("ok", "2"), person("bad", "3")])));
  assert.deepEqual((await getBykeyPersonUsage()).map(row => row.username), ["newuser"]);
});

test("rejects malformed snapshots before opening a database transaction", async t => {
  const { database } = fixture(t);
  for (const bad of [
    null,
    usage([person("ok", "1")], "2026-12-22", "2026-11-22"),
    usage([person("ok", "NaN")]),
    usage([person("ok", "1"), person("ok", "2")]),
    usage([person("bad name", "1")]),
    { ...usage([person("ok", "1")]), fetchedAt: "not-a-date" },
    { ...usage([person("ok", "1")]), personRows: 2 },
  ]) {
    await assert.rejects(saveBykeyUsage(bad), TypeError);
  }
  assert.equal(database.mock.callCount(), 0);
});

test("usage page sums exact person USD into the 4-decimal total for the summary card", async t => {
  fixture(t);
  await saveBykeyUsage(usage([
    person("a", "42577.13460245"),
    person("b", "119954.014172475"),
  ]));
  const page = await getBykeyPersonUsagePage(1);
  assert.equal(page.totalUsd, "162531.1488");
  assert.equal(page.total, 2);
});
