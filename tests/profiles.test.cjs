const { db, resetDatabase } = require("./mysql-fixture.cjs");
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { DataValidationError } = require("../lib/db.ts");
const { open } = require("../lib/field-vault.cjs");
const members = require("../lib/members.ts");
const auth = require("../lib/auth.ts");
const {
  getSettlementProfile, getSettlementImage, saveSettlementProfile, membersWithSettlementProfile, maxQrBytes,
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
  const fields = { revision: "", binanceUid: "", bscAddress: "", tronAddress: "", ...values };
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

async function sample(format) {
  const input = sharp({ create: { width: 24, height: 24, channels: 3, background: "white" } });
  const bytes = await input.toFormat(format).toBuffer();
  return new File([bytes, "private-metadata"], `qr.${format}`, { type: `image/${format}` });
}

test("收款地址校验、版本冲突、按会员隔离和清空", async () => {
  const saved = await saveSettlementProfile("a", form({ binanceUid, bscAddress, tronAddress }));
  assert.deepEqual(saved, { revision: saved.revision, binanceUid, bscAddress, tronAddress, wechat: false, alipay: false });
  assert.equal((await getSettlementProfile("b")).binanceUid, "");
  assert.deepEqual([...(await membersWithSettlementProfile())], ["a"]);
  await assert.rejects(saveSettlementProfile("a", form()), /已在其他页面更新/);
  assert.deepEqual(await getSettlementProfile("a"), saved);
  await saveSettlementProfile("a", form({ revision: saved.revision }));
  assert.equal((await membersWithSettlementProfile()).size, 0);
  await assert.rejects(saveSettlementProfile("a", form({ revision: saved.revision, binanceUid })), /已在其他页面更新/);
});

function vaultRow(memberId) {
  return db.prepare("SELECT revision, details_box, alipay_box, wechat_box FROM settlement_vault WHERE member_id = ?").get(memberId);
}

test("MySQL 只保存收款密文，按约定的会员与字段上下文解密，更新不重写未替换的码", async () => {
  const details = { binanceUid, bscAddress, tronAddress };
  const saved = await saveSettlementProfile("a", form({ ...details, alipay: await sample("png"), wechat: await sample("jpeg") }));
  const row = await vaultRow("a");
  assert.equal(row.revision, saved.revision);
  const context = (field) => JSON.stringify(["settlement", "a", field]);
  const alipay = await getSettlementImage("a", "alipay", saved.revision);
  const wechat = await getSettlementImage("a", "wechat", saved.revision);
  for (const box of [row.details_box, row.alipay_box, row.wechat_box]) {
    assert.ok(Buffer.isBuffer(box));
    for (const secret of [binanceUid, bscAddress, tronAddress, alipay.bytes, wechat.bytes, "private-metadata"]) {
      assert.equal(box.includes(secret), false);
    }
  }
  assert.equal(open(row.details_box, context("details")).toString("utf8"), JSON.stringify(details));
  assert.ok(open(row.alipay_box, context("alipay")).equals(alipay.bytes));
  assert.ok(open(row.wechat_box, context("wechat")).equals(wechat.bytes));
  assert.equal(wechat.bytes.includes("private-metadata"), false);

  const updated = await saveSettlementProfile("a", form({ revision: saved.revision, ...details, "remove-alipay": "1" }));
  const next = await vaultRow("a");
  assert.equal(next.revision, updated.revision);
  assert.equal(next.alipay_box, null);
  assert.ok(next.wechat_box.equals(row.wechat_box));
  assert.ok(!next.details_box.equals(row.details_box));
  assert.equal(open(next.details_box, context("details")).toString("utf8"), JSON.stringify(details));
  assert.equal(await db.prepare("SELECT 1 FROM settlement_profiles LIMIT 1").get(), undefined);
});

test("跨会员或渠道复制密文、篡改收款数据均拒绝解密，不回落或覆盖损坏的资料", async () => {
  const a = await saveSettlementProfile("a", form({ binanceUid, alipay: await sample("png"), wechat: await sample("jpeg") }));
  const b = await saveSettlementProfile("b", form({ bscAddress }));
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
  await assert.rejects(saveSettlementProfile("a", form({ revision: a.revision, tronAddress })));
  assert.equal((await vaultRow("a")).revision, a.revision);
});

test("同一版本的并发新增、修改、清空只接受一次，删除会员级联清空", async () => {
  let revision = "";
  for (const alternatives of [[{ binanceUid }, { bscAddress }], [{ tronAddress }, { binanceUid }], [{}, { bscAddress }]]) {
    const results = await Promise.allSettled(alternatives.map((values) => saveSettlementProfile("a", form({ revision, ...values }))));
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
  await saveSettlementProfile("a", form({ revision, binanceUid }));
  await db.exec("DELETE FROM members WHERE id = 'a'");
  assert.equal((await membersWithSettlementProfile()).size, 0);
  await assert.rejects(saveSettlementProfile("a", form({ binanceUid })), DataValidationError);
});

test("拒绝格式错误、重复及多余字段", async () => {
  for (const invalid of [
    { binanceUid: "1.2" }, { binanceUid: "9".repeat(21) }, { bscAddress: "0x" + "a".repeat(64) },
    { tronAddress: tronAddress.slice(0, -1) + "k" }, { password: "unexpected" }, { memberId: "b" },
  ]) await assert.rejects(saveSettlementProfile("a", form(invalid)), DataValidationError);
  const duplicate = form();
  duplicate.append("binanceUid", binanceUid);
  await assert.rejects(saveSettlementProfile("a", duplicate), DataValidationError);
  assert.equal((await membersWithSettlementProfile()).size, 0);
});

test("PNG、JPEG 重新编码，不存附加数据；单独替换、保留、删除及旧 URL 失效", async () => {
  const png = await sample("png");
  const jpeg = await sample("jpeg");
  let saved = await saveSettlementProfile("a", form({ alipay: png, wechat: jpeg }));
  const old = saved.revision;
  const stored = await getSettlementImage("a", "alipay", old);
  assert.ok(Buffer.isBuffer(stored.bytes));
  assert.equal(stored.type, "image/png");
  assert.equal(stored.bytes.includes("private-metadata"), false);
  assert.equal(await getSettlementImage("b", "alipay", old), null);
  assert.equal(await getSettlementImage("A", "alipay", old), null);
  assert.equal(await getSettlementImage("a", "other", old), null);
  const empty = new File([], "undefined", { type: "application/octet-stream" });
  saved = await saveSettlementProfile("a", form({ revision: old, alipay: jpeg, wechat: empty }));
  assert.equal(await getSettlementImage("a", "alipay", old), null);
  for (const channel of ["alipay", "wechat"]) assert.equal((await getSettlementImage("a", channel, saved.revision)).type, "image/jpeg");
  saved = await saveSettlementProfile("a", form({ revision: saved.revision, "remove-alipay": "1" }));
  assert.equal(saved.alipay, false);
  assert.equal(saved.wechat, true);
  await saveSettlementProfile("a", form({ revision: saved.revision, "remove-wechat": "1" }));
  assert.equal((await membersWithSettlementProfile()).size, 0);
});

test("超限、冒充格式、损坏文件及删除冲突不应造成部分更新", async () => {
  const png = await sample("png");
  const previous = await saveSettlementProfile("a", form({ wechat: png, binanceUid }));
  for (const wechat of [
    new File([], "blank.png", { type: "image/png" }),
    new File([Buffer.alloc(maxQrBytes + 1)], "big.png", { type: "image/png" }),
    new File([png], "qr.jpg", { type: "image/jpeg" }),
    new File([png.slice(0, 20)], "qr.png", { type: "image/png" }),
    new File(["<svg/>"], "qr.png", { type: "image/png" }), "https://invalid.test/qr",
  ]) await assert.rejects(saveSettlementProfile("a", form({ revision: previous.revision, wechat })), DataValidationError);
  await assert.rejects(saveSettlementProfile("a", form({ revision: previous.revision, wechat: png, "remove-wechat": "1" })), /同时删除和替换/);
  assert.deepEqual(await getSettlementProfile("a"), previous);
});

test("保存及图片读取均重新鉴权，切号不覆盖，图片私有且无缓存", async (t) => {
  let owner = null;
  t.mock.method(members, "currentMember", async () => owner);
  t.mock.method(require("next/cache"), "revalidatePath", () => {});
  const data = form({ bscAddress, alipay: await sample("png") });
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

test("首次绑定只接受有效地址，未完成不能领号，不能覆盖切换后的会员或旧收款码", async (t) => {
  const { claimAction } = require("../app/claim/actions.ts");
  const { hasPayoutAddress } = require("../lib/settlement-profile.ts");
  const previous = await saveSettlementProfile("a", form({ binanceUid, wechat: await sample("png") }));
  assert.equal(hasPayoutAddress(previous), false);
  let owner = { id: "b" };
  t.mock.method(members, "currentMember", async () => owner);
  t.mock.method(require("next/cache"), "revalidatePath", () => {});
  const bind = (values, next = "/claim?station=desk-A") => bindAddressAction("a", next, null, form({revision: previous.revision, ...values}));
  assert.equal((await bind({ bscAddress })).ok, false);
  owner = { id: "a" };
  assert.match((await claimAction("desk-A", "a")).error, /收款地址/);
  for (const value of [{}, { binanceUid }, { bscAddress: "0x" + "0".repeat(40) }, { tronAddress: "T" + "1".repeat(33) }]) {
    assert.equal((await bind(value)).ok, false);
  }
  assert.deepEqual(await getSettlementProfile("a"), previous);
  await assert.rejects(bind({ tronAddress }), { message: "/claim?station=desk-A" });
  const saved = await getSettlementProfile("a");
  assert.ok(hasPayoutAddress(saved));
  assert.equal(saved.tronAddress, tronAddress);
  assert.equal(saved.binanceUid, binanceUid);
  assert.ok(await getSettlementImage("a", "wechat", saved.revision));
  assert.equal((await bind({ bscAddress })).ok, false);
  assert.equal((await saveProfileAction("a", null, form({revision: saved.revision, binanceUid}))).ok, false);
  assert.deepEqual(await getSettlementProfile("a"), saved);
  assert.equal((await saveProfileAction("a", null, form({revision: saved.revision, binanceUid, bscAddress}))).ok, true);
  assert.equal((await getSettlementProfile("a")).bscAddress, bscAddress);
});

test("BSC 单地址可绑定，伪造回跳目标回到个人中心", async (t) => {
  t.mock.method(members, "currentMember", async () => ({ id: "a" }));
  t.mock.method(require("next/cache"), "revalidatePath", () => {});
  await assert.rejects(bindAddressAction("a", "//other.test/", null, form({ bscAddress })), { message: "/me" });
  assert.equal((await getSettlementProfile("a")).bscAddress, bscAddress);
});

test("会员筛选与 CSV 共用条件，鉴权、防公式且不包含完整 Telegram 或收款信息", async (t) => {
  await saveSettlementProfile("a", form({ binanceUid, bscAddress, tronAddress }));
  assert.deepEqual((await memberList(memberFilters("EXAMPLE", "unbound", "empty"))).rows.map((r) => r.id), ["b"]);
  const rows = (await memberList(memberFilters(telegram, "bound", "filled"))).rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name.includes(telegram), false);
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
  for (const secret of [telegram, binanceUid, bscAddress, tronAddress, "Example"]) assert.equal(csv.includes(secret), false);
});
