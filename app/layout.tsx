import type { Metadata } from "next";
import { VisitLogger } from "@/components/visit-logger";
import "./globals.css";
import "../components/catalog.css";
import "./stations/[id]/detail.css";

export const metadata: Metadata = {
  title: "跑付平台",
  description: "查看跑付号台的报价、类型、模型和套餐信息。",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body>
        <VisitLogger />
        {children}
      </body>
    </html>
  );
}
