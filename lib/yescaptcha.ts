import "server-only";
import {
  validateYesCaptchaClientKey, validateYesCaptchaProxy, yesCaptchaBase,
  type YesCaptchaConfig,
} from "./yescaptcha-config";

export type YesCaptchaFailure =
  | "config"
  | "balance"
  | "proxy"
  | "challenge"
  | "timeout"
  | "unavailable"
  | "invalidResponse";

export class YesCaptchaError extends Error {
  constructor(readonly reason: YesCaptchaFailure) {
    // Do not retain upstream descriptions: they may contain account or proxy details.
    super("YesCaptcha request failed");
    this.name = "YesCaptchaError";
  }
}

export interface CloudflareClearance {
  cookies: Record<string, string>;
  userAgent: string;
  requestHeaders: Record<string, string>;
}

type JsonObject = Record<string, unknown>;
type Fetcher = typeof fetch;
const maxApiBytes = 256 * 1024;
const pollMs = 5_000;
const maxPolls = 36;
const forbiddenHeaders = new Set([
  "host", "cookie", "content-length", "connection", "accept-encoding", "content-type", "user-agent",
]);

function objectValue(value: unknown): JsonObject | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : null;
}

function invalidResponse(): never {
  throw new YesCaptchaError("invalidResponse");
}

function kindFor(errorCode: string): YesCaptchaFailure {
  if (/ERROR_ZERO_BALANCE|ERROR_KEY_QUOTA_EXCEEDED|ERROR_SETTLEMENT_FAILED/i.test(errorCode)) return "balance";
  if (/^ERROR_KEY_/i.test(errorCode)) return "config";
  if (/ERROR_REQUIRED_FIELDS/i.test(errorCode)) return "config";
  if (/^ERROR_PROXY_/i.test(errorCode)) return "proxy";
  if (/ERROR_CAPTCHA_UNSOLVABLE|ERROR_RECAPTCHA_TIMEOUT|ERROR_RECAPTCHA_INVALID_/i.test(errorCode)) return "challenge";
  if (/ERROR_TASK_TIMEOUT/i.test(errorCode)) return "timeout";
  if (/ERROR_NO_SLOT_AVAILABLE|ERROR_SERVICE_UNAVALIABLE|ERROR_INTERNAL_SERVER_ERROR|ERROR_IP_BLOCKED|ERROR_THREADS_MAXIMUM|ERROR_UNKNOWN/i.test(errorCode)) return "unavailable";
  return "invalidResponse";
}

async function readJson(response: Response): Promise<JsonObject> {
  if (response.status !== 200) {
    try { void response.body?.cancel().catch(() => {}); } catch { /* Ignore an untrusted error body. */ }
    throw new YesCaptchaError("unavailable");
  }
  if (response.redirected) {
    try { void response.body?.cancel().catch(() => {}); } catch { /* Ignore an untrusted error body. */ }
    invalidResponse();
  }
  const type = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (type !== "application/json") invalidResponse();
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxApiBytes)) invalidResponse();
  if (!response.body) invalidResponse();
  const reader = response.body.getReader();
  const bytes = new Uint8Array(maxApiBytes);
  let used = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || used + value.byteLength > maxApiBytes) invalidResponse();
      bytes.set(value, used);
      used += value.byteLength;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, used)); }
  catch { invalidResponse(); }
  try {
    const parsed = objectValue(JSON.parse(text));
    if (!parsed) invalidResponse();
    return parsed;
  } catch (error) {
    if (error instanceof YesCaptchaError) throw error;
    invalidResponse();
  }
}

async function callApi(fetcher: Fetcher, base: string, method: string, payload: JsonObject): Promise<JsonObject> {
  let response: Response;
  try {
    response = await fetcher(`${base}/${method}`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new YesCaptchaError("unavailable");
  }
  const result = await readJson(response);
  if (typeof result.errorId !== "number") invalidResponse();
  if (result.errorId !== 0) {
    const code = typeof result.errorCode === "string" ? result.errorCode : "";
    throw new YesCaptchaError(kindFor(code));
  }
  return result;
}

function validHeaderName(name: string) {
  return /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,128}$/.test(name) && !forbiddenHeaders.has(name.toLowerCase());
}

function readSolution(solution: unknown): CloudflareClearance {
  const source = objectValue(solution);
  if (!source) invalidResponse();
  const userAgent = typeof source.user_agent === "string" ? source.user_agent : source.userAgent;
  if (typeof userAgent !== "string" || userAgent.length < 10 || userAgent.length > 512 || /[\r\n\p{Cc}]/u.test(userAgent)) invalidResponse();

  const rawCookies = objectValue(source.cookies);
  if (!rawCookies) invalidResponse();
  const cookies: Record<string, string> = {};
  const entries = Object.entries(rawCookies);
  if (entries.length > 100) invalidResponse();
  for (const [name, value] of entries) {
    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,128}$/.test(name) || ["__proto__", "prototype", "constructor"].includes(name)) invalidResponse();
    if (typeof value !== "string" || value.length > 4096 || /[\r\n\p{Cc}]/u.test(value)) invalidResponse();
    cookies[name] = value;
  }
  if (!cookies.cf_clearance) invalidResponse();

  const requestHeaders: Record<string, string> = {};
  if (source.request_headers !== undefined) {
    const rawHeaders = objectValue(source.request_headers);
    if (!rawHeaders) invalidResponse();
    const headerEntries = Object.entries(rawHeaders);
    if (headerEntries.length > 80) invalidResponse();
    for (const [name, value] of headerEntries) {
      if (typeof value !== "string") continue;
      if (name.toLowerCase() === "cookie") {
        // The solver's Cookie header can include companion Cloudflare cookies (for example
        // __cf_bm) that are absent from `solution.cookies`. Merge their names into the cookie
        // jar instead of forwarding the header verbatim; the explicit `cookies` field wins.
        if (value.length <= 16_384 && !/[\r\n\x00-\x1f\x7f]/.test(value)) {
          for (const part of value.split(";")) {
            const piece = part.trim();
            const separator = piece.indexOf("=");
            if (separator <= 0) continue;
            const cookieName = piece.slice(0, separator).trim();
            const cookieValue = piece.slice(separator + 1).trim();
            if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,128}$/.test(cookieName)) continue;
            if (["__proto__", "prototype", "constructor"].includes(cookieName)) continue;
            if (!cookieValue || cookieValue.length > 4096 || /[\r\n\p{Cc}]/u.test(cookieValue)) continue;
            if (Object.hasOwn(cookies, cookieName)) continue;
            if (Object.keys(cookies).length >= 100) break;
            cookies[cookieName] = cookieValue;
          }
        }
        continue;
      }
      // request_headers is optional replay data; skip individual malformed entries instead of
      // discarding an otherwise valid clearance (cookies + user_agent are what Cloudflare checks).
      if (value.length > 1024 || /[\r\n\p{Cc}]/u.test(value)) continue;
      if (validHeaderName(name)) requestHeaders[name.toLowerCase()] = value;
    }
  }
  return { cookies, userAgent, requestHeaders };
}

export async function solveYesCaptchaCloudflare(
  config: YesCaptchaConfig,
  deps: { fetcher?: Fetcher; sleep?: (ms: number) => Promise<void> } = {},
): Promise<CloudflareClearance> {
  const clientKey = validateYesCaptchaClientKey(config.clientKey);
  if (!(config.proxy ?? "").trim()) throw new YesCaptchaError("proxy");
  const proxy = validateYesCaptchaProxy(config.proxy ?? "");
  const fetcher = deps.fetcher ?? fetch;
  const sleep = deps.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const base = yesCaptchaBase(config.node);
  const created = await callApi(fetcher, base, "createTask", {
    clientKey,
    task: {
      type: "CloudFlareTaskS3",
      websiteURL: "https://agy.bykey.ai/",
      // CloudFlareTaskS3 requires a proxy; cf_clearance is bound to this exit IP, so the
      // Liangxu transport must reuse the same proxy.
      proxy,
      requiredCookies: ["cf_clearance"],
      blockImage: true,
    },
  });
  const taskId = created.taskId;
  if (typeof taskId !== "string" || taskId.length < 8 || taskId.length > 256 || !/^[\x21-\x7e]+$/.test(taskId)) invalidResponse();

  for (let attempt = 0; attempt < maxPolls; attempt++) {
    await sleep(pollMs);
    const result = await callApi(fetcher, base, "getTaskResult", { clientKey, taskId });
    if (result.status === "processing") continue;
    if (result.status === "ready") return readSolution(result.solution);
    invalidResponse();
  }
  throw new YesCaptchaError("timeout");
}

/**
 * Solves a Cloudflare Turnstile widget with YesCaptcha's proxyless task and
 * returns the widget token. The token is only sent to the target login API.
 */
export async function solveYesCaptchaTurnstile(
  config: YesCaptchaConfig,
  input: { websiteURL: string; websiteKey: string },
  deps: { fetcher?: Fetcher; sleep?: (ms: number) => Promise<void> } = {},
): Promise<string> {
  const clientKey = validateYesCaptchaClientKey(config.clientKey);
  const websiteURL = input.websiteURL.trim();
  const websiteKey = input.websiteKey.trim();
  if (!/^https:\/\/[^\s\p{Cc}]+$/u.test(websiteURL) || !/^[\x21-\x7e]{1,256}$/.test(websiteKey)) {
    invalidResponse();
  }
  const fetcher = deps.fetcher ?? fetch;
  const sleep = deps.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const base = yesCaptchaBase(config.node);
  const proxy = (config.proxy ?? "").trim() ? validateYesCaptchaProxy(config.proxy ?? "") : "";
  const tasks: JsonObject[] = [{ type: "TurnstileTaskProxyless", websiteURL, websiteKey }];
  if (proxy) tasks.push({ type: "TurnstileTask", websiteURL, websiteKey, proxy });
  let lastError: YesCaptchaError | null = null;
  for (const task of tasks) {
    try {
      const created = await callApi(fetcher, base, "createTask", { clientKey, task });
      const taskId = created.taskId;
      if (typeof taskId !== "string" || taskId.length < 8 || taskId.length > 256 || !/^[\x21-\x7e]+$/.test(taskId)) invalidResponse();

      for (let attempt = 0; attempt < maxPolls; attempt++) {
        await sleep(pollMs);
        const result = await callApi(fetcher, base, "getTaskResult", { clientKey, taskId });
        if (result.status === "processing") continue;
        if (result.status === "ready") {
          const solution = objectValue(result.solution);
          const token = solution?.token;
          if (typeof token !== "string" || token.length < 16 || token.length > 8192 || /[\s\p{Cc}]/u.test(token)) invalidResponse();
          return token;
        }
        invalidResponse();
      }
      throw new YesCaptchaError("timeout");
    } catch (error) {
      if (!(error instanceof YesCaptchaError)) throw error;
      lastError = error;
      if (error.reason === "balance" || error.reason === "config") throw error;
    }
  }
  throw lastError ?? new YesCaptchaError("unavailable");
}
