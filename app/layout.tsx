import type { Metadata } from "next";
import "./globals.css";
import "../components/catalog.css";
import "./stations/[id]/detail.css";

export const metadata: Metadata = {
  title: "CCMAX + Gemini 跑付号台",
  description: "查看 CCMAX 与 Gemini 跑付号台的报价、模型和号型要求。",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
