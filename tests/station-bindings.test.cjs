const test = require("node:test");
const assert = require("node:assert/strict");
const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { DataValidationError } = require("../lib/db.ts");
const { activeKeyId, envelopeKeyId, open } = require("../lib/field-vault.cjs");
const { claimSeat, getAssignments, getStocks, saveInventory } = require("../lib/inventory.ts");
const {
  submitBinding: rawSubmitBinding, cancelBinding, reviewBinding, memberBindings, adminBindings,
} = require("../lib/station-bindings.ts");
const testPassword = "Synthetic_Test_Pass_1!";
const submitBinding = (memberId, stationId, accountId, password = testPassword) =>
  rawSubmitBinding(memberId, stationId, accountId, password);

async function station(stationId, { publication = "published", mode = "open", codes = "" } = {}) {
  await db.prepare(`INSERT INTO stations (id, name, service_types, model_tags, platform_tags,
    model_description, account_tags, requirement_text, public_note, internal_note, source_text,
    website_url, publication_status, created_at, updated_at)
    VALUES (?, ?, '[]', '[]', '[]', '', '[]', '', '', '', '', '', ?, 'now', 'now')`)
    .run(stationId, `号台-${stationId}`, publication);
  await saveInventory({ stationId, mode, codes, message: "", revision: 0 });
}

test.beforeEach(async () => {
  await resetDatabase();
  // 收款资格由 action 校验；这里用没有收款资料的普通会员。
  await db.exec(`INSERT INTO members (id, name, local_login, password_salt, password_hash, last_active_at)
    VALUES ('a', 'Alice', 'alice', 'test', 'test', 'now'), ('b', 'Bob', 'bob', 'test', 'test', 'now')`);
  await station("desk", { codes: "FREE-1\nFREE-2" });
});

function freeSeats() {
  return db.prepare(`SELECT id, code, available_station_id FROM inventory_seats
    WHERE available_station_id IS NOT NULL ORDER BY id`).all();
}

async function racePair(left, right) {
  const results = await Promise.allSettled([left, right]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  const winner = results.findIndex(r => r.status === "fulfilled");
  const loser = 1 - winner;
  assert.ok(results[loser].reason instanceof DataValidationError, results[loser].reason);
  return { winner, loser, value: results[winner].value };
}

test("仅允许已有会员申请已发布的号台，草稿和归档即使有库存也不可申请", async () => {
  await station("draft", { publication: "draft", codes: "D1" });
  await station("archive", { publication: "archived", codes: "A1" });
  await assert.rejects(submitBinding("missing", "desk", "Valid_01"), DataValidationError);
  for (const stationId of ["missing", "draft", "archive"]) {
    await assert.rejects(submitBinding("a", stationId, "Valid_01"), DataValidationError);
  }
  assert.deepEqual(await db.prepare("SELECT id FROM station_bindings").all(), []);
});

test("同一会员可分别绑定 legacy 和零库存号台，账号长度允许 1 和 128 位", async () => {
  await station("legacy", { mode: "legacy" });
  await station("empty");
  const legacy = await submitBinding("a", "legacy", "Q");
  const empty = await submitBinding("a", "empty", "Ab9_".repeat(32));
  assert.notEqual(legacy, empty);
  await reviewBinding(legacy, true, "reviewer");
  await reviewBinding(empty, true, "reviewer");
  assert.deepEqual((await getAssignments("a")).map(s => s.stationId).sort(), ["empty", "legacy"]);
  const stocks = await getStocks();
  assert.equal(stocks.legacy.available, 0);
  assert.equal(stocks.empty.available, 0);
});

test("拒绝非法账号、空值和超长账号，也不接受缺失或无效密码，不留下申请", async () => {
  for (const invalid of [
    "alice:Pass123", "alice|Pass123", "alice\nPass123", "alice@example.test", "a b", "a\0b",
    "中文", "", "   ", "x".repeat(129),
  ]) {
    await assert.rejects(submitBinding("a", "desk", invalid), DataValidationError);
  }
  for (const invalidPassword of ["", "line\nbreak", "tab\tpassword", "x".repeat(257), null, 42]) {
    await assert.rejects(submitBinding("a", "desk", "Valid_01", invalidPassword), DataValidationError);
  }
  assert.deepEqual(await db.prepare("SELECT id FROM station_bindings").all(), []);
  assert.deepEqual(await db.prepare("SELECT binding_id FROM station_binding_secrets").all(), []);
});

test("仅申请人能撤销待审申请；撤销和拒绝后原账号均可重提，旧申请不可再批准", async () => {
  const submit = () => submitBinding("a", "desk", "Retry_02");
  const cancelled = await submit();
  await assert.rejects(cancelBinding("b", cancelled), DataValidationError);
  assert.deepEqual((await memberBindings("a")).map(r => r.id), [cancelled]);
  await cancelBinding("a", cancelled);
  assert.equal(await db.prepare("SELECT 1 FROM station_binding_secrets WHERE binding_id=?").get(cancelled), undefined);
  assert.deepEqual(await memberBindings("a"), []);
  const rejected = await submit();
  assert.notEqual(rejected, cancelled);
  await assert.rejects(reviewBinding(cancelled, true, "reviewer"), DataValidationError);
  await reviewBinding(rejected, false, "reviewer");
  const pending = await submit();
  assert.notEqual(pending, rejected);
  await assert.rejects(reviewBinding(rejected, true, "reviewer"), DataValidationError);
  const history = await adminBindings(1, "rejected");
  assert.deepEqual(history.records.map(r => r.id), [rejected]);
  assert.ok(history.records[0].reviewedAt);
  assert.deepEqual((await adminBindings(1, "pending")).records.map(r => r.id), [pending]);
  assert.deepEqual(await getAssignments("a"), []);
  assert.equal((await getStocks()).desk.available, 2);
});

test("同一会员每站只能有一条待审或已批准申请，换账号也不例外", async () => {
  const { value: id } = await racePair(
    submitBinding("a", "desk", "First_01"), submitBinding("a", "desk", "Second_02"),
  );
  assert.deepEqual((await memberBindings("a")).map(r => r.id), [id]);
  await assert.rejects(submitBinding("a", "desk", "Third_03"), DataValidationError);
  await reviewBinding(id, true, "reviewer");
  await assert.rejects(submitBinding("a", "desk", "Third_03"), DataValidationError);
  await assert.rejects(cancelBinding("a", id), DataValidationError);
  await assert.rejects(reviewBinding(id, false, "reviewer"), DataValidationError);
  assert.deepEqual((await memberBindings("a")).map(r => r.status), ["approved"]);
});

test("会员只见本人脱敏记录，管理员可核实账号和密码；数据库不落明文", async () => {
  const accountId = "Hub_Private739-Az";
  const password = "  Hub Pass 739  ";
  const id = await submitBinding("a", "desk", accountId, password);
  assert.equal(typeof id, "string");
  assert.ok(id.length > 0);
  const stored = await db.prepare("SELECT * FROM station_bindings WHERE id = ?").get(id);
  const secret = await db.prepare("SELECT * FROM station_binding_secrets WHERE binding_id = ?").get(id);
  assert.equal(envelopeKeyId(stored.account_box), activeKeyId());
  assert.equal(envelopeKeyId(secret.password_box), activeKeyId());
  assert.deepEqual(open(secret.password_box, JSON.stringify(["station-binding-password", id])), Buffer.from(password));
  assert.match(stored.account_hash, /^[a-f0-9]{64}$/i);
  assert.deepEqual(await memberBindings("b"), []);
  const views = await memberBindings("a");
  const { masked } = views[0];
  assert.ok(masked.trim());
  assert.doesNotMatch(masked, /private739/i);
  assert.deepEqual(views, [{
    id, stationId: "desk", stationName: "号台-desk", status: "pending", masked,
    createdAt: stored.created_at, reviewedAt: null,
  }]);
  const page = await adminBindings(1, "pending");
  assert.equal(page.hasMore, false);
  assert.deepEqual(page.records, [{ ...views[0], memberId: "a", memberName: "Alice", accountId, password }]);
  await reviewBinding(id, true, "reviewer");
  const approved = await memberBindings("a");
  assert.ok(approved[0].reviewedAt);
  assert.deepEqual(approved, [{ ...views[0], status: "approved", reviewedAt: approved[0].reviewedAt }]);
  const rows = [
    stored,
    secret,
    ...await db.prepare("SELECT * FROM station_bindings").all(),
    ...await db.prepare("SELECT * FROM station_binding_secrets").all(),
    ...await db.prepare("SELECT * FROM inventory_seats").all(),
    ...await db.prepare("SELECT * FROM change_logs").all(),
  ];
  for (const row of rows) {
    for (const [column, value] of Object.entries(row)) {
      const text = String(value).toLowerCase();
      assert.equal(text.includes(accountId.toLowerCase()), false, `${column} 包含明文账号`);
      assert.equal(text.includes(password.toLowerCase()), false, `${column} 包含明文密码`);
    }
  }
});

test("批准直接创建已归属席位，不预留、不消耗或替换可领库存", async () => {
  const before = await freeSeats();
  assert.deepEqual(before.map(s => s.code), ["FREE-1", "FREE-2"]);
  const id = await submitBinding("a", "desk", "Linked_01");
  assert.deepEqual(await getAssignments("a"), []);
  assert.deepEqual(await freeSeats(), before);
  await reviewBinding(id, true, "reviewer");
  const seats = await getAssignments("a");
  assert.equal(seats.length, 1);
  assert.equal(seats[0].stationId, "desk");
  assert.equal(seats[0].stationName, "号台-desk");
  assert.ok(seats[0].claimedAt);
  assert.deepEqual(await freeSeats(), before);
  assert.deepEqual(await claimSeat("a", "desk"), seats[0]);
});

test("已有席位仍可申请，批准时复用原席位及领取时间", async () => {
  const existing = await claimSeat("a", "desk");
  const before = await freeSeats();
  const id = await submitBinding("a", "desk", "Linked_02");
  await reviewBinding(id, true, "reviewer");
  assert.deepEqual((await memberBindings("a")).map(r => r.status), ["approved"]);
  assert.deepEqual(await getAssignments("a"), [existing]);
  assert.deepEqual(await freeSeats(), before);
});

for (const secondStation of ["desk", "other"]) {
  const scope = secondStation === "desk" ? "同站" : "跨站";
  test(`不同会员${scope}并发批准仅大小写不同的账号，仅一人成功，另一申请仍待审且无席位`, async () => {
    if (secondStation !== "desk") await station(secondStation, { codes: "OTHER-1" });
    const before = await freeSeats();
    const requests = [
      { member: "a", station: "desk", id: await submitBinding("a", "desk", "Shared_42") },
      { member: "b", station: secondStation, id: await submitBinding("b", secondStation, "sHARED_42") },
    ];
    const { winner, loser } = await racePair(
      reviewBinding(requests[0].id, true, "reviewer"), reviewBinding(requests[1].id, true, "reviewer"),
    );
    const accepted = requests[winner];
    const pending = requests[loser];
    assert.deepEqual((await adminBindings(1, "approved")).records.map(r => r.id), [accepted.id]);
    assert.deepEqual((await adminBindings(1, "pending")).records.map(r => r.id), [pending.id]);
    assert.deepEqual((await getAssignments(accepted.member)).map(s => s.stationId), [accepted.station]);
    assert.deepEqual(await getAssignments(pending.member), []);
    assert.deepEqual(await freeSeats(), before);
  });
}

test("量序账号密码加密写入隐藏凭据记录，不出现在绑定列表", async () => {
  const { saveMemberBykeyCredentials } = require("../lib/member-bykey-store.ts");
  const { memberBykeyStationId } = require("../lib/binding-types.ts");
  const accountId = "Liangxu_Secret_01";
  const password = "  Liangxu Pass 01  ";
  const id = await saveMemberBykeyCredentials("a", accountId, password);
  const row = await db.prepare("SELECT * FROM station_bindings WHERE id=?").get(id);
  const secret = await db.prepare("SELECT * FROM station_binding_secrets WHERE binding_id=?").get(id);
  assert.equal(row.station_id, memberBykeyStationId);
  assert.equal(row.station_name, "量序云");
  assert.equal(row.status, "approved");
  assert.equal(envelopeKeyId(row.account_box), activeKeyId());
  assert.equal(envelopeKeyId(secret.password_box), activeKeyId());
  const accountContext = JSON.stringify(["station-binding", id, "a", memberBykeyStationId]);
  const passwordContext = JSON.stringify(["station-binding-password", id]);
  assert.deepEqual(open(row.account_box, accountContext), Buffer.from(accountId));
  assert.deepEqual(open(secret.password_box, passwordContext), Buffer.from(password));
  for (const value of [row.account_box, row.account_hash, secret.password_box]) {
    assert.equal(String(value).includes(accountId), false);
    assert.equal(String(value).includes("Liangxu Pass 01"), false);
  }
  assert.deepEqual(await memberBindings("a"), []);
  assert.deepEqual((await adminBindings(1, "all")).records, []);

  const sameId = await saveMemberBykeyCredentials("a", "Liangxu_Secret_02", "Second Pass 02");
  assert.equal(sameId, id);
  assert.equal((await db.prepare("SELECT id FROM station_bindings WHERE member_id=? AND station_id=?").all("a", memberBykeyStationId)).length, 1);
  const updated = await db.prepare("SELECT account_box FROM station_bindings WHERE id=?").get(id);
  const updatedSecret = await db.prepare("SELECT password_box FROM station_binding_secrets WHERE binding_id=?").get(id);
  assert.deepEqual(open(updated.account_box, accountContext), Buffer.from("Liangxu_Secret_02"));
  assert.deepEqual(open(updatedSecret.password_box, passwordContext), Buffer.from("Second Pass 02"));
  assert.deepEqual(await memberBindings("a"), []);
  assert.deepEqual((await adminBindings(1, "all")).records, []);
});
