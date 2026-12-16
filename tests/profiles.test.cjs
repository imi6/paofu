const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { getDatabase, DataValidationError } = require("../lib/db.ts");
const members = require("../lib/members.ts");
const auth = require("../lib/auth.ts");
const {
  getSettlementProfile, getSettlementImage, saveSettlementProfile, membersWithSettlementProfile, maxQrBytes,
} = require("../lib/settlement-profile.ts");
const { saveProfileAction } = require("../app/member-profile/actions.ts");
const { GET: image } = require("../app/member-profile/image/route.ts");
const { GET: exportCsv } = require("../app/admin/members/export/route.ts");
const { memberFilters, memberList, membersCsv } = require("../app/admin/members/member-list.ts");

const db = getDatabase();
assert.ok(db.memory);
const tronAddress = "TXLAQ63Xg1NAzckPwKHvzw7CSEmLMEqcdj";
const bscAddress = "0x" + "a1".repeat(20);
const binanceUid = "12345678901234567890";
const telegram = "3847518397";

beforeEach(() => {
  members.listMembers();
  db.exec("DELETE FROM members");
  db.prepare("INSERT INTO members (id, name, telegram_id, last_active_at) VALUES (?, ?, ?, ?)")
    .run("a", `Telegram ${telegram}`, telegram, "2026-03-12T08:30:00Z");
  db.prepare(`INSERT INTO members (id, name, local_login, password_salt, password_hash, last_active_at)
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
  assert.equal(getSettlementProfile("b").binanceUid, "");
  assert.deepEqual([...membersWithSettlementProfile()], ["a"]);
  await assert.rejects(saveSettlementProfile("a", form()), /已在其他页面更新/);
  assert.deepEqual(getSettlementProfile("a"), saved);
  await saveSettlementProfile("a", form({ revision: saved.revision }));
  assert.equal(membersWithSettlementProfile().size, 0);
});

test("拒绝格式错误、重复及多余字段", async () => {
  for (const invalid of [
    { binanceUid: "1.2" }, { binanceUid: "9".repeat(21) }, { bscAddress: "0x" + "a".repeat(64) },
    { tronAddress: tronAddress.slice(0, -1) + "k" }, { password: "unexpected" }, { memberId: "b" },
  ]) await assert.rejects(saveSettlementProfile("a", form(invalid)), DataValidationError);
  const duplicate = form();
  duplicate.append("binanceUid", binanceUid);
  await assert.rejects(saveSettlementProfile("a", duplicate), DataValidationError);
  assert.equal(membersWithSettlementProfile().size, 0);
});

test("PNG、JPEG 重新编码，不存附加数据；单独替换、保留、删除及旧 URL 失效", async () => {
  const png = await sample("png");
  const jpeg = await sample("jpeg");
  let saved = await saveSettlementProfile("a", form({ alipay: png, wechat: jpeg }));
  const old = saved.revision;
  const stored = getSettlementImage("a", "alipay", old);
  assert.equal(stored.type, "image/png");
  assert.equal(stored.bytes.includes("private-metadata"), false);
  assert.equal(getSettlementImage("b", "alipay", old), null);
  const empty = new File([], "undefined", { type: "application/octet-stream" });
  saved = await saveSettlementProfile("a", form({ revision: old, alipay: jpeg, wechat: empty }));
  assert.equal(getSettlementImage("a", "alipay", old), null);
  for (const channel of ["alipay", "wechat"]) assert.equal(getSettlementImage("a", channel, saved.revision).type, "image/jpeg");
  saved = await saveSettlementProfile("a", form({ revision: saved.revision, "remove-alipay": "1" }));
  assert.equal(saved.alipay, false);
  assert.equal(saved.wechat, true);
  await saveSettlementProfile("a", form({ revision: saved.revision, "remove-wechat": "1" }));
  assert.equal(membersWithSettlementProfile().size, 0);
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
  assert.deepEqual(getSettlementProfile("a"), previous);
});

test("保存及图片读取均重新鉴权，切号不覆盖，图片私有且无缓存", async (t) => {
  let owner = null;
  t.mock.method(members, "currentMember", async () => owner);
  t.mock.method(require("next/cache"), "revalidatePath", () => {});
  const data = form({ alipay: await sample("png") });
  const save = () => saveProfileAction("a", null, data);
  assert.equal((await save()).ok, false);
  owner = { id: "b" };
  assert.equal((await save()).ok, false);
  assert.equal(membersWithSettlementProfile().size, 0);
  owner = { id: "a" };
  assert.equal((await save()).ok, true);
  const url = `https://example.test/member-profile/image?channel=alipay&v=${getSettlementProfile("a").revision}&memberId=a`;
  for (const [member, status] of [[null, 401], [{ id: "b" }, 404], [{ id: "a" }, 200]]) {
    owner = member;
    const response = await image(new Request(url));
    assert.equal(response.status, status);
    assert.match(response.headers.get("cache-control"), /private, no-store/);
    if (status === 200) assert.equal(response.headers.get("content-type"), "image/png");
  }
});

test("会员筛选与 CSV 共用条件，鉴权、防公式且不包含完整 Telegram 或收款信息", async (t) => {
  await saveSettlementProfile("a", form({ binanceUid, bscAddress, tronAddress }));
  assert.deepEqual(memberList(memberFilters("EXAMPLE", "unbound", "empty")).rows.map((r) => r.id), ["b"]);
  const rows = memberList(memberFilters(telegram, "bound", "filled")).rows;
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
