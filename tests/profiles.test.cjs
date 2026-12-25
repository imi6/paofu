const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { DataValidationError } = require("../lib/db.ts");
const { open, seal } = require("../lib/field-vault.cjs");
const members = require("../lib/members.ts");
const auth = require("../lib/auth.ts");
const {
  getSettlementProfile, getSettlementImage, hasPayoutAddress, saveSettlementProfile, membersWithSettlementProfile, maxQrBytes,
} = require("../lib/settlement-profile.ts");
// The react-server test condition has no client router. Keep real redirect targets observable.
const navigation = require.resolve("next/navigation");
const originalNavigation = require.cache[navigation];
require.cache[navigation] = { loaded: true, exports: { redirect(url) { throw new Error(url); } } };
const { saveProfileAction, bindAddressAction } = require("../app/member-profile/actions.ts");
if (originalNavigation) require.cache[navigation] = originalNavigation;
else delete require.cache[navigation];
const { GET: image } = require("../app/member-profile/image/route.ts");
const { GET: exportCsv } = require("../app/admin/members/export/route.ts");
const { memberFilters, memberList, membersCsv } = require("../app/admin/members/member-list.ts");

const tronAddress = "TXLAQ63Xg1NAzckPwKHvzw7CSEmLMEqcdj";
const bscAddress = "0x" + "a1".repeat(20);
const binanceUid = "12345678901234567890";
const binanceUsername = "binance_fixture_user";
const okxId = "98765432109876543210";
const okxUsername = "fixture_" + "x".repeat(56);
const emptyDetails = { payoutMethod: "", binanceUid: "", binanceUsername: "", bscAddress: "", tronAddress: "", okxId: "", okxUsername: "" };
const telegram = "3847518397";

beforeEach(async () => {
  await resetDatabase();
  await db.prepare("INSERT INTO members (id, name, telegram_id, last_active_at) VALUES (?, ?, ?, ?)")
    .run("a", `Telegram ${telegram}`, telegram, "2026-03-12T08:30:00Z");
  await db.prepare(`INSERT INTO members (id, name, local_login, password_salt, password_hash, last_active_at)
    VALUES ('b', 'Example', 'example', 'test', 'test', '2026-02-01T08:30:00Z')`).run();
});

function form(values = {}) {
  const data = new FormData();
  // Only the old client always posted all three text inputs, even when blank.
  const legacy = Object.hasOwn(values, "payoutMethod") ? {} : { binanceUid: "", bscAddress: "", tronAddress: "" };
  const fields = { revision: "", ...legacy, ...values };
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

async function sample(format) {
  const input = sharp({ create: { width: 24, height: 24, channels: 3, background: "white" } });
  const bytes = await input.toFormat(format).toBuffer();
  return new File([bytes, "private-metadata"], `qr.${format}`, { type: `image/${format}` });
}

test("币安 ID 与用户名可同时保存地址；版本冲突和会员隔离", async () => {
  const saved = await saveSettlementProfile("a", form({ binanceUid, binanceUsername, bscAddress, tronAddress }));
  assert.deepEqual(saved, {
    ...emptyDetails, payoutMethod: "binance", binanceUid, binanceUsername, bscAddress, tronAddress, revision: saved.revision, wechat: false, alipay: false,
  });
  assert.deepEqual(await getSettlementProfile("b"), { ...emptyDetails, revision: "", wechat: false, alipay: false });
  assert.deepEqual([...(await membersWithSettlementProfile())], ["a"]);
  await assert.rejects(saveSettlementProfile("a", form({ binanceUid, binanceUsername })), /已在其他页面更新/);
  assert.deepEqual(await getSettlementProfile("a"), saved);
  for (const details of [{}, { bscAddress }, { tronAddress }, { bscAddress, tronAddress }]) {
    await assert.rejects(saveSettlementProfile("a", form({ revision: saved.revision, ...details })), DataValidationError);
  }
  assert.deepEqual(await getSettlementProfile("a"), saved);
  await saveSettlementProfile("a", form({ revision: saved.revision, binanceUid, binanceUsername }));
  await assert.rejects(saveSettlementProfile("a", form({ revision: saved.revision, binanceUid, binanceUsername })), /已在其他页面更新/);
});

function vaultRow(memberId) {
  return db.prepare("SELECT revision, details_box, alipay_box, wechat_box FROM settlement_vault WHERE member_id = ?").get(memberId);
}

function decryptedDetails(row) {
  const bytes = open(row.details_box, JSON.stringify(["settlement", "a", "details"]));
  return JSON.parse(bytes.toString("utf8"));
}

function assertNoPayoutSecrets(value) {
  for (const secret of [binanceUid, binanceUsername, bscAddress, tronAddress, okxId, okxUsername]) assert.equal(value.includes(secret), false);
}

async function assertStored(details, { wechat = false } = {}) {
  const row = await vaultRow("a");
  assert.ok(row?.revision);
  assert.ok(Buffer.isBuffer(row.details_box));
  assertNoPayoutSecrets(row.details_box);
  const expected = { ...emptyDetails, ...details };
  assert.deepEqual(decryptedDetails(row), expected);
  const profile = await getSettlementProfile("a");
  assert.deepEqual(profile, { ...expected, revision: row.revision, alipay: false, wechat });
  assert.equal(hasPayoutAddress(profile), true);
  assert.equal(await db.prepare("SELECT 1 FROM settlement_profiles LIMIT 1").get(), undefined);
  return profile;
}

test("MySQL 只保存收款密文，按约定的会员与字段上下文解密，更新不重写未替换的码", async () => {
  const details = { binanceUid, binanceUsername, bscAddress, tronAddress };
  const expected = { ...emptyDetails, payoutMethod: "binance", ...details };
  const saved = await saveSettlementProfile("a", form({ ...details, alipay: await sample("png"), wechat: await sample("jpeg") }));
  const row = await vaultRow("a");
  assert.equal(row.revision, saved.revision);
  const context = (field) => JSON.stringify(["settlement", "a", field]);
  const alipay = await getSettlementImage("a", "alipay", saved.revision);
  const wechat = await getSettlementImage("a", "wechat", saved.revision);
  for (const box of [row.details_box, row.alipay_box, row.wechat_box]) {
    assert.ok(Buffer.isBuffer(box));
    for (const secret of [binanceUid, binanceUsername, bscAddress, tronAddress, alipay.bytes, wechat.bytes, "private-metadata"]) {
      assert.equal(box.includes(secret), false);
    }
  }
  assert.deepEqual(decryptedDetails(row), expected);
  assert.ok(open(row.alipay_box, context("alipay")).equals(alipay.bytes));
  assert.ok(open(row.wechat_box, context("wechat")).equals(wechat.bytes));
  assert.equal(wechat.bytes.includes("private-metadata"), false);

  const updated = await saveSettlementProfile("a", form({ revision: saved.revision, ...details, "remove-alipay": "1" }));
  const next = await vaultRow("a");
  assert.equal(next.revision, updated.revision);
  assert.equal(next.alipay_box, null);
  assert.ok(next.wechat_box.equals(row.wechat_box));
  assert.ok(!next.details_box.equals(row.details_box));
  assert.deepEqual(decryptedDetails(next), expected);
  assert.equal(await db.prepare("SELECT 1 FROM settlement_profiles LIMIT 1").get(), undefined);
});

test("跨会员或渠道复制密文、篡改收款数据均拒绝解密，不回落或覆盖损坏的资料", async () => {
  const a = await saveSettlementProfile("a", form({ binanceUid, binanceUsername, alipay: await sample("png"), wechat: await sample("jpeg") }));
  const b = await saveSettlementProfile("b", form({ binanceUid: "42", binanceUsername, bscAddress }));
  const row = await vaultRow("a");
  await db.prepare("UPDATE settlement_vault SET details_box = ?, alipay_box = ? WHERE member_id = 'b'")
    .run(row.details_box, row.alipay_box);
  await assert.rejects(getSettlementProfile("b"));
  await assert.rejects(getSettlementImage("b", "alipay", b.revision));

  await db.prepare("UPDATE settlement_vault SET alipay_box = wechat_box WHERE member_id = 'a'").run();
  await assert.rejects(getSettlementImage("a", "alipay", a.revision));
  assert.equal((await getSettlementImage("a", "wechat", a.revision)).type, "image/jpeg");

  row.details_box[row.details_box.length - 1] ^= 1;
  row.wechat_box[row.wechat_box.length - 1] ^= 1;
  await db.prepare("UPDATE settlement_vault SET details_box = ?, wechat_box = ? WHERE member_id = 'a'")
    .run(row.details_box, row.wechat_box);
  await assert.rejects(getSettlementProfile("a"));
  await assert.rejects(getSettlementImage("a", "wechat", a.revision));
  await assert.rejects(saveSettlementProfile("a", form({ revision: a.revision, binanceUid, binanceUsername, tronAddress })));
  assert.equal((await vaultRow("a")).revision, a.revision);
});

test("同一版本的并发新增、修改、移除地址只接受一次，删除会员级联清空", async () => {
  let revision = "";
  for (const alternatives of [[{ binanceUid, binanceUsername }, { bscAddress }], [{ tronAddress }, { binanceUid, binanceUsername }], [{}, { bscAddress }]]) {
    const results = await Promise.allSettled(alternatives.map((values) => saveSettlementProfile("a", form({ revision, binanceUid, binanceUsername, ...values }))));
    const winners = results.filter((result) => result.status === "fulfilled");
    assert.equal(winners.length, 1);
    const { reason } = results.find((result) => result.status === "rejected");
    assert.ok(reason instanceof DataValidationError);
    assert.match(reason.message, /已在其他页面更新/);
    const saved = winners[0].value;
    assert.notEqual(saved.revision, revision);
    assert.deepEqual(await getSettlementProfile("a"), saved);
    revision = saved.revision;
  }
  await saveSettlementProfile("a", form({ revision, binanceUid, binanceUsername }));
  await db.exec("DELETE FROM members WHERE id = 'a'");
  assert.equal((await membersWithSettlementProfile()).size, 0);
  await assert.rejects(saveSettlementProfile("a", form({ binanceUid, binanceUsername })), DataValidationError);
});

test("旧表单拒绝格式错误、重复及多余字段", async () => {
  for (const invalid of [
    { binanceUid: "1.2" }, { binanceUid: "9".repeat(21) }, { bscAddress: "0x" + "a".repeat(64) },
    { tronAddress: tronAddress.slice(0, -1) + "k" }, { password: "unexpected" }, { memberId: "b" },
  ]) await assert.rejects(saveSettlementProfile("a", form({ binanceUid, binanceUsername, ...invalid })), DataValidationError);
  const duplicate = form();
  duplicate.append("binanceUid", binanceUid);
  await assert.rejects(saveSettlementProfile("a", duplicate), DataValidationError);
  assert.equal((await membersWithSettlementProfile()).size, 0);
});

test("PNG、JPEG 重新编码，不存附加数据；单独替换、保留、删除及旧 URL 失效", async () => {
  const png = await sample("png");
  const jpeg = await sample("jpeg");
  let saved = await saveSettlementProfile("a", form({ binanceUid, binanceUsername, alipay: png, wechat: jpeg }));
  const old = saved.revision;
  const stored = await getSettlementImage("a", "alipay", old);
  assert.ok(Buffer.isBuffer(stored.bytes));
  assert.equal(stored.type, "image/png");
  assert.equal(stored.bytes.includes("private-metadata"), false);
  assert.equal(await getSettlementImage("b", "alipay", old), null);
  assert.equal(await getSettlementImage("A", "alipay", old), null);
  assert.equal(await getSettlementImage("a", "other", old), null);
  const empty = new File([], "undefined", { type: "application/octet-stream" });
  saved = await saveSettlementProfile("a", form({ binanceUid, binanceUsername, revision: old, alipay: jpeg, wechat: empty }));
  assert.equal(await getSettlementImage("a", "alipay", old), null);
  for (const channel of ["alipay", "wechat"]) assert.equal((await getSettlementImage("a", channel, saved.revision)).type, "image/jpeg");
  saved = await saveSettlementProfile("a", form({ binanceUid, binanceUsername, revision: saved.revision, "remove-alipay": "1" }));
  assert.equal(saved.alipay, false);
  assert.equal(saved.wechat, true);
  saved = await saveSettlementProfile("a", form({ binanceUid, binanceUsername, revision: saved.revision, "remove-wechat": "1" }));
  assert.equal(saved.wechat, false);
  assert.equal(saved.binanceUid, binanceUid);
});

test("超限、冒充格式、损坏文件及删除冲突不应造成部分更新", async () => {
  const png = await sample("png");
  const previous = await saveSettlementProfile("a", form({ wechat: png, binanceUid, binanceUsername }));
  for (const wechat of [
    new File([], "blank.png", { type: "image/png" }),
    new File([Buffer.alloc(maxQrBytes + 1)], "big.png", { type: "image/png" }),
    new File([png], "qr.jpg", { type: "image/jpeg" }),
    new File([png.slice(0, 20)], "qr.png", { type: "image/png" }),
    new File(["<svg/>"], "qr.png", { type: "image/png" }), "https://invalid.test/qr",
  ]) await assert.rejects(saveSettlementProfile("a", form({ binanceUid, binanceUsername, revision: previous.revision, wechat })), DataValidationError);
  await assert.rejects(saveSettlementProfile("a", form({ binanceUid, binanceUsername, revision: previous.revision, wechat: png, "remove-wechat": "1" })), /同时删除和替换/);
  assert.deepEqual(await getSettlementProfile("a"), previous);
});

test("保存及图片读取均重新鉴权，切号不覆盖，图片私有且无缓存", async (t) => {
  let owner = null;
  t.mock.method(members, "currentMember", async () => owner);
  t.mock.method(require("next/cache"), "revalidatePath", () => {});
  const data = form({ binanceUid, binanceUsername, bscAddress, alipay: await sample("png") });
  const save = () => saveProfileAction("a", null, data);
  assert.equal((await save()).ok, false);
  owner = { id: "b" };
  assert.equal((await save()).ok, false);
  assert.equal((await membersWithSettlementProfile()).size, 0);
  owner = { id: "a" };
  assert.equal((await save()).ok, true);
  const url = `https://example.test/member-profile/image?channel=alipay&v=${(await getSettlementProfile("a")).revision}&memberId=a`;
  for (const [member, status] of [[null, 401], [{ id: "b" }, 404], [{ id: "a" }, 200]]) {
    owner = member;
    const response = await image(new Request(url));
    assert.equal(response.status, status);
    assert.match(response.headers.get("cache-control"), /private, no-store/);
    if (status === 200) assert.equal(response.headers.get("content-type"), "image/png");
  }
});

const wallet = { payoutMethod: "wallet", bscAddress };
const binance = { payoutMethod: "binance", binanceUid, binanceUsername };
const okx = { payoutMethod: "okx", okxId };
const invalidIds = ["", " ", "0", "01", "-1", "+1", "1.2", "1e3", "12a", "１２３", "9".repeat(21)];
const invalidLegacy = [
  {}, { binanceUid }, { bscAddress }, { tronAddress }, { bscAddress, tronAddress },
  ...invalidIds.map(binanceUid => ({ binanceUid, binanceUsername })),
  { bscAddress: "0x" + "0".repeat(40) }, { tronAddress: "T" + "1".repeat(33) },
];
const invalidMethods = [
  { ...emptyDetails, payoutMethod: "other", binanceUid }, { payoutMethod: "wallet" }, { payoutMethod: "binance" },
  { payoutMethod: "okx" }, { payoutMethod: "okx", okxUsername },
  { payoutMethod: "wallet", bscAddress: "0x" + "0".repeat(40) },
  { payoutMethod: "wallet", tronAddress: "T" + "1".repeat(33) },
  { ...wallet, tronAddress: tronAddress.slice(0, -1) + "k" }, { ...wallet, bscAddress: "0x", tronAddress },
  ...invalidIds.flatMap(id => [{ ...binance, binanceUid: id }, { ...okx, okxId: id, okxUsername }]),
];

test("按当前收款方式放行；币安 UID 和用户名都必填", () => {
  for (const values of [
    { binanceUid: "1", binanceUsername }, { binanceUid, binanceUsername }, { binanceUid, binanceUsername, bscAddress }, { binanceUid, binanceUsername, tronAddress },
    wallet, { payoutMethod: "wallet", tronAddress }, { ...wallet, tronAddress }, binance, okx, { ...okx, okxUsername },
  ]) assert.equal(hasPayoutAddress(values), true, JSON.stringify(values));
  for (const values of [
    ...invalidLegacy, ...invalidMethods, { wechat: true }, { alipay: true }, { okxId },
    { binanceUid, binanceUsername: "" }, { binanceUid, binanceUsername: "a b" }, { binanceUid, binanceUsername: "x".repeat(65) },
    { payoutMethod: "wallet", binanceUid }, { payoutMethod: "okx", binanceUid }, { payoutMethod: "binance", binanceUid, okxId },
  ]) assert.equal(hasPayoutAddress(values), false, JSON.stringify(values));
});

test("新表单拒绝缺项、非法值、非空跨方式字段和重复字段，不创建记录", async () => {
  for (const values of [
    ...invalidMethods, { ...emptyDetails, binanceUid, binanceUsername }, { okxId }, { binanceUid, binanceUsername, okxId }, { ...okx, memberId: "b" },
    { ...wallet, tronAddress },
    { ...wallet, binanceUid }, { ...wallet, okxId }, { ...wallet, okxUsername },
    { ...binance, bscAddress }, { ...binance, tronAddress }, { ...binance, okxId }, { ...binance, okxUsername },
    { ...okx, binanceUid }, { ...okx, bscAddress }, { ...okx, tronAddress },
    ...[okxUsername + "x", "a b", "a\tb", "a\u0000b", "a\u007fb"].map(okxUsername => ({ ...okx, okxUsername })),
    ...["", "a b", "a\tb", "a\u0000b", "x".repeat(65)].map(binanceUsername => ({ ...binance, binanceUsername })),
  ]) await assert.rejects(saveSettlementProfile("a", form(values)), DataValidationError, JSON.stringify(values));
  const missing = form(okx);
  missing.delete("revision");
  await assert.rejects(saveSettlementProfile("a", missing), DataValidationError);
  for (const values of [{ ...wallet, tronAddress }, binance, { revision: "", ...okx, okxUsername }]) {
    for (const key of Object.keys(values)) {
      const duplicate = form(values);
      duplicate.append(key, duplicate.get(key));
      await assert.rejects(saveSettlementProfile("a", duplicate), DataValidationError, key);
    }
  }
  assert.equal((await membersWithSettlementProfile()).size, 0);
});

function mockOwner(t) {
  t.mock.method(members, "currentMember", async () => ({ id: "a" }));
  t.mock.method(require("next/cache"), "revalidatePath", () => {});
}

for (const [name, values, expected = values] of [
  ["币安 UID 与用户名", binance],
  ["冷钱包仅 BSC", wallet],
  ["冷钱包仅 Tron，其余字段显式留空", { ...emptyDetails, payoutMethod: "wallet", tronAddress }],
  ["币安 ID", binance],
  ["欧易只填 ID", okx],
  ["欧易 ID 和去除首尾空白后 64 字符的用户名", { ...okx, okxUsername: `  ${okxUsername}  ` }, { ...okx, okxUsername }],
]) {
  test(`首次绑定${name}，回跳原目标并仅写入七项收款密文`, async (t) => {
    mockOwner(t);
    const next = values.payoutMethod === "okx" ? "/bills" : "/claim?station=desk-A";
    await assert.rejects(bindAddressAction("a", next, null, form(values)), { message: next });
    await assertStored(expected);
  });
}

test("首次绑定拒绝无效、混填及包含收款码操作的表单，不创建收款记录", async (t) => {
  mockOwner(t);
  const qr = await sample("png");
  for (const values of [
    ...invalidLegacy, { binanceUid: "01", binanceUsername, bscAddress }, { binanceUid, binanceUsername, bscAddress: "0x" }, { wechat: qr }, { alipay: qr },
    { ...binance, bscAddress }, { payoutMethod: "okx", okxUsername }, { ...okx, okxUsername: "a b" },
    { ...wallet, wechat: qr }, { ...okx, alipay: qr }, { ...binance, "remove-alipay": "1" },
  ]) {
    const result = await bindAddressAction("a", "/me", null, form(values));
    assert.equal(result.ok, false, JSON.stringify(values));
    assertNoPayoutSecrets(JSON.stringify(result));
    assert.equal(await vaultRow("a"), undefined);
  }
});

test("编辑切换仅保留当前收款方式，保留收款码；混填不写入，操作结果不回显详情", async (t) => {
  mockOwner(t);
  let previous = await saveSettlementProfile("a", form({ binanceUid, binanceUsername, bscAddress, tronAddress, wechat: await sample("png") }));
  const originalQr = (await vaultRow("a")).wechat_box;
  const edit = values => saveProfileAction("a", null, form({ revision: previous.revision, ...values }));
  const rejected = await edit({ ...okx, okxUsername, binanceUid });
  assert.equal(rejected.ok, false);
  assertNoPayoutSecrets(JSON.stringify(rejected));
  assert.deepEqual(await getSettlementProfile("a"), previous);
  const bothChains = await edit({ ...wallet, tronAddress });
  assert.equal(bothChains.ok, false);
  assert.match(bothChains.message, /只能选择一个链/);
  assert.deepEqual(await getSettlementProfile("a"), previous);
  for (const values of [
    { ...okx, okxUsername }, { ...emptyDetails, payoutMethod: "wallet", tronAddress }, { ...emptyDetails, payoutMethod: "binance", binanceUid: "1", binanceUsername },
    { ...okx, okxId: "1", okxUsername: "x" }, { ...okx, okxUsername: "" },
  ]) {
    const result = await edit(values);
    assert.equal(result.ok, true, result.message);
    assertNoPayoutSecrets(JSON.stringify(result));
    const saved = await assertStored(values, { wechat: true });
    assert.notEqual(saved.revision, previous.revision);
    previous = saved;
  }
  assert.deepEqual((await vaultRow("a")).wechat_box, originalQr);
});

async function legacyProfile(values) {
  const details = { binanceUid: "", bscAddress: "", tronAddress: "", ...values };
  const oldDetails = seal(JSON.stringify(details), JSON.stringify(["settlement", "a", "details"]));
  const oldQr = seal(Buffer.from(await (await sample("png")).arrayBuffer()), JSON.stringify(["settlement", "a", "wechat"]));
  await db.prepare("INSERT INTO settlement_vault (member_id,revision,details_box,wechat_box) VALUES ('a','legacy',?,?)")
    .run(oldDetails, oldQr);
  return getSettlementProfile("a");
}

test("旧密文只有币安 ID 时仍可读取，但需补用户名后才能领号", async (t) => {
  const { claimAction } = require("../app/claim/actions.ts");
  mockOwner(t);
  t.mock.method(require("../lib/inventory.ts"), "claimSeat", async () => ({ code: "fixture-seat" }));
  const previous = await legacyProfile({ binanceUid });
  assert.deepEqual(previous, { ...emptyDetails, payoutMethod: "binance", binanceUid, revision: "legacy", alipay: false, wechat: true });
  assert.equal(hasPayoutAddress(previous), false);
  assert.deepEqual(await claimAction("desk-A", "a"), { error: "请先在个人中心绑定收款方式。" });
  await assert.rejects(bindAddressAction("a", "/me", null, form({ revision: previous.revision, ...binance })), { message: "/me" });
  const saved = await getSettlementProfile("a");
  assert.equal(saved.binanceUsername, binanceUsername);
  assert.equal(hasPayoutAddress(saved), true);
  assert.deepEqual(await claimAction("desk-A", "a"), { code: "fixture-seat" });
});

test("编辑旧币安资料保留未提交的地址，只清空旧表单显式移除的地址", async () => {
  const old = await legacyProfile({ binanceUid, bscAddress, tronAddress });
  const updated = await saveSettlementProfile("a", form({ ...binance, revision: old.revision }));
  assert.equal(updated.bscAddress, bscAddress);
  assert.equal(updated.tronAddress, tronAddress);
  const partial = form({ revision: updated.revision, binanceUid, binanceUsername, tronAddress: "" });
  partial.delete("bscAddress");
  const saved = await saveSettlementProfile("a", partial);
  assert.equal(saved.bscAddress, bscAddress);
  assert.equal(saved.tronAddress, "");
});

test("旧地址不会自动绑定；主动确认冷钱包后可领号，保留原收款码", async (t) => {
  const { claimAction } = require("../app/claim/actions.ts");
  mockOwner(t);
  const claim = t.mock.method(require("../lib/inventory.ts"), "claimSeat", async () => ({ code: "fixture-seat" }));
  const previous = await legacyProfile({ bscAddress });
  assert.equal(previous.payoutMethod, "");
  assert.equal(previous.bscAddress, bscAddress);
  assert.deepEqual(await claimAction("desk-A", "a"), { error: "请先在个人中心绑定收款方式。" });
  assert.equal(claim.mock.callCount(), 0);
  const next = "/claim?station=desk-A";
  await assert.rejects(bindAddressAction("a", next, null, form({ revision: previous.revision, ...wallet })), { message: next });
  const saved = await assertStored(wallet, { wechat: true });
  assert.ok(await getSettlementImage("a", "wechat", saved.revision));
  assert.deepEqual(await claimAction("desk-A", "a"), { code: "fixture-seat" });
  assert.equal((await bindAddressAction("a", next, null, form({ revision: saved.revision, ...okx }))).ok, false);
  assert.deepEqual(await getSettlementProfile("a"), saved);
});

test("会员先查 APIHub，立即绑定引用本人本次验证的账号和密码", async (t) => {
  const { bindingAction } = require("../app/claim/binding-actions.ts");
  const api = require("../lib/apihub-knife.ts");
  const snapshots = require("../lib/external-snapshots.ts");
  mockOwner(t);
  t.mock.method(require("../lib/i18n-server.ts"), "getI18n", async () => require("../lib/i18n.ts").i18n("zh-CN"));
  t.mock.method(require("../lib/request-admin-path.ts"), "getRequestAdminPath", async () => "/admin");
  const read = t.mock.method(api, "readApiHubKnife", async () => ({
    username: "fixture-account", totalUsd: "12.3400", settledUsd: "2.0000", unsettledUsd: "10.3400",
    entryCount: 3, fetchedAt: new Date().toISOString(),
  }));
  const save = t.mock.method(snapshots, "saveSnapshot", async () => {});
  const submit = t.mock.method(require("../lib/station-bindings.ts"), "bindVerifiedAccount", async () => "new-id");
  const data = new FormData();
  data.set("action", "query");
  data.set("accountId", "fixture-account");
  data.set("password", "fixture-pass word");
  assert.deepEqual(await bindingAction("a", data), { error: "请先在个人中心绑定收款方式。" });
  assert.equal(read.mock.callCount(), 0);
  await saveSettlementProfile("a", form(okx));
  read.mock.mockImplementationOnce(async () => { throw new api.ApiHubKnifeError("auth"); });
  assert.deepEqual(await bindingAction("a", data), { error: "APIHub 账号或密码不正确。" });
  assert.equal(save.mock.callCount(), 0);
  const result = await bindingAction("a", data);
  assert.equal(result.ok, true);
  assert.equal(result.summary.masked, "fi***nt");
  assert.equal(result.summary.unsettledUsd, "10.3400");
  assert.doesNotMatch(JSON.stringify(result), /fixture-pass|fixture-account/);
  assert.deepEqual(save.mock.calls[0].arguments, ["a", result.summary]);
  assert.deepEqual(read.mock.calls[1].arguments.slice(0, 2), ["fixture-account", "fixture-pass word"]);
  assert.equal(read.mock.calls[1].arguments.length, 5);
  assert.equal(typeof read.mock.calls[1].arguments[4].read, "function");
  assert.equal(typeof read.mock.calls[1].arguments[4].write, "function");
  assert.equal(submit.mock.callCount(), 0);
  const binding = new FormData();
  binding.set("action", "submit");
  binding.set("stationId", "desk-A");
  assert.ok((await bindingAction("a", binding)).error);
  binding.set("proof", result.proof);
  binding.set("password", "must not be accepted");
  assert.ok((await bindingAction("a", binding)).error);
  binding.delete("password");
  assert.ok((await bindingAction("b", binding)).error);
  assert.equal(submit.mock.callCount(), 0);
  assert.deepEqual(await bindingAction("a", binding), { ok: true });
  assert.deepEqual(submit.mock.calls[0].arguments, ["a", "desk-A", "fixture-account", "fixture-pass word"]);
  submit.mock.mockImplementationOnce(async () => { throw new (require("../lib/db.ts").DataValidationError)("duplicate"); });
  assert.ok((await bindingAction("a", binding)).error);
  assert.equal(read.mock.callCount(), 2);
  save.mock.mockImplementationOnce(async () => { throw Error("private failure"); });
  const fresh = await bindingAction("a", data);
  assert.equal(fresh.summary.unsettledUsd, "10.3400");
  assert.ok(fresh.warning && !fresh.warning.includes("private"));
  assert.equal(submit.mock.callCount(), 2);
});

test("旧表单补填币安 UID 和用户名时保留旧地址和收款码", async (t) => {
  const previous = await legacyProfile({ bscAddress });
  assert.equal(hasPayoutAddress(previous), false);
  let owner = { id: "b" };
  t.mock.method(members, "currentMember", async () => owner);
  t.mock.method(require("next/cache"), "revalidatePath", () => {});
  const bind = (values) => bindAddressAction("a", "/claim?station=desk-A", null, form({ revision: previous.revision, ...values }));
  assert.equal((await bind({ binanceUid })).ok, false);
  owner = { id: "a" };
  assert.equal((await bind({ binanceUid, binanceUsername, "remove-wechat": "1" })).ok, false);
  assert.deepEqual(await getSettlementProfile("a"), previous);
  assert.equal((await bind({ tronAddress })).ok, false);
  await assert.rejects(bind({ binanceUid, binanceUsername, bscAddress, tronAddress }), { message: "/claim?station=desk-A" });
  const saved = await getSettlementProfile("a");
  assert.ok(hasPayoutAddress(saved));
  assert.equal(saved.tronAddress, tronAddress);
  assert.equal(saved.binanceUid, binanceUid);
  assert.equal(saved.bscAddress, previous.bscAddress);
  assert.ok(await getSettlementImage("a", "wechat", saved.revision));
  assert.equal((await bind({ bscAddress })).ok, false);
  assert.equal((await saveProfileAction("a", null, form({ revision: saved.revision, bscAddress, tronAddress }))).ok, false);
  assert.deepEqual(await getSettlementProfile("a"), saved);
  assert.equal((await saveProfileAction("a", null, form({ revision: saved.revision, binanceUid, binanceUsername }))).ok, true);
  const updated = await getSettlementProfile("a");
  assert.equal(updated.binanceUid, binanceUid);
  assert.equal(updated.binanceUsername, binanceUsername);
  assert.equal(updated.tronAddress, "");
  assert.equal(updated.wechat, true);
  assert.equal((await saveProfileAction("a", null, form({ revision: updated.revision, binanceUid, binanceUsername, bscAddress }))).ok, true);
  assert.equal((await getSettlementProfile("a")).bscAddress, bscAddress);
});

test("币安 UID、用户名与 BSC 地址可同时绑定，伪造回跳目标回到个人中心", async (t) => {
  mockOwner(t);
  await assert.rejects(bindAddressAction("a", "//other.test/", null, form({ binanceUid, binanceUsername, bscAddress })), { message: "/me" });
  assert.equal((await getSettlementProfile("a")).bscAddress, bscAddress);
});

test("会员筛选与 CSV 共用条件，鉴权、防公式且不包含完整 Telegram 或收款信息", async (t) => {
  const saved = await saveSettlementProfile("a", form({ binanceUid, binanceUsername, bscAddress, tronAddress }));
  assert.deepEqual((await memberList(memberFilters("EXAMPLE", "unbound", "empty"))).rows.map((r) => r.id), ["b"]);
  const rows = (await memberList(memberFilters(telegram, "bound", "filled"))).rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name.includes(telegram), false);
  assertNoPayoutSecrets(JSON.stringify(rows));
  for (const symbol of ["=", "+", "-", "@", "＝"]) {
    const csv = membersCsv([{ ...rows[0], name: `\t ${symbol}X,"Y"\n` }]);
    assert.ok(csv.includes(`"'  ${symbol}X,""Y"" "`));
  }
  let admin = false;
  t.mock.method(auth, "hasAdminSession", async () => admin);
  const download = () => exportCsv(new Request("https://example.test/manage/members/export?binding=bound&profile=filled"));
  assert.equal((await download()).status, 401);
  admin = true;
  const response = await download();
  assert.match(response.headers.get("cache-control"), /private, no-store/);
  const csv = await response.text();
  assert.match(csv, /已绑定/);
  for (const secret of [telegram, "Example"]) assert.equal(csv.includes(secret), false);
  assertNoPayoutSecrets(csv);
  await saveSettlementProfile("a", form({ revision: saved.revision, ...okx, okxUsername }));
  const updated = (await memberList(memberFilters(telegram, "bound", "filled"))).rows;
  assert.deepEqual(updated, rows);
  assert.equal(await (await download()).text(), csv);
});
