"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { PublicStation } from "@/lib/types";
import { formatStationPackage } from "@/lib/station-package";

interface CopyInquiryProps {
  station: PublicStation;
  pageUrl: string;
}

function formatQuote(label: string, amount: string, unitText: string) {
  const prefix = label ? `${label}：` : "";
  const unit = unitText ? ` / ${unitText}` : "（单位待确认）";
  return `${prefix}${amount}${unit}`;
}

export default function CopyInquiry({ station, pageUrl }: CopyInquiryProps) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [fallbackText, setFallbackText] = useState("");

  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const interval = window.setInterval(refreshWhenVisible, 30_000);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    window.addEventListener("focus", refreshWhenVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      window.removeEventListener("focus", refreshWhenVisible);
    };
  }, [router]);

  const copyInquiry = async () => {
    const lines = [
      `咨询：${station.name}`,
      `报价：${station.quotes.map((quote) => formatQuote(quote.label, quote.amount, quote.unitText)).join("；")}`,
      `类型：${station.serviceTypes.map((type) => (type === "coding" ? "Coding" : "蒸馏")).join("＋")}`,
      `模型：${station.modelTags.join("、") || station.modelDescription || "待补充"}`,
      `套餐：${formatStationPackage(station)}`,
      "我的号型：",
      "模型：",
      "数量：",
      `详情：${pageUrl || window.location.href}`,
    ];

    const text = lines.join("\n");

    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setFallbackText("");
    } catch {
      setCopied(false);
      setFallbackText(text);
    }
  };

  return (
    <div className="detail-copy-area">
      <button className="detail-primary-button" type="button" onClick={copyInquiry}>
        {copied ? "已复制咨询信息" : "复制咨询信息"}
      </button>
      {fallbackText ? (
        <textarea
          className="detail-copy-fallback"
          aria-label="可手动复制的咨询信息"
          readOnly
          value={fallbackText}
          onFocus={(event) => event.currentTarget.select()}
        />
      ) : null}
    </div>
  );
}
