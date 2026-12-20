import "server-only";
import { dayAt, parseUnits } from "./usage-math";
import type { Reading } from "./usage-types";
import { getAgentDataRuntimeConfig, type AgentDataRuntimeConfig } from "./runtime-settings";

const maxBytes = 64 * 1024;
const forbiddenKeys = new Set(["__proto__", "prototype", "constructor"]);

function configuration() {
  const token = process.env.AGENTDATA_SUPPLIER_TOKEN?.trim();
  const field = process.env.AGENTDATA_USAGE_FIELD?.trim();
  const unitText = process.env.AGENTDATA_USAGE_UNIT?.trim();
  const timeZone = process.env.AGENTDATA_USAGE_TIMEZONE?.trim();
  if (!token || !/^[A-Za-z0-9._~+/-]+=*$/.test(token) || !field || field.length > 255 ||
      field.split(".").some(key => !/^[A-Za-z0-9_-]+$/.test(key) || forbiddenKeys.has(key)) ||
      !unitText || unitText.length > 40 || /\p{Cc}/u.test(unitText) || !timeZone || timeZone.length > 64) return null;
  try {
    dayAt(0, timeZone);
  } catch {
    return null;
  }
  return { token, field, unitText, timeZone };
}

export function usageConfig(): { timeZone: string; unitText: string; field: string } | null {
  const config = configuration();
  if (!config) return null;
  const { timeZone, unitText, field } = config;
  return { timeZone, unitText, field };
}

export async function runtimeUsageConfig(): Promise<AgentDataRuntimeConfig | null> {
  return getAgentDataRuntimeConfig();
}

async function readBody(response: Response): Promise<string> {
  if (!response.body) throw new Error();
  const reader = response.body.getReader();
  try {
    if (response.status !== 200 || response.redirected || Number(response.headers.get("content-length")) > maxBytes) {
      throw new Error();
    }
    // Limit the actual decoded stream, even when Content-Length is absent or compressed.
    const bytes = new Uint8Array(maxBytes);
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > maxBytes) throw new Error();
      bytes.set(value, length);
      length += value.byteLength;
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length));
  } finally {
    void reader.cancel().catch(() => {});
  }
}

function extractUnits(text: string, field: string): number {
  // Node 24 exposes the original JSON number token. Never round through a JS Number.
  let value: unknown = JSON.parse(text, (_key: string, item: unknown, context?: { source?: string }) =>
    typeof item === "number" ? context?.source : item);
  for (const key of field.split(".")) {
    if (!value || typeof value !== "object" || Array.isArray(value) || !Object.hasOwn(value, key)) throw new Error();
    value = (value as Record<string, unknown>)[key];
  }
  if (typeof value !== "string") throw new Error();
  return parseUnits(value);
}

export async function readUsage(
  accountId: string,
  fetcher: typeof fetch = fetch,
  configured: AgentDataRuntimeConfig | null = configuration(),
): Promise<Reading> {
  const config = configured;
  if (!config) throw new Error("用量同步未配置或配置无效。");
  if (typeof accountId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(accountId)) {
    throw new Error("用量账号标识无效。");
  }
  try {
    const start = Date.now();
    const url = `https://web.agentdata.vip/api/supplier/accounts/${accountId}/usage?range=today`;
    const response = await fetcher(url, {
      method: "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5_000),
      headers: { Authorization: `Bearer ${config.token}`, Accept: "application/json" },
    });
    const units = extractUnits(await readBody(response), config.field);
    const at = Date.now();
    const day = dayAt(at, config.timeZone);
    if (at < start || dayAt(start, config.timeZone) !== day) throw new Error();
    return { day, at, units };
  } catch {
    // Transport errors, JSON excerpts and validation errors may contain private data.
    throw new Error("无法确认当日累计用量，请重试或核对配置。");
  }
}
