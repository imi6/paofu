const test = require("node:test");
const assert = require("node:assert/strict");
const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { DataValidationError } = require("../lib/db.ts");
const { activeKeyId, envelopeKeyId, fingerprint, open, seal } = require("../lib/field-vault.cjs");
const { claimSeat, getAssignments, getStocks, saveInventory } = require("../lib/inventory.ts");
const {
  submitBinding, cancelBinding, reviewBinding, memberBindings, adminBindings, lookupBindingLogin, bindVerifiedAccount,
} = require("../lib/station-bindings.ts");
const { apiHubAccountHash } = require("../lib/apihub-account.ts");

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

test("拒绝非法账号、空值和超长账号，不留下申请", async () => {
  for (const invalid of [
    "alice:Pass123", "alice|Pass123", "alice\nPass123", "alice@example.test", "a b", "a\0b",
    "中文", "", "   ", "x".repeat(129), "___", null, 42,
  ]) {
    await assert.rejects(submitBinding("a", "desk", invalid), DataValidationError);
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
  assert.equal(history.records[0].rejectionReason, "other");
  assert.deepEqual(await db.prepare("SELECT binding_id,reason FROM binding_rejections").all(),
    [{ binding_id: rejected, reason: "other" }]);
  const views = await memberBindings("a");
  assert.equal(views.find(r => r.id === rejected).rejectionReason, "other");
  assert.equal("rejectionReason" in views.find(r => r.id === pending), false);
  assert.deepEqual((await adminBindings(1, "pending")).records.map(r => r.id), [pending]);
  assert.deepEqual(await getAssignments("a"), []);
  assert.equal((await getStocks()).desk.available, 2);
});

test("非法原因不改变待审状态；四种拒绝原因按申请保存并在两端展示", async () => {
  const accountId = "Retry_03";
  for (const reason of ["account", "station", "ownership", "other"]) {
    const id = await submitBinding("a", "desk", accountId);
    await assert.rejects(reviewBinding(id, false, "reviewer", "unknown"), DataValidationError);
    assert.equal(await db.prepare("SELECT reason FROM binding_rejections WHERE binding_id=?").get(id), undefined);
    const pending = (await memberBindings("a")).find(r => r.id === id);
    assert.equal(pending.status, "pending");
    assert.equal(pending.reviewedAt, null);
    await reviewBinding(id, false, "reviewer", reason);
    assert.deepEqual(await db.prepare("SELECT reason FROM binding_rejections WHERE binding_id=?").get(id), { reason });
    const rejected = (await memberBindings("a")).find(r => r.id === id);
    assert.ok(rejected.reviewedAt);
    assert.deepEqual(rejected, { ...pending, status: "rejected", reviewedAt: rejected.reviewedAt, rejectionReason: reason });
    assert.equal("password" in rejected, false);
    assert.deepEqual((await adminBindings(1, "rejected")).records.find(r => r.id === id),
      { ...rejected, memberId: "a", memberName: "Alice", accountId });
  }
  assert.deepEqual(await db.prepare("SELECT binding_id FROM station_binding_secrets").all(), []);
  assert.deepEqual(await memberBindings("b"), []);
});

test("历史拒绝记录没有原因时，两端均省略原因字段", async () => {
  const id = await submitBinding("a", "desk", "Legacy_01");
  await db.prepare("UPDATE station_bindings SET status='rejected', reviewed_at=created_at WHERE id=?").run(id);
  for (const rows of [await memberBindings("a"), (await adminBindings(1, "rejected")).records]) {
    assert.deepEqual(rows.map(r => r.id), [id]);
    assert.equal("rejectionReason" in rows[0], false);
    assert.equal("password" in rows[0], false);
  }
});

test("并发拒绝同一申请只保存胜方原因", async () => {
  const id = await submitBinding("a", "desk", "Race_01");
  const reasons = ["station", "ownership"];
  const { winner } = await racePair(...reasons.map(reason => reviewBinding(id, false, "reviewer", reason)));
  assert.deepEqual(await db.prepare("SELECT binding_id,reason FROM binding_rejections").all(),
    [{ binding_id: id, reason: reasons[winner] }]);
  assert.equal((await memberBindings("a"))[0].rejectionReason, reasons[winner]);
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

test("会员可查看本人绑定账号，管理员可核实账号；账号加密且不保存或返回密码", async () => {
  const accountId = "Hub_Private739-Az";
  const id = await submitBinding("a", "desk", accountId);
  assert.equal(typeof id, "string");
  assert.ok(id.length > 0);
  const stored = await db.prepare("SELECT * FROM station_bindings WHERE id = ?").get(id);
  assert.deepEqual(await db.prepare("SELECT binding_id FROM station_binding_secrets").all(), []);
  assert.equal(envelopeKeyId(stored.account_box), activeKeyId());
  assert.deepEqual(open(stored.account_box, JSON.stringify(["station-binding", id, "a", "desk"])), Buffer.from(accountId));
  assert.match(stored.account_hash, /^[a-f0-9]{64}$/i);
  assert.deepEqual(await memberBindings("b"), []);
  const views = await memberBindings("a");
  const { masked } = views[0];
  assert.ok(masked.trim());
  assert.doesNotMatch(masked, /private739/i);
  assert.equal(views[0].accountId, accountId);
  assert.deepEqual(views, [{
    id, stationId: "desk", stationName: "号台-desk", status: "pending", masked, accountId,
    createdAt: stored.created_at, reviewedAt: null,
  }]);
  const page = await adminBindings(1, "pending");
  assert.equal(page.hasMore, false);
  assert.deepEqual(page.records, [{ ...views[0], memberId: "a", memberName: "Alice", accountId }]);
  await reviewBinding(id, true, "reviewer", "station");
  const approved = await memberBindings("a");
  assert.ok(approved[0].reviewedAt);
  assert.deepEqual(approved, [{ ...views[0], status: "approved", reviewedAt: approved[0].reviewedAt }]);
  assert.deepEqual((await adminBindings(1, "approved")).records,
    [{ ...approved[0], memberId: "a", memberName: "Alice", accountId }]);
  assert.deepEqual(await db.prepare("SELECT binding_id FROM binding_rejections").all(), []);
  assert.deepEqual(await db.prepare("SELECT binding_id FROM station_binding_secrets").all(), []);
  const rows = [
    stored,
    ...await db.prepare("SELECT * FROM station_bindings").all(),
    ...await db.prepare("SELECT * FROM inventory_seats").all(),
    ...await db.prepare("SELECT * FROM change_logs").all(),
  ];
  for (const row of rows) {
    for (const [column, value] of Object.entries(row)) {
      const text = String(value).toLowerCase();
      assert.equal(text.includes(accountId.toLowerCase()), false, `${column} 包含明文账号`);
    }
  }
});

test("批准直接创建已归属账号，不预留、不消耗或替换可领库存", async () => {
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

test("已有账号仍可申请，批准时复用原账号及领取时间", async () => {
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
  test(`不同会员${scope}并发批准仅大小写不同的账号，仅一人成功，另一申请仍待审且无账号`, async () => {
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

test("历史量序占位账号不可见，也不能作为号台别名登录", async () => {
  const { memberBykeyStationId } = require("../lib/binding-types.ts");
  const id = "legacy-bykey-a";
  const accountId = "Liangxu_Test_01";
  const context = JSON.stringify(["station-binding", id, "a", memberBykeyStationId]);
  // 使用普通号台索引，确保隔离依赖保留站点过滤，而非仅因索引不同而通过。
  const hash = fingerprint("station-binding:apihub", accountId.toLowerCase());
  await db.prepare(`INSERT INTO station_bindings
    (id,member_id,station_id,station_name,account_hash,account_box,status,created_at,reviewed_at)
    VALUES (?,'a',?,'量序云',?,?,'approved','now','now')`)
    .run(id, memberBykeyStationId, hash, seal(accountId, context));
  const row = await db.prepare("SELECT * FROM station_bindings WHERE id=?").get(id);
  assert.equal(envelopeKeyId(row.account_box), activeKeyId());
  assert.deepEqual(open(row.account_box, context), Buffer.from(accountId));
  assert.equal(String(row.account_box).includes(accountId), false);
  assert.equal(row.account_hash, hash);
  assert.equal(await lookupBindingLogin(accountId), null);
  assert.deepEqual(await memberBindings("a"), []);
  assert.deepEqual((await adminBindings(1, "all")).records, []);

  const visible = await submitBinding("a", "desk", "Visible_01");
  await reviewBinding(visible, true, "reviewer");
  assert.equal(await lookupBindingLogin("Visible_01"), "alice");
  assert.deepEqual((await memberBindings("a")).map(r => r.id), [visible]);
  for (const status of ["all", "approved"]) {
    assert.deepEqual((await adminBindings(1, status)).records.map(r => r.id), [visible]);
  }
});

function openUtf8(box, context) {
  const plain = open(box, context);
  try { return plain.toString("utf8"); } finally { plain.fill(0); }
}

test("验证绑定立即建立账号并加密保存密码，仅本人的账号视图返回账号和密码", async () => {
  const accountId = "Yu_Supplier-01";
  const password = "Pass \"word\\ 123";
  const id = await bindVerifiedAccount("a", "desk", accountId, password);
  const binding = await db.prepare("SELECT * FROM station_bindings WHERE id=?").get(id);
  assert.equal(binding.member_id, "a");
  assert.equal(binding.station_id, "desk");
  assert.equal(binding.status, "approved");
  assert.equal(binding.account_hash, apiHubAccountHash(accountId));
  assert.deepEqual(open(binding.account_box, JSON.stringify(["station-binding", id, "a", "desk"])), Buffer.from(accountId));
  const secret = await db.prepare("SELECT * FROM station_binding_secrets WHERE binding_id=?").get(id);
  assert.equal(envelopeKeyId(secret.password_box), activeKeyId());
  assert.equal(openUtf8(secret.password_box, JSON.stringify(["station-binding-password", id])), password);
  for (const row of [binding, secret, ...await db.prepare("SELECT * FROM inventory_seats").all(),
    ...await db.prepare("SELECT * FROM change_logs").all()]) {
    for (const [column, value] of Object.entries(row)) {
      const text = String(value).toLowerCase();
      assert.equal(text.includes(accountId.toLowerCase()), false, `${column} 包含明文账号`);
      assert.equal(text.includes(password.toLowerCase()), false, `${column} 包含明文密码`);
    }
  }

  const [seat] = await getAssignments("a", true);
  assert.equal(seat.stationId, "desk");
  assert.deepEqual(seat.credentials, { username: accountId, password });
  assert.equal("credentials" in (await getAssignments("a"))[0], false);
  assert.deepEqual(await getAssignments("b", true), []);

  const memberView = (await memberBindings("a")).find(r => r.id === id);
  const adminView = (await adminBindings(1, "approved")).records.find(r => r.id === id);
  assert.equal(memberView.accountId, accountId);
  assert.equal(adminView.accountId, accountId);
  for (const view of [memberView, adminView]) {
    assert.equal("password" in view, false);
    assert.equal("credentials" in view, false);
    assert.doesNotMatch(JSON.stringify(view), /Pass|word\\/);
  }
});

test("同一会员对同一号台重新验证只更新加密密码，不新增绑定或账号", async () => {
  const id = await bindVerifiedAccount("a", "desk", "Yu_Update", "first-password");
  const second = await bindVerifiedAccount("a", "desk", "yu_update", "second-password");
  assert.equal(second, id);
  assert.deepEqual(await db.prepare("SELECT id FROM station_bindings").all(), [{ id }]);
  assert.equal((await db.prepare("SELECT id FROM inventory_seats WHERE member_id='a'").all()).length, 1);
  assert.deepEqual(await db.prepare("SELECT binding_id FROM station_binding_secrets").all(), [{ binding_id: id }]);
  const secret = await db.prepare("SELECT password_box FROM station_binding_secrets WHERE binding_id=?").get(id);
  const context = JSON.stringify(["station-binding-password", id]);
  assert.equal(openUtf8(secret.password_box, context), "second-password");
  assert.deepEqual((await getAssignments("a", true))[0].credentials, { username: "Yu_Update", password: "second-password" });
});

test("待审申请通过验证绑定后转为已批准并保存密码", async () => {
  const id = await submitBinding("a", "desk", "Pending_01");
  assert.deepEqual(await db.prepare("SELECT binding_id FROM station_binding_secrets").all(), []);
  const verified = await bindVerifiedAccount("a", "desk", "Pending_01", "pending-secret");
  assert.equal(verified, id);
  const binding = await db.prepare("SELECT status, created_at, reviewed_at FROM station_bindings WHERE id=?").get(id);
  assert.equal(binding.status, "approved");
  assert.ok(binding.reviewed_at);
  assert.deepEqual((await getAssignments("a", true))[0].credentials, { username: "Pending_01", password: "pending-secret" });
});

test("验证绑定拒绝非法密码，也拒绝与其他会员或号台冲突的账号", async () => {
  for (const bad of ["", "p".repeat(257), "line\nbreak", "null\u0000byte", null, 42]) {
    await assert.rejects(bindVerifiedAccount("a", "desk", "Valid_01", bad), DataValidationError);
  }
  for (const bad of ["中文", "a b", "x".repeat(129), ""]) {
    await assert.rejects(bindVerifiedAccount("a", "desk", bad, "valid-pass"), DataValidationError);
  }
  assert.deepEqual(await db.prepare("SELECT id FROM station_bindings").all(), []);
  assert.deepEqual(await db.prepare("SELECT binding_id FROM station_binding_secrets").all(), []);
  assert.deepEqual(await getAssignments("a", true), []);

  await bindVerifiedAccount("a", "desk", "Shared_01", "secret-a");
  await assert.rejects(bindVerifiedAccount("b", "desk", "shared_01", "secret-b"), DataValidationError);
  await station("other", { codes: "OTHER-1" });
  await assert.rejects(bindVerifiedAccount("a", "other", "shared_01", "secret-a2"), DataValidationError);
  await bindVerifiedAccount("a", "other", "Second_02", "secret-a3");
  assert.equal(await bindVerifiedAccount("a", "other", "SECOND_02", "secret-a4"),
    (await db.prepare("SELECT id FROM station_bindings WHERE member_id='a' AND station_id='other'").get()).id);
  await assert.rejects(bindVerifiedAccount("b", "other", "Second_02", "secret-b2"), DataValidationError);
  await station("draft", { publication: "draft" });
  await assert.rejects(bindVerifiedAccount("a", "draft", "Draft_01", "secret-d"), DataValidationError);
  await assert.rejects(bindVerifiedAccount("missing", "desk", "Ghost_01", "secret-g"), DataValidationError);
  const seats = await db.prepare("SELECT member_id, claimed_station_id AS station FROM inventory_seats WHERE member_id IS NOT NULL ORDER BY member_id, claimed_station_id").all();
  assert.deepEqual(seats, [{ member_id: "a", station: "desk" }, { member_id: "a", station: "other" }]);
  const secrets = await db.prepare(`SELECT b.member_id AS member, b.station_id AS station FROM station_binding_secrets s
    JOIN station_bindings b ON b.id=s.binding_id ORDER BY b.member_id, b.station_id`).all();
  assert.deepEqual(secrets, [{ member: "a", station: "desk" }, { member: "a", station: "other" }]);
});

test("验证绑定已存在的手动批准绑定且无密码时，重新验证会补存密码", async () => {
  const id = await submitBinding("a", "desk", "Manual_01");
  await reviewBinding(id, true, "reviewer");
  const [before] = await getAssignments("a", true);
  assert.deepEqual(before.credentials, { username: "Manual_01" });
  await bindVerifiedAccount("a", "desk", "Manual_01", "saved-later");
  assert.deepEqual((await getAssignments("a", true))[0].credentials, { username: "Manual_01", password: "saved-later" });
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM inventory_seats WHERE member_id='a'").get()).n, 1);
});

test("已保存的损坏密码不会在账号视图中返回", async () => {
  const id = await bindVerifiedAccount("a", "desk", "Corrupt_01", "good-pass");
  await db.prepare("UPDATE station_binding_secrets SET password_box=? WHERE binding_id=?").run(Buffer.alloc(64, 7), id);
  assert.deepEqual((await getAssignments("a", true))[0].credentials, { username: "Corrupt_01" });
});
