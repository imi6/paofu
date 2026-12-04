import type { Metadata } from "next";
import "./globals.css";
import "../components/catalog.css";
import "./stations/[id]/detail.css";

export const metadata: Metadata = {
  title: "CCMAX 长期收量",
  description: "CCMAX Coding 与蒸馏号台信息，查看当前报价、模型和号型要求。",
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
