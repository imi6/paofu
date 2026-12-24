"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n";
import { Icon } from "@/components/portal-icons";

export function PartnerTemplate({ contactUrl }: { contactUrl: string }) {
  const { t } = useI18n();
  const [result, setResult] = useState<"copied" | "failed" | null>(null);
  const template = [
    t("平台名称及工作台网址：", "Platform name and dashboard URL:"),
    t("支持模型及套餐档位：", "Supported models and plan tiers:"),
    t("计价单位、单价与生效时间：", "Billing unit, rate and effective time:"),
    t("结算周期（如 T+1）及统计时区：", "Settlement cycle (e.g. T+1) and reporting time zone:"),
    t("首批供号数量与对账导出方式：", "Initial seat count and reconciliation export method:"),
    t("异常与风控停用复核渠道：", "Review channel for incidents and risk suspensions:"),
  ].join("\n");

  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(null), 3000);
    return () => window.clearTimeout(timer);
  }, [result]);

  async function copyTemplate() {
    try {
      await navigator.clipboard.writeText(template);
      setResult("copied");
    } catch {
      setResult("failed");
    }
  }

  return (
    <div className="pf-partner-info" style={{ gridColumn: "1 / -1", minWidth: 0 }}>
      <h2>{t("合作信息发送模板", "Partnership message template")}</h2>
      <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: 0, padding: 18, borderRadius: "var(--radius-panel)", border: "1px solid var(--color-line)", background: "var(--color-surface-subtle)", font: "inherit", lineHeight: 1.9 }}>{template}</pre>
      <div className="pf-partner-links">
        <button type="button" className="pf-btn" onClick={copyTemplate}>
          <Icon name={result === "copied" ? "check" : "copy"} size={14} />{t("复制合作模板", "Copy partnership template")}
        </button>
        <a className="pf-btn pf-secondary" href={`${contactUrl}?text=${encodeURIComponent(template)}`} target="_blank" rel="noopener noreferrer">
          {t("前往 Telegram 发送", "Send via Telegram")} <Icon name="upRight" size={14} />
        </a>
      </div>
      <div role="status">
        {result === "copied" && <p>{t("合作模板已复制。", "Partnership template copied.")}</p>}
        {result === "failed" && <p>{t("复制失败，请手动选中上方模板复制。", "Copy failed. Select and copy the template above manually.")}</p>}
      </div>
    </div>
  );
}
