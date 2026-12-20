import type { Metadata } from "next";
import { VisitLogger } from "@/components/visit-logger";
import { I18nProvider } from "@/components/i18n";
import { LiquidGlassFilter } from "@/components/liquid-glass-filter";
import { getI18n } from "@/lib/i18n-server";
import "./globals.css";
import "../components/catalog.css";
import "./stations/[id]/detail.css";

export async function generateMetadata(): Promise<Metadata> {
  const {t} = await getI18n();
  return {
    title: t("跑付平台", "Paofu"),
    description: t("查询号台报价与库存，跟踪行情变化，自助领号并核对个人账单。", "Compare platform rates and availability, track changes, claim seats and review your bills."),
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const {locale} = await getI18n();
  return (
    <html lang={locale}>
      <body>
        <LiquidGlassFilter />
        <VisitLogger />
        <I18nProvider locale={locale}>{children}</I18nProvider>
      </body>
    </html>
  );
}
