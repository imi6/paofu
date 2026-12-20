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
        "领号前，请在「我的账号」绑定冷钱包、币安 ID 或欧易 ID。冷钱包至少填写一个 BSC 或 Tron 地址。已有有效币安 UID 无需重填。",
        "Before claiming a seat, add a cold wallet, Binance ID or OKX ID in My Account. For a cold wallet, enter a BSC or Tron address. A valid Binance UID on file still works.",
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
      description: t("进入「我的账单」，按号台核对用量、结算金额和付款状态。", "Open Bills to check usage, settlement amounts and payment status for each platform."),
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
