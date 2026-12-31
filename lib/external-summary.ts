export type ExternalProvider = "apihub" | "bykey" | "119" | "g1" | "kangaroo" | "supper" | "tmd" | "nonoapi" | "hotkey" | "oai" | "8088" | "xlink" | "lk999";

export type ExternalSummary = {
  provider: ExternalProvider;
  masked: string;
  totalUsd: string;
  settledUsd: string;
  unsettledUsd: string;
  entryCount: number;
  fetchedAt: string;
  todayUsd?: string;
  yesterdayUsd?: string;
  range14dUsd?: string;
  dailyAvgUsd?: string;
};

type RawSummary = Omit<ExternalSummary, "provider" | "masked"> & { username: string };
const optionalUsdKeys = ["todayUsd", "yesterdayUsd", "range14dUsd", "dailyAvgUsd"] as const;

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });
const invalidAccountChar = /[\s\p{Cc}\p{Cs}\p{Bidi_Control}]/u;

function characters(value: string): string[] {
  return Array.from(graphemes.segment(value), part => part.segment);
}

export function maskExternalAccount(username: string): string {
  if (typeof username !== "string" || username.length > 256 || invalidAccountChar.test(username) || username.includes("*")) {
    throw new TypeError("Invalid external account");
  }
  const chars = characters(username);
  if (chars.length < 5) return "***";
  return `${chars.slice(0, 2).join("")}***${chars.slice(-2).join("")}`;
}

function isMasked(value: unknown): value is string {
  if (value === "***") return true;
  if (typeof value !== "string" || value.length > 64 || invalidAccountChar.test(value)) return false;
  const sides = /^([^*]+)\*{3}([^*]+)$/.exec(value);
  return !!sides && characters(sides[1]).length === 2 && characters(sides[2]).length === 2;
}

// Match knife-usd's four-place strings. Each amount was rounded independently.
function isUsd(value: unknown): value is string {
  return typeof value === "string" && value.length <= 64 && /^-?\d+\.\d{4}$/.test(value);
}

function isTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return false;
  const date = new Date(value);
  const canonical = value.length === 20 ? value.slice(0, -1) + ".000Z" : value;
  return Number.isFinite(date.getTime()) && date.toISOString() === canonical;
}

export function parseExternalSummary(value: unknown): ExternalSummary {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Invalid external summary");
  const row = value as Record<string, unknown>;
  const { provider, masked, totalUsd, settledUsd, unsettledUsd, entryCount, fetchedAt } = row;
  if (
    (provider !== "apihub" && provider !== "bykey" && provider !== "119" && provider !== "g1" &&
      provider !== "kangaroo" && provider !== "supper" && provider !== "tmd" && provider !== "nonoapi" &&
      provider !== "hotkey" && provider !== "oai" && provider !== "8088" && provider !== "xlink" && provider !== "lk999") || !isMasked(masked) ||
    !isUsd(totalUsd) || !isUsd(settledUsd) || !isUsd(unsettledUsd) ||
    typeof entryCount !== "number" || !Number.isSafeInteger(entryCount) || entryCount < 0 ||
    !isTimestamp(fetchedAt)
  ) throw new TypeError("Invalid external summary");
  const result: ExternalSummary = { provider, masked, totalUsd, settledUsd, unsettledUsd, entryCount, fetchedAt };
  for (const key of optionalUsdKeys) {
    if (row[key] === undefined) continue;
    if (!isUsd(row[key])) throw new TypeError("Invalid external summary");
    result[key] = row[key] as string;
  }
  return result;
}

export function displaySummary(provider: ExternalProvider, raw: RawSummary): ExternalSummary {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new TypeError("Invalid external summary");
  const { username, totalUsd, settledUsd, unsettledUsd, entryCount, fetchedAt } = raw;
  if (username === "") throw new TypeError("Invalid external account");
  const payload: Record<string, unknown> = { provider, masked: maskExternalAccount(username), totalUsd, settledUsd, unsettledUsd, entryCount, fetchedAt };
  for (const key of optionalUsdKeys) if (raw[key] !== undefined) payload[key] = raw[key];
  return parseExternalSummary(payload);
}
