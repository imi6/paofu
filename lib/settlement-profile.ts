import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { DataValidationError } from "./db";
import { open, seal } from "./field-vault.cjs";
import { getDatabase } from "./mysql";
import { isPayoutMethod, payoutPatterns, type PayoutMethod } from "./payout-method";
import { getPayoutMethodSettings } from "./payout-method-settings";

export const maxQrBytes = 5 * 1024 * 1024;
// The vault limits each sealed plaintext independently of the upload limit.
const maxStoredQrBytes = 2 * 1024 * 1024;
export type QrChannel = "alipay" | "wechat";

interface PayoutDetails {
  payoutMethod: PayoutMethod | "";
  binanceUid: string;
  binanceUsername: string;
  bscAddress: string;
  tronAddress: string;
  okxId: string;
  okxUsername: string;
}

export interface SettlementInfo extends PayoutDetails {
  alipay: boolean;
  wechat: boolean;
  revision: string;
}

function context(memberId: string, field: "details" | QrChannel) {
  return JSON.stringify(["settlement", memberId, field]);
}

function openDetails(memberId: string, box: Buffer): PayoutDetails {
  const bytes = open(box, context(memberId, "details"));
  try {
    const { payoutMethod, binanceUid, binanceUsername = "", bscAddress, tronAddress, okxId = "", okxUsername = "" } = JSON.parse(bytes.toString("utf8"));
    if ([binanceUid, binanceUsername, bscAddress, tronAddress, okxId, okxUsername].every(value => typeof value === "string") &&
        (payoutMethod === undefined || isPayoutMethod(payoutMethod))) {
      // Older records inferred Binance from a valid UID. They need a username before becoming valid again.
      return {
        payoutMethod: payoutMethod ?? (payoutPatterns.binanceUid.test(binanceUid) ? "binance" : ""),
        binanceUid, binanceUsername, bscAddress, tronAddress, okxId, okxUsername,
      };
    }
  } catch {
    // JSON parser errors can include fragments of the decrypted data.
  }
  throw new Error("Invalid settlement details");
}

// Never include image bytes in the page, action state or admin list.
export async function getSettlementProfile(memberId: string): Promise<SettlementInfo> {
  const row = await getDatabase().prepare(`
    SELECT details_box, alipay_box IS NOT NULL AS alipay, wechat_box IS NOT NULL AS wechat, revision
    FROM settlement_vault WHERE member_id = ?
  `).get<{ details_box: Buffer; alipay: number; wechat: number; revision: string }>(memberId);
  if (!row) return {
    payoutMethod: "", binanceUid: "", binanceUsername: "", bscAddress: "", tronAddress: "", okxId: "", okxUsername: "",
    alipay: false, wechat: false, revision: "",
  };
  return {
    ...openDetails(memberId, row.details_box),
    alipay: Boolean(row.alipay), wechat: Boolean(row.wechat), revision: row.revision,
  };
}

export async function membersWithSettlementProfile(): Promise<Set<string>> {
  const rows = await getDatabase().prepare("SELECT member_id FROM settlement_vault").all<{ member_id: string }>();
  return new Set(rows.map((row) => row.member_id));
}

function qrFormat(bytes: Buffer) {
  if (bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "png";
  if (bytes.subarray(0, 3).toString("hex") === "ffd8ff") return "jpeg";
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
}

export async function getSettlementImage(memberId: string, channel: QrChannel, revision: string) {
  if (channel !== "alipay" && channel !== "wechat") return null;
  const row = await getDatabase().prepare(`
    SELECT ${channel === "alipay" ? "alipay_box" : "wechat_box"} AS qrBox
    FROM settlement_vault WHERE member_id = ? AND revision = ?
  `).get<{ qrBox: Buffer | null }>(memberId, revision);
  if (!row || row.qrBox === null) return null;
  const bytes = open(row.qrBox, context(memberId, channel));
  const format = qrFormat(bytes);
  if (!format) throw new Error("Invalid settlement image");
  return { bytes, type: `image/${format}` };
}

function validTronAddress(value: string): boolean {
  if (!payoutPatterns.tronAddress.test(value)) return false;
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let number = 0n;
  for (const char of value) number = number * 58n + BigInt(alphabet.indexOf(char));
  const bytes = Buffer.from(number.toString(16).padStart(50, "0"), "hex");
  const sha256 = (data: Buffer) => createHash("sha256").update(data).digest();
  return bytes[0] === 0x41 && sha256(sha256(bytes.subarray(0, 21))).subarray(0, 4).equals(bytes.subarray(21));
}

function addressError(bscAddress: string, tronAddress: string) {
  if (bscAddress && !payoutPatterns.bscAddress.test(bscAddress)) return "BSC 地址应为 0x 开头的 42 位非零地址。";
  if (tronAddress && !validTronAddress(tronAddress)) return "Tron 地址校验失败，请核对以 T 开头的 34 位地址。";
}

function payoutError({
  payoutMethod = "binance", binanceUid = "", binanceUsername = "", bscAddress = "", tronAddress = "", okxId = "", okxUsername = "",
}: Partial<PayoutDetails>) {
  switch (payoutMethod) {
    case "wallet":
      if (!bscAddress && !tronAddress) return "请至少填写一个 BSC 或 Tron 收款地址。";
      return addressError(bscAddress, tronAddress);
    case "binance":
      if (!binanceUid) return "请填写币安 UID。";
      if (typeof binanceUid !== "string" || !payoutPatterns.binanceUid.test(binanceUid)) return "币安 UID 只能填写 1 至 20 位正整数。";
      if (!binanceUsername) return "请填写币安用户名。";
      if (typeof binanceUsername !== "string" || !payoutPatterns.binanceUsername.test(binanceUsername)) return "币安用户名最多 64 个字符，不能包含空白或控制字符。";
      return;
    case "okx":
      if (!okxId) return "请填写欧易 ID。";
      if (typeof okxId !== "string" || !payoutPatterns.okxId.test(okxId)) return "欧易 ID 只能填写 1 至 20 位正整数。";
      if (okxUsername && !payoutPatterns.okxUsername.test(okxUsername)) return "欧易用户名最多 64 个字符，不能包含空白或控制字符。";
      return;
    default:
      return "请选择收款方式。";
  }
}

export function hasPayoutAddress(profile: Partial<SettlementInfo>) {
  return !payoutError(profile);
}

function readText(form: FormData, key: string): string {
  const value = form.get(key);
  if (typeof value !== "string") throw new DataValidationError("表单不完整，请刷新后重试。");
  return value.trim();
}

function readDetails(form: FormData): PayoutDetails {
  // Forms opened before the upgrade submit a UID plus two optional address fields.
  const legacy = !form.has("payoutMethod");
  const payoutMethod = legacy ? "binance" : readText(form, "payoutMethod");
  if (!isPayoutMethod(payoutMethod)) throw new DataValidationError("请选择收款方式。");
  const field = (key: keyof typeof payoutPatterns) => form.has(key) ? readText(form, key) : "";
  const details = {
    payoutMethod, binanceUid: field("binanceUid"), binanceUsername: field("binanceUsername"), bscAddress: field("bscAddress"), tronAddress: field("tronAddress"),
    okxId: field("okxId"), okxUsername: field("okxUsername"),
  };
  if ((payoutMethod !== "wallet" && !legacy && (details.bscAddress || details.tronAddress)) ||
      (payoutMethod !== "binance" && (details.binanceUid || details.binanceUsername)) ||
      (payoutMethod !== "okx" && (details.okxId || details.okxUsername))) {
    throw new DataValidationError("请仅填写所选收款方式的资料。");
  }
  const error = payoutError(details) ?? (legacy && addressError(details.bscAddress, details.tronAddress));
  if (error) throw new DataValidationError(error);
  if (payoutMethod === "wallet" && details.bscAddress && details.tronAddress) {
    throw new DataValidationError("冷钱包只能选择一个链的地址，请保留 BSC 或 Tron 其中一项。");
  }
  return details;
}

export class QrValidationError extends DataValidationError {
  constructor(readonly channel: QrChannel, readonly reason: "invalid" | "size") {
    const label = channel === "alipay" ? "支付宝" : "微信";
    super(reason === "size" ? `${label}收款码不能超过 5 MB。` : `${label}收款码无效，请选用清晰、完整的 PNG、JPG 或 WebP 静态图片。`);
  }
}

// undefined = leave unchanged; null = explicitly remove; Buffer = replace.
async function readImage(form: FormData, channel: QrChannel): Promise<Buffer | null | undefined> {
  const label = channel === "alipay" ? "支付宝" : "微信";
  const file = form.get(channel);
  const remove = form.get(`remove-${channel}`) === "1";
  // Multipart decoders may name an unselected file "undefined" or "blob".
  if (file === null || (typeof file !== "string" && !file.size && (!file.name || file.type === "application/octet-stream"))) {
    return remove ? null : undefined;
  }
  if (remove) throw new DataValidationError(`请勿同时删除和替换${label}收款码。`);
  const invalid = new QrValidationError(channel, "invalid");
  if (typeof file === "string" || !file.size) throw invalid;
  if (file.size > maxQrBytes) throw new QrValidationError(channel, "size");
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) throw invalid;
  const input = Buffer.from(await file.arrayBuffer());
  const format = qrFormat(input);
  if (!format || file.type !== `image/${format}`) throw invalid;

  // Use the local Next image codec. Decode and re-encode rather than serving uploads
  // verbatim: this also removes EXIF, arbitrary metadata and appended payloads.
  const { default: sharp } = await import("sharp");
  try {
    const image = sharp(input, { failOn: "warning", limitInputPixels: 12_000_000 });
    const metadata = await image.metadata();
    if (metadata.format !== format || (metadata.pages ?? 1) > 1) throw invalid;
    const resized = image.rotate().resize(1600, 1600, { fit: "inside", withoutEnlargement: true });
    const encoded = format === "png" ? resized.png() : resized.toFormat(format, { quality: 90 });
    let result = await encoded.toBuffer();
    if (result.length > maxStoredQrBytes) {
      result = await sharp(result).resize(1200, 1200, { fit: "inside", withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
    }
    if (result.length > maxStoredQrBytes) throw new DataValidationError(`请裁剪${label}收款码后再上传。`);
    return result;
  } catch (error) {
    if (error instanceof DataValidationError) throw error;
    throw invalid;
  }
}

async function imageBox(memberId: string, form: FormData, channel: QrChannel) {
  const bytes = await readImage(form, channel);
  return bytes && seal(bytes, context(memberId, channel));
}

const fields = new Set(["payoutMethod", ...Object.keys(payoutPatterns), "revision", "alipay", "wechat", "remove-alipay", "remove-wechat"]);

export async function saveSettlementProfile(memberId: string, form: FormData): Promise<SettlementInfo> {
  for (const key of form.keys()) {
    if (key.startsWith("$ACTION_")) continue;
    if (!fields.has(key) || form.getAll(key).length !== 1) throw new DataValidationError("请仅提交表单中的收款信息。");
  }
  const revision = readText(form, "revision");
  const details = readDetails(form);
  const availability = await getPayoutMethodSettings();
  for (const channel of ["alipay", "wechat"] as const) {
    const enabled = channel === "alipay" ? availability.alipayEnabled : availability.wechatEnabled;
    if (!enabled && (form.has(channel) || form.has(`remove-${channel}`))) {
      throw new DataValidationError(channel === "alipay"
        ? "支付宝收款方式已关闭，暂不支持绑定或修改。"
        : "微信收款方式已关闭，暂不支持绑定或修改。");
    }
  }

  const alipayBox = await imageBox(memberId, form, "alipay");
  const wechatBox = await imageBox(memberId, form, "wechat");
  const db = getDatabase();
  return await db.transaction(async () => {
    // A profile may not exist yet. Lock its owner before comparing even the first revision.
    const owner = await db.prepare("SELECT id FROM members WHERE id = ? FOR UPDATE").get(memberId);
    if (!owner) throw new DataValidationError("成员不存在。");
    const previous = await getSettlementProfile(memberId);
    const conflict = "收款信息已在其他页面更新，请刷新后再修改。";
    if (previous.revision !== revision) throw new DataValidationError(conflict);
    // New Binance forms omit addresses. Legacy forms may explicitly clear either one.
    if (details.payoutMethod === "binance" && previous.payoutMethod === "binance") {
      if (form.has("payoutMethod") || !form.has("bscAddress")) details.bscAddress = previous.bscAddress;
      if (form.has("payoutMethod") || !form.has("tronAddress")) details.tronAddress = previous.tronAddress;
    }
    const detailsBox = seal(JSON.stringify(details), context(memberId, "details"));
    if (!revision) {
      await db.prepare(`
        INSERT INTO settlement_vault (member_id, revision, details_box, alipay_box, wechat_box)
        VALUES (?, ?, ?, ?, ?)
      `).run(memberId, randomUUID(), detailsBox, alipayBox ?? null, wechatBox ?? null);
    } else {
      // Only bind sealed values or explicit deletions; omitted channels stay untouched.
      const updates = ["details_box = ?", "revision = ?"];
      const values: (string | Buffer | null)[] = [detailsBox, randomUUID()];
      if (alipayBox !== undefined) { updates.push("alipay_box = ?"); values.push(alipayBox); }
      if (wechatBox !== undefined) { updates.push("wechat_box = ?"); values.push(wechatBox); }
      const result = await db.prepare(`
        UPDATE settlement_vault SET ${updates.join(", ")} WHERE member_id = ? AND revision = ?
      `).run(...values, memberId, revision);
      if (!result.changes) throw new DataValidationError(conflict);
    }
    return await getSettlementProfile(memberId);
  });
}
