"use strict";
require("./register.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const mysql = require("../lib/mysql.ts");
const { DataValidationError } = require("../lib/db.ts");
const { seal } = require("../lib/field-vault.cjs");
const {
  canonicalSettlementPrice, formatSettlementPrice, formatCnyAmount, priceSettlementInterval, isValidCnyAmount,
} = require("../lib/settlement-pricing-math.ts");
const {
  getStationSettlementPrice, getStationSettlementPrices, listSettlementPriceStations,
  getMemberSettlementTiers, getMemberSettlementTiersForMembers, setStationSettlementPrice,
} = require("../lib/settlement-pricing.ts");

test("结算单价解析与展示保持 4 位小数精度", () => {
  assert.equal(canonicalSettlementPrice("7.2"), "7.2000");
  assert.equal(canonicalSettlementPrice(" 7.1234 "), "7.1234");
  assert.equal(canonicalSettlementPrice("007"), "7.0000");
  for (const bad of ["", "0", "0.0000", "-1", "1.23456", "abc", null, undefined, 7.2]) {
    assert.equal(canonicalSettlementPrice(bad), null);
  }
  assert.equal(formatSettlementPrice("7.2000"), "7.20");
  assert.equal(formatSettlementPrice("7.2500"), "7.25");
  assert.equal(formatSettlementPrice("7.1234"), "7.1234");
  assert.equal(formatCnyAmount("1234.50"), "¥1,234.50");
  assert.equal(isValidCnyAmount("0.00"), true);
  assert.equal(isValidCnyAmount("1.5"), false);
});

test("按分界档位分段计算应结人民币，并处理边界与四舍五入", () => {
  assert.equal(canonicalSettlementPrice("7.2"), "7.2000");
  // 没有档位时按当前单价整段计算。
  assert.deepEqual(priceSettlementInterval({
    settledUsd: "2.5000", totalUsd: "10.0000", tiers: [], fallbackPrice: "7.2000",
  }), {
    amountCny: "54.00",
    segments: [{ fromUsd: "2.5000", toUsd: "10.0000", usd: "7.5000", priceCny: "7.2000", cny: "54.00" }],
  });
  // 分界点落在区间外、相等等情况。
  const segmented = priceSettlementInterval({
    settledUsd: "2.5000", totalUsd: "10.0000",
    tiers: [
      { fromUsd: "0.0000", priceCny: "7.2000" },
      { fromUsd: "5.0000", priceCny: "6.0000" },
      { fromUsd: "10.0000", priceCny: "1.0000" },
    ],
    fallbackPrice: "9.0000",
  });
  assert.equal(segmented.amountCny, "48.00");
  assert.deepEqual(segmented.segments.map(item => [item.fromUsd, item.toUsd, item.priceCny, item.cny]), [
    ["2.5000", "5.0000", "7.2000", "18.00"],
    ["5.0000", "10.0000", "6.0000", "30.00"],
  ]);
  // 档位早于已结算金额时，从最近的档位取价。
  assert.equal(priceSettlementInterval({
    settledUsd: "8.0000", totalUsd: "10.0000",
    tiers: [{ fromUsd: "0.0000", priceCny: "5.0000" }, { fromUsd: "5.0000", priceCny: "6.0000" }],
    fallbackPrice: "9.0000",
  }).amountCny, "12.00");
  // 半入：3.3333 × 1.5 = 4.99995 → 5.00。
  assert.equal(priceSettlementInterval({
    settledUsd: "0.0000", totalUsd: "3.3333", tiers: [], fallbackPrice: "1.5000",
  }).amountCny, "5.00");
  // 缺少回退价且区间起始点之前没有档位时无法计价。
  assert.equal(priceSettlementInterval({
    settledUsd: "0.0000", totalUsd: "1.0000", tiers: [{ fromUsd: "1.0000", priceCny: "6.0000" }], fallbackPrice: null,
  }), null);
  assert.equal(priceSettlementInterval({
    settledUsd: "0.0000", totalUsd: "1.0000", tiers: [{ fromUsd: "0.0000", priceCny: "6.0000" }], fallbackPrice: null,
  }).amountCny, "6.00");
  for (const input of [
    { settledUsd: "10.0000", totalUsd: "10.0000", tiers: [], fallbackPrice: "7.0000" },
    { settledUsd: "12.0000", totalUsd: "10.0000", tiers: [], fallbackPrice: "7.0000" },
    { settledUsd: "bad", totalUsd: "10.0000", tiers: [], fallbackPrice: "7.0000" },
    { settledUsd: "0.0000", totalUsd: "10.0000", tiers: [], fallbackPrice: "0.0000" },
  ]) {
    assert.equal(priceSettlementInterval(input), null);
  }
});

function translate(sql) {
  return sql
    .replace(/\s+FOR UPDATE\b/g, "")
    .replace(/ON DUPLICATE KEY UPDATE price_cny=VALUES\(price_cny\), updated_at=VALUES\(updated_at\), updated_by=VALUES\(updated_by\)/i,
      "ON CONFLICT(station_id) DO UPDATE SET price_cny=excluded.price_cny, updated_at=excluded.updated_at, updated_by=excluded.updated_by")
    .replace(/ON DUPLICATE KEY UPDATE price_cny=VALUES\(price_cny\), created_at=VALUES\(created_at\)/i,
      "ON CONFLICT(member_id, station_id, from_usd) DO UPDATE SET price_cny=excluded.price_cny, created_at=excluded.created_at");
}

function snapshotBox(bindingId, memberId, stationId, totalUsd) {
  const fetchedAt = "2026-12-01T00:00:00.000Z";
  const summary = {
    provider: "apihub", masked: "ab***yz", totalUsd, settledUsd: "0.0000", unsettledUsd: totalUsd,
    entryCount: 1, fetchedAt,
  };
  return {
    box: seal(JSON.stringify(summary), JSON.stringify(["station-binding-snapshot", bindingId, memberId, stationId])),
    fetchedAt,
  };
}

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE members (id TEXT PRIMARY KEY, name TEXT);
    CREATE TABLE stations (id TEXT PRIMARY KEY, name TEXT, sort_order INTEGER DEFAULT 0);
    CREATE TABLE inventory_seats (
      id INTEGER PRIMARY KEY AUTOINCREMENT, member_id TEXT, claimed_station_id TEXT
    );
    CREATE TABLE station_bindings (
      id TEXT PRIMARY KEY, member_id TEXT, station_id TEXT, account_hash TEXT, account_box BLOB,
      status TEXT, created_at TEXT, reviewed_at TEXT
    );
    CREATE TABLE station_binding_snapshots (
      binding_id TEXT PRIMARY KEY, member_id TEXT, station_id TEXT, snapshot_box BLOB, fetched_at TEXT
    );
    CREATE TABLE station_settlement_prices (
      station_id TEXT PRIMARY KEY, price_cny TEXT NOT NULL, updated_at TEXT NOT NULL, updated_by TEXT NOT NULL
    );
    CREATE TABLE member_settlement_price_tiers (
      id INTEGER PRIMARY KEY AUTOINCREMENT, member_id TEXT NOT NULL, station_id TEXT NOT NULL,
      from_usd TEXT NOT NULL, price_cny TEXT NOT NULL, created_at TEXT NOT NULL,
      UNIQUE (member_id, station_id, from_usd)
    );
    INSERT INTO members VALUES ('a', 'Alice'), ('b', 'Bob'), ('c', 'Carol');
    INSERT INTO stations VALUES ('desk', 'Desk', 1), ('other', 'Other', 2);
    INSERT INTO inventory_seats (member_id, claimed_station_id) VALUES ('a', 'desk'), ('b', 'desk'), ('c', 'desk');
  `);
  t.mock.method(mysql, "getDatabase", () => ({
    prepare(sql) {
      const stmt = db.prepare(translate(sql));
      const convert = row => {
        if (!row) return row;
        const out = { ...row };
        for (const [key, value] of Object.entries(out)) {
          if (value instanceof Uint8Array && !Buffer.isBuffer(value)) out[key] = Buffer.from(value);
        }
        return out;
      };
      return {
        async get(...args) { return convert(stmt.get(...args)); },
        async all(...args) { return stmt.all(...args).map(convert); },
        async run(...args) { const r = stmt.run(...args); return { changes: Number(r.changes), insertId: Number(r.lastInsertRowid) }; },
      };
    },
    async transaction(work) {
      db.exec("BEGIN");
      try { const result = await work(); db.exec("COMMIT"); return result; }
      catch (error) { db.exec("ROLLBACK"); throw error; }
    },
  }));
  return db;
}

function addSnapshot(db, memberId, stationId, totalUsd) {
  const bindingId = `bind-${memberId}`;
  db.prepare(`INSERT OR REPLACE INTO station_bindings (id, member_id, station_id, account_hash, account_box, status, created_at)
    VALUES (?, ?, ?, NULL, NULL, 'approved', '2026-12-01T00:00:00.000Z')`).run(bindingId, memberId, stationId);
  const { box, fetchedAt } = snapshotBox(bindingId, memberId, stationId, totalUsd);
  db.prepare(`INSERT OR REPLACE INTO station_binding_snapshots (binding_id, member_id, station_id, snapshot_box, fetched_at)
    VALUES (?, ?, ?, ?, ?)`).run(bindingId, memberId, stationId, box, fetchedAt);
}

test("设置与调整号台结算单价时按会员当前总额记录分界，历史档位不重写", async (t) => {
  const db = fixture(t);
  assert.equal(await getStationSettlementPrice("desk"), null);
  assert.deepEqual((await listSettlementPriceStations()).map(item => [item.id, item.priceCny]), [["desk", null]]);

  const first = await setStationSettlementPrice("desk", "7.2", "admin");
  assert.deepEqual(first, { priceCny: "7.2000", changed: true, boundaryCount: 0 });
  assert.deepEqual(await getStationSettlementPrice("desk"), {
    stationId: "desk", priceCny: "7.2000", updatedAt: first.updatedAt ?? db.prepare("SELECT updated_at FROM station_settlement_prices").get().updated_at, updatedBy: "admin",
  });
  assert.deepEqual(await setStationSettlementPrice("desk", "7.2000", "admin"), { priceCny: "7.2000", changed: false, boundaryCount: 0 });
  assert.equal(Number(db.prepare("SELECT COUNT(*) AS count FROM member_settlement_price_tiers").get().count), 0);

  addSnapshot(db, "a", "desk", "12.5000");
  addSnapshot(db, "c", "desk", "0.0000");
  // 调价 7.2 → 8.0：a 分界 12.5，c 分界 0；b 没有快照不生成档位。
  const second = await setStationSettlementPrice("desk", "8", "admin");
  assert.equal(second.changed, true);
  assert.equal(second.boundaryCount, 2);
  assert.deepEqual(await getMemberSettlementTiers("a", "desk"), [
    { fromUsd: "0.0000", priceCny: "7.2000" },
    { fromUsd: "12.5000", priceCny: "8.0000" },
  ]);
  assert.deepEqual(await getMemberSettlementTiers("c", "desk"), [{ fromUsd: "0.0000", priceCny: "8.0000" }]);
  assert.deepEqual(await getMemberSettlementTiers("b", "desk"), []);

  // 再调价 8.0 → 6.5，a 的总额增长到 20：保留旧档位，追加新分界。
  addSnapshot(db, "a", "desk", "20.0000");
  await setStationSettlementPrice("desk", "6.5", "admin");
  assert.deepEqual(await getMemberSettlementTiers("a", "desk"), [
    { fromUsd: "0.0000", priceCny: "7.2000" },
    { fromUsd: "12.5000", priceCny: "8.0000" },
    { fromUsd: "20.0000", priceCny: "6.5000" },
  ]);

  // 快照回退时不会回改更早的档位，只更新最新档位单价。
  addSnapshot(db, "a", "desk", "10.0000");
  await setStationSettlementPrice("desk", "9", "admin");
  assert.deepEqual(await getMemberSettlementTiers("a", "desk"), [
    { fromUsd: "0.0000", priceCny: "7.2000" },
    { fromUsd: "12.5000", priceCny: "8.0000" },
    { fromUsd: "20.0000", priceCny: "9.0000" },
  ]);

  const prices = await getStationSettlementPrices();
  assert.equal(prices.get("desk").priceCny, "9.0000");
  assert.equal(prices.has("other"), false);
  const grouped = await getMemberSettlementTiersForMembers(["a", "b", "c"]);
  assert.equal(grouped.get("a").get("desk").length, 3);
  assert.equal(grouped.has("b"), false);
  // 价格列表包含已设单价的号台和有领取席位的号台（不重复）。
  assert.deepEqual((await listSettlementPriceStations()).map(item => [item.id, item.priceCny]), [["desk", "9.0000"]]);

  // 新单价与当前一致时不重复记录分界。
  const unchanged = await setStationSettlementPrice("desk", "9.0000", "admin");
  assert.deepEqual(unchanged, { priceCny: "9.0000", changed: false, boundaryCount: 0 });
});

test("非法结算单价、未知号台和非法操作人不会写入数据", async (t) => {
  const db = fixture(t);
  for (const price of ["", "0", "-1", "abc", "1.23456", null, undefined, 7]) {
    await assert.rejects(setStationSettlementPrice("desk", price, "admin"), DataValidationError);
  }
  for (const actor of ["", "   ", "x".repeat(129), "bad\nname", null]) {
    await assert.rejects(setStationSettlementPrice("desk", "7", actor), DataValidationError);
  }
  for (const station of ["", "missing", "bad id", "x".repeat(129), null]) {
    await assert.rejects(setStationSettlementPrice(station, "7", "admin"), DataValidationError);
  }
  assert.equal(Number(db.prepare("SELECT COUNT(*) AS count FROM station_settlement_prices").get().count), 0);
  assert.equal(await getStationSettlementPrice("bad id"), null);
  assert.equal(await getStationSettlementPrice("missing"), null);
});
