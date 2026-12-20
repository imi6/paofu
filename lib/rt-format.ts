// Google OAuth refresh-token helpers for the toolbox page.
// Pure functions only: no network, no DOM, safe to unit test from node.
// No client credentials are bundled: users paste their own OAuth desktop client id/secret.

export interface OAuthClient {
  clientId: string;
  clientSecret: string;
}

export const RT_REDIRECT_URI = "http://localhost:8045/auth/callback";
export const RT_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const RT_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const RT_USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo";

export const RT_SCOPES = [
  "openid",
  "https://www.googleapis.com/auth/cloud-platform",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
  "https://www.googleapis.com/auth/cclog",
  "https://www.googleapis.com/auth/experimentsandconfigs",
  "https://www.googleapis.com/auth/aicode",
].join(" ");

export type RecordItem = {
  email: string;
  refresh_token: string;
  client_id?: string;
  client_secret?: string;
};

export type OutputFormat = "json_std" | "json_arr" | "json_full" | "rt_lines" | "combo_lines";

export const OUTPUT_FORMATS: OutputFormat[] = ["json_std", "json_arr", "json_full", "rt_lines", "combo_lines"];

export function isOutputFormat(value: string): value is OutputFormat {
  return (OUTPUT_FORMATS as string[]).includes(value);
}

export function buildAuthUrl(clientId: string, state: string): string {
  const params = new URLSearchParams({
    client_id: clientId.trim(),
    redirect_uri: RT_REDIRECT_URI,
    response_type: "code",
    scope: RT_SCOPES,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `${RT_AUTH_URL}?${params.toString()}`;
}

export function parseCallbackInput(raw: string): { code: string; urlState: string; error: string } {
  const s = String(raw ?? "").trim();
  if (!s) return { code: "", urlState: "", error: "" };
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      return {
        code: (u.searchParams.get("code") || "").trim(),
        urlState: (u.searchParams.get("state") || "").trim(),
        error: (u.searchParams.get("error") || "").trim(),
      };
    } catch {
      return { code: "", urlState: "", error: "" };
    }
  }
  if (s.includes("code=")) {
    const qs = s.startsWith("?") ? s.slice(1) : s;
    const p = new URLSearchParams(qs.split("#")[0]);
    return {
      code: (p.get("code") || "").trim(),
      urlState: (p.get("state") || "").trim(),
      error: (p.get("error") || "").trim(),
    };
  }
  return { code: s, urlState: "", error: "" };
}

function extractRecord(obj: unknown): RecordItem | null {
  if (!obj || typeof obj !== "object") return null;
  const o = obj as Record<string, unknown>;
  const rt = String(o.refresh_token ?? o.refreshToken ?? o.rt ?? "").trim();
  if (!rt) return null;
  const item: RecordItem = {
    email: String(o.email ?? o.account ?? "").trim(),
    refresh_token: rt,
  };
  const cid = String(o.client_id ?? o.clientId ?? "").trim();
  const secret = String(o.client_secret ?? o.clientSecret ?? "").trim();
  if (cid) item.client_id = cid;
  if (secret) item.client_secret = secret;
  return item;
}

export function parseConverterInput(raw: string): RecordItem[] {
  const text = String(raw ?? "").trim();
  if (!text) return [];

  if (text.startsWith("{") || text.startsWith("[")) {
    try {
      const parsed = JSON.parse(text);
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      const out = arr.map(extractRecord).filter((item): item is RecordItem => Boolean(item));
      if (out.length > 0) return out;
    } catch {
      // Fall through to line-based parsing.
    }
  }

  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const items: RecordItem[] = [];
  for (const line of lines) {
    if (line.startsWith("{")) {
      try {
        const single = extractRecord(JSON.parse(line));
        if (single) {
          items.push(single);
          continue;
        }
      } catch {
        // Not a JSON line.
      }
    }
    if (line.includes("----")) {
      const parts = line.split("----");
      const rt = parts.slice(1).join("----").trim();
      if (rt) items.push({ email: parts[0].trim(), refresh_token: rt });
      continue;
    }
    if (line.includes(",")) {
      const parts = line.split(",");
      const left = parts[0].trim();
      const right = parts.slice(1).join(",").trim();
      if (right.startsWith("1//")) {
        items.push({ email: left, refresh_token: right });
        continue;
      }
      if (left.startsWith("1//")) {
        items.push({ email: right, refresh_token: left });
        continue;
      }
    }
    const ws = line.split(/\s+/);
    if (ws.length >= 2) {
      const rtTok = ws.find(part => part.startsWith("1//"));
      const emailTok = ws.find(part => part.includes("@"));
      if (rtTok) {
        items.push({ email: emailTok || "", refresh_token: rtTok });
        continue;
      }
    }
    items.push({ email: "", refresh_token: line });
  }
  return items;
}

export function buildRecordPayload(items: RecordItem[], fmt: OutputFormat | "combo", client?: Partial<OAuthClient>): string {
  if (!items.length) return "";
  if (fmt === "rt_lines") {
    return items.map(it => it.refresh_token).join("\n");
  }
  if (fmt === "combo" || fmt === "combo_lines") {
    return items.map(it => (it.email ? `${it.email}----${it.refresh_token}` : it.refresh_token)).join("\n");
  }
  if (fmt === "json_full") {
    const mapped = items.map(it => {
      const obj: Record<string, string> = {
        type: "authorized_user",
        client_id: it.client_id || client?.clientId || "",
        client_secret: it.client_secret || client?.clientSecret || "",
        refresh_token: it.refresh_token,
        token_uri: RT_TOKEN_URL,
      };
      if (it.email) obj.email = it.email;
      return obj;
    });
    return JSON.stringify(mapped.length === 1 ? mapped[0] : mapped, null, 2);
  }
  const basic = items.map(it => {
    const obj: Record<string, string> = {};
    if (it.email) obj.email = it.email;
    obj.refresh_token = it.refresh_token;
    return obj;
  });
  if (fmt === "json_arr") {
    return JSON.stringify(basic, null, 2);
  }
  return JSON.stringify(basic.length === 1 ? basic[0] : basic, null, 2);
}

export function randomStateHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

export function safeFilename(email: string, fallback = "pf-refresh-tokens"): string {
  const cleaned = String(email || "").replace(/[^a-zA-Z0-9._@-]/g, "_");
  return `${cleaned || fallback}.json`;
}
