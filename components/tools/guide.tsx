"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/i18n";
import styles from "./toolbox.module.css";

const storageKey = "pf.guide.read.v1";

function save(step: number) {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify({ step, scrollY: window.scrollY }));
  } catch { /* Reading still works when storage is blocked. */ }
}

export function Guide() {
  const { t } = useI18n();
  const steps = [
    {
      title: t("注册并登录", "Register and sign in"),
      description: t("创建个人账号并登录。已有账号可直接登录，后续的领号记录和账单会保存在同一账号下。", "Sign up or sign in to keep your claims and bills together in one account."),
      href: "/me?register=1", action: t("去注册或登录", "Register or sign in"),
    },
    {
      title: t("绑定收款方式", "Add a payout method"),
      description: t(
        "首次设置收款方式时，在「我的账号」先三选一：冷钱包、币安 ID 或欧易 ID，再完成绑定。冷钱包至少填一个 BSC 或 Tron 地址。选择币安时需要同时填写 UID 和用户名。",
        "In My Account, choose one payout method to set up first: cold wallet, Binance ID or OKX ID. For a wallet, add at least one BSC or Tron address. Binance requires both a UID and username.",
      ),
      href: "/me", action: t("去绑定收款方式", "Add a payout method"),
    },
    {
      title: t("自助领号", "Claim a seat"),
      description: t("选择有库存的号台，阅读收量要求，核对档位和报价后再确认领号。", "Pick an available platform. Review its requirements, tier and rate before confirming your claim."),
      href: "/claim", action: t("去自助领号", "Claim a seat"),
    },
    {
      title: t("查看账单", "Review your bills"),
      description: t(
        "「我的账单」显示本站用量、结算金额和付款状态。要查号台未结算金额，请单独打开「未结算查询」（/unsettled）。绑定号台账号可选，后台只核实账号归属。",
        "My Bills shows usage, settlement amounts and payment status on this site. For a platform’s outstanding balance, open Unsettled (/unsettled) separately. Linking a platform account is optional. Staff only verify account ownership.",
      ),
      href: "/bills", action: t("去查看账单", "View bills"),
    },
  ];
  const [step, setStep] = useState(1);
  const reading = useRef(1);
  const count = steps.length;

  useEffect(() => {
    let frame = 0;
    try {
      const record = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
      if (Number.isInteger(record?.step) && record.step >= 1 && record.step <= count) {
        reading.current = record.step;
        setStep(record.step);
        if (Number.isFinite(record.scrollY) && record.scrollY >= 0) {
          frame = requestAnimationFrame(() => window.scrollTo(0, record.scrollY));
        }
      }
    } catch { /* Ignore a damaged or unavailable session record. */ }
    const write = () => save(reading.current);
    window.addEventListener("scroll", write, { passive: true });
    window.addEventListener("pagehide", write);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", write);
      window.removeEventListener("pagehide", write);
    };
  }, [count]);

  function select(value: number) {
    reading.current = value;
    setStep(value);
    save(value);
  }

  return <ol className={styles.steps}>
    {steps.map(({ title, description, href, action }, index) => {
      const number = index + 1;
      const active = number === step;
      const label = String(number).padStart(2, "0");
      return <li key={href} className={styles.card} aria-current={active ? "step" : undefined}>
        <button type="button" className={styles.readStep} onClick={() => select(number)} aria-pressed={active}>
          <span className={styles.stepLabel}>
            {t(`步骤 ${label}`, `STEP ${label}`)}
            {active && <span className={styles.badge}>{t("正在阅读", "Reading")}</span>}
          </span>
          <strong>{title}</strong>
          <span>{description}</span>
        </button>
        <Link className={styles.primary} href={href} onClick={() => select(number)}>{action}<span aria-hidden="true">→</span></Link>
      </li>;
    })}
  </ol>;
}
