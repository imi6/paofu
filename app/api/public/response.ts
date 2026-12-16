import { defaultLocale, localeFromRequest, translate } from "@/lib/i18n";

const headers = { "Cache-Control": "no-store, max-age=0", "X-Content-Type-Options": "nosniff" };

export function publicJson(data: object, status = 200) {
  return Response.json(data, { status, headers });
}

export function unavailable(request?: Request) {
  const locale = request ? localeFromRequest(request) : defaultLocale;
  const error = translate(locale, "服务暂时不可用，请稍后重试。", "Service unavailable. Please try again later.");
  return publicJson({ error }, 503);
}
