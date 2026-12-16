import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { DataValidationError, getDatabase } from "./db";

// Two files plus multipart headers must fit in one 1 MiB server action request.
export const maxQrBytes = 400 * 1024;
export type QrChannel = "alipay" | "wechat";

export interface SettlementInfo {
  binanceUid: string;
  bscAddress: string;
  tronAddress: string;
  alipay: boolean;
  wechat: boolean;
  revision: string;
}

let initialized: ReturnType<typeof getDatabase> | undefined;

function profileDb() {
  const db = getDatabase();
  if (initialized === db) return db;
  db.exec(`
    CREATE TABLE IF NOT EXISTS settlement_profiles (
      member_id TEXT PRIMARY KEY NOT NULL REFERENCES members(id) ON DELETE CASCADE,
      binance_uid TEXT NOT NULL,
      bsc_address TEXT NOT NULL,
      tron_address TEXT NOT NULL,
      alipay BLOB,
      wechat BLOB,
      revision TEXT NOT NULL
    );
  `);
  if (!db.inTransaction) initialized = db;
  return db;
}

// Never include image bytes in the page, action state or admin list.
export function getSettlementProfile(memberId: string): SettlementInfo {
  const row = profileDb().prepare(`
    SELECT binance_uid AS binanceUid, bsc_address AS bscAddress, tron_address AS tronAddress,
           alipay IS NOT NULL AS alipay, wechat IS NOT NULL AS wechat, revision
    FROM settlement_profiles WHERE member_id = ?
  `).get(memberId) as (Omit<SettlementInfo, QrChannel> & Record<QrChannel, number>) | undefined;
  return row
    ? { ...row, alipay: Boolean(row.alipay), wechat: Boolean(row.wechat) }
    : { binanceUid: "", bscAddress: "", tronAddress: "", alipay: false, wechat: false, revision: "" };
}

export function membersWithSettlementProfile(): Set<string> {
  const ids = profileDb().prepare("SELECT member_id FROM settlement_profiles").pluck().all() as string[];
  return new Set(ids);
}

export function getSettlementImage(memberId: string, channel: QrChannel, revision: string) {
  if (channel !== "alipay" && channel !== "wechat") return null;
  const bytes = profileDb().prepare(`
    SELECT CASE WHEN ? = 'alipay' THEN alipay ELSE wechat END
    FROM settlement_profiles WHERE member_id = ? AND revision = ?
  `).pluck().get(channel, memberId, revision) as Buffer | null | undefined;
  if (!bytes) return null;
  return { bytes, type: bytes[0] === 0x89 ? "image/png" : "image/jpeg" };
}

function validTronAddress(value: string): boolean {
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(value)) return false;
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let number = 0n;
  for (const char of value) number = number * 58n + BigInt(alphabet.indexOf(char));
  const bytes = Buffer.from(number.toString(16).padStart(50, "0"), "hex");
  const sha256 = (data: Buffer) => createHash("sha256").update(data).digest();
  return bytes[0] === 0x41 && sha256(sha256(bytes.subarray(0, 21))).subarray(0, 4).equals(bytes.subarray(21));
}

function readText(form: FormData, key: string): string {
  const value = form.get(key);
  if (typeof value !== "string") throw new DataValidationError("表单不完整，请刷新后重试。");
  return value.trim();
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
  const invalid = new DataValidationError(`${label}收款码无效，请选用清晰、完整的 PNG 或 JPEG 图片。`);
  if (typeof file === "string" || !file.size) throw invalid;
  if (file.size > maxQrBytes) throw new DataValidationError(`${label}收款码不能超过 ${maxQrBytes / 1024} KB。`);
  const png = file.type === "image/png";
  if (!png && file.type !== "image/jpeg") throw invalid;
  const input = Buffer.from(await file.arrayBuffer());
  if (png ? input.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"
          : input.subarray(0, 3).toString("hex") !== "ffd8ff") throw invalid;

  // Use the local Next image codec. Decode and re-encode rather than serving uploads
  // verbatim: this also removes EXIF, arbitrary metadata and appended payloads.
  const { default: sharp } = await import("sharp");
  try {
    const image = sharp(input, { failOn: "warning", limitInputPixels: 12_000_000 });
    const metadata = await image.metadata();
    if (metadata.format !== (png ? "png" : "jpeg") || (metadata.pages ?? 1) > 1) throw invalid;
    image.rotate().resize(1600, 1600, { fit: "inside", withoutEnlargement: true });
    const result = await (png ? image.png() : image.jpeg({ quality: 90 })).toBuffer();
    if (result.length > maxQrBytes * 2) throw new DataValidationError(`请裁剪${label}收款码后再上传。`);
    return result;
  } catch (error) {
    if (error instanceof DataValidationError) throw error;
    throw invalid;
  }
}

const fields = new Set(["binanceUid", "bscAddress", "tronAddress", "revision", "alipay", "wechat", "remove-alipay", "remove-wechat"]);

export async function saveSettlementProfile(memberId: string, form: FormData): Promise<SettlementInfo> {
  for (const key of form.keys()) {
    if (key.startsWith("$ACTION_")) continue;
    if (!fields.has(key) || form.getAll(key).length !== 1) throw new DataValidationError("请仅提交表单中的收款信息。");
  }
  const revision = readText(form, "revision");
  const binanceUid = readText(form, "binanceUid");
  const bscAddress = readText(form, "bscAddress");
  const tronAddress = readText(form, "tronAddress");
  if (binanceUid && !/^[1-9]\d{0,19}$/.test(binanceUid)) throw new DataValidationError("币安 UID 只能填写 1 至 20 位正整数。");
  if (bscAddress && (!/^0x[\da-fA-F]{40}$/.test(bscAddress) || /^0x0{40}$/.test(bscAddress))) {
    throw new DataValidationError("BSC 地址应为 0x 开头的 42 位非零地址。");
  }
  if (tronAddress && !validTronAddress(tronAddress)) throw new DataValidationError("Tron 地址校验失败，请核对以 T 开头的 34 位地址。");

  const alipay = await readImage(form, "alipay");
  const wechat = await readImage(form, "wechat");
  const db = profileDb();
  return db.transaction(() => {
    const previous = getSettlementProfile(memberId);
    if (previous.revision !== revision) throw new DataValidationError("收款信息已在其他页面更新，请刷新后再修改。");
    const hasAlipay = alipay === undefined ? previous.alipay : !!alipay;
    const hasWechat = wechat === undefined ? previous.wechat : !!wechat;
    if (!binanceUid && !bscAddress && !tronAddress && !hasAlipay && !hasWechat) {
      db.prepare("DELETE FROM settlement_profiles WHERE member_id = ?").run(memberId);
    } else {
      db.prepare(`
        INSERT INTO settlement_profiles (member_id, binance_uid, bsc_address, tron_address, alipay, wechat, revision)
        VALUES (@memberId, @binanceUid, @bscAddress, @tronAddress, @alipay, @wechat, @revision)
        ON CONFLICT(member_id) DO UPDATE SET
          binance_uid = excluded.binance_uid, bsc_address = excluded.bsc_address,
          tron_address = excluded.tron_address, revision = excluded.revision,
          alipay = CASE WHEN @keepAlipay THEN alipay ELSE excluded.alipay END,
          wechat = CASE WHEN @keepWechat THEN wechat ELSE excluded.wechat END
      `).run({
        memberId, binanceUid, bscAddress, tronAddress, revision: randomUUID(),
        alipay: alipay ?? null, wechat: wechat ?? null,
        keepAlipay: Number(alipay === undefined), keepWechat: Number(wechat === undefined),
      });
    }
    return getSettlementProfile(memberId);
  }).immediate();
}
