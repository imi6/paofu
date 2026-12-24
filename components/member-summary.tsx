"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useI18n } from "@/components/i18n";
import { formatKnifeUsd } from "@/lib/knife-usd";
import type { MemberUnsettledSummary } from "@/lib/member-summary";
import { Icon } from "./portal-icons";

export interface MemberSummaryData {
  claimedSeats: number;
  unsettled: MemberUnsettledSummary | null;
}

export function MemberSummary({
  signedIn,
  summary,
  claimedSeats,
  claimableSeats,
  onCalculate,
}: {
  signedIn: boolean;
  summary: MemberSummaryData | null;
  claimedSeats: number;
  claimableSeats: number;
  onCalculate: () => void;
}) {
  const { locale, t } = useI18n();
  const [hidden, setHidden] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const unsettled = summary?.unsettled ?? null;
  const closeDialog = () => dialogRef.current?.close();

  const steps = [
    {
      n: "01",
      title: t("用量实时记录", "Usage tracked live"),
      body: t(
        "绑定账号的累计用量持续同步，不冻结、不锁仓；首页汇总所有平台的未结算金额，可申请额度按「累计总刀数 − 已结算刀数」计算。",
        "Cumulative usage on linked accounts syncs continuously—nothing is frozen or locked. The homepage totals unsettled USD across all platforms; available amount is total USD minus settled USD.",
      ),
    },
    {
      n: "02",
      title: t("会员后台手动申请", "Request from your dashboard"),
      body: t(
        "打开「我的账单」，选择结算账号，查看当前结算单价与预计应结金额，填写收款方式后提交提现申请。",
        "Open My Bills, choose the linked account, review the current settlement price and estimated payout, then submit a request with your payout details.",
      ),
    },
    {
      n: "03",
      title: t("管理员审核", "Administrator review"),
      body: t(
        "管理员核对账号归属、累计用量与收款信息；审核期间不扣减已结算刀数，也不影响账号继续跑量。",
        "An administrator verifies account ownership, usage and payout details. Your settled total is untouched during review, and the account keeps running.",
      ),
    },
    {
      n: "04",
      title: t("审核通过后打款", "Paid after approval"),
      body: t(
        "批准后按申请确认的金额打款，并登记为已结算刀数；若申请被拒绝，额度自动释放，可随时重新提交。",
        "Once approved, we pay the confirmed amount and record it as settled USD. If a request is rejected, the quota is released automatically so you can submit again anytime.",
      ),
    },
  ];

  let amount;
  if (!signedIn) {
    amount = (
      <Link href="/me" className="pf-member-card-login">
        {t("登录后查看", "Sign in to view")}
      </Link>
    );
  } else if (!unsettled || unsettled.platforms === 0) {
    amount = <span className="pf-member-card-empty">{t("暂无未结算金额", "No unsettled amount")}</span>;
  } else if (hidden) {
    amount = <span>$ ••••••</span>;
  } else {
    amount = (
      <span>
        {formatKnifeUsd(unsettled.usd)}
        <small>{t(`共 ${unsettled.platforms} 个平台`, `${unsettled.platforms} ${unsettled.platforms === 1 ? "platform" : "platforms"} total`)}</small>
      </span>
    );
  }

  return (
    <section className="pf-member-summary" aria-label={t("我的未结算金额", "My unsettled balance")}>
      <div className="pf-member-card">
        <div className="pf-member-card-head">
          <span className="pf-member-card-label">
            {t("所有平台未结算金额", "Total unsettled across platforms")}
            {signedIn && (
              <button
                type="button"
                className="pf-member-card-eye"
                aria-label={hidden ? t("显示金额", "Show amount") : t("隐藏金额", "Hide amount")}
                aria-pressed={hidden}
                onClick={() => setHidden(value => !value)}
              >
                <Icon name={hidden ? "eyeOff" : "eye"} size={15} />
              </button>
            )}
          </span>
          <Link href="/bills" className="pf-member-card-link">
            {t("我的账单", "My bills")} <Icon name="right" size={13} />
          </Link>
        </div>
        <div className="pf-member-card-amount">{amount}</div>
        <div className="pf-member-card-foot">
          <span>{t("已领账号", "Claimed accounts")} <strong>{signedIn ? claimedSeats : "—"}</strong></span>
          <span className="pf-member-card-sep" aria-hidden="true" />
          <span>{t("全站可领", "Available site-wide")} <strong>{claimableSeats}</strong></span>
        </div>
      </div>

      <button
        type="button"
        className="pf-settlement-pill"
        aria-haspopup="dialog"
        onClick={() => {
          if (dialogRef.current && !dialogRef.current.open) dialogRef.current.showModal();
        }}
      >
        <Icon name="calendar" size={15} />
        <span className="pf-settlement-pill-text">
          <span>{t("T+0 · 随时申请提现，不冻结用量", "T+0 · Withdraw anytime, no usage freeze")}</span>
          <em className="pf-settlement-payout-red">{t("每天中午开始打款 12-16 期间均在打款", "Payouts run daily 12:00–16:00 (Beijing time)")}</em>
        </span>
        <Icon name="chevronDown" size={15} />
      </button>

      <dialog
        ref={dialogRef}
        className="pf-dialog pf-settlement-dialog"
        aria-labelledby="pf-settlement-title"
        onClick={event => { if (event.target === event.currentTarget) closeDialog(); }}
      >
        <div className="pf-settlement-sheet">
          <button
            type="button"
            className="pf-iconbtn pf-close"
            aria-label={t("关闭说明", "Close")}
            onClick={closeDialog}
          >
            <Icon name="close" size={16} />
          </button>
          <header className="pf-settlement-head">
            <span className="pf-settlement-badge" aria-hidden="true"><Icon name="calendar" size={19} /></span>
            <div>
              <h2 id="pf-settlement-title">{t("T+0 提现结算机制说明", "How T+0 withdrawals work")}</h2>
              <p>{t("不冻结用量 · 不设 T+1 批次 · 会员后台手动申请", "No usage freeze · No T+1 batch · Request manually from your dashboard")}</p>
            </div>
          </header>
          <p className="pf-settlement-intro">
            {t(
              "本站不冻结账号用量，也不设 T+1 统一结账。绑定账号的累计用量实时记录，你可以随时在会员后台手动提交提现申请，由管理员审核并打款。",
              "We never freeze account usage, and there is no T+1 batch settlement. Cumulative usage on linked accounts is recorded continuously. You can manually submit a withdrawal request from your member dashboard at any time; an administrator reviews it and pays out.",
            )}
            <strong className="pf-settlement-intro-red">
              {t("每天中午开始打款，12-16 期间均在打款。", "Payouts start at noon daily and are processed between 12:00 and 16:00 (Beijing time).")}
            </strong>
          </p>
          <ol className="pf-settlement-steps">
            {steps.map(step => (
              <li key={step.n}>
                <span className="pf-settlement-step-n" aria-hidden="true">{step.n}</span>
                <div>
                  <h3>{step.title}</h3>
                  <p>{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className="pf-settlement-actions">
            <Link href="/bills" className="pf-btn pf-settlement-primary" onClick={closeDialog}>
              {t("查看我的账单", "View my bills")}
            </Link>
            <button
              type="button"
              className="pf-btn pf-secondary"
              onClick={() => { closeDialog(); onCalculate(); }}
            >
              <Icon name="calculator" size={14} />
              {t("成本回本测算", "Break-even calculator")}
            </button>
          </div>
        </div>
      </dialog>
    </section>
  );
}
