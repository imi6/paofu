"use client";

import { useState } from "react";
import { SelectDropdown } from "@/components/select-dropdown";
import styles from "../admin.module.css";
import local from "./inventory.module.css";

function defaultPrefix(provider: string): string {
  return provider === "apihub" ? "apihub" : provider === "kangaroo" ? "dsmt" : provider === "supper" ? "supper" : provider === "tmd" ? "tmd" : provider === "nonoapi" ? "nono" : provider === "bykey" ? "bykey" : provider === "hotkey" ? "hotkey" : provider === "oai" ? "oai" : provider === "8088" ? "8088" : provider === "xlink" ? "xlink" : provider === "lk999" ? "lk999" : "xgzzs";
}

export function AutoProvisionFields({ provider: initialProvider, targetStock, usernamePrefix, gasRate, gcpRate, english }: {
  provider: string;
  targetStock: number;
  usernamePrefix: string;
  gasRate: number;
  gcpRate: number;
  english: boolean;
}) {
  const t = (zh: string, en: string) => english ? en : zh;
  const [provider, setProvider] = useState(initialProvider);
  const showRates = provider === "nonoapi";

  return (
    <>
      <div className={styles.field}>
        <label htmlFor="inventory-auto-provider">{t("自动开号平台", "Provisioning platform")}</label>
        <SelectDropdown
          id="inventory-auto-provider"
          name="autoProvider"
          ariaLabel={t("自动开号平台", "Provisioning platform")}
          value={provider}
          onChange={setProvider}
          options={[
            { value: "g1", label: t("G1 平台", "G1 platform") },
            { value: "apihub", label: "APIHub" },
            { value: "kangaroo", label: t("袋鼠总供货商", "Kangaroo supplier") },
            { value: "supper", label: t("Supper 总供应商", "Supper supplier") },
            { value: "tmd", label: t("TMD 总供应商", "TMD supplier") },
            { value: "nonoapi", label: t("NonoAPI 总供应商", "NonoAPI supplier") },
            { value: "bykey", label: t("量序云", "Liangxu") },
            { value: "hotkey", label: t("Hotkey 总供应商", "Hotkey supplier") },
            { value: "oai", label: t("OAI 总供应商", "OAI supplier") },
            { value: "8088", label: t("8088 总供货商", "8088 supplier") },
            { value: "xlink", label: t("Xlink 总供应商", "Xlink supplier") },
            { value: "lk999", label: t("lk999 总供应商", "lk999 supplier") },
          ]}
        />
      </div>
      <div className={styles.field}>
        <label htmlFor="inventory-auto-target">{t("本批目标可领取账号数", "Target claimable accounts for this batch")}</label>
        <input id="inventory-auto-target" className={styles.input} type="number" name="autoTarget"
          min={0} max={500} step={1} inputMode="numeric" defaultValue={targetStock}
          aria-describedby="inventory-auto-status inventory-auto-prefix" />
      </div>
      <div className={styles.field}>
        <label htmlFor="inventory-auto-prefix">{t("子账号前缀", "Subaccount prefix")}</label>
        <input id="inventory-auto-prefix" className={styles.input} type="text" name="autoPrefix"
          maxLength={16} pattern="[A-Za-z][A-Za-z0-9_-]{0,15}" required
          defaultValue={usernamePrefix || defaultPrefix(initialProvider)}
          aria-describedby="inventory-auto-prefix-hint" />
      </div>
      {showRates ? (
        <>
          <div className={styles.field}>
            <label htmlFor="inventory-auto-gas-rate">{t("AS（Google AI Studio）结算比例 %", "AS (Google AI Studio) settlement rate %")}</label>
            <input id="inventory-auto-gas-rate" className={styles.input} type="number" name="autoGasRate"
              min={0} max={100} step={1} inputMode="numeric" defaultValue={gasRate}
              aria-describedby="inventory-auto-rate-hint" />
          </div>
          <div className={styles.field}>
            <label htmlFor="inventory-auto-gcp-rate">{t("GCP（Vertex 3系）结算比例 %", "GCP (Vertex series 3) settlement rate %")}</label>
            <input id="inventory-auto-gcp-rate" className={styles.input} type="number" name="autoGcpRate"
              min={0} max={100} step={1} inputMode="numeric" defaultValue={gcpRate}
              aria-describedby="inventory-auto-rate-hint" />
          </div>
        </>
      ) : (
        <>
          <input type="hidden" name="autoGasRate" value={gasRate} />
          <input type="hidden" name="autoGcpRate" value={gcpRate} />
        </>
      )}
    </>
  );
}
