import "server-only";
import { spawn } from "node:child_process";
import { join } from "node:path";
import type { CloudflareClearance } from "./yescaptcha";

export type BykeyTransportFailure =
  | "transport_missing" | "unavailable" | "invalid" | "auth" | "challenge"
  | "captcha_required" | "rate_limit" | "proxy" | "timeout" | "network" | "session" | "upstream"
  | "conflict" | "forbidden" | "rejected";

export class BykeyTransportError extends Error {
  constructor(readonly code: BykeyTransportFailure) {
    super("Liangxu transport failed");
    this.name = "BykeyTransportError";
  }
}

export interface BykeyTransportInput {
  username: string;
  password: string;
  /** Empty or omitted means the transport connects directly without a proxy. */
  proxy?: string;
  /** Omitted on the first direct attempt; only supplied after Cloudflare challenges it. */
  clearance?: CloudflareClearance;
}

export interface BykeyTransportResult {
  products: string[];
  bills: Record<string, unknown[]>;
}

export interface BykeyUsageTransportTotals {
  accounts: number;
  requests: number;
  tokens: number;
  usd: string;
  cny: string;
}

export interface BykeyUsageTransportPerson {
  username: string;
  name: string;
  team: string;
  uiRole: string;
  accounts: number;
  requests: number;
  tokens: number;
  usd: string;
  cny: string;
  hasData: boolean;
}

export interface BykeyUsageTransportResult {
  product: string;
  from: string;
  to: string;
  total: BykeyUsageTransportTotals | null;
  uncertainTokens: boolean;
  personRows: number;
  people: BykeyUsageTransportPerson[];
}

export interface BykeyUsageTransportInput extends BykeyTransportInput {
  product: string;
  from: string;
  to: string;
}

export interface BykeyMembersTransportResult {
  usernames: string[];
  total: number;
  truncated: boolean;
}

export interface BykeyCreateMemberTransportInput extends BykeyTransportInput {
  name: string;
  memberUsername: string;
  memberPassword: string;
}

export interface BykeyCreateMemberTransportResult {
  username: string;
}

const maxOutputBytes = 16 * 1024 * 1024;
const deliveryDate = /^\d{4}-\d{2}-\d{2}$/;
const memberUsernamePattern = /^[A-Za-z0-9_.@-]{2,64}$/;
const listedUsernamePattern = /^[A-Za-z0-9_.@-]{1,128}$/;
const safeLine = /^[^\r\n\x00-\x1f\x7f]*$/;

const knownFailures = new Set<BykeyTransportFailure>([
  "transport_missing", "unavailable", "invalid", "auth", "challenge",
  "captcha_required", "rate_limit", "proxy", "timeout", "network", "session", "upstream",
  "conflict", "forbidden", "rejected",
]);

function transportFailure(code: unknown): BykeyTransportFailure {
  return typeof code === "string" && knownFailures.has(code as BykeyTransportFailure)
    ? code as BykeyTransportFailure
    : "unavailable";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function spawnTransport(
  payload: string,
  options: { python?: string; script?: string; timeoutMs?: number },
): Promise<Record<string, unknown>> {
  const python = options.python ?? (process.env.BYKEY_PYTHON_BIN?.trim() || (process.platform === "win32" ? "python" : "python3"));
  const script = options.script ?? join(process.cwd(), "scripts", "bykey-transport.py");
  const timeoutMs = options.timeoutMs ?? 120_000;

  return new Promise<Record<string, unknown>>((resolve, reject) => {
    let settled = false;
    let output = "";
    let outputBytes = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      callback();
    };
    const child = spawn(python, ["-X", "utf8", script], {
      cwd: process.cwd(),
      env: { ...process.env, PYTHONIOENCODING: "utf-8" },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    child.once("error", error => {
      const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
      finish(() => reject(new BykeyTransportError(missing ? "transport_missing" : "unavailable")));
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (settled) return;
      outputBytes += Buffer.byteLength(chunk);
      if (outputBytes > maxOutputBytes) {
        child.kill();
        finish(() => reject(new BykeyTransportError("invalid")));
        return;
      }
      output += chunk;
    });
    child.stderr.on("data", () => { /* Never forward transport stderr: it can include account details. */ });
    child.stdin.on("error", () => { /* The close/error handler reports the failure. */ });
    child.once("close", (code, signal) => {
      finish(() => {
        if (code !== 0 || signal) {
          reject(new BykeyTransportError("unavailable"));
          return;
        }
        let parsed: unknown;
        try { parsed = JSON.parse(output); } catch { reject(new BykeyTransportError("invalid")); return; }
        if (!isPlainObject(parsed)) {
          reject(new BykeyTransportError("invalid"));
          return;
        }
        if (parsed.ok === false) {
          reject(new BykeyTransportError(transportFailure(parsed.code)));
          return;
        }
        if (parsed.ok !== true) {
          reject(new BykeyTransportError("invalid"));
          return;
        }
        resolve(parsed);
      });
    });
    timer = setTimeout(() => {
      child.kill();
      finish(() => reject(new BykeyTransportError("unavailable")));
    }, timeoutMs);
    child.stdin.end(payload, "utf8");
  });
}

function clearanceFields(input: BykeyTransportInput) {
  return input.clearance ? {
    userAgent: input.clearance.userAgent,
    cookies: input.clearance.cookies,
    requestHeaders: input.clearance.requestHeaders,
  } : {};
}

export async function runBykeyTransport(
  input: BykeyTransportInput,
  options: { python?: string; script?: string; timeoutMs?: number } = {},
): Promise<BykeyTransportResult> {
  const payload = JSON.stringify({
    mode: "bills",
    username: input.username,
    password: input.password,
    proxy: input.proxy ?? "",
    ...clearanceFields(input),
  });
  const result = await spawnTransport(payload, options);
  if (!Array.isArray(result.products) || !isPlainObject(result.bills)) {
    throw new BykeyTransportError("invalid");
  }
  const products = result.products;
  if (products.length > 20 || products.some(p => typeof p !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(p))) {
    throw new BykeyTransportError("invalid");
  }
  const bills: Record<string, unknown[]> = {};
  for (const product of products as string[]) {
    const rows = result.bills[product];
    if (!Array.isArray(rows) || rows.some(row => !isPlainObject(row))) {
      throw new BykeyTransportError("invalid");
    }
    bills[product] = rows;
  }
  return { products: products as string[], bills };
}

export async function runBykeyUsageTransport(
  input: BykeyUsageTransportInput,
  options: { python?: string; script?: string; timeoutMs?: number } = {},
): Promise<BykeyUsageTransportResult> {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(input.product) || !deliveryDate.test(input.from) || !deliveryDate.test(input.to)) {
    throw new BykeyTransportError("invalid");
  }
  const payload = JSON.stringify({
    mode: "usage",
    product: input.product,
    from: input.from,
    to: input.to,
    username: input.username,
    password: input.password,
    proxy: input.proxy ?? "",
    ...clearanceFields(input),
  });
  // Per-member refresh adds one request per member, so allow a longer overall budget.
  const result = await spawnTransport(payload, { timeoutMs: 600_000, ...options });
  if (result.mode !== "usage" || !isPlainObject(result.usage)) {
    throw new BykeyTransportError("invalid");
  }
  // Field-level validation is performed again in lib/bykey.ts before persistence.
  return result.usage as unknown as BykeyUsageTransportResult;
}

export async function runBykeyListMembersTransport(
  input: BykeyTransportInput & { query?: string; limit?: number },
  options: { python?: string; script?: string; timeoutMs?: number } = {},
): Promise<BykeyMembersTransportResult> {
  const query = input.query ?? "";
  const limit = input.limit ?? 50;
  if (!safeLine.test(query) || query.length > 64 || !/^[A-Za-z0-9_.@-]*$/.test(query) ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new BykeyTransportError("invalid");
  }
  const payload = JSON.stringify({
    mode: "list_members",
    username: input.username,
    password: input.password,
    proxy: input.proxy ?? "",
    query,
    limit,
    ...clearanceFields(input),
  });
  const result = await spawnTransport(payload, options);
  if (result.mode !== "list_members" || !Array.isArray(result.members)) {
    throw new BykeyTransportError("invalid");
  }
  const members = result.members;
  if (members.length > 1000) throw new BykeyTransportError("invalid");
  const usernames: string[] = [];
  const seen = new Set<string>();
  for (const raw of members) {
    if (!isPlainObject(raw) || typeof raw.username !== "string" || !listedUsernamePattern.test(raw.username)) {
      throw new BykeyTransportError("invalid");
    }
    const normalized = raw.username.toLowerCase();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    usernames.push(raw.username);
  }
  const total = result.total;
  if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 0 || total > 1_000_000) {
    throw new BykeyTransportError("invalid");
  }
  if (typeof result.truncated !== "boolean") throw new BykeyTransportError("invalid");
  return { usernames, total, truncated: result.truncated };
}

export async function runBykeyCreateMemberTransport(
  input: BykeyCreateMemberTransportInput,
  options: { python?: string; script?: string; timeoutMs?: number } = {},
): Promise<BykeyCreateMemberTransportResult> {
  const { name, memberUsername, memberPassword } = input;
  if (typeof name !== "string" || !name || name.length > 100 || !safeLine.test(name) || !name.trim() ||
      typeof memberUsername !== "string" || !memberUsernamePattern.test(memberUsername) ||
      typeof memberPassword !== "string" || memberPassword.length < 15 || memberPassword.length > 128 ||
      !safeLine.test(memberPassword) || memberPassword.trim().length < 15 ||
      memberPassword.toLowerCase() === memberUsername.toLowerCase()) {
    throw new BykeyTransportError("invalid");
  }
  const payload = JSON.stringify({
    mode: "create_member",
    username: input.username,
    password: input.password,
    proxy: input.proxy ?? "",
    memberName: name.trim(),
    memberUsername,
    memberPassword,
    ...clearanceFields(input),
  });
  const result = await spawnTransport(payload, options);
  if (result.mode !== "create_member" || !isPlainObject(result.member) ||
      typeof result.member.username !== "string" || result.member.username.toLowerCase() !== memberUsername.toLowerCase()) {
    throw new BykeyTransportError("invalid");
  }
  return { username: result.member.username };
}
