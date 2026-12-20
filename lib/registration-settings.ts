import "server-only";

import { DataValidationError, getDatabase, VersionConflictError } from "./db";
import { emailAllowed, parseDomains, parseEmail } from "./email-policy";
import type { RegistrationPolicy } from "./registration-types";

type SettingsRow = {
  revision: number;
  local_enabled: number;
  registration_open: number;
  email_mode: RegistrationPolicy["emailMode"];
  allow_domains: string;
  deny_domains: string;
  block_disposable: number;
};

const maxRevision = 2_147_483_647;

function domains(values: string[]): string[] {
  if (!Array.isArray(values)) throw new DataValidationError("邮箱域名列表格式不正确。");
  for (const value of values) {
    if (typeof value !== "string" || !value.trim()) throw new DataValidationError("邮箱域名格式不正确。");
  }
  return parseDomains(values.join("\n"));
}

function normalize(policy: RegistrationPolicy): RegistrationPolicy {
  const { localEnabled, registrationOpen, emailMode, allowDomains, denyDomains, blockDisposable, revision } = policy;
  if (typeof localEnabled !== "boolean" || typeof registrationOpen !== "boolean" || typeof blockDisposable !== "boolean" ||
      (emailMode !== "optional" && emailMode !== "required" && emailMode !== "verified") ||
      !Number.isInteger(revision) || revision < 0 || revision > maxRevision) {
    throw new DataValidationError("会员注册设置格式不正确。");
  }
  // 用实际注册规则检查别名、父域及临时邮箱拦截，避免允许的域名实际上无法注册。
  if (allowDomains.some((domain) => !emailAllowed(parseEmail(`a@${domain}`), policy))) {
    throw new DataValidationError("允许的邮箱域名与拦截规则冲突。");
  }
  return {
    localEnabled, registrationOpen, allowDomains, denyDomains, blockDisposable, revision,
    emailMode: emailMode === "optional" && (allowDomains.length || denyDomains.length) ? "required" : emailMode,
  };
}

function flag(value: number): boolean {
  if (value !== 0 && value !== 1) throw new Error("Invalid registration setting");
  return value === 1;
}

export async function getRegistrationPolicy(lock = false): Promise<RegistrationPolicy> {
  const db = getDatabase();
  if (lock && !db.inTransaction) throw new Error("Registration policy lock requires a transaction");
  const select = db.prepare(`SELECT revision, local_enabled, registration_open, email_mode,
    allow_domains, deny_domains, block_disposable FROM member_registration_settings WHERE id=1${lock ? " FOR UPDATE" : ""}`);
  let row = await select.get<SettingsRow>();
  const enabled = process.env.MEMBER_REGISTRATION === "true";
  if (!row && lock) {
    // Reserve the singleton for concurrent first writes. Revision 0 is only a lock,
    // not an admin override of the deployment's registration flag.
    await db.prepare(`INSERT INTO member_registration_settings
      (id, revision, local_enabled, registration_open, email_mode, allow_domains, deny_domains, block_disposable, updated_at)
      VALUES (1, 0, ?, ?, 'optional', '', '', 1, ?) ON DUPLICATE KEY UPDATE id=id`)
      .run(enabled, enabled, new Date().toISOString());
    row = await select.get<SettingsRow>();
    if (!row) throw new Error("Registration settings unavailable");
  }
  if (!row || row.revision === 0) return {
    localEnabled: enabled, registrationOpen: enabled, emailMode: "optional",
    allowDomains: [], denyDomains: [], blockDisposable: true, revision: 0,
  };
  return normalize({
    localEnabled: flag(row.local_enabled), registrationOpen: flag(row.registration_open),
    emailMode: row.email_mode, allowDomains: parseDomains(row.allow_domains), denyDomains: parseDomains(row.deny_domains),
    blockDisposable: flag(row.block_disposable), revision: row.revision,
  });
}

function policyChanges(current: RegistrationPolicy, next: RegistrationPolicy) {
  const changes: Record<string, { oldValue: unknown; newValue: unknown }> = {};
  for (const key of ["localEnabled", "registrationOpen", "emailMode", "blockDisposable"] as const) {
    if (current[key] !== next[key]) changes[key] = { oldValue: current[key], newValue: next[key] };
  }
  for (const key of ["allowDomains", "denyDomains"] as const) {
    if (current[key].join("\n") !== next[key].join("\n")) {
      changes[key] = { oldValue: current[key].length, newValue: next[key].length };
    }
  }
  return changes;
}

export async function saveRegistrationPolicy(input: RegistrationPolicy, actor: string): Promise<RegistrationPolicy> {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      typeof actor !== "string" || !actor.trim() || /[\r\n\0]/.test(actor)) {
    throw new DataValidationError("会员注册设置或操作人无效。");
  }
  const next = normalize({ ...input, allowDomains: domains(input.allowDomains), denyDomains: domains(input.denyDomains) });
  const db = getDatabase();
  return db.transaction(async () => {
    const current = await getRegistrationPolicy(true);
    if (next.revision !== current.revision) throw new VersionConflictError();
    const changes = policyChanges(current, next);
    if (current.revision !== 0 && !Object.keys(changes).length) return current;
    if (current.revision === maxRevision) throw new DataValidationError("会员注册设置版本号已达上限。");

    const now = new Date().toISOString();
    const result = await db.prepare(`UPDATE member_registration_settings SET revision=revision+1,
      local_enabled=?, registration_open=?, email_mode=?, allow_domains=?, deny_domains=?, block_disposable=?, updated_at=?
      WHERE id=1 AND revision=?`).run(next.localEnabled, next.registrationOpen, next.emailMode,
      next.allowDomains.join("\n"), next.denyDomains.join("\n"), next.blockDisposable, now, current.revision);
    if (result.changes !== 1) throw new VersionConflictError();
    const log = await db.prepare(`INSERT INTO change_logs (station_id, station_name, \`action\`, actor, changes_json, created_at)
      VALUES (NULL, '会员注册设置', '更新会员注册设置', ?, ?, ?)`).run(actor.trim(), JSON.stringify(changes), now);
    if (log.changes !== 1) throw new Error("Registration settings audit failed");
    return { ...next, revision: current.revision + 1 };
  });
}
