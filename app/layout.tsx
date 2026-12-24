import type { Metadata } from "next";
import { headers } from "next/headers";
import { cache } from "react";
import { IconProvider } from "@/components/icon-provider";
import { FeedbackProvider } from "@/components/feedback-popup";
import type { IconMap } from "@/lib/icon-catalog";
import { getIconMap } from "@/lib/site-icons";
import { VisitLogger } from "@/components/visit-logger";
import { I18nProvider } from "@/components/i18n";
import { LiquidGlassFilter } from "@/components/liquid-glass-filter";
import { ThemeScript } from "@/components/theme-script";
import { getI18n } from "@/lib/i18n-server";
import "./globals.css";
import "../components/catalog.css";
import "./stations/[id]/detail.css";

// Share one version map between the document head and visible icons per request.
const getRequestIcons = cache(async (): Promise<IconMap> => {
  try {
    return await getIconMap();
  } catch {
    // An unavailable icon store must not block the login or error pages.
    return {};
  }
});

export async function generateMetadata(): Promise<Metadata> {
  const [{ t }, { favicon }] = await Promise.all([getI18n(), getRequestIcons()]);
  return {
    title: t("跑付平台", "Paofu"),
    icons: favicon
      ? { icon: { url: favicon, type: "image/png", sizes: "256x256" }, apple: favicon }
      : { icon: "/favicon.ico" },
    description: t("查询号台报价与库存，跟踪行情变化，自助领号并核对个人账单。", "Compare platform rates and availability, track changes, claim seats and review your bills."),
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const [{ locale }, icons, requestHeaders] = await Promise.all([getI18n(), getRequestIcons(), headers()]);
  const csp = requestHeaders.get("content-security-policy") ?? "";
  const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
  return (
    <html lang={locale} suppressHydrationWarning>
      <head>
        <ThemeScript nonce={nonce} />
      </head>
      <body>
        <LiquidGlassFilter />
        <VisitLogger />
        <I18nProvider locale={locale}>
          <IconProvider icons={icons}>
            <FeedbackProvider>{children}</FeedbackProvider>
          </IconProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
