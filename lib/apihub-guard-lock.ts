import "server-only";

/** Encrypted rotating `_ok3_` cookie store used to pass APIHub's browser verification. */
export interface ApiHubCookieJar {
  read(): Promise<string | null>;
  write(cookie: string): Promise<void>;
}

const guardCookiePattern = /^[A-Za-z0-9._~+/=-]{1,512}$/;
let guardCookieQueue: Promise<void> = Promise.resolve();

/** Serializes all APIHub requests so a rotated cookie is never overwritten with a stale one. */
export async function withApiHubGuardCookieLock<T>(
  cookies: ApiHubCookieJar | undefined,
  task: () => Promise<T>,
): Promise<T> {
  if (!cookies) return task();
  const previous = guardCookieQueue;
  let release!: () => void;
  guardCookieQueue = new Promise<void>(resolve => { release = resolve; });
  await previous;
  try { return await task(); }
  finally { release(); }
}

export function responseGuardCookie(response: Response): string | null {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const lines = typeof headers.getSetCookie === "function"
    ? headers.getSetCookie()
    : [headers.get("set-cookie") ?? ""];
  for (const line of lines) {
    const match = /(?:^|[,;]\s*)_ok3_=([^;,]*)/.exec(line);
    if (match && guardCookiePattern.test(match[1])) return match[1];
  }
  return null;
}
