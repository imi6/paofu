import "server-only";

import { createHash, createHmac, randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { DataValidationError, getDatabase } from "./db";
import type { Member } from "./portal-types";
import { readTelegramConfig } from "./telegram-config.cjs";
import { recordTelegramLogin } from "./telegram-ops";

type CookieStore = Awaited<ReturnType<typeof cookies>>;
const secure = process.env.NODE_ENV === "production";
const prefix = secure ? "__Host-" : "";
const sessionCookie = `${prefix}ccmax_member`;
const challengeCookie = `${prefix}ccmax_member_challenge`;
const sessionSeconds = 7 * 24 * 60 * 60;
const challengeSeconds = 5 * 60;
const cookieOptions = { httpOnly: true, secure, path: "/", sameSite: "lax" } as const;
const expired = "本次登录已失效，请重新发起。";
const limited = "操作过于频繁，请在 15 分钟后重试。";
const telegramOff = "本站尚未配置 Telegram，暂时无法使用 Telegram 登录。";
let initialized: ReturnType<typeof getDatabase> | undefined;

function memberDb() {
  const db = getDatabase();
  if (initialized === db) return db;
  db.exec(`
    CREATE TABLE IF NOT EXISTS members (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      telegram_id TEXT UNIQUE,
      local_login TEXT UNIQUE,
      password_salt TEXT,
      password_hash TEXT,
      last_active_at TEXT NOT NULL,
      CHECK ((telegram_id IS NOT NULL AND local_login IS NULL AND password_salt IS NULL AND password_hash IS NULL)
          OR (telegram_id IS NULL AND local_login IS NOT NULL AND password_salt IS NOT NULL AND password_hash IS NOT NULL))
    );
    CREATE TABLE IF NOT EXISTS member_sessions (
      session_hash TEXT PRIMARY KEY,
      member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS member_sessions_expiry ON member_sessions(expires_at);
    CREATE TABLE IF NOT EXISTS member_attempts (
      bucket TEXT PRIMARY KEY,
      attempts INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS member_attempts_expiry ON member_attempts(expires_at);
    CREATE TABLE IF NOT EXISTS member_telegram_challenges (
      browser_hash TEXT PRIMARY KEY,
      start_hash TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL,
      telegram_id TEXT,
      callback_hash TEXT UNIQUE,
      code_hash TEXT,
      failures INTEGER NOT NULL DEFAULT 0,
      verified INTEGER NOT NULL DEFAULT 0,
      confirmed INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS member_challenges_expiry ON member_telegram_challenges(expires_at);
    CREATE TABLE IF NOT EXISTS member_telegram_links (
      member_id TEXT NOT NULL PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
      telegram_id TEXT NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS member_telegram_link_requests (
      member_id TEXT NOT NULL PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
      start_hash TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL,
      telegram_id TEXT,
      callback_hash TEXT UNIQUE,
      confirmed INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS member_link_requests_expiry ON member_telegram_link_requests(expires_at);
  `);
  if (!db.inTransaction) initialized = db;
  return db;
}

const token = () => randomBytes(32).toString("base64url");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const cookieHash = (jar: CookieStore, key: string) => hash(jar.get(key)?.value ?? "");
const memberSelect = `
  SELECT m.id, m.name, COALESCE(m.telegram_id, l.telegram_id) AS telegramId, m.last_active_at AS lastActiveAt
  FROM members m LEFT JOIN member_telegram_links l ON l.member_id = m.id`;

export function listMembers(): Member[] {
  return memberDb().prepare(`${memberSelect} ORDER BY m.last_active_at DESC, m.id`).all() as Member[];
}

export function memberById(id: string): Member | null {
  const row = memberDb().prepare(`${memberSelect} WHERE m.id = ?`).get(id) as Member | undefined;
  return row ?? null;
}

export async function currentMember(): Promise<Member | null> {
  const jar = await cookies();
  if (!jar.has(sessionCookie)) return null;
  const db = memberDb();
  const now = Date.now();
  const member = db.prepare(`
    ${memberSelect} JOIN member_sessions s ON m.id = s.member_id
    WHERE s.session_hash = ? AND s.expires_at > ?
  `).get(cookieHash(jar, sessionCookie), now) as Member | undefined;
  if (!member) return null;
  if (now - Date.parse(member.lastActiveAt) >= 60_000) {
    member.lastActiveAt = new Date(now).toISOString();
    db.prepare("UPDATE members SET last_active_at = ? WHERE id = ?").run(member.lastActiveAt, member.id);
  }
  return member;
}

function forgetChallenge(jar: CookieStore) {
  memberDb().prepare("DELETE FROM member_telegram_challenges WHERE browser_hash = ?").run(cookieHash(jar, challengeCookie));
  jar.set(challengeCookie, "", { ...cookieOptions, maxAge: 0 });
}

function revoke(jar: CookieStore) {
  memberDb().prepare("DELETE FROM member_sessions WHERE session_hash = ?").run(cookieHash(jar, sessionCookie));
  forgetChallenge(jar);
}

export async function logoutMember() {
  const jar = await cookies();
  memberDb().transaction(() => revoke(jar)).immediate();
  jar.set(sessionCookie, "", { ...cookieOptions, maxAge: 0 });
}

// Called in the same transaction as registration or consumption of the Telegram challenge.
function issueSession(jar: CookieStore, id: string) {
  const db = memberDb();
  revoke(jar);
  const secret = token();
  db.prepare("INSERT INTO member_sessions (session_hash, member_id, expires_at) VALUES (?, ?, ?)")
    .run(hash(secret), id, Date.now() + sessionSeconds * 1000);
  db.prepare("UPDATE members SET last_active_at = ? WHERE id = ?").run(new Date().toISOString(), id);
  jar.set(sessionCookie, secret, { ...cookieOptions, maxAge: sessionSeconds });
}

export function memberDestination(next: string) {
  return next === "/me" || next === "/me?bind=1#telegram" || next === "/bills" || next === "/claim" ||
    /^\/claim\?station=[A-Za-z0-9_-]{1,128}$/.test(next) ? next : "/me";
}

export function localMembersEnabled() {
  return process.env.MEMBER_REGISTRATION === "true";
}

export function telegramConfig() {
  const { username, secret, origin } = readTelegramConfig(process.env);
  return username && secret ? { username, secret, origin } : null;
}

// Reserve attempts before the asynchronous password calculation, including across workers.
function admit(buckets: [string, number][]) {
  const db = memberDb();
  const now = Date.now();
  return db.transaction(() => {
    db.prepare("DELETE FROM member_sessions WHERE expires_at <= ?").run(now);
    db.prepare("DELETE FROM member_telegram_challenges WHERE expires_at <= ?").run(now);
    db.prepare("DELETE FROM member_attempts WHERE expires_at <= ?").run(now);
    const take = db.prepare(`
      INSERT INTO member_attempts (bucket, attempts, expires_at) VALUES (?, 1, ?)
      ON CONFLICT(bucket) DO UPDATE SET attempts = attempts + 1 WHERE attempts < ?
    `);
    return buckets.every(([key, limit]) => take.run(hash(key), now + 900_000, limit).changes === 1);
  }).immediate();
}

function passwordKey(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

export async function localAccess(action: "register" | "login", name: string, password: string, ip: string): Promise<string | null> {
  if (!localMembersEnabled()) return "本站未开放本地会员注册和登录。";
  name = name.trim();
  if (!/^[\p{Script=Han}a-zA-Z0-9_-]{3,24}$/u.test(name)) return "会员名须为 3–24 个汉字、字母、数字、下划线或短横线。";
  if (password.length < 10 || password.length > 128 || !password.trim()) return "请使用 10–128 位本站专用密码。";
  const login = name.toLowerCase();
  const account = `login:name:${login}`;
  if (!admit(action === "register" ? [[`register:ip:${ip}`, 5]] : [[`login:ip:${ip}`, 30], [account, 8]])) return limited;

  const db = memberDb();
  const jar = await cookies();
  const row = db.prepare("SELECT id, password_salt, password_hash FROM members WHERE local_login = ?")
    .get(login) as { id: string; password_salt: string; password_hash: string } | undefined;
  const salt = row?.password_salt ?? randomBytes(16).toString("hex");
  const key = await passwordKey(password, salt);
  if (action === "login" && (!row || !timingSafeEqual(key, Buffer.from(row.password_hash, "hex")))) {
    return "会员名或密码不正确。";
  }
  return db.transaction(() => {
    const id = row?.id ?? randomUUID();
    if (action === "register") {
      const result = db.prepare(`
        INSERT INTO members (id, name, local_login, password_salt, password_hash, last_active_at)
        VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(local_login) DO NOTHING
      `).run(id, name, login, salt, key.toString("hex"), new Date().toISOString());
      if (!result.changes) return "这个会员名已被使用，请换一个或直接登录。";
    }
    db.prepare("DELETE FROM member_attempts WHERE bucket = ?").run(hash(account));
    issueSession(jar, id);
    return null;
  }).immediate();
}

const reference = (startHash: string) => startHash.slice(0, 8).toUpperCase();
const codeHash = (secret: string, startHash: string, code: string) =>
  createHmac("sha256", secret).update(`${startHash}:${code}`).digest("hex");

const validTelegramId = (id: string) => typeof id === "string" && /^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id));
const validLinkToken = (value: string) => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
const linkExpired = "本次绑定已失效，请重新发起。";
const linkConflict = "此 Telegram 已关联本站会员，不能重复绑定或合并账号。";

export function memberByTelegram(telegramId: string): Member | null {
  if (!validTelegramId(telegramId)) return null;
  const member = memberDb().prepare(`
    ${memberSelect} WHERE m.telegram_id = ? OR m.id = (SELECT member_id FROM member_telegram_links WHERE telegram_id = ?)
  `).get(telegramId, telegramId) as Member | undefined;
  return member ?? null;
}

// Native creation and link completion must check both tables under the same write lock.
function resolveTelegramMember(telegramId: string): Member {
  if (!validTelegramId(telegramId)) throw new DataValidationError("Telegram 用户 ID 无效。");
  const existing = memberByTelegram(telegramId);
  if (existing) return existing;
  const member = { id: randomUUID(), name: `Telegram ${telegramId}`, telegramId, lastActiveAt: new Date().toISOString() };
  memberDb().prepare("INSERT INTO members (id, name, telegram_id, last_active_at) VALUES (?, ?, ?, ?)")
    .run(member.id, member.name, telegramId, member.lastActiveAt);
  return member;
}

// Only after explicit application confirmation by the verified private-chat sender. No web session is issued.
export function getOrCreateTelegramMember(telegramId: string): Member {
  return memberDb().transaction(() => resolveTelegramMember(telegramId)).immediate();
}

function requireUnlinkedLocal(memberId: string) {
  const local = memberDb().prepare(`
    SELECT 1 FROM members m LEFT JOIN member_telegram_links l ON l.member_id = m.id
    WHERE m.id = ? AND m.local_login IS NOT NULL AND l.member_id IS NULL
  `).get(memberId);
  if (!local) throw new DataValidationError("仅未绑定 Telegram 的本站本地会员可发起绑定。");
}

// Web callers must take memberId from currentMember(), never from form data.
export function startMemberLink(memberId: string): { url: string; ref: string; expiresAt: number } {
  const config = telegramConfig();
  if (!config) throw new DataValidationError("本站尚未配置 Telegram，暂时无法绑定。");
  const db = memberDb();
  return db.transaction(() => {
    requireUnlinkedLocal(memberId);
    const start = token();
    const startHash = hash(start);
    const now = Date.now();
    const expiresAt = now + challengeSeconds * 1000;
    db.prepare("DELETE FROM member_telegram_link_requests WHERE expires_at <= ? OR member_id = ?").run(now, memberId);
    db.prepare("INSERT INTO member_telegram_link_requests (member_id, start_hash, expires_at) VALUES (?, ?, ?)")
      .run(memberId, startHash, expiresAt);
    return { url: `https://t.me/${config.username}?start=link_${start}`, ref: reference(startHash), expiresAt };
  }).immediate();
}

export function pairMemberLink(start: string, telegramId: string): { ref: string; callback: string } | null {
  if (!validLinkToken(start) || !validTelegramId(telegramId)) return null;
  const startHash = hash(start);
  const callback = token();
  const result = memberDb().prepare(`
    UPDATE member_telegram_link_requests SET telegram_id = ?, callback_hash = ?
    WHERE start_hash = ? AND telegram_id IS NULL AND expires_at > ?
  `).run(telegramId, hash(callback), startHash, Date.now());
  return result.changes === 1 ? { ref: reference(startHash), callback } : null;
}

export function respondMemberLink(callback: string, telegramId: string, accept: boolean): "confirmed" | "denied" | "expired" | "conflict" {
  if (!validLinkToken(callback) || !validTelegramId(telegramId) || typeof accept !== "boolean") return "expired";
  const db = memberDb();
  return db.transaction(() => {
    const row = db.prepare(`
      SELECT member_id, confirmed FROM member_telegram_link_requests
      WHERE callback_hash = ? AND telegram_id = ? AND expires_at > ?
    `).get(hash(callback), telegramId, Date.now()) as { member_id: string; confirmed: number } | undefined;
    if (!row || (accept && row.confirmed)) return "expired";
    // The same sender may still withdraw before the web confirmation.
    if (!accept || memberByTelegram(telegramId)) {
      db.prepare("DELETE FROM member_telegram_link_requests WHERE member_id = ?").run(row.member_id);
      return accept ? "conflict" : "denied";
    }
    db.prepare("UPDATE member_telegram_link_requests SET confirmed = 1 WHERE member_id = ?").run(row.member_id);
    return "confirmed";
  }).immediate();
}

interface MemberLinkStatus {
  ref: string;
  expiresAt: number;
  telegramId: string | null;
  confirmed: boolean;
}

export function memberLinkStatus(memberId: string): MemberLinkStatus | null {
  const row = memberDb().prepare(`
    SELECT start_hash, expires_at, telegram_id, confirmed FROM member_telegram_link_requests
    WHERE member_id = ? AND expires_at > ?
  `).get(memberId, Date.now()) as { start_hash: string; expires_at: number; telegram_id: string | null; confirmed: number } | undefined;
  return row ? { ref: reference(row.start_hash), expiresAt: row.expires_at, telegramId: row.telegram_id, confirmed: !!row.confirmed } : null;
}

// Called under an immediate transaction. A failed validation rolls back consumption.
function consumeMemberLink(memberId: string, ref: string) {
  const link = memberLinkStatus(memberId);
  if (!link || link.ref !== ref) throw new DataValidationError(linkExpired);
  memberDb().prepare("DELETE FROM member_telegram_link_requests WHERE member_id = ?").run(memberId);
  return link;
}

export function finishMemberLink(memberId: string, ref: string): void {
  const db = memberDb();
  const linked = db.transaction(() => {
    const link = consumeMemberLink(memberId, ref);
    if (!link.confirmed || !link.telegramId) throw new DataValidationError("请先在 Telegram 私聊中确认绑定。");
    requireUnlinkedLocal(memberId);
    // A native login or another member's confirmation may have won since the chat response.
    if (memberByTelegram(link.telegramId)) return false;
    db.prepare("INSERT INTO member_telegram_links (member_id, telegram_id) VALUES (?, ?)").run(memberId, link.telegramId);
    return true;
  }).immediate();
  if (!linked) throw new DataValidationError(linkConflict);
}

export function cancelMemberLink(memberId: string, ref: string): void {
  memberDb().transaction(() => consumeMemberLink(memberId, ref)).immediate();
}

export async function startTelegram(ip: string) {
  const config = telegramConfig();
  if (!config) return { error: telegramOff };
  if (!admit([[`telegram:ip:${ip}`, 15]])) return { error: limited };
  const db = memberDb();
  const jar = await cookies();
  // The /start payload cannot be used as a browser credential or to derive the chat-only code.
  const browser = token();
  const start = token();
  const startHash = hash(start);
  const expiresAt = Date.now() + challengeSeconds * 1000;
  db.transaction(() => {
    forgetChallenge(jar);
    db.prepare(`INSERT INTO member_telegram_challenges (browser_hash, start_hash, expires_at) VALUES (?, ?, ?)`)
      .run(hash(browser), startHash, expiresAt);
  }).immediate();
  jar.set(challengeCookie, browser, { ...cookieOptions, maxAge: challengeSeconds });
  return { ref: reference(startHash), url: `https://t.me/${config.username}?start=${start}`, expiresAt };
}

export function pairTelegram(start: string, telegramId: string, secret: string) {
  const startHash = hash(start);
  const code = String(randomInt(100_000_000)).padStart(8, "0");
  const callback = token();
  const result = memberDb().prepare(`
    UPDATE member_telegram_challenges SET telegram_id = ?, code_hash = ?, callback_hash = ?
    WHERE start_hash = ? AND telegram_id IS NULL AND expires_at > ?
  `).run(telegramId, codeHash(secret, startHash, code), hash(callback), startHash, Date.now());
  return result.changes ? { ref: reference(startHash), code, callback } : null;
}

export function confirmTelegram(callback: string, telegramId: string) {
  const result = memberDb().prepare(`
    UPDATE member_telegram_challenges SET confirmed = 1
    WHERE callback_hash = ? AND telegram_id = ? AND expires_at > ? AND confirmed = 0
  `).run(hash(callback), telegramId, Date.now());
  return result.changes === 1;
}

// A user may withdraw even an accidental confirmation until the browser consumes it.
export function denyTelegram(callback: string, telegramId: string) {
  return memberDb().prepare(`
    DELETE FROM member_telegram_challenges WHERE callback_hash = ? AND telegram_id = ? AND expires_at > ?
  `).run(hash(callback), telegramId, Date.now()).changes === 1;
}

interface Challenge {
  start_hash: string;
  telegram_id: string | null;
  code_hash: string;
  failures: number;
  verified: number;
  confirmed: number;
}

export async function checkTelegram(ref: string, code: string, cancel: boolean) {
  const config = telegramConfig();
  if (!config) return { error: telegramOff };
  const jar = await cookies();
  const browser = cookieHash(jar, challengeCookie);
  const db = memberDb();
  return db.transaction(() => {
    const row = db.prepare(`
      SELECT * FROM member_telegram_challenges WHERE browser_hash = ? AND expires_at > ?
    `).get(browser, Date.now()) as Challenge | undefined;
    if (!row || reference(row.start_hash) !== ref) return { error: expired };
    if (cancel) {
      forgetChallenge(jar);
      return { state: "cancelled" };
    }
    if (!row.telegram_id) return { state: "waiting" };
    if (!row.verified) {
      if (!code) return { state: "code" };
      if (!timingSafeEqual(Buffer.from(row.code_hash), Buffer.from(codeHash(config.secret, row.start_hash, code)))) {
        if (row.failures >= 4) {
          forgetChallenge(jar);
          return { error: "验证码错误次数过多，请重新发起登录。" };
        }
        db.prepare("UPDATE member_telegram_challenges SET failures = failures + 1 WHERE browser_hash = ?").run(browser);
        return { state: "code", hint: "验证码不正确，请核对私聊中的 8 位数字。" };
      }
      db.prepare("UPDATE member_telegram_challenges SET verified = 1, code_hash = NULL WHERE browser_hash = ?").run(browser);
    }
    if (!row.confirmed) return { state: "confirm", telegramId: row.telegram_id };
    const member = resolveTelegramMember(row.telegram_id);
    recordTelegramLogin(config.username);
    issueSession(jar, member.id);
    return { state: "done" };
  }).immediate();
}
