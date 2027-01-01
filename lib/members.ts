import "server-only";

import { createHash, createHmac, randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { lookupBindingLogin } from "@/lib/station-bindings";
import { DataValidationError } from "./db";
import { fingerprint } from "./field-vault.cjs";
import { isMemberBanned } from "./honeypot";
import { isMfaEnabled, verifyMemberFactor } from "./member-mfa";
import { getDatabase } from "./mysql";
import type { Member } from "./portal-types";
import { securityEvent } from "./security-events";
import { readTelegramConfig } from "./telegram-config.cjs";
import { recordTelegramLogin } from "./telegram-ops";
import { getTelegramAccountConfig } from "./runtime-settings";
import { parseEmail } from "./email-policy";
import { attachMemberEmail, emailHash } from "./member-email";
import { registrationEmail } from "./registration";
import { consumeRegistrationCode } from "./registration-codes";
import { getRegistrationPolicy } from "./registration-settings";
import type { EmailIdentity, EmailProof } from "./registration-types";

type CookieStore = Awaited<ReturnType<typeof cookies>>;
const secure = process.env.NODE_ENV === "production";
const prefix = secure ? "__Host-" : "";
const sessionCookie = `${prefix}ccmax_member`;
const challengeCookie = `${prefix}ccmax_member_challenge`;
const mfaCookie = `${prefix}ccmax_member_mfa`;
const sessionSeconds = 7 * 24 * 60 * 60;
const challengeSeconds = 5 * 60;
const cookieOptions = { httpOnly: true, secure, path: "/", sameSite: "lax" } as const;
const expired = "本次登录已失效，请重新发起。";
const limited = "操作过于频繁，请在 15 分钟后重试。";
const telegramOff = "本站尚未配置 Telegram，暂时无法使用 Telegram 登录。";
const invalidLogin = "会员名、邮箱或密码不正确。";
const memberBanned = new Error("member banned");
const invalidEmailCode = "邮箱验证码无效或已过期，请重新获取。";
const taken = "这个会员名已被使用，请换一个或直接登录。";
const exhausted = "验证码错误次数过多，请重新发起登录。";

const token = () => randomBytes(32).toString("base64url");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const cookieHash = (jar: CookieStore, key: string) => hash(jar.get(key)?.value ?? "");
const memberSelect = `
  SELECT m.id, m.name, COALESCE(m.telegram_id, l.telegram_id) AS telegramId, m.last_active_at AS lastActiveAt
  FROM members m LEFT JOIN member_telegram_links l ON l.member_id = m.id`;

export async function listMembers(): Promise<Member[]> {
  return await getDatabase().prepare(`${memberSelect} ORDER BY m.last_active_at DESC, m.id`).all<Member>();
}

export async function membersWithLocalLogin(): Promise<Set<string>> {
  const rows = await getDatabase().prepare("SELECT id FROM members WHERE local_login IS NOT NULL").all<{ id: string }>();
  return new Set(rows.map((row) => row.id));
}

export async function memberById(id: string): Promise<Member | null> {
  const row = await getDatabase().prepare(`${memberSelect} WHERE m.id = ?`).get<Member>(id);
  return row ?? null;
}

async function lockMember(id: string) {
  return getDatabase().prepare("SELECT id FROM members WHERE id = ? FOR UPDATE").get<{ id: string }>(id);
}

async function lockSessionOwner(session: string) {
  return getDatabase().prepare(`SELECT id FROM members WHERE id =
    (SELECT member_id FROM member_sessions WHERE session_hash = ?) FOR UPDATE`).get<{ id: string }>(session);
}

export async function currentMember(): Promise<Member | null> {
  const jar = await cookies();
  if (!jar.has(sessionCookie)) return null;
  const db = getDatabase();
  const session = cookieHash(jar, sessionCookie);
  return db.transaction(async () => {
    // Enabling/disabling MFA locks the member before revoking its sessions. Use the same order.
    const owner = await lockSessionOwner(session);
    if (!owner) return null;
    const row = await db.prepare("SELECT member_id, expires_at FROM member_sessions WHERE session_hash = ? FOR UPDATE")
      .get<{ member_id: string; expires_at: number }>(session);
    const now = Date.now();
    if (!row || row.member_id !== owner.id || row.expires_at <= now) return null;
    const member = await memberById(row.member_id);
    if (!member || await isMemberBanned(member.id)) return null;
    if (now - Date.parse(member.lastActiveAt) >= 60_000) {
      const active = new Date(now).toISOString();
      const result = await db.prepare("UPDATE members SET last_active_at = ? WHERE id = ? AND last_active_at = ?")
        .run(active, member.id, member.lastActiveAt);
      if (!result.changes) return memberById(member.id);
      member.lastActiveAt = active;
    }
    return member;
  });
}

async function forgetChallenge(browser: string) {
  await getDatabase().prepare("DELETE FROM member_telegram_challenges WHERE browser_hash = ?").run(browser);
}

async function forgetMfa(challenge: string) {
  await getDatabase().prepare("DELETE FROM member_mfa_challenges WHERE challenge_hash = ?").run(challenge);
}

async function revokeSession(session: string) {
  const db = getDatabase();
  const row = await db.prepare("SELECT member_id FROM member_sessions WHERE session_hash = ? FOR UPDATE")
    .get<{ member_id: string }>(session);
  if (row) await db.prepare("DELETE FROM member_sessions WHERE session_hash = ?").run(session);
  return row?.member_id;
}

// Publish cookie changes only after the corresponding SQL transaction commits.
function setSession(jar: CookieStore, secret: string, mfa = "") {
  jar.set(challengeCookie, "", { ...cookieOptions, maxAge: 0 });
  jar.set(mfaCookie, mfa, { ...cookieOptions, maxAge: mfa ? challengeSeconds : 0 });
  jar.set(sessionCookie, secret, { ...cookieOptions, maxAge: secret ? sessionSeconds : 0 });
}

export async function logoutMember() {
  const jar = await cookies();
  const browser = cookieHash(jar, challengeCookie);
  const session = cookieHash(jar, sessionCookie);
  const challenge = cookieHash(jar, mfaCookie);
  const memberId = await getDatabase().transaction(async () => {
    if (jar.has(sessionCookie)) await lockSessionOwner(session);
    await forgetChallenge(browser);
    await forgetMfa(challenge);
    return revokeSession(session);
  });
  setSession(jar, "");
  await securityEvent("member.logout", memberId);
}

export async function cancelMfa(store?: CookieStore) {
  const jar = store ?? await cookies();
  if (jar.has(mfaCookie)) {
    await forgetMfa(cookieHash(jar, mfaCookie));
    jar.set(mfaCookie, "", { ...cookieOptions, maxAge: 0 });
  }
  return { state: "cancelled" };
}

type LoginStep = { state: "mfa" | "done"; id: string; secret: string };

async function publishLogin(jar: CookieStore, step: LoginStep) {
  if (step.state === "mfa") return setSession(jar, "", step.secret);
  setSession(jar, step.secret);
  await securityEvent("member.ok", step.id);
}

// Only called under the member write lock, after all required factors have passed.
async function issueSession(id: string, telegramUsername: string | null): Promise<LoginStep> {
  if (await isMemberBanned(id)) throw memberBanned;
  const db = getDatabase();
  const secret = token();
  const now = Date.now();
  await db.prepare("UPDATE members SET last_active_at = GREATEST(last_active_at, ?) WHERE id = ?")
    .run(new Date(now).toISOString(), id);
  await db.prepare("INSERT INTO member_sessions (session_hash, member_id, expires_at) VALUES (?, ?, ?)")
    .run(hash(secret), id, now + sessionSeconds * 1000);
  if (telegramUsername !== null) await recordTelegramLogin(telegramUsername);
  return { state: "done", id, secret };
}

// A newly authenticated first factor replaces any earlier unfinished login for this member.
async function firstFactor(id: string, telegramUsername: string | null = null): Promise<LoginStep> {
  if (!await isMfaEnabled(id)) return issueSession(id, telegramUsername);
  if (await isMemberBanned(id)) throw memberBanned;
  const db = getDatabase();
  const secret = token();
  await db.prepare("DELETE FROM member_mfa_challenges WHERE member_id = ?").run(id);
  await db.prepare(`INSERT INTO member_mfa_challenges (challenge_hash, member_id, telegram_username, expires_at)
    VALUES (?, ?, ?, ?)`).run(hash(secret), id, telegramUsername, Date.now() + challengeSeconds * 1000);
  return { state: "mfa", id, secret };
}

interface MfaChallenge {
  member_id: string;
  telegram_username: string | null;
  expires_at: number;
  failures: number;
}

export async function checkMemberMfa(code: string) {
  const jar = await cookies();
  if (!jar.has(mfaCookie)) return { error: expired };
  const challenge = cookieHash(jar, mfaCookie);
  const db = getDatabase();
  let step: LoginStep | undefined;
  const result = await db.transaction(async () => {
    // The first read only locates the member. Recheck the challenge after waiting for
    // enrollment, revocation, another login, or a competing verification to commit.
    const owner = await db.prepare("SELECT member_id FROM member_mfa_challenges WHERE challenge_hash = ?")
      .get<{ member_id: string }>(challenge);
    if (!owner || !await lockMember(owner.member_id)) return { error: expired };
    const row = await db.prepare("SELECT * FROM member_mfa_challenges WHERE challenge_hash = ? FOR UPDATE")
      .get<MfaChallenge>(challenge);
    if (!row || row.member_id !== owner.member_id) return { error: expired };
    const runtimeTelegram = row.telegram_username === null ? null : await getTelegramAccountConfig();
    const available = row.telegram_username === null ? (await getRegistrationPolicy()).localEnabled : runtimeTelegram?.username === row.telegram_username;
    if (!available || row.expires_at <= Date.now() || row.failures >= 5 ||
        !await isMfaEnabled(row.member_id) || await isMemberBanned(row.member_id)) {
      await forgetMfa(challenge);
      return { error: expired };
    }
    // Return failed attempts, never throw: both the account and challenge counters must commit.
    const valid = await verifyMemberFactor(row.member_id, code);
    if (row.expires_at <= Date.now()) {
      await forgetMfa(challenge);
      return { error: expired };
    }
    if (!valid) {
      if (row.failures >= 4) {
        await forgetMfa(challenge);
        return { error: exhausted };
      }
      await db.prepare("UPDATE member_mfa_challenges SET failures = failures + 1 WHERE challenge_hash = ?").run(challenge);
      return { state: "mfa", hint: "动态验证码或恢复码不正确，请重试。" };
    }
    await forgetMfa(challenge);
    step = await issueSession(row.member_id, row.telegram_username);
    return { state: "done" };
  }).catch((error: unknown) => {
    if (error !== memberBanned) throw error;
    return { error: expired };
  });
  if (step) await publishLogin(jar, step);
  else if (result.error) jar.set(mfaCookie, "", { ...cookieOptions, maxAge: 0 });
  return result;
}

export function memberDestination(next: string) {
  return next === "/me" || /^\/me\?tab=(?:seats|account|payout)$/.test(next) || next === "/me?bind=1#telegram" || next === "/bills" || next === "/claim" ||
    /^\/claim\?station=[A-Za-z0-9_-]{1,128}$/.test(next) ||
    /^\/unsettled(?:\?station=[A-Za-z0-9_-]{1,128})?(?:#(?:apihub|bykey|119|g1|kangaroo|supper|tmd|nonoapi|8088|xlink|lk999))?$/.test(next) ? next : "/me";
}

export function telegramConfig() {
  const { username, secret, origin } = readTelegramConfig(process.env);
  return username && secret ? { username, secret, origin } : null;
}

// Reserve before scrypt. Always take IP before name, and commit the IP charge even if the name is full.
async function admit(buckets: [string, number][]) {
  const db = getDatabase();
  const now = Date.now();
  // Bounded housekeeping outside the reservation transaction; correctness never depends on a sweep.
  await db.prepare("DELETE FROM member_sessions WHERE expires_at <= ? ORDER BY expires_at LIMIT 128").run(now);
  await db.prepare("DELETE FROM member_telegram_challenges WHERE expires_at <= ? ORDER BY expires_at LIMIT 128").run(now);
  await db.prepare("DELETE FROM member_mfa_challenges WHERE expires_at <= ? ORDER BY expires_at LIMIT 128").run(now);
  await db.prepare("DELETE FROM member_attempts WHERE expires_at <= ? ORDER BY expires_at LIMIT 128").run(now);
  return db.transaction(async () => {
    const take = db.prepare(`
      INSERT INTO member_attempts (bucket, attempts, expires_at) VALUES (?, 1, ?)
      ON DUPLICATE KEY UPDATE
        attempts = IF(member_attempts.expires_at <= ?, 1, LEAST(member_attempts.attempts + 1, ?)),
        expires_at = IF(member_attempts.expires_at <= ?, VALUES(expires_at), member_attempts.expires_at)
    `);
    let bucket = "";
    for (const [key, limit] of buckets) {
      bucket = hash(key);
      const result = await take.run(bucket, now + 900_000, now, limit, now);
      // A no-op duplicate update changes zero rows with FOUND_ROWS disabled.
      if (!result.changes) return null;
    }
    return await db.prepare("SELECT attempts, expires_at FROM member_attempts WHERE bucket = ? FOR UPDATE")
      .get<{ attempts: number; expires_at: number }>(bucket);
  });
}

export function passwordKey(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

/** Admin-only password reset for a local member account. Revokes all existing sessions. */
export async function resetMemberPassword(memberId: string, password: string): Promise<void> {
  const id = typeof memberId === "string" ? memberId.trim() : "";
  if (!id || id.length > 128) throw new DataValidationError("会员不存在。");
  const length = typeof password === "string" ? Array.from(password).length : 0;
  if (typeof password !== "string" || length < 15 || length > 128 || !password.trim()) {
    throw new DataValidationError("请使用 15–128 位本站专用新密码。");
  }
  const db = getDatabase();
  const member = await db.prepare("SELECT id, local_login AS localLogin FROM members WHERE id = ?")
    .get<{ id: string; localLogin: string | null }>(id);
  if (!member) throw new DataValidationError("会员不存在。");
  if (!member.localLogin) throw new DataValidationError("该会员不是本地账号，无法重置密码。");
  const salt = randomBytes(16).toString("hex");
  const key = await passwordKey(password, salt);
  const protectedHash = "p1:" + fingerprint("password", JSON.stringify([member.id, salt, key.toString("hex")]));
  await db.transaction(async () => {
    const locked = await db.prepare("SELECT id, local_login AS localLogin FROM members WHERE id = ? FOR UPDATE")
      .get<{ id: string; localLogin: string | null }>(id);
    if (!locked || !locked.localLogin) throw new DataValidationError("该会员不是本地账号，无法重置密码。");
    await db.prepare("UPDATE members SET password_salt = ?, password_hash = ? WHERE id = ?")
      .run(salt, protectedHash, id);
    await db.prepare("DELETE FROM member_sessions WHERE member_id = ?").run(id);
    await db.prepare("DELETE FROM member_mfa_challenges WHERE member_id = ?").run(id);
    await db.prepare("DELETE FROM member_attempts WHERE bucket = ?").run(hash(`login:name:${locked.localLogin}`));
  });
}

export async function localAccess(
  action: "register" | "login", name: string, password: string, ip: string, proof: EmailProof = {},
): Promise<string | null | { state: "mfa" }> {
  const jar = await cookies();
  await cancelMfa(jar);
  if (jar.has(challengeCookie)) {
    await forgetChallenge(cookieHash(jar, challengeCookie));
    jar.set(challengeCookie, "", { ...cookieOptions, maxAge: 0 });
  }
  const policy = await getRegistrationPolicy();
  if (!policy.localEnabled) return "本站未开放本地会员注册和登录。";
  name = name.trim();
  const byBinding = action === "login" && name.startsWith("#");
  const byEmail = action === "login" && !byBinding && name.includes("@");
  if (!byBinding && !byEmail && !/^[\p{Script=Han}a-zA-Z0-9_-]{3,24}$/u.test(name)) return "会员名须为 3–24 个汉字、字母、数字、下划线或短横线。";
  let email: EmailIdentity | null;
  try {
    email = action === "register" ? registrationEmail(policy, proof.email) : byEmail ? parseEmail(name) : null;
  } catch (error) {
    if (error instanceof DataValidationError) return byEmail ? invalidLogin : error.message;
    throw error;
  }
  // Older registrations used UTF-16 length with a 10-unit minimum. Never lock those users out.
  const length = Array.from(password).length;
  if (action === "register" && (length < 15 || length > 128 || !password.trim())) return "请使用 15–128 位本站专用密码。";
  if (action === "login" && (password.length < 10 || length > 128 || !password.trim())) return invalidLogin;
  // All aliases reserve the same local account bucket before expensive password work.
  let login = name.toLowerCase();
  if (byBinding) {
    const accountId = name.slice(1);
    const owner = await lookupBindingLogin(accountId).catch((error: unknown) => {
      if (error instanceof DataValidationError) return null;
      throw error;
    });
    login = owner ?? `:binding:${hash(accountId)}`;
  } else if (byEmail && email) {
    const digest = emailHash(email);
    const owner = await getDatabase().prepare(`SELECT m.local_login FROM member_emails e
      JOIN members m ON m.id = e.member_id WHERE e.email_hash = ?`)
      .get<{ local_login: string }>(digest);
    // Nonexistent addresses still perform the normal dummy password check.
    login = owner?.local_login ?? `:email:${digest}`;
  }
  const account = `login:name:${login}`;
  // Snapshot the incoming session before any potentially slow reservation or password work.
  const db = getDatabase();
  const session = cookieHash(jar, sessionCookie);
  const rotating = jar.has(sessionCookie) && await db.prepare("SELECT 1 FROM member_sessions WHERE session_hash = ? AND expires_at > ?")
    .get(session, Date.now());
  const reservation = await admit(action === "register" ? [[`register:ip:${ip}`, 5]] : [[`login:ip:${ip}`, 30], [account, 8]]);
  if (!reservation) return limited;

  const row = await db.prepare("SELECT id, password_salt, password_hash FROM members WHERE local_login = ?")
    .get<{ id: string; password_salt: string; password_hash: string }>(login);
  const salt = row?.password_salt ?? randomBytes(16).toString("hex");
  const key = await passwordKey(password, salt);
  if (action === "register" && row) return taken;
  const id = row?.id ?? randomUUID();
  const protectedHash = "p1:" + fingerprint("password", JSON.stringify([id, salt, key.toString("hex")]));
  if (action === "login") {
    const saved = Buffer.from(row?.password_hash ?? "");
    const expected = Buffer.from(protectedHash);
    if (saved.length !== expected.length || !timingSafeEqual(expected, saved)) return invalidLogin;
  }

  try {
    const step = await db.transaction(async () => {
      // The admin may have changed the rules while scrypt was running.
      const current = await getRegistrationPolicy(action === "register");
      if (!current.localEnabled) throw new DataValidationError("本站未开放本地会员注册和登录。");
      if (action === "register") {
        if (current.revision !== policy.revision) registrationEmail(current, proof.email);
        if (current.emailMode === "verified" && (!email ||
            !await consumeRegistrationCode(email, proof.emailRef ?? "", proof.emailCode ?? ""))) {
          // Commit a failed code attempt, but never create a member or session.
          return null;
        }
        await db.prepare("DELETE FROM member_attempts WHERE bucket = ?").run(hash(account));
      } else {
        // Don't erase newer reservations that arrived while this password was being checked.
        await db.prepare("DELETE FROM member_attempts WHERE bucket = ? AND attempts = ? AND expires_at = ?")
          .run(hash(account), reservation.attempts, reservation.expires_at);
      }
      if (action === "register") {
        try {
          await db.prepare(`
            INSERT INTO members (id, name, local_login, password_salt, password_hash, last_active_at)
            VALUES (?, ?, ?, ?, ?, ?)
          `).run(id, name, login, salt, protectedHash, new Date().toISOString());
        } catch (error) {
          if ((error as { code?: string }).code === "ER_DUP_ENTRY") throw new DataValidationError(taken);
          throw error;
        }
        if (email) await attachMemberEmail(id, email, current.emailMode === "verified");
      } else {
        const unchanged = await db.prepare(`SELECT id FROM members
          WHERE id = ? AND local_login = ? AND password_salt = ? AND password_hash = ? FOR UPDATE`)
          .get(id, login, salt, row?.password_hash ?? null);
        if (!unchanged) throw new DataValidationError(invalidLogin);
      }
      const revoked = await revokeSession(session);
      if (rotating && !revoked) throw new DataValidationError(expired);
      return firstFactor(id);
    });
    if (!step) return invalidEmailCode;
    await publishLogin(jar, step);
    return step.state === "mfa" ? { state: "mfa" } : null;
  } catch (error) {
    if (error === memberBanned) return invalidLogin;
    if (error instanceof DataValidationError) return error.message;
    throw error;
  }
}

const reference = (startHash: string) => startHash.slice(0, 8).toUpperCase();
const codeHash = (secret: string, startHash: string, code: string) =>
  createHmac("sha256", secret).update(`${startHash}:${code}`).digest("hex");

const validTelegramId = (id: string) => typeof id === "string" && /^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id));
const validLinkToken = (value: string) => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
const linkExpired = "本次绑定已失效，请重新发起。";
const linkConflict = "此 Telegram 已关联本站会员，不能重复绑定或合并账号。";

export async function memberByTelegram(telegramId: string): Promise<Member | null> {
  if (!validTelegramId(telegramId)) return null;
  const member = await getDatabase().prepare(`
    ${memberSelect} WHERE m.telegram_id = ? OR m.id = (SELECT member_id FROM member_telegram_links WHERE telegram_id = ?)
  `).get<Member>(telegramId, telegramId);
  return member ?? null;
}

// At READ COMMITTED there may be no row to lock in either identity table. This upsert
// takes an exclusive PK lock until commit, including on first use after a data import.
async function lockTelegramIdentity(telegramId: string) {
  if (!validTelegramId(telegramId)) throw new DataValidationError("Telegram 用户 ID 无效。");
  await getDatabase().prepare(`INSERT INTO telegram_identity_locks (lock_hash) VALUES (?)
    ON DUPLICATE KEY UPDATE lock_hash = lock_hash`).run(hash(`telegram:${telegramId}`));
}

// Lock identity and any existing member before the browser challenge. MFA changes
// hold the member lock while revoking all Telegram and MFA challenges for that ID.
async function lockTelegramMember(telegramId: string) {
  await lockTelegramIdentity(telegramId);
  const existing = await memberByTelegram(telegramId);
  if (existing && !await lockMember(existing.id)) throw new DataValidationError(expired);
  return existing;
}

async function createTelegramMember(telegramId: string): Promise<Member> {
  const member = { id: randomUUID(), name: `Telegram ${telegramId}`, telegramId, lastActiveAt: new Date().toISOString() };
  await getDatabase().prepare("INSERT INTO members (id, name, telegram_id, last_active_at) VALUES (?, ?, ?, ?)")
    .run(member.id, member.name, telegramId, member.lastActiveAt);
  return member;
}

// Only after explicit application confirmation by the verified private-chat sender. No web session is issued.
export async function getOrCreateTelegramMember(telegramId: string): Promise<Member> {
  return getDatabase().transaction(async () => await lockTelegramMember(telegramId) ?? createTelegramMember(telegramId));
}

async function requireUnlinkedLocal(memberId: string) {
  const local = await getDatabase().prepare(`
    SELECT 1 FROM members m LEFT JOIN member_telegram_links l ON l.member_id = m.id
    WHERE m.id = ? AND m.local_login IS NOT NULL AND l.member_id IS NULL FOR UPDATE
  `).get(memberId);
  if (!local) throw new DataValidationError("仅未绑定 Telegram 的本站本地会员可发起绑定。");
}

// Web callers must take memberId from currentMember(), never from form data.
export async function startMemberLink(memberId: string): Promise<{ url: string; ref: string; expiresAt: number }> {
  const config = await getTelegramAccountConfig();
  if (!config) throw new DataValidationError("本站尚未配置 Telegram，暂时无法绑定。");
  const db = getDatabase();
  await db.prepare("DELETE FROM member_telegram_link_requests WHERE expires_at <= ? ORDER BY expires_at LIMIT 128").run(Date.now());
  return db.transaction(async () => {
    await requireUnlinkedLocal(memberId);
    const start = token();
    const startHash = hash(start);
    const expiresAt = Date.now() + challengeSeconds * 1000;
    await db.prepare("DELETE FROM member_telegram_link_requests WHERE member_id = ?").run(memberId);
    await db.prepare("INSERT INTO member_telegram_link_requests (member_id, start_hash, expires_at) VALUES (?, ?, ?)")
      .run(memberId, startHash, expiresAt);
    return { url: `https://t.me/${config.username}?start=link_${start}`, ref: reference(startHash), expiresAt };
  });
}

interface TelegramRequest {
  start_hash: string;
  callback_hash: string | null;
  expires_at: number;
  telegram_id: string | null;
  confirmed: number;
}

type TokenColumn = "start_hash" | "callback_hash";
type LinkRequest = TelegramRequest & { member_id: string };

// Resolve token lookups without locking a secondary index first. Lock by PK and
// recheck both the token and expiry after waiting for any replacement/withdrawal.
async function linkRequest(key: TokenColumn | "member_id", value: string, lock: boolean) {
  const byId = key === "member_id" ? "?" : `(SELECT member_id FROM member_telegram_link_requests WHERE ${key} = ?)`;
  const row = await getDatabase().prepare(`SELECT * FROM member_telegram_link_requests
    WHERE member_id = ${byId}${lock ? " FOR UPDATE" : ""}`).get<LinkRequest>(value);
  return row && row[key] === value && row.expires_at > Date.now() ? row : null;
}

export async function pairMemberLink(start: string, telegramId: string): Promise<{ ref: string; callback: string } | null> {
  if (!validLinkToken(start) || !validTelegramId(telegramId)) return null;
  const db = getDatabase();
  return db.transaction(async () => {
    const row = await linkRequest("start_hash", hash(start), true);
    if (!row || row.telegram_id !== null) return null;
    const callback = token();
    await db.prepare("UPDATE member_telegram_link_requests SET telegram_id = ?, callback_hash = ? WHERE member_id = ?")
      .run(telegramId, hash(callback), row.member_id);
    return { ref: reference(row.start_hash), callback };
  });
}

type LinkResult = "confirmed" | "denied" | "expired" | "conflict";
export async function respondMemberLink(callback: string, telegramId: string, accept: boolean): Promise<LinkResult> {
  if (!validLinkToken(callback) || !validTelegramId(telegramId) || typeof accept !== "boolean") return "expired";
  const db = getDatabase();
  return db.transaction<LinkResult>(async () => {
    const row = await linkRequest("callback_hash", hash(callback), true);
    if (!row || row.telegram_id !== telegramId || (accept && row.confirmed)) return "expired";
    // The same sender may still withdraw before the web confirmation.
    if (!accept || await memberByTelegram(telegramId)) {
      await db.prepare("DELETE FROM member_telegram_link_requests WHERE member_id = ?").run(row.member_id);
      return accept ? "conflict" : "denied";
    }
    await db.prepare("UPDATE member_telegram_link_requests SET confirmed = 1 WHERE member_id = ?").run(row.member_id);
    return "confirmed";
  });
}

interface MemberLinkStatus {
  ref: string;
  expiresAt: number;
  telegramId: string | null;
  confirmed: boolean;
}

export async function memberLinkStatus(memberId: string): Promise<MemberLinkStatus | null> {
  const row = await linkRequest("member_id", memberId, false);
  return row ? { ref: reference(row.start_hash), expiresAt: row.expires_at, telegramId: row.telegram_id, confirmed: !!row.confirmed } : null;
}

async function consumeMemberLink(memberId: string, ref: string) {
  const row = await linkRequest("member_id", memberId, true);
  if (!row || reference(row.start_hash) !== ref) throw new DataValidationError(linkExpired);
  await getDatabase().prepare("DELETE FROM member_telegram_link_requests WHERE member_id = ?").run(memberId);
  return row;
}

export async function finishMemberLink(memberId: string, ref: string): Promise<void> {
  const db = getDatabase();
  const linked = await db.transaction(async () => {
    // Read the candidate first so writers always lock identity -> member -> request.
    const pending = await linkRequest("member_id", memberId, false);
    if (!pending || reference(pending.start_hash) !== ref) throw new DataValidationError(linkExpired);
    if (!pending.confirmed || !pending.telegram_id) throw new DataValidationError("请先在 Telegram 私聊中确认绑定。");
    await lockTelegramIdentity(pending.telegram_id);
    await requireUnlinkedLocal(memberId);
    const row = await consumeMemberLink(memberId, ref);
    if (row.start_hash !== pending.start_hash || !row.confirmed || row.telegram_id !== pending.telegram_id) {
      throw new DataValidationError(linkExpired);
    }
    // Commit consumption on a genuine conflict; a retry must obtain fresh confirmations.
    if (await memberByTelegram(row.telegram_id)) return false;
    await db.prepare("INSERT INTO member_telegram_links (member_id, telegram_id) VALUES (?, ?)").run(memberId, row.telegram_id);
    return true;
  });
  if (!linked) throw new DataValidationError(linkConflict);
}

export async function cancelMemberLink(memberId: string, ref: string): Promise<void> {
  await getDatabase().transaction(async () => consumeMemberLink(memberId, ref));
}

export async function startTelegram(ip: string) {
  const jar = await cookies();
  await cancelMfa(jar);
  const config = await getTelegramAccountConfig();
  if (!config) return { error: telegramOff };
  if (!await admit([[`telegram:ip:${ip}`, 15]])) return { error: limited };
  const db = getDatabase();
  // The /start payload cannot be used as a browser credential or to derive the chat-only code.
  const browser = token();
  const start = token();
  const startHash = hash(start);
  const expiresAt = Date.now() + challengeSeconds * 1000;
  await db.transaction(async () => {
    await forgetChallenge(cookieHash(jar, challengeCookie));
    await db.prepare("INSERT INTO member_telegram_challenges (browser_hash, start_hash, expires_at) VALUES (?, ?, ?)")
      .run(hash(browser), startHash, expiresAt);
  });
  jar.set(challengeCookie, browser, { ...cookieOptions, maxAge: challengeSeconds });
  return { ref: reference(startHash), url: `https://t.me/${config.username}?start=${start}`, expiresAt };
}

interface Challenge extends TelegramRequest {
  browser_hash: string;
  code_hash: string | null;
  failures: number;
  verified: number;
}

async function lockChallenge(key: TokenColumn | "browser_hash", value: string) {
  const byId = key === "browser_hash" ? "?" : `(SELECT browser_hash FROM member_telegram_challenges WHERE ${key} = ?)`;
  const row = await getDatabase().prepare(`SELECT * FROM member_telegram_challenges
    WHERE browser_hash = ${byId} FOR UPDATE`).get<Challenge>(value);
  if (!row || row[key] !== value) return null;
  if (row.expires_at > Date.now()) return row;
  await forgetChallenge(row.browser_hash);
  return null;
}

export async function pairTelegram(start: string, telegramId: string, secret: string) {
  if (!validLinkToken(start) || !validTelegramId(telegramId)) return null;
  const db = getDatabase();
  return db.transaction(async () => {
    const row = await lockChallenge("start_hash", hash(start));
    if (!row || row.telegram_id !== null) return null;
    const code = String(randomInt(100_000_000)).padStart(8, "0");
    const callback = token();
    await db.prepare(`UPDATE member_telegram_challenges SET telegram_id = ?, code_hash = ?, callback_hash = ?
      WHERE browser_hash = ?`).run(telegramId, codeHash(secret, row.start_hash, code), hash(callback), row.browser_hash);
    return { ref: reference(row.start_hash), code, callback };
  });
}

export async function confirmTelegram(callback: string, telegramId: string) {
  if (!validLinkToken(callback) || !validTelegramId(telegramId)) return false;
  const db = getDatabase();
  return db.transaction(async () => {
    const row = await lockChallenge("callback_hash", hash(callback));
    if (!row || row.telegram_id !== telegramId || row.confirmed) return false;
    await db.prepare("UPDATE member_telegram_challenges SET confirmed = 1 WHERE browser_hash = ?").run(row.browser_hash);
    return true;
  });
}

// A user may withdraw even an accidental confirmation until the browser consumes it.
export async function denyTelegram(callback: string, telegramId: string) {
  if (!validLinkToken(callback) || !validTelegramId(telegramId)) return false;
  return getDatabase().transaction(async () => {
    const row = await lockChallenge("callback_hash", hash(callback));
    if (!row || row.telegram_id !== telegramId) return false;
    await forgetChallenge(row.browser_hash);
    return true;
  });
}

export async function checkTelegram(ref: string, code: string, cancel: boolean) {
  const config = await getTelegramAccountConfig();
  if (!config) return { error: telegramOff };
  const jar = await cookies();
  const browser = cookieHash(jar, challengeCookie);
  const session = cookieHash(jar, sessionCookie);
  const db = getDatabase();
  let clear = false;
  let step: LoginStep | undefined;
  const result = await db.transaction(async () => {
    const pending = await db.prepare("SELECT * FROM member_telegram_challenges WHERE browser_hash = ?")
      .get<Challenge>(browser);
    if (!pending || reference(pending.start_hash) !== ref) return { error: expired };
    const candidate = !cancel && pending.telegram_id && pending.expires_at > Date.now()
      ? await lockTelegramMember(pending.telegram_id) : null;
    const row = await lockChallenge("browser_hash", browser);
    if (!row || row.start_hash !== pending.start_hash) {
      clear = true;
      return { error: expired };
    }
    if (cancel) {
      await forgetChallenge(browser);
      clear = true;
      return { state: "cancelled" };
    }
    if (!row.telegram_id || row.telegram_id !== pending.telegram_id) return { state: "waiting" };
    if (!row.verified) {
      if (!code) return { state: "code" };
      const expected = Buffer.from(codeHash(config.secret, row.start_hash, code));
      const saved = Buffer.from(row.code_hash ?? "");
      if (saved.length !== expected.length || !timingSafeEqual(saved, expected)) {
        if (row.failures >= 4) {
          await forgetChallenge(browser);
          clear = true;
          return { error: exhausted };
        }
        await db.prepare("UPDATE member_telegram_challenges SET failures = failures + 1 WHERE browser_hash = ?").run(browser);
        return { state: "code", hint: "验证码不正确，请核对私聊中的 8 位数字。" };
      }
      await db.prepare("UPDATE member_telegram_challenges SET verified = 1, code_hash = NULL WHERE browser_hash = ?").run(browser);
    }
    if (!row.confirmed) return { state: "confirm", telegramId: row.telegram_id };
    await forgetChallenge(browser);
    const member = candidate ?? await createTelegramMember(row.telegram_id);
    await revokeSession(session);
    step = await firstFactor(member.id, config.username);
    return { state: step.state };
  }).catch((error: unknown) => {
    if (error !== memberBanned) throw error;
    clear = true;
    return { error: expired };
  });
  if (step) await publishLogin(jar, step);
  else if (clear) jar.set(challengeCookie, "", { ...cookieOptions, maxAge: 0 });
  return result;
}
