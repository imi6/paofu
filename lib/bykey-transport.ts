import "server-only";
import { spawn } from "node:child_process";
import { join } from "node:path";
import type { CloudflareClearance } from "./yescaptcha";

export type BykeyTransportFailure = "transport_missing" | "unavailable" | "invalid" | "auth" | "challenge";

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

const maxOutputBytes = 16 * 1024 * 1024;

function transportFailure(code: unknown): BykeyTransportFailure {
  return code === "transport_missing" || code === "unavailable" || code === "invalid" ||
    code === "auth" || code === "challenge" ? code : "unavailable";
}

export async function runBykeyTransport(
  input: BykeyTransportInput,
  options: { python?: string; script?: string; timeoutMs?: number } = {},
): Promise<BykeyTransportResult> {
  const python = options.python ?? (process.env.BYKEY_PYTHON_BIN?.trim() || (process.platform === "win32" ? "python" : "python3"));
  const script = options.script ?? join(process.cwd(), "scripts", "bykey-transport.py");
  const timeoutMs = options.timeoutMs ?? 60_000;
  const payload = JSON.stringify({
    username: input.username,
    password: input.password,
    proxy: input.proxy ?? "",
    ...(input.clearance ? {
      userAgent: input.clearance.userAgent,
      cookies: input.clearance.cookies,
      requestHeaders: input.clearance.requestHeaders,
    } : {}),
  });

  return await new Promise<BykeyTransportResult>((resolve, reject) => {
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
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          reject(new BykeyTransportError("invalid"));
          return;
        }
        const result = parsed as Record<string, unknown>;
        if (result.ok === false) {
          reject(new BykeyTransportError(transportFailure(result.code)));
          return;
        }
        if (result.ok !== true || !Array.isArray(result.products) || !result.bills || typeof result.bills !== "object" || Array.isArray(result.bills)) {
          reject(new BykeyTransportError("invalid"));
          return;
        }
        const products = result.products;
        if (products.length > 20 || products.some(p => typeof p !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(p))) {
          reject(new BykeyTransportError("invalid"));
          return;
        }
        const bills: Record<string, unknown[]> = {};
        for (const product of products as string[]) {
          const rows = (result.bills as Record<string, unknown>)[product];
          if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== "object" || Array.isArray(row))) {
            reject(new BykeyTransportError("invalid"));
            return;
          }
          bills[product] = rows;
        }
        resolve({ products: products as string[], bills });
      });
    });
    timer = setTimeout(() => {
      child.kill();
      finish(() => reject(new BykeyTransportError("unavailable")));
    }, timeoutMs);
    child.stdin.end(payload, "utf8");
  });
}
