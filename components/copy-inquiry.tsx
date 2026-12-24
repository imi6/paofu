"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/i18n";
import { showFeedback } from "@/components/feedback-popup";
import { Icon } from "@/components/portal-icons";
import { serviceLabel } from "@/lib/catalog";
import { displayContent, displayTier, displayUnit } from "@/lib/i18n";
import type { PublicStation } from "@/lib/types";
import { formatStationPackage } from "@/lib/station-package";

interface CopyInquiryProps {
  station: PublicStation;
  pageUrl: string;
}

export default function CopyInquiry({ station, pageUrl }: CopyInquiryProps) {
  const { locale, t } = useI18n();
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
    const quotes = station.quotes.map(({ label, amount, unitText }) => {
      const prefix = label ? `${displayTier(label, locale)}${t("：", ": ")}` : "";
      const unit = unitText ? ` / ${displayUnit(unitText, locale)}` : t("（单位待确认）", " (unit to be confirmed)");
      return `${prefix}${amount}${unit}`;
    });
    const lines = [
      `${t("咨询：", "Inquiry: ")}${station.name}`,
      `${t("报价：", "Quote: ")}${quotes.join(t("；", "; "))}`,
      `${t("类型：", "Type: ")}${station.serviceTypes.map(type => serviceLabel(type, locale)).join(t("＋", " + "))}`,
      `${t("模型：", "Models: ")}${station.modelTags.join(t("、", ", ")) || displayContent(station.modelDescription, locale) || t("待补充", "Not specified")}`,
      `${t("套餐：", "Plan: ")}${formatStationPackage(station, locale)}`,
      t("我的号型：", "My account type:"),
      t("模型：", "Model:"),
      t("数量：", "Quantity:"),
      `${t("详情：", "Details: ")}${pageUrl || window.location.href}`,
    ];

    const text = lines.join("\n");

    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setFallbackText("");
      showFeedback({ tone: "success", message: t("已复制咨询信息。", "Inquiry copied.") });
    } catch {
      setCopied(false);
      setFallbackText(text);
      showFeedback({ tone: "warning", message: t("无法自动复制，请手动复制下方咨询内容。", "Could not copy automatically. Copy the text below manually.") });
    }
  };

  return (
    <div className="detail-copy-area">
      <button className="pf-btn detail-primary-button" type="button" onClick={copyInquiry}>
        <Icon name={copied ? "check" : "copy"} size={14} />
        {copied ? t("已复制咨询信息", "Inquiry copied") : t("复制咨询信息", "Copy inquiry")}
      </button>
      {fallbackText ? (
        <textarea
          className="detail-copy-fallback"
          aria-label={t("可手动复制的咨询信息", "Inquiry text to copy manually")}
          readOnly
          value={fallbackText}
          onFocus={(event) => event.currentTarget.select()}
        />
      ) : null}
    </div>
  );
}
