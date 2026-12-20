import "server-only";
import { randomUUID } from "node:crypto";
import { memberBykeyStationId } from "./binding-types";
import { DataValidationError, getDatabase } from "./db";
import { fingerprint, seal } from "./field-vault.cjs";

const passwordContext = (id: string) => JSON.stringify(["station-binding-password", id]);
const accountContext = (id: string, memberId: string) =>
  JSON.stringify(["station-binding", id, memberId, memberBykeyStationId]);
const accountIndex = (memberId: string, username: string) =>
  fingerprint("member-bykey-account", `${memberId}:${username.toLowerCase()}`);

function validText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max && !/\p{Cc}/u.test(value);
}

// Store one encrypted Liangxu account per member under a reserved station ID.
// All normal binding lists and #alias login exclude this reserved row.
export async function saveMemberBykeyCredentials(memberId: string, username: string, password: string): Promise<string> {
  if (!validText(memberId, 128) || /\s/.test(memberId)) throw new DataValidationError("绑定申请无效或已处理，请刷新后重试。");
  if (!validText(username, 128) || /\s/.test(username)) throw new DataValidationError("请填写有效的量序账号。");
  if (!validText(password, 256)) throw new DataValidationError("请填写有效的量序密码。");
  const db = getDatabase();
  return db.transaction(async () => {
    if (!await db.prepare("SELECT id FROM members WHERE id=? FOR UPDATE").get(memberId)) {
      throw new DataValidationError("登录信息有变化，请刷新页面并确认当前会员。");
    }
    const existing = await db.prepare(`SELECT id FROM station_bindings
      WHERE member_id=? AND station_id=? AND status<>'rejected' FOR UPDATE`)
      .get<{ id: string }>(memberId, memberBykeyStationId);
    const id = existing?.id ?? randomUUID();
    const now = new Date().toISOString();
    const hash = accountIndex(memberId, username);
    const accountBox = seal(username, accountContext(id, memberId));
    const passwordBox = seal(password, passwordContext(id));
    if (existing) {
      await db.prepare(`UPDATE station_bindings SET station_name=?, account_hash=?, account_box=?,
        status='approved', reviewed_at=? WHERE id=?`).run("量序云", hash, accountBox, now, id);
      await db.prepare(`INSERT INTO station_binding_secrets (binding_id,password_box) VALUES (?,?)
        ON DUPLICATE KEY UPDATE password_box=VALUES(password_box)`).run(id, passwordBox);
    } else {
      await db.prepare(`INSERT INTO station_bindings
        (id,member_id,station_id,station_name,account_hash,account_box,status,created_at,reviewed_at)
        VALUES (?,?,?,?,?,?,'approved',?,?)`)
        .run(id, memberId, memberBykeyStationId, "量序云", hash, accountBox, now, now);
      await db.prepare("INSERT INTO station_binding_secrets (binding_id,password_box) VALUES (?,?)")
        .run(id, passwordBox);
    }
    return id;
  });
}
