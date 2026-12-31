import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import type { AdminBinding, AdminPlatformRecord, BindingProvider, BindingStatus, BindingView } from "./binding-types";
import { memberBykeyStationId, rejectionReasons } from "./binding-types";
import { DataValidationError, getDatabase } from "./db";
import { apiHubAccountHash, bindingAccountHash, bykeyAccountHash, g1AccountHash, gateway8088AccountHash, hotkeyAccountHash, kangarooAccountHash, nonoapiAccountHash, one19AccountHash, supperAccountHash, tmdAccountHash, xlinkAccountHash, lk999AccountHash } from "./apihub-account";
import { parseExternalSummary, type ExternalSummary } from "./external-summary";
import { open, seal } from "./field-vault.cjs";

const invalid = "绑定申请无效或已处理，请刷新后重试。";
const duplicate = "已有绑定或待处理申请，请核对后再试。";
const apiHubAccountPattern = /^[A-Za-z0-9_-]{1,128}$/;
const one19AccountPattern = /^[A-Za-z0-9._%+@-]{1,128}$/;
const accountIndex = apiHubAccountHash;
const context = (id: string, memberId: string, stationId: string) => JSON.stringify(["station-binding", id, memberId, stationId]);
const passwordContext = (id: string) => JSON.stringify(["station-binding-password", id]);

function checkProvider(provider: unknown): asserts provider is "apihub" | "119" | "g1" | "kangaroo" | "supper" | "tmd" | "nonoapi" | "8088" | "xlink" | "lk999" {
  if (provider !== "apihub" && provider !== "119" && provider !== "g1" && provider !== "kangaroo" && provider !== "supper" && provider !== "tmd" && provider !== "nonoapi" && provider !== "8088" && provider !== "xlink" && provider !== "lk999") {
    throw new DataValidationError(invalid);
  }
}

function checkPassword(password: string, provider: BindingProvider = "apihub") {
  if (typeof password !== "string" || !password || password.length > 256 || /\p{Cc}/u.test(password)) {
    throw new DataValidationError(provider === "119" ? "请填写有效的 119 平台密码。"
      : provider === "g1" ? "请填写有效的 G1 平台密码。"
        : provider === "kangaroo" ? "请填写有效的袋鼠总供货商密码。"
          : provider === "supper" ? "请填写有效的 Supper 总供应商密码。"
            : provider === "tmd" ? "请填写有效的 TMD 总供应商密码。"
              : provider === "nonoapi" ? "请填写有效的 NonoAPI 总供应商密码。"
                : provider === "8088" ? "请填写有效的 8088 总供货商密码。"
                  : provider === "xlink" ? "请填写有效的 Xlink 总供应商密码。"
                    : provider === "lk999" ? "请填写有效的 lk999 总供应商密码。" : "请填写有效的 APIHub 密码。");
  }
}

function checkAccountId(accountId: string, provider: BindingProvider = "apihub") {
  const pattern = provider === "apihub" ? apiHubAccountPattern : one19AccountPattern;
  if (typeof accountId !== "string" || !pattern.test(accountId) || !/[a-z0-9]/i.test(accountId) ||
      /^(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA[A-Z0-9]{16})/i.test(accountId)) {
    throw new DataValidationError(provider === "119" ? "请填写有效的 119 平台账号。"
      : provider === "g1" ? "请填写有效的 G1 平台账号。"
        : provider === "kangaroo" ? "请填写有效的袋鼠总供货商账号。"
          : provider === "supper" ? "请填写有效的 Supper 总供应商账号。"
            : provider === "tmd" ? "请填写有效的 TMD 总供应商账号。"
              : provider === "nonoapi" ? "请填写有效的 NonoAPI 总供应商账号。"
                : provider === "8088" ? "请填写有效的 8088 总供货商账号。"
                  : provider === "xlink" ? "请填写有效的 Xlink 总供应商账号。"
                    : provider === "lk999" ? "请填写有效的 lk999 总供应商账号。" : "请填写有效的 APIHub 账号。");
  }
}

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

export async function submitBinding(memberId: string, stationId: string, accountId: string): Promise<string> {
  checkId(memberId);
  checkId(stationId);
  checkAccountId(accountId);
  const id = randomUUID();
  const hash = accountIndex(accountId);
  const box = seal(accountId, context(id, memberId, stationId));
  const db = getDatabase();
  return db.transaction(async () => {
    const station = await lockTarget(memberId, stationId);
    if (await db.prepare("SELECT 1 FROM inventory_seat_credentials WHERE account_hash=? LIMIT 1").get(hash)) {
      throw new DataValidationError(duplicate);
    }
    if (await db.prepare("SELECT 1 FROM station_bindings WHERE account_hash=? AND approved=1").get(hash)) {
      throw new DataValidationError(duplicate);
    }
    try {
      await db.prepare(`INSERT INTO station_bindings
        (id,member_id,station_id,station_name,account_hash,account_box,created_at) VALUES (?,?,?,?,?,?,?)`)
        .run(id, memberId, stationId, station.name, hash, box, new Date().toISOString());
    } catch (error) { checkConflict(error); }
    return id;
  });
}

/** 查询已验证的供应商凭据后，直接绑定账号并建立会员账号记录；密码加密保存，仅供本人查看。 */
export async function bindVerifiedAccount(
  memberId: string,
  stationId: string,
  accountId: string,
  password: string,
  provider: BindingProvider = "apihub",
): Promise<string> {
  checkId(memberId);
  checkId(stationId);
  checkProvider(provider);
  checkAccountId(accountId, provider);
  checkPassword(password, provider);
  const hash = bindingAccountHash(provider, accountId);
  const db = getDatabase();
  async function savePassword(bindingId: string) {
    const plain = Buffer.from(password, "utf8");
    try {
      await db.prepare(`INSERT INTO station_binding_secrets (binding_id, password_box) VALUES (?, ?)
        ON DUPLICATE KEY UPDATE password_box = VALUES(password_box)`)
        .run(bindingId, seal(plain, passwordContext(bindingId)));
    } finally { plain.fill(0); }
  }
  return db.transaction(async () => {
    const station = await lockTarget(memberId, stationId);
    const accountRows = await db.prepare(`SELECT id, member_id AS memberId, station_id AS stationId, status
      FROM station_bindings WHERE account_hash=? FOR UPDATE`)
      .all<{ id: string; memberId: string; stationId: string; status: BindingStatus }>(hash);
    const approved = accountRows.find(row => row.status === "approved");
    if (approved) {
      if (approved.memberId === memberId && approved.stationId === stationId) {
        await savePassword(approved.id);
        return approved.id;
      }
      throw new DataValidationError(duplicate);
    }
    if (accountRows.some(row => row.status === "pending" && (row.memberId !== memberId || row.stationId !== stationId))) {
      throw new DataValidationError(duplicate);
    }
    if (await db.prepare("SELECT 1 FROM inventory_seat_credentials WHERE account_hash=? LIMIT 1").get(hash)) {
      throw new DataValidationError(duplicate);
    }

    const memberBinding = await db.prepare(`SELECT id, account_hash AS accountHash, account_box AS accountBox, status
      FROM station_bindings WHERE member_id=? AND station_id=? AND status IN ('pending','approved') FOR UPDATE`)
      .get<{ id: string; accountHash: string; accountBox: Buffer; status: BindingStatus }>(memberId, stationId);
    if (memberBinding?.status === "approved") {
      if (memberBinding.accountHash === hash) {
        await savePassword(memberBinding.id);
        return memberBinding.id;
      }
      throw new DataValidationError(duplicate);
    }
    if (memberBinding) {
      // A pending application from another provider cannot be repurposed silently.
      const existingAccount = openText(memberBinding.accountBox, context(memberBinding.id, memberId, stationId));
      const existingProvider = existingAccount && memberBinding.accountHash === one19AccountHash(existingAccount)
        ? "119" : existingAccount && memberBinding.accountHash === g1AccountHash(existingAccount) ? "g1"
          : existingAccount && memberBinding.accountHash === kangarooAccountHash(existingAccount) ? "kangaroo"
            : existingAccount && memberBinding.accountHash === supperAccountHash(existingAccount) ? "supper"
              : existingAccount && memberBinding.accountHash === tmdAccountHash(existingAccount) ? "tmd"
                : existingAccount && memberBinding.accountHash === nonoapiAccountHash(existingAccount) ? "nonoapi" : "apihub";
      if (existingProvider !== provider) throw new DataValidationError(duplicate);
    }

    const now = new Date().toISOString();
    const id = memberBinding?.id ?? randomUUID();
    const accountBox = seal(accountId, context(id, memberId, stationId));
    try {
      if (memberBinding) {
        await db.prepare(`UPDATE station_bindings SET station_name=?, account_hash=?, account_box=?, status='approved', reviewed_at=?
          WHERE id=? AND member_id=? AND station_id=? AND status='pending'`)
          .run(station.name, hash, accountBox, now, id, memberId, stationId);
      } else {
        await db.prepare(`INSERT INTO station_bindings
          (id,member_id,station_id,station_name,account_hash,account_box,status,created_at,reviewed_at)
          VALUES (?,?,?,?,?,?,'approved',?,?)`)
          .run(id, memberId, stationId, station.name, hash, accountBox, now, now);
      }
      await savePassword(id);
    } catch (error) { checkConflict(error); }

    const existingSeat = await db.prepare(`SELECT id FROM inventory_seats
      WHERE member_id=? AND claimed_station_id=? FOR UPDATE`).get(memberId, stationId);
    if (!existingSeat) {
      await db.prepare(`INSERT INTO inventory_seats
        (code,added_at,member_id,claimed_station_id,claimed_station_name,claimed_at)
        VALUES (?,?,?,?,?,?)`).run(`LINK-${randomBytes(12).toString("hex")}`, now, memberId, stationId, station.name, now);
    }
    await db.prepare(`INSERT INTO change_logs (station_id,station_name,\`action\`,actor,changes_json,created_at)
      VALUES (?,?,?,?,?,?)`).run(stationId, station.name,
      provider === "119" ? "会员 119 平台账号自动绑定" : provider === "g1" ? "会员 G1 平台账号自动绑定"
        : provider === "kangaroo" ? "会员袋鼠总供货商账号自动绑定"
          : provider === "supper" ? "会员 Supper 总供应商账号自动绑定"
            : provider === "tmd" ? "会员 TMD 总供应商账号自动绑定"
              : provider === "nonoapi" ? "会员 NonoAPI 总供应商账号自动绑定" : "会员 APIHub 账号自动绑定", "会员自动验证",
      JSON.stringify({ binding: { oldValue: memberBinding ? "pending" : null, newValue: "approved" } }), now);
    return id;
  });
}

type Row = Omit<AdminBinding, "masked" | "accountId" | "memberName"> & { box: Buffer; accountHash: string };
const columns = `b.id, b.member_id AS memberId, b.station_id AS stationId, b.station_name AS stationName,
  b.account_hash AS accountHash, b.status, b.created_at AS createdAt, b.reviewed_at AS reviewedAt,
  b.account_box AS box, r.reason AS rejectionReason`;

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

function isRejectionReason(value: unknown): value is typeof rejectionReasons[number] {
  return rejectionReasons.some(reason => reason === value);
}

export async function reviewBinding(id: string, approve: boolean, actor: string, reason: string = "other") {
  checkId(id);
  if (typeof approve !== "boolean" || !actor?.trim()) throw new DataValidationError(invalid);
  if (!approve && !isRejectionReason(reason)) throw new DataValidationError("请选择有效的拒绝原因。");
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
          if (!approve) {
            await db.prepare("INSERT INTO binding_rejections (binding_id,reason) VALUES (?,?)").run(id, reason);
          }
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
  const { id, stationId, stationName, status, createdAt, reviewedAt, accountHash } = row;
  const masked = account.length < 5 ? "***" : `${account.slice(0, 2)}***${account.slice(-2)}`;
  const view: BindingView = { id, stationId, stationName, status, createdAt, reviewedAt, masked, accountId: account };
  if (status === "rejected" && isRejectionReason(row.rejectionReason)) view.rejectionReason = row.rejectionReason;
  if (accountHash === one19AccountHash(account)) view.provider = "119";
  else if (accountHash === g1AccountHash(account)) view.provider = "g1";
  else if (accountHash === kangarooAccountHash(account)) view.provider = "kangaroo";
  else if (accountHash === supperAccountHash(account)) view.provider = "supper";
  else if (accountHash === tmdAccountHash(account)) view.provider = "tmd";
  else if (accountHash === nonoapiAccountHash(account)) view.provider = "nonoapi";
  else if (accountHash === gateway8088AccountHash(account)) view.provider = "8088";
  else if (accountHash === xlinkAccountHash(account)) view.provider = "xlink";
  else if (accountHash === lk999AccountHash(account)) view.provider = "lk999";
  else if (accountHash === bykeyAccountHash(account)) view.provider = "bykey";
  else if (accountHash === hotkeyAccountHash(account)) view.provider = "hotkey";
  return view;
}

export async function memberBindings(memberId: string): Promise<BindingView[]> {
  checkId(memberId);
  const rows = await getDatabase().prepare(`SELECT ${columns} FROM station_bindings b
    LEFT JOIN binding_rejections r ON r.binding_id=b.id
    WHERE b.member_id=? AND b.station_id<>? ORDER BY b.created_at DESC,b.id DESC`)
    .all<Row>(memberId, memberBykeyStationId);
  return rows.map(row => memberView(row, identifier(row)));
}

export async function adminBindings(page: number, status: BindingStatus | "all") {
  if (!Number.isSafeInteger(page) || page < 1 || page > 99_999_999 || !["all", "pending", "approved", "rejected"].includes(status)) {
    throw new DataValidationError(invalid);
  }
  const rows = await getDatabase().prepare(`SELECT ${columns},m.name AS memberName FROM station_bindings b
    LEFT JOIN binding_rejections r ON r.binding_id=b.id
    JOIN members m ON m.id=b.member_id WHERE b.station_id<>? ${status === "all" ? "" : "AND b.status=?"}
    ORDER BY b.created_at DESC,b.id DESC LIMIT 51 OFFSET ?`)
    .all<Row & { memberName: string }>(memberBykeyStationId, ...(status === "all" ? [] : [status]), String((page - 1) * 50));
  const records = rows.slice(0, 50).map((row): AdminBinding => {
    const accountId = identifier(row);
    return { ...memberView(row, accountId), memberId: row.memberId, memberName: row.memberName, accountId };
  });
  return { records, hasMore: rows.length > 50 };
}

type SnapshotRow = {
  id: string;
  memberId: string;
  provider: string;
  box: Buffer;
  fetchedAt: string;
  memberName: string;
};

function readBykeySummary(row: SnapshotRow): ExternalSummary | null {
  if (row.provider !== "bykey") return null;
  try {
    const bytes = open(Buffer.from(row.box), JSON.stringify(["member-query", row.id, row.memberId, row.provider]));
    try {
      const summary = parseExternalSummary(JSON.parse(bytes.toString("utf8")));
      if (summary.provider !== "bykey" || summary.fetchedAt !== row.fetchedAt) return null;
      return summary;
    } finally {
      bytes.fill(0);
    }
  } catch {
    return null;
  }
}

/** Admin list across all platforms: station bindings (APIHub/119) plus masked Liangxu query snapshots. */
export const adminBindingsPerPage = 20;

export async function adminPlatformBindings(page: number, status: BindingStatus | "all") {
  if (!Number.isSafeInteger(page) || page < 1 || page > 99_999_999 || !["all", "pending", "approved", "rejected"].includes(status)) {
    throw new DataValidationError(invalid);
  }
  const db = getDatabase();
  const window = page * adminBindingsPerPage + 1;
  const bindingFilter = `FROM station_bindings b JOIN members m ON m.id=b.member_id
    WHERE b.station_id<>? ${status === "all" ? "" : "AND b.status=?"}`;
  const bindingArgs = status === "all" ? [memberBykeyStationId] : [memberBykeyStationId, status];
  const rows = await db.prepare(`SELECT ${columns},m.name AS memberName FROM station_bindings b
    LEFT JOIN binding_rejections r ON r.binding_id=b.id
    JOIN members m ON m.id=b.member_id WHERE b.station_id<>? ${status === "all" ? "" : "AND b.status=?"}
    ORDER BY b.created_at DESC,b.id DESC LIMIT ${window}`)
    .all<Row & { memberName: string }>(memberBykeyStationId, ...(status === "all" ? [] : [status]));
  const bindingCount = await db.prepare(`SELECT COUNT(*) AS n ${bindingFilter}`).get<{ n: number | string }>(...bindingArgs);
  // Liangxu snapshots are member-side query results without a review status, so
  // they are shown alongside every binding status filter and labeled as snapshots.
  const snapshots = await db.prepare(`SELECT s.id, s.member_id AS memberId, s.provider,
      s.snapshot_box AS box, s.fetched_at AS fetchedAt, m.name AS memberName
    FROM member_query_snapshots s JOIN members m ON m.id=s.member_id
    WHERE s.provider='bykey' ORDER BY s.fetched_at DESC, s.id DESC LIMIT ${window}`).all<SnapshotRow>();
  const snapshotCount = await db.prepare(`SELECT COUNT(*) AS n FROM member_query_snapshots s
    JOIN members m ON m.id=s.member_id WHERE s.provider='bykey'`).get<{ n: number | string }>();

  const bindingRecords: AdminPlatformRecord[] = rows.map((row) => {
    const accountId = identifier(row);
    return { ...memberView(row, accountId), memberId: row.memberId, memberName: row.memberName, accountId, kind: "binding" };
  });
  const snapshotRecords: AdminPlatformRecord[] = snapshots.flatMap((row) => {
    const summary = readBykeySummary(row);
    if (!summary) return [];
    return [{
      kind: "bykey_snapshot" as const,
      id: row.id,
      memberId: row.memberId,
      memberName: row.memberName,
      stationId: "" as const,
      stationName: "量序云",
      accountId: summary.masked,
      masked: summary.masked,
      status: "snapshot" as const,
      createdAt: summary.fetchedAt,
      reviewedAt: null,
      provider: "bykey" as const,
    }];
  });

  const merged = [...bindingRecords, ...snapshotRecords].sort((left, right) =>
    right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id));
  const start = (page - 1) * adminBindingsPerPage;
  const total = Number(bindingCount?.n ?? 0) + Number(snapshotCount?.n ?? 0);
  return {
    records: merged.slice(start, start + adminBindingsPerPage),
    hasMore: merged.length > start + adminBindingsPerPage,
    total,
    totalPages: Math.max(1, Math.ceil(total / adminBindingsPerPage)),
  };
}

async function deleteBindingChildren(db: ReturnType<typeof getDatabase>, id: string) {
  await db.prepare("DELETE FROM station_binding_snapshots WHERE binding_id=?").run(id);
  await db.prepare("DELETE FROM station_binding_secrets WHERE binding_id=?").run(id);
  await db.prepare("DELETE FROM binding_rejections WHERE binding_id=?").run(id);
  const result = await db.prepare("DELETE FROM station_bindings WHERE id=?").run(id);
  if (result.changes !== 1) throw new DataValidationError(invalid);
}

async function releaseLinkedSeat(db: ReturnType<typeof getDatabase>, memberId: string, stationId: string) {
  const seat = await db.prepare(`SELECT id, code FROM inventory_seats
    WHERE member_id=? AND claimed_station_id=? AND code LIKE 'LINK-%' FOR UPDATE`)
    .get<{ id: number; code: string }>(memberId, stationId);
  if (!seat) return null;
  await db.prepare("DELETE FROM inventory_seat_credentials WHERE seat_id=?").run(seat.id);
  await db.prepare("DELETE FROM inventory_seats WHERE id=?").run(seat.id);
  return seat.code;
}

function adminActor(actor: string) {
  const name = typeof actor === "string" ? actor.trim() : "";
  if (!name || name.length > 128 || /[\u0000-\u001f\u007f]/.test(name)) throw new DataValidationError(invalid);
  return name;
}

async function mutateAdminBinding(id: string, actor: string, mode: "unbind" | "delete") {
  checkId(id);
  const admin = adminActor(actor);
  const db = getDatabase();
  await db.transaction(async () => {
    const pre = await db.prepare("SELECT member_id AS memberId FROM station_bindings WHERE id=?")
      .get<{ memberId: string }>(id);
    if (!pre) throw new DataValidationError(invalid);
    await db.prepare("SELECT id FROM members WHERE id=? FOR UPDATE").get(pre.memberId);
    const row = await db.prepare(`SELECT id, member_id AS memberId, station_id AS stationId,
        station_name AS stationName, status
      FROM station_bindings WHERE id=? FOR UPDATE`)
      .get<{ id: string; memberId: string; stationId: string; stationName: string; status: BindingStatus }>(id);
    if (!row) throw new DataValidationError(invalid);
    if (mode === "unbind" && row.status !== "pending" && row.status !== "approved") throw new DataValidationError(invalid);
    // Only seats auto-created by an approved binding (LINK- prefix) are released.
    // Normally claimed seats keep belonging to the member.
    const releasedSeat = row.status === "approved" ? await releaseLinkedSeat(db, row.memberId, row.stationId) : null;
    await deleteBindingChildren(db, id);
    const now = new Date().toISOString();
    const action = mode === "unbind" ? "管理员解绑账号绑定" : "管理员删除账号绑定";
    const log = await db.prepare(`INSERT INTO change_logs (station_id,station_name,\`action\`,actor,changes_json,created_at)
      VALUES (?,?,?,?,?,?)`).run(row.stationId, row.stationName, action, admin,
      JSON.stringify({ binding: { oldValue: row.status, newValue: null }, linkedSeatReleased: !!releasedSeat }), now);
    if (log.changes !== 1) throw new Error("BINDING_LOG_FAILED");
  });
}

/** Releases a pending/approved binding so the member can bind again, clearing related credentials and snapshots. */
export async function adminUnbindBinding(id: string, actor: string) {
  await mutateAdminBinding(id, actor, "unbind");
}

/** Permanently removes a binding record of any status together with its child records. */
export async function adminDeleteBinding(id: string, actor: string) {
  await mutateAdminBinding(id, actor, "delete");
}

/** Permanently removes a member's masked Liangxu query snapshot. */
export async function adminDeleteBykeySnapshot(id: string, actor: string) {
  checkId(id);
  const admin = adminActor(actor);
  const db = getDatabase();
  await db.transaction(async () => {
    const pre = await db.prepare("SELECT member_id AS memberId FROM member_query_snapshots WHERE id=? AND provider='bykey'")
      .get<{ memberId: string }>(id);
    if (!pre) throw new DataValidationError(invalid);
    await db.prepare("SELECT id FROM members WHERE id=? FOR UPDATE").get(pre.memberId);
    const row = await db.prepare(`SELECT id, member_id AS memberId, provider, fetched_at AS fetchedAt
      FROM member_query_snapshots WHERE id=? AND provider='bykey' FOR UPDATE`)
      .get<{ id: string; memberId: string; provider: string; fetchedAt: string }>(id);
    if (!row) throw new DataValidationError(invalid);
    const result = await db.prepare("DELETE FROM member_query_snapshots WHERE id=? AND member_id=? AND provider='bykey'")
      .run(id, row.memberId);
    if (result.changes !== 1) throw new DataValidationError(invalid);
    const now = new Date().toISOString();
    const log = await db.prepare(`INSERT INTO change_logs (station_id,station_name,\`action\`,actor,changes_json,created_at)
      VALUES (?,?,?,?,?,?)`).run(null, "量序云", "管理员删除量序云查询记录", admin,
      JSON.stringify({ bykeySnapshot: { oldValue: row.fetchedAt, newValue: null } }), now);
    if (log.changes !== 1) throw new Error("BINDING_LOG_FAILED");
  });
}

export async function lookupBindingLogin(accountId: string): Promise<string | null> {
  if (typeof accountId !== "string" || !accountId || accountId.length > 128 || /[\s\p{Cc}\p{Cf}]/u.test(accountId)) return null;
  const row = await getDatabase().prepare(`SELECT m.local_login FROM station_bindings b JOIN members m ON m.id=b.member_id
    WHERE b.account_hash IN (?, ?, ?, ?, ?, ?, ?) AND b.approved=1 AND b.station_id<>? AND m.local_login IS NOT NULL`)
    .get<{ local_login: string }>(accountIndex(accountId), one19AccountHash(accountId), g1AccountHash(accountId),
      kangarooAccountHash(accountId), supperAccountHash(accountId), tmdAccountHash(accountId),
      nonoapiAccountHash(accountId), memberBykeyStationId);
  return row?.local_login ?? null;
}
