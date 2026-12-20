"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/i18n";
import { displayTier } from "@/lib/i18n";
import { calculate, money, percent, type Values } from "./calculation";
import { Comparison, useQuotes } from "./comparison";
import styles from "./toolbox.module.css";

const draftKey = "pf.calc.draft.v1";
const fields = ["price", "cost", "accounts", "extra", "usage"] as const;
const example = { tier: "", price: "1", cost: "300", accounts: "5", extra: "0", usage: "300", confirmed: false };

function useDraft() {
  const [stored, setStored] = useState<typeof example | null>(null);
  useEffect(() => {
    try {
      const value = JSON.parse(sessionStorage.getItem(draftKey) ?? "null");
      if (typeof value?.tier === "string" && typeof value.confirmed === "boolean" &&
        fields.every(key => typeof value[key] === "string" && value[key].length <= 32)) {
        setStored(value);
        return;
      }
    } catch { /* Use the example if storage is blocked or corrupted. */ }
    setStored(example);
  }, []);
  useEffect(() => {
    if (!stored) return;
    try { sessionStorage.setItem(draftKey, JSON.stringify(stored)); } catch { /* In-memory only. */ }
  }, [stored]);
  return [stored ?? example, setStored] as const;
}

export function Breakeven() {
  const { locale, t } = useI18n();
  const [draft, setDraft] = useDraft();
  const quotes = useQuotes();
  const panel = useRef<HTMLElement>(null);
  const tier = draft.tier || quotes.tiers[0] || "";
  const { invalid, usage, result } = calculate(draft);
  const defaults = (["cost", "accounts", "usage"] as const).filter(key =>
    draft[key].replace(/^0+/, "").replace(/\.0*$/, "") === example[key]
  ).length;
  const sample = defaults > 0 && !draft.confirmed;
  const status = !sample ? t("自定义", "Custom") : defaults === 3 ? t("示例", "Example") : t("含示例参数", "Includes examples");
  const labels: Record<keyof Values, string> = {
    price: t("单价（元 / USD）", "Price (CNY / USD)"),
    cost: t("整组成本（元）", "Group cost (CNY)"),
    accounts: t("参与账号数", "Accounts"),
    extra: t("额外成本（元）", "Extra cost (CNY)"),
    usage: t("整组用量（USD，选填）", "Group usage (USD, optional)"),
  };
  function error(key: keyof Values) {
    if (key === "price") return t("单价须在 0.0001 至 100000 之间。", "Enter a price from 0.0001 to 100000.");
    if (key === "accounts") return t("请输入正整数。", "Enter a positive whole number.");
    return t("请输入不小于 0 的数字。", "Enter a number of zero or more.");
  }

  return <div className={styles.stack}>
    <div className={styles.columns}>
      <section className={styles.card} ref={panel}>
        <div className={styles.row}>
          <h2>{t("测算参数", "Inputs")}</h2>
          <span className={styles.badge} data-example={sample}>{status}</span>
        </div>
        <div className={styles.fields}>
          <label>{t("模型档位", "Model tier")}
            <select value={tier} onChange={event => setDraft({ ...draft, tier: event.target.value })}>
              {!tier && <option value="">{t("暂无档位", "No tiers available")}</option>}
              {tier && !quotes.tiers.includes(tier) && <option value={tier}>{displayTier(tier, locale)}</option>}
              {quotes.tiers.map(value => <option key={value} value={value}>{displayTier(value, locale)}</option>)}
            </select>
          </label>
          {fields.map(key => <label key={key}>{labels[key]}
            <input name={key} inputMode={key === "accounts" ? "numeric" : "decimal"} maxLength={32}
              value={draft[key]} aria-invalid={invalid[key]} required={key !== "usage"}
              onChange={event => setDraft({ ...draft, tier, [key]: event.target.value,
                confirmed: (key === "price" || key === "extra") && draft.confirmed })} />
            {invalid[key] && <small className={styles.loss}>{error(key)}</small>}
          </label>)}
        </div>
        <div className={styles.actions}>
          {sample && <button type="button" className={styles.primary} disabled={!result}
            onClick={() => setDraft({ ...draft, tier, confirmed: true })}>{t("确认当前参数", "Confirm inputs")}</button>}
          <button type="button" className={styles.secondary} onClick={() => setDraft(example)}>{t("重置示例", "Reset example")}</button>
        </div>
      </section>
      <Results result={result} />
    </div>
    <Comparison data={quotes} tier={tier} usage={usage} onApply={price => {
      setDraft({ ...draft, tier, price });
      panel.current?.scrollIntoView({ block: "start" });
    }} />
  </div>;
}

function Results({ result }: { result: ReturnType<typeof calculate>["result"] }) {
  const { locale, t } = useI18n();
  const net = result?.net;
  const tone = net == null || net === 0n ? undefined : net < 0n ? styles.loss : styles.gain;
  const usd = (value: bigint | undefined) => value == null ? "—" : `${value.toLocaleString(locale)} USD`;
  const describe = () => {
    if (!result) return t("请检查标出的输入项。", "Check the highlighted inputs.");
    if (net == null) return t("填写整组用量后可查看收入和回本进度。", "Enter group usage to see revenue and progress.");
    if (net < 0n) return t(`距离回本还差 ${money(-net, locale)}。`, `${money(-net, locale)} short of breaking even.`);
    if (net === 0n) return t("收入与成本持平。", "Revenue covers costs exactly.");
    return t(`已超过成本 ${money(net, locale)}。`, `Revenue exceeds costs by ${money(net, locale)}.`);
  };
  return <section className={styles.card} aria-live="polite">
    <div className={styles.row}>
      <h2>{t("预计净收益", "Estimated net profit")}</h2>
      {result?.roi != null && <span className={styles.badge}>{t("收益率", "ROI")} +{percent(result.roi)}</span>}
    </div>
    <strong className={styles.net}><span className={tone}>{money(net, locale)}</span></strong>
    <dl className={styles.metrics}>
      <div><dt>{t("单号回本量", "Single-account break-even")}</dt><dd>{usd(result?.single)}</dd></div>
      <div><dt>{t("整组回本量", "Group break-even")}</dt><dd>{usd(result?.group)}</dd></div>
      <div><dt>{t("预计总收入", "Total estimated revenue")}</dt><dd>{money(result?.income, locale)}</dd></div>
      <div><dt>{t("单号分摊成本", "Cost per account")}</dt><dd>{money(result?.share, locale)}</dd></div>
    </dl>
    <div className={styles.row}>
      <label htmlFor="recovered">{t("已回本比例", "Cost recovered")}</label>
      <strong>{result?.progress == null ? "—" : percent(result.progress)}</strong>
    </div>
    <progress id="recovered" className={styles.progress} max={1000} value={Number(result?.progress ?? 0n)} />
    <p className={tone}>{describe()}</p>
  </section>;
}
