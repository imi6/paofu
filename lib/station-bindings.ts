import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import type { AdminBinding, BindingStatus, BindingView } from "./binding-types";
import { memberBykeyStationId } from "./binding-types";
import { DataValidationError, getDatabase } from "./db";
import { fingerprint, open, seal } from "./field-vault.cjs";

const invalid = "绑定申请无效或已处理，请刷新后重试。";
const duplicate = "已有绑定或待处理申请，请核对后再试。";
const accountPattern = /^[A-Za-z0-9_-]{1,128}$/;
const accountIndex = (value: string) => fingerprint("station-binding:apihub", value.toLowerCase());
const passwordContext = (id: string) => JSON.stringify(["station-binding-password", id]);
const context = (id: string, memberId: string, stationId: string) => JSON.stringify(["station-binding", id, memberId, stationId]);

function checkId(id: string) {
  if (typeof id !== "string" || !id || id.length > 128 || /[\s\0]/.test(id)) throw new DataValidationError(invalid);
}

function checkConflict(error: unknown): never {
  if ((error as { code?: string })?.code === "ER_DUP_ENTRY") throw new DataValidationError(duplicate);
  throw error;
}

async function lockTarget(memberId: string, stationId: string) {
  const db = getDatabase();
  if (!await db.prepare("SELECT id FROM members WHERE id=? FOR UPDATE").get(memberId)) throw new DataValidationError(invalid);
  const station = await db.prepare("SELECT name FROM stations WHERE id=? AND publication_status='published' FOR UPDATE")
    .get<{ name: string }>(stationId);
  if (!station) throw new DataValidationError(invalid);
  return station;
}

// An account and its password are accepted for administrator review. Passwords are sealed separately.
export async function submitBinding(memberId: string, stationId: string, accountId: string, password: string): Promise<string> {
  checkId(memberId);
  checkId(stationId);
  if (typeof accountId !== "string" || !accountPattern.test(accountId) || !/[a-z0-9]/i.test(accountId) ||
      /^(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA[A-Z0-9]{16})/i.test(accountId)) {
    throw new DataValidationError("请填写有效的 APIHub 账号。");
  }
  if (typeof password !== "string" || !password || password.length > 256 || /\p{Cc}/u.test(password)) {
    throw new DataValidationError("请填写有效的 APIHub 密码。");
  }
  const id = randomUUID();
  const hash = accountIndex(accountId);
  const box = seal(accountId, context(id, memberId, stationId));
  const passwordBox = seal(password, passwordContext(id));
  const db = getDatabase();
  return db.transaction(async () => {
    const station = await lockTarget(memberId, stationId);
    if (await db.prepare("SELECT 1 FROM station_bindings WHERE account_hash=? AND approved=1").get(hash)) {
      throw new DataValidationError(duplicate);
    }
    try {
      await db.prepare(`INSERT INTO station_bindings
        (id,member_id,station_id,station_name,account_hash,account_box,created_at) VALUES (?,?,?,?,?,?,?)`)
        .run(id, memberId, stationId, station.name, hash, box, new Date().toISOString());
      await db.prepare("INSERT INTO station_binding_secrets (binding_id,password_box) VALUES (?,?)")
        .run(id, passwordBox);
    } catch (error) { checkConflict(error); }
    return id;
  });
}

type Row = Omit<AdminBinding, "masked" | "accountId" | "password" | "memberName"> & { box: Buffer; passwordBox?: Buffer | null };
const columns = `b.id, b.member_id AS memberId, b.station_id AS stationId, b.station_name AS stationName,
  b.status, b.created_at AS createdAt, b.reviewed_at AS reviewedAt, b.account_box AS box, s.password_box AS passwordBox`;

function openText(box: Buffer, contextValue: string) {
  const bytes = open(box, contextValue);
  try { return bytes.toString("utf8"); } finally { bytes.fill(0); }
}

function identifier(row: Row) {
  return openText(row.box, context(row.id, row.memberId, row.stationId));
}

export async function cancelBinding(memberId: string, id: string) {
  checkId(memberId);
  checkId(id);
  const result = await getDatabase().prepare("DELETE FROM station_bindings WHERE id=? AND member_id=? AND status='pending'")
    .run(id, memberId);
  if (!result.changes) throw new DataValidationError(invalid);
}

export async function reviewBinding(id: string, approve: boolean, actor: string) {
  checkId(id);
  if (typeof approve !== "boolean" || !actor?.trim()) throw new DataValidationError(invalid);
  const db = getDatabase();
  for (let attempt = 0; ; attempt++) {
    try {
      await db.transaction(async () => {
        const row = await db.prepare(`SELECT member_id AS memberId, station_id AS stationId, station_name AS stationName
          FROM station_bindings WHERE id=? AND status='pending'`).get<Pick<AdminBinding, "memberId" | "stationId" | "stationName">>(id);
        if (!row) throw new DataValidationError(invalid);
        const { memberId, stationId } = row;
        const station = approve ? await lockTarget(memberId, stationId) : null;
        const now = new Date().toISOString();
        const status = approve ? "approved" : "rejected";
        try {
          const changed = await db.prepare(`UPDATE station_bindings SET status=?,reviewed_at=?
            WHERE id=? AND member_id=? AND station_id=? AND status='pending'`)
            .run(status, now, id, memberId, stationId);
          if (changed.changes !== 1) throw new DataValidationError(invalid);
          // Serialize with ordinary claims. Do not consume or replace an available seat.
          if (station && !await db.prepare(`SELECT 1 FROM inventory_seats WHERE member_id=? AND claimed_station_id=? FOR UPDATE`)
            .get(memberId, stationId)) {
            await db.prepare(`INSERT INTO inventory_seats (code,added_at,member_id,claimed_station_id,claimed_station_name,claimed_at)
              VALUES (?,?,?,?,?,?)`).run(`LINK-${randomBytes(12).toString("hex")}`, now, memberId, stationId, station.name, now);
          }
        } catch (error) { checkConflict(error); }
        await db.prepare(`INSERT INTO change_logs (station_id,station_name,\`action\`,actor,changes_json,created_at)
          VALUES (?,?,?,?,?,?)`).run(station ? stationId : null, row.stationName, approve ? "批准账号绑定" : "拒绝账号绑定",
          actor.trim(), JSON.stringify({ binding: { oldValue: "pending", newValue: status } }), now);
      });
      return;
    } catch (error) {
      if ((error as { code?: string })?.code !== "ER_LOCK_DEADLOCK" || attempt >= 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 5 * (attempt + 1)));
    }
  }
}

function memberView(row: Row, account: string): BindingView {
  const { id, stationId, stationName, status, createdAt, reviewedAt } = row;
  const masked = account.length < 5 ? "***" : `${account.slice(0, 2)}***${account.slice(-2)}`;
  return { id, stationId, stationName, status, createdAt, reviewedAt, masked };
}

export async function memberBindings(memberId: string): Promise<BindingView[]> {
  checkId(memberId);
  const rows = await getDatabase().prepare(`SELECT ${columns} FROM station_bindings b
    LEFT JOIN station_binding_secrets s ON s.binding_id=b.id
    WHERE b.member_id=? AND b.station_id<>? ORDER BY b.created_at DESC,b.id DESC`)
    .all<Row>(memberId, memberBykeyStationId);
  return rows.map(row => memberView(row, identifier(row)));
}

export async function adminBindings(page: number, status: BindingStatus | "all") {
  if (!Number.isSafeInteger(page) || page < 1 || page > 99_999_999 || !["all", "pending", "approved", "rejected"].includes(status)) {
    throw new DataValidationError(invalid);
  }
  const rows = await getDatabase().prepare(`SELECT ${columns},m.name AS memberName FROM station_bindings b
    LEFT JOIN station_binding_secrets s ON s.binding_id=b.id
    JOIN members m ON m.id=b.member_id WHERE b.station_id<>? ${status === "all" ? "" : "AND b.status=?"}
    ORDER BY b.created_at DESC,b.id DESC LIMIT 51 OFFSET ?`)
    .all<Row & { memberName: string }>(memberBykeyStationId, ...(status === "all" ? [] : [status]), String((page - 1) * 50));
  const records = rows.slice(0, 50).map((row): AdminBinding => {
    const accountId = identifier(row);
    const password = row.passwordBox ? openText(row.passwordBox, passwordContext(row.id)) : null;
    return { ...memberView(row, accountId), memberId: row.memberId, memberName: row.memberName, accountId, password };
  });
  return { records, hasMore: rows.length > 50 };
}

export async function lookupBindingLogin(accountId: string): Promise<string | null> {
  if (typeof accountId !== "string" || !accountPattern.test(accountId)) return null;
  const row = await getDatabase().prepare(`SELECT m.local_login FROM station_bindings b JOIN members m ON m.id=b.member_id
    WHERE b.account_hash=? AND b.approved=1 AND b.station_id<>? AND m.local_login IS NOT NULL`)
    .get<{ local_login: string }>(accountIndex(accountId), memberBykeyStationId);
  return row?.local_login ?? null;
}
