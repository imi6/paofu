import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { i18n, localeCookie, resolveLocale } from "./i18n";

// React's request-scoped cache keeps layout, metadata and server pages in sync.
export const getI18n = cache(async () => {
  const [jar, request] = await Promise.all([cookies(), headers()]);
  return i18n(resolveLocale(jar.get(localeCookie)?.value, request.get("accept-language")));
});
